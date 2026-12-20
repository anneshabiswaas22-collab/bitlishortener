#!/usr/bin/env node

import { config } from "@/commands/config";
import { domains } from "@/commands/domains";
import { login } from "@/commands/login";
import { shorten } from "@/commands/shorten";
import { handleError } from "@/utils/handle-error";
import { Command } from "commander";
import { version } from "../package.json";
import { links } from "./commands/links";

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

async function main() {
  const program = new Command()
    .name("dub")
    .description("A CLI for shortening links with the Dub API.")
    .version(version, "-v, --version", "display the version number");

  program
    .addCommand(login)
    .addCommand(config)
    .addCommand(domains)
    .addCommand(shorten)
    .addCommand(links);

  await program.parseAsync();
}

main().catch(handleError);
