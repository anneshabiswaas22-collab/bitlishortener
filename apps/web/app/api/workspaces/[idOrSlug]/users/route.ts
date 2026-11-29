import { DubApiError } from "@/lib/api/errors";
import { throwIfNoAccess } from "@/lib/api/tokens/throw-if-no-access";
import { assertRoleAllowedForPlan } from "@/lib/api/workspaces/assert-role-plan";
import { withWorkspace } from "@/lib/auth";
import { generateRandomName } from "@/lib/names";
import { prisma } from "@/lib/prisma";
import {
  getWorkspaceUsersQuerySchema,
  workspaceUserSchema,
} from "@/lib/zod/schemas/workspaces";
import { pluralize } from "@dub/utils";
import { Prisma, WorkspaceRole } from "@prisma/client";
import { NextResponse } from "next/server";
import * as z from "zod/v4";

// GET /api/workspaces/[idOrSlug]/users – get users for a specific workspace
export const GET = withWorkspace(
  async ({ workspace, searchParams }) => {
    const { search, role } = getWorkspaceUsersQuerySchema.parse(searchParams);

    const users = await prisma.projectUsers.findMany({
      where: {
        projectId: workspace.id,
        role,
        ...(search && {
          user: {
            OR: [
              { name: { contains: search } },
              { email: { contains: search } },
            ],
          },
        }),
      },
      include: {
        user: true,
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    const parsedUsers = users.map(({ user, ...rest }) =>
      workspaceUserSchema.parse({
        ...rest,
        ...user,
        name: user.name || user.email || generateRandomName(),
        createdAt: rest.createdAt, // preserve the createdAt field from ProjectUsers
      }),
    );

    return NextResponse.json(parsedUsers);
  },
  {
    requiredPermissions: ["workspaces.read"],
    requiredRoles: ["owner", "member", "billing"],
  },
);

const updateRoleSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(WorkspaceRole),
});

function updateWorkspaceMembership<T>(
  workspaceId: string,
  update: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return prisma.$transaction(async (tx) => {
    // Role changes and removals must check ownership under the same lock.
    await tx.$queryRaw`SELECT id FROM Project WHERE id = ${workspaceId} FOR UPDATE`;
    return update(tx);
  });
}

async function assertOtherOwner(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
) {
  const otherOwner = await tx.projectUsers.findFirst({
    where: {
      projectId: workspaceId,
      role: "owner",
      userId: { not: userId },
    },
    select: { id: true },
  });

  if (!otherOwner) {
    throw new DubApiError({
      code: "bad_request",
      message:
        "Cannot remove owner from workspace. Please transfer ownership to another user first.",
    });
  }
}

// PATCH /api/workspaces/[idOrSlug]/users – update a user's role for a specific workspace
export const PATCH = withWorkspace(
  async ({ req, workspace }) => {
    const { userId, role } = updateRoleSchema.parse(await req.json());

    assertRoleAllowedForPlan({
      role,
      plan: workspace.plan,
    });

    const workspaceUser = await updateWorkspaceMembership(
      workspace.id,
      async (tx) => {
        const where = {
          userId_projectId: {
            projectId: workspace.id,
            userId,
          },
          user: {
            isMachine: false,
          },
        };
        const current = await tx.projectUsers.findUnique({
          where,
          select: { role: true },
        });

        if (!current) {
          throw new DubApiError({
            code: "not_found",
            message: "User not found.",
          });
        }

        if (current.role === "owner" && role !== "owner") {
          await assertOtherOwner(tx, workspace.id, userId);
        }

        return tx.projectUsers.update({ where, data: { role } });
      },
    );

    return NextResponse.json(workspaceUser);
  },
  {
    requiredPermissions: ["workspaces.write"],
  },
);

const removeUserSchema = z.object({
  userId: z.string().min(1),
});

// DELETE /api/workspaces/[idOrSlug]/users – remove a user from a workspace or leave a workspace
export const DELETE = withWorkspace(
  async ({ searchParams, workspace, session, permissions }) => {
    const { userId } = removeUserSchema.parse(searchParams);

    if (userId !== session.user.id) {
      throwIfNoAccess({
        permissions,
        requiredPermissions: ["workspaces.write"],
        workspaceId: workspace.id,
      });
    }

    await updateWorkspaceMembership(workspace.id, async (tx) => {
      const membershipKey = {
        projectId: workspace.id,
        userId,
      };
      const projectUser = await tx.projectUsers.findUnique({
        where: {
          userId_projectId: membershipKey,
        },
        select: {
          role: true,
          user: {
            select: {
              isMachine: true,
              defaultWorkspace: true,
            },
          },
        },
      });

      if (!projectUser) {
        throw new DubApiError({
          code: "not_found",
          message: "User not found.",
        });
      }

      if (projectUser.role === "owner") {
        await assertOtherOwner(tx, workspace.id, userId);
      }

      const activeRestrictedTokens = await tx.restrictedToken.count({
        where: {
          ...membershipKey,
          lastUsed: {
            not: null,
          },
        },
      });

      if (activeRestrictedTokens) {
        const tokenTense = pluralize("token", activeRestrictedTokens);
        throw new DubApiError({
          code: "bad_request",
          message: `This user has ${activeRestrictedTokens} active restricted ${tokenTense}. Please remove the ${tokenTense} first before removing the user from the workspace.`,
        });
      }

      await tx.projectUsers.delete({
        where: { userId_projectId: membershipKey },
      });

      await tx.restrictedToken.deleteMany({ where: membershipKey });

      if (projectUser.user.isMachine) {
        await tx.user.delete({ where: { id: userId } });
      } else if (workspace.slug === projectUser.user.defaultWorkspace) {
        await tx.user.update({
          where: { id: userId },
          data: { defaultWorkspace: null },
        });
      }
    });

    return NextResponse.json({
      userId,
    });
  },
);
