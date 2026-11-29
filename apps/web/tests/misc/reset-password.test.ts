import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { POST } from "../../app/api/auth/reset-password/route";

const prisma = vi.hoisted(() => ({
  passwordResetToken: {
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
  user: {
    findUniqueOrThrow: vi.fn(),
    update: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/api/utils", () => ({
  parseRequestBody: (req: Request) => req.json(),
}));
vi.mock("@/lib/api/utils/get-ip", () => ({ getIP: vi.fn() }));
vi.mock("@/lib/auth/password", () => ({
  hashPassword: vi.fn().mockResolvedValue("new-hash"),
  validatePassword: vi.fn().mockResolvedValue(false),
}));
vi.mock("@/lib/upstash/assert-rate-limit", () => ({
  assertRateLimit: vi.fn(),
}));
vi.mock("@dub/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@dub/email/templates/password-updated", () => ({
  default: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

it("clears both the lock and failed login counter when resetting a password", async () => {
  const email = "user@example.com";
  const token = "password-reset-token";
  const password = "NewPassword123";
  prisma.passwordResetToken.findFirst.mockResolvedValue({ identifier: email });
  prisma.user.findUniqueOrThrow.mockResolvedValue({
    passwordHash: "old-hash",
    emailVerified: new Date(),
  });

  const req = new NextRequest("https://example.com/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, password, confirmPassword: password }),
  });
  const response = await POST(req);

  expect(response.status).toBe(200);
  expect(prisma.user.update).toHaveBeenCalledWith({
    where: { email },
    data: {
      passwordHash: "new-hash",
      invalidLoginAttempts: 0,
      lockedAt: null,
    },
  });
});
