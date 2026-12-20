import { defineJob } from "@/lib/jobs";
import { beforeEach, expect, it, vi } from "vitest";
import * as z from "zod/v4";

const mocks = vi.hoisted(() => ({
  batchJSON: vi.fn(),
  persist: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/axiom/server", () => ({
  logger: { error: mocks.logError, flush: vi.fn() },
  toErrorFields: (error: unknown) => ({
    message: error instanceof Error ? error.message : String(error),
  }),
}));
vi.mock("@/lib/cron", () => ({
  qstash: { batchJSON: mocks.batchJSON },
}));
vi.mock("@/lib/jobs/outbox", () => ({
  persistBackgroundJobs: mocks.persist,
}));
vi.mock("@dub/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@dub/utils")>()),
  sleep: vi.fn(),
}));

const job = defineJob({
  name: "retry-test-job",
  schema: z.object({ id: z.string() }),
  async handle() {},
});

const first = { id: "first" };
const second = { id: "second" };
const third = { id: "third" };

beforeEach(() => {
  vi.resetAllMocks();
});

it("defers only the unidentified results and keeps confirmed results in order", async () => {
  mocks.batchJSON.mockResolvedValueOnce([
    { messageId: "message-first" },
    { error: "QStash rejected the second job" },
    { messageId: "message-third" },
  ]);
  mocks.persist.mockResolvedValueOnce([{ id: "background-second" }]);

  await expect(job.dispatchBatch([first, second, third])).resolves.toEqual({
    published: 2,
    deferred: 1,
    failed: 0,
    results: [
      { status: "published", messageId: "message-first" },
      { status: "published", messageId: "message-third" },
      { status: "deferred", backgroundJobId: "background-second" },
    ],
  });
  expect(mocks.persist).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ payload: second }),
  ]);
});

it("does not defer a confirmed job if persisting the rejected job fails", async () => {
  const error = new Error("Outbox unavailable");
  mocks.batchJSON.mockResolvedValueOnce([
    { messageId: "message-first" },
    { error: "QStash rejected the second job" },
  ]);
  mocks.persist
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce([
      { id: "background-first" },
      { id: "background-second" },
    ]);

  await expect(job.dispatchBatch([first, second])).rejects.toBe(error);
  expect(mocks.persist).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ payload: second }),
  ]);
  expect(mocks.logError).toHaveBeenCalledWith(
    "jobs.dispatch_lost",
    expect.objectContaining({ jobCount: 1 }),
  );
});

it("defers the entire batch when the transport returns no result", async () => {
  mocks.batchJSON.mockRejectedValue(new Error("QStash unavailable"));
  mocks.persist.mockResolvedValueOnce([
    { id: "background-first" },
    { id: "background-second" },
  ]);

  await expect(job.dispatchBatch([first, second])).resolves.toEqual({
    published: 0,
    deferred: 2,
    failed: 0,
    results: [
      { status: "deferred", backgroundJobId: "background-first" },
      { status: "deferred", backgroundJobId: "background-second" },
    ],
  });
  expect(mocks.batchJSON).toHaveBeenCalledTimes(4);
  expect(mocks.persist).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ payload: first }),
    expect.objectContaining({ payload: second }),
  ]);
});
