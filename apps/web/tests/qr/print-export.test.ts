import {
  defaultPrintDesign,
  printDesignSchema,
  renderPrintLabel,
} from "@/lib/qr/print-design";
import { exportPrintLabel } from "@/lib/qr/print-export";
import React from "react";
import sharp from "sharp";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.stubGlobal("React", React);
const link = "https://go.example/menu";

it.each(["top", "bottom", "none"] as const)(
  "lays out the %s CTA frame outside the code",
  (frame) => {
    const { svg, height } = renderPrintLabel(link, {
      ...defaultPrintDesign,
      frame,
      caption: "View <menu> & pay",
      gradient: "#3d2370",
      corners: "rounded-square",
    });
    expect(height).toBe(frame === "none" ? 1200 : 1356);
    expect(svg.includes("View &lt;menu&gt; &amp; pay")).toBe(frame !== "none");
    expect(svg).toContain('fill="url(#ink)"');
  },
);

it.each([
  { ink: "#ffffff" },
  { ink: "red" },
  { gradient: "#ffff00" },
  { logo: "https://example.org/logo.svg" },
  { caption: "one\ntwo" },
  { corners: "other" },
])("rejects invalid print settings %o", (patch) => {
  expect(
    printDesignSchema.safeParse({ ...defaultPrintDesign, ...patch }).success,
  ).toBe(false);
});

it("embeds an uploaded logo in a portable SVG", async () => {
  const logo = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "#1976a5" },
  })
    .png()
    .toBuffer();
  const file = await exportPrintLabel(
    link,
    {
      ...defaultPrintDesign,
      logo: "data:image/png;base64," + logo.toString("base64"),
    },
    "svg",
  );
  expect(file.type).toBe("image/svg+xml");
  expect(file.bytes.toString()).toContain('width="4in" height="4.52in"');
  expect(file.bytes.toString()).toContain('xlink:href="data:image/png;base64,');
  expect(file.bytes.toString()).not.toContain(link);
});

it("rejects a corrupt uploaded logo", async () => {
  await expect(
    exportPrintLabel(
      link,
      { ...defaultPrintDesign, logo: "data:image/png;base64,iVBORw0KGgo=" },
      "svg",
    ),
  ).rejects.toThrow(/PNG/);
});

it("exports a 1200-pixel PNG with 300 DPI metadata", async () => {
  const file = await exportPrintLabel(link, defaultPrintDesign, "png");
  expect(await sharp(file.bytes).metadata()).toMatchObject({
    format: "png",
    width: 1200,
    height: 1356,
    density: 300,
  });
});

it("writes one PDF page with a physical four-inch width", async () => {
  const file = await exportPrintLabel(link, defaultPrintDesign, "pdf");
  expect(file.type).toBe("application/pdf");
  const box = file.bytes
    .toString("latin1")
    .match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
  expect(Number(box?.[1])).toBe(288);
  expect(Number(box?.[2])).toBeCloseTo(325.44, 3);
  expect(file.bytes.toString("latin1")).toMatch(/\/Count 1\b/);
});

it("rejects a URL that exceeds the QR encoder capacity", async () => {
  await expect(
    exportPrintLabel(link + "x".repeat(3000), defaultPrintDesign, "svg"),
  ).rejects.toThrow(/too long to fit/);
});
it("allows an empty caption only when the frame is hidden", () => {
  expect(
    printDesignSchema.safeParse({
      ...defaultPrintDesign,
      caption: "",
      frame: "none",
    }).success,
  ).toBe(true);
  expect(
    printDesignSchema.safeParse({ ...defaultPrintDesign, caption: "" }).success,
  ).toBe(false);
});
