import { Index } from "@upstash/vector";
import { assertEnv } from "../assert-env";

let vectorIndex: Index | undefined;

export function getVectorIndex() {
  return (vectorIndex ??= new Index({
    url: assertEnv("UPSTASH_VECTOR_REST_URL"),
    token: assertEnv("UPSTASH_VECTOR_REST_TOKEN"),
  }));
}
