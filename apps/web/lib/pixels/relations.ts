import type { PixelSelection } from "./config";

export function pixelWrite(
  selection: PixelSelection | undefined,
  projectId: string | null | undefined,
  replace: boolean,
) {
  // An ordinary edit can carry a stale database snapshot. Prisma skips undefined fields.
  if (!selection) return { pixelDelayMs: undefined };
  return {
    pixelDelayMs: selection.pixelIds.length ? selection.delayMs : null,
    pixels: {
      ...(replace && { deleteMany: {} }),
      create: selection.pixelIds.map((id) => ({
        pixel: { connect: { id, projectId: projectId! } },
      })),
    },
  };
}
