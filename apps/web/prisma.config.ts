import "dotenv-flow/config";
import type { PrismaConfig } from "prisma/config";

// This project keeps a multi-file schema alongside its migrations directory.
export default {
  schema: "prisma/schema",
  migrations: { path: "prisma/migrations" },
} satisfies PrismaConfig;
