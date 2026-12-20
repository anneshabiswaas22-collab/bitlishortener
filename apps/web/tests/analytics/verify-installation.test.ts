import { analyzeDubAnalyticsScript } from "@/lib/analytics/verify-installation";
import { describe, expect, it } from "vitest";

const pageWithScript = (attrs: string) =>
  `<html><body><script src="https://www.dubcdn.com/analytics/script.js" ${attrs}></script></body></html>`;
const conversionScript = (attrs: string) =>
  `<script src="https://www.dubcdn.com/analytics/script.conversion-tracking.js" ${attrs}></script>`;

describe("analyzeDubAnalyticsScript", () => {
  it("passes a basic Dub script", () => {
    expect(analyzeDubAnalyticsScript(pageWithScript("defer"))).toBe("ok");
  });

  it("ignores commented-out analytics scripts", () => {
    const commentedScript = `<!-- ${conversionScript("defer")} -->`;
    expect(analyzeDubAnalyticsScript(commentedScript)).toBe("not_installed");
    expect(
      analyzeDubAnalyticsScript(commentedScript + pageWithScript("defer")),
    ).toBe("ok");
  });

  it("still reports duplicate active scripts", () => {
    expect(
      analyzeDubAnalyticsScript(
        pageWithScript("defer") + pageWithScript("async"),
      ),
    ).toBe("duplicate");
  });

  it("accepts whitespace around the publishable key assignment", () => {
    expect(
      analyzeDubAnalyticsScript(
        conversionScript('defer data-publishable-key = "dub_pk_example"'),
      ),
    ).toBe("ok");
  });

  it("requires the publishable key for a standalone conversion script", () => {
    expect(analyzeDubAnalyticsScript(conversionScript("defer"))).toBe(
      "missing_attributes",
    );
  });
});
