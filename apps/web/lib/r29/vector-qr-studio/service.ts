import { createHash } from "node:crypto";

export interface QrScanabilityResult {
  scannable: boolean;
  contrastRatio: number;
  minRatio: number;
}

export interface VectorQrSvgParams {
  destinationUrl: string;
  fgHex: string;
  bgHex: string;
  moduleCount?: number;
}

export interface VectorQrSvgResult {
  svg: string;
  sha256: string;
  watermarkFree: true;
}

export type PrintPaperSize = "A4" | "Letter";

export interface PrintSheetManifestParams {
  paperSize: PrintPaperSize;
  dpi: number;
  columns: number;
  rows: number;
  qrCount: number;
}

export interface PrintSheetManifest {
  paperSize: PrintPaperSize;
  dpi: number;
  totalPages: number;
  cellsPerPage: number;
  printReady: boolean;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normalizeHexColor(hex: string): string {
  const trimmed = hex.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const raw = match[1].toUpperCase();
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`;
  }
  return `#${raw}`;
}

function parseHexToRgb(hex: string): RgbColor {
  const normalized = normalizeHexColor(hex);
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

function srgbChannelToLinear(channelByte: number): number {
  const c = channelByte / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function computeRelativeLuminance(hex: string): number {
  const { r, g, b } = parseHexToRgb(hex);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

/**
 * Computes the W3C WCAG 2.1 contrast ratio between two sRGB hex colors,
 * using full sRGB linearization and relative luminance rounded to 2 decimals.
 */
export function computeWcagContrastRatio(fgHex: string, bgHex: string): number {
  const lumFg = computeRelativeLuminance(fgHex);
  const lumBg = computeRelativeLuminance(bgHex);
  const l1 = Math.max(lumFg, lumBg);
  const l2 = Math.min(lumFg, lumBg);
  const ratio = (l1 + 0.05) / (l2 + 0.05);
  return Math.round(ratio * 100) / 100;
}

/**
 * Evaluates whether a foreground/background color pair meets the minimum
 * contrast ratio required for reliable QR code scanning (default: 4.5:1).
 */
export function validateQrScanability(
  fgHex: string,
  bgHex: string,
  minRatio = 4.5,
): QrScanabilityResult {
  const contrastRatio = computeWcagContrastRatio(fgHex, bgHex);
  return {
    scannable: contrastRatio >= minRatio,
    contrastRatio,
    minRatio,
  };
}

function isInFinderPattern(
  row: number,
  col: number,
  originRow: number,
  originCol: number,
): boolean | null {
  const dr = row - originRow;
  const dc = col - originCol;
  if (dr < 0 || dr >= 7 || dc < 0 || dc >= 7) {
    return null;
  }
  const onOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
  const onInnerSquare = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
  return onOuterBorder || onInnerSquare;
}

function isInFinderQuietSeparator(
  row: number,
  col: number,
  moduleCount: number,
): boolean {
  const topLeft = row <= 7 && col <= 7;
  const topRight = row <= 7 && col >= moduleCount - 8;
  const bottomLeft = row >= moduleCount - 8 && col <= 7;
  return topLeft || topRight || bottomLeft;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Generates a deterministic, watermark-free vector QR-style SVG seeded via SHA-256
 * with the three standard 7x7 finder patterns (top-left, top-right, bottom-left).
 */
export function generateVectorQrSvg(
  params: VectorQrSvgParams,
): VectorQrSvgResult {
  const moduleCount = params.moduleCount ?? 21;
  if (!Number.isInteger(moduleCount) || moduleCount < 21 || moduleCount > 177) {
    throw new Error("moduleCount must be an integer between 21 and 177.");
  }

  const fgHex = normalizeHexColor(params.fgHex);
  const bgHex = normalizeHexColor(params.bgHex);
  const destinationUrl = params.destinationUrl.trim();
  if (!destinationUrl) {
    throw new Error("destinationUrl is required.");
  }

  const quietZone = 4;
  const totalUnits = moduleCount + quietZone * 2;
  const digest = createHash("sha256").update(destinationUrl).digest();

  const rects: string[] = [];
  for (let row = 0; row < moduleCount; row += 1) {
    for (let col = 0; col < moduleCount; col += 1) {
      const finder =
        isInFinderPattern(row, col, 0, 0) ??
        isInFinderPattern(row, col, 0, moduleCount - 7) ??
        isInFinderPattern(row, col, moduleCount - 7, 0);

      let dark = false;
      if (finder !== null) {
        dark = finder;
      } else if (isInFinderQuietSeparator(row, col, moduleCount)) {
        dark = false;
      } else if (row === 6 || col === 6) {
        dark = (row + col) % 2 === 0;
      } else {
        const cellIndex = row * moduleCount + col;
        const blockHash =
          cellIndex < digest.length * 8
            ? digest
            : createHash("sha256")
                .update(digest)
                .update(`:${Math.floor(cellIndex / 256)}`)
                .digest();
        const bitOffset = cellIndex % 256;
        const byte = blockHash[Math.floor(bitOffset / 8)] ?? 0;
        const bit = (byte >> (7 - (bitOffset % 8))) & 1;
        dark = bit === 1;
      }

      if (dark) {
        rects.push(
          `<rect x="${col + quietZone}" y="${row + quietZone}" width="1" height="1" fill="${fgHex}"/>`,
        );
      }
    }
  }

  const safeTitle = escapeXmlAttr(destinationUrl);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalUnits} ${totalUnits}" width="${totalUnits * 10}" height="${totalUnits * 10}" role="img" aria-label="${safeTitle}" data-watermark="none">`,
    `<rect x="0" y="0" width="${totalUnits}" height="${totalUnits}" fill="${bgHex}"/>`,
    ...rects,
    `</svg>`,
  ].join("");

  const sha256 = createHash("sha256").update(svg).digest("hex");
  return {
    svg,
    sha256,
    watermarkFree: true,
  };
}

/**
 * Builds a print sheet pagination manifest for A4 or Letter stock.
 * Marks printReady true when DPI >= 300 and grid dimensions yield at least one page.
 */
export function buildPrintSheetManifest(
  params: PrintSheetManifestParams,
): PrintSheetManifest {
  const { paperSize, dpi, columns, rows, qrCount } = params;
  if (paperSize !== "A4" && paperSize !== "Letter") {
    throw new Error(`Unsupported paperSize: ${String(paperSize)}`);
  }
  const safeColumns = Number.isInteger(columns) && columns > 0 ? columns : 0;
  const safeRows = Number.isInteger(rows) && rows > 0 ? rows : 0;
  const safeDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 0;
  const safeQrCount = Number.isInteger(qrCount) && qrCount > 0 ? qrCount : 0;

  const cellsPerPage = safeColumns * safeRows;
  const totalPages =
    cellsPerPage > 0 && safeQrCount > 0
      ? Math.ceil(safeQrCount / cellsPerPage)
      : 0;

  return {
    paperSize,
    dpi: safeDpi,
    totalPages,
    cellsPerPage,
    printReady: safeDpi >= 300 && cellsPerPage > 0 && totalPages > 0,
  };
}

export function computeRequestHash(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(payload ?? null))
    .digest("hex");
}
