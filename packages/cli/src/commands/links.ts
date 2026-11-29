import { getConfig } from "@/utils/config";
import { handleError } from "@/utils/handle-error";
import { Command, InvalidArgumentError } from "commander";
import { Dub } from "dub";
import ora from "ora";

export const links = new Command()
  .command("links")
  .description("Search for links in your Dub workspace")
  .option("-s, --search <search>", "Search term to filter links by")
  .option(
    "-l, --limit <limit>",
    "Number of links to fetch",
    (value) => {
      const limit = Number(value);
      if (!/^\d+$/.test(value) || limit < 1 || limit > 100) {
        throw new InvalidArgumentError("Use an integer between 1 and 100.");
      }
      return limit;
    },
    10,
  )
  .action(async ({ search, limit }) => {
    try {
      const config = await getConfig();

      const spinner = ora("Fetching links").start();

      const dub = new Dub({
        token: config.access_token,
      });

      const links = await dub.links.list({
        search,
        pageSize: limit,
      });

      spinner.stop();

      const formattedLinks = links.result.map((link) => ({
        "Short Link": link.shortLink,
        "Destination URL": link.url,
        Clicks: link.clicks,
        "Created At": new Date(link.createdAt).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "numeric",
          hour12: true,
        }),
      }));

      console.table(formattedLinks);
    } catch (error) {
      handleError(error);
    }
  });
