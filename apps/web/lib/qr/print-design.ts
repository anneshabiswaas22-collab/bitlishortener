import * as z from "zod/v4";
import qrcodegen from "./codegen";
import {
  excavateModules,
  finderBorderPath,
  generateExtraRoundedDotPath,
  generateRoundedDotPath,
  generateSquareDotPath,
} from "./utils";

const ink = z
  .string()
  .regex(/^#[\da-f]{6}$/i, "Use a six-digit hex color.")
  .refine((hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5;
  }, "Choose a darker color for reliable scanning on white.");

export const printDesignSchema = z
  .object({
    ink,
    gradient: ink.optional(),
    frame: z.enum(["none", "top", "bottom"]),
    caption: z
      .string()
      .trim()
      .max(32)
      .regex(/^[^\u0000-\u001f\u007f]*$/, "Use a single-line caption."),
    corners: z.enum(["square", "rounded-square", "circle"]),
    dots: z.enum(["square", "rounded", "extra-rounded"]),
    center: z.enum(["square", "circle"]),
    logo: z
      .string()
      .max(160000)
      .regex(
        /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/,
        "Use a PNG logo.",
      )
      .optional(),
  })
  .refine((design) => design.frame === "none" || design.caption.length > 0, {
    message: "Enter text for the CTA frame.",
    path: ["caption"],
  });

export type PrintDesign = z.infer<typeof printDesignSchema>;
export const defaultPrintDesign: PrintDesign = {
  ink: "#18243a",
  frame: "bottom",
  caption: "Scan me",
  corners: "square",
  dots: "square",
  center: "square",
};
export const printFormatSchema = z.enum(["svg", "png", "pdf"]);
export type PrintFormat = z.infer<typeof printFormatSchema>;
export const PRINT_WIDTH = 1200;
export const PRINT_DPI = 300;

const dotPaths = {
  square: generateSquareDotPath,
  rounded: generateRoundedDotPath,
  "extra-rounded": generateExtraRoundedDotPath,
};

export function renderPrintLabel(shortLink: string, design: PrintDesign) {
  const url = new URL(shortLink);
  url.searchParams.set("qr", "1");
  let cells = qrcodegen.QrCode.encodeText(
    url.href,
    qrcodegen.QrCode.Ecc.HIGH,
  ).getModules();
  const n = cells.length;
  const margin = 4;
  const size = n + 2 * margin;
  const band = design.frame === "none" ? 0 : 156;
  const height = PRINT_WIDTH + band;
  let logo = "";
  if (design.logo) {
    const width = 2 * Math.floor(n * 0.08) + 1;
    const x = (n - width) / 2;
    cells = excavateModules(cells, { x, y: x, w: width, h: width });
    logo = `<image x="${x + margin + 0.5}" y="${x + margin + 0.5}" width="${width - 1}" height="${width - 1}" xlink:href="${design.logo}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  const markers = [
    [margin, margin],
    [margin + n - 7, margin],
    [margin, margin + n - 7],
  ]
    .map(([x, y]) => {
      const center =
        design.center === "circle"
          ? `<circle cx="${x + 3.5}" cy="${y + 3.5}" r="1.5"/>`
          : `<rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
      return `<path d="${finderBorderPath(x, y, design.corners)}" fill-rule="evenodd"/>${center}`;
    })
    .join("");
  const gradient = design.gradient
    ? `<defs><linearGradient id="ink" x2="1" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="${design.ink}"/><stop offset="1" stop-color="${design.gradient}"/></linearGradient></defs>`
    : "";
  const y = design.frame === "top" ? band : 0;
  const bandY = design.frame === "top" ? 0 : PRINT_WIDTH;
  const caption = design.caption
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const fontSize = Math.min(
    80,
    Math.floor(1050 / Array.from(design.caption).length),
  );
  const frame = band
    ? `<rect y="${bandY}" width="${PRINT_WIDTH}" height="${band}" fill="${design.ink}"/><text x="600" y="${bandY + band / 2 + fontSize * 0.34}" text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" font-weight="bold" fill="white">${caption}</text>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${PRINT_WIDTH / PRINT_DPI}in" height="${height / PRINT_DPI}in" viewBox="0 0 ${PRINT_WIDTH} ${height}"><rect width="100%" height="100%" fill="white"/>${frame}<svg y="${y}" width="${PRINT_WIDTH}" height="${PRINT_WIDTH}" viewBox="0 0 ${size} ${size}">${gradient}<path d="${dotPaths[design.dots](cells, margin)}" fill="${design.gradient ? "url(#ink)" : design.ink}"/><g fill="${design.ink}">${markers}</g>${logo}</svg></svg>`;
  return { svg, height };
}
