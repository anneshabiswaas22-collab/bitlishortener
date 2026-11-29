import { getDomains } from "@/api/domains";
import { setConfig } from "@/utils/config";
import { handleError } from "@/utils/handle-error";
import { logger } from "@/utils/logger";
import chalk from "chalk";
import { Command } from "commander";
import ora from "ora";
import prompts from "prompts";

export const domains = new Command()
  .name("domains")
  .description("Configure your workspace domain")
  .action(async () => {
    const spinner = ora("Fetching domains").start();

    try {
      const slugs = await getDomains();
      spinner.stop();

      if (slugs.length === 0) {
        throw new Error("No domains are available in your Dub workspace.");
      }

      const options = await prompts(
        [
          {
            type: "select",
            name: "domain",
            message: "Select a domain",
            choices: slugs.map((slug) => ({ title: slug, value: slug })),
          },
        ],
        {
          onCancel: () => {
            logger.info("");
            logger.warn("You canceled the prompt.");
            logger.info("");
            process.exit(0);
          },
        },
      );

      await setConfig({ domain: options.domain });
      spinner.succeed("Done");

      logger.info("");
      logger.info(`${chalk.green("Success!")} Configuration updated.`);
      logger.info("");
    } catch (error) {
      spinner.stop();
      handleError(error);
    }
  });
