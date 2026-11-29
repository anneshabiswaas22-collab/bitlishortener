import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("loads the docs tool when the internal vector service is unconfigured", async () => {
  vi.stubEnv("UPSTASH_VECTOR_REST_URL", undefined);
  vi.stubEnv("UPSTASH_VECTOR_REST_TOKEN", undefined);

  const { findRelevantDocsTool } = await import("@/lib/ai/find-relevant-docs");
  const { getVectorIndex } = await import("@/lib/upstash/vector");

  expect(findRelevantDocsTool.execute).toBeDefined();
  expect(getVectorIndex).toThrow("UPSTASH_VECTOR_REST_URL is not configured.");
});

it("reuses the vector client when the service is configured", async () => {
  vi.stubEnv("UPSTASH_VECTOR_REST_URL", "https://example.com");
  vi.stubEnv("UPSTASH_VECTOR_REST_TOKEN", "test-vector-token");

  const { getVectorIndex } = await import("@/lib/upstash/vector");
  const client = getVectorIndex();

  expect(client.query).toBeTypeOf("function");
  expect(getVectorIndex()).toBe(client);
});
