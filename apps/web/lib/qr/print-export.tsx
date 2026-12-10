import { DubApiError } from "@/lib/api/errors";
import sharp from "sharp";
import {
  PRINT_DPI,
  PRINT_WIDTH,
  PrintDesign,
  PrintFormat,
  renderPrintLabel,
} from "./print-design";

export async function exportPrintLabel(
  shortLink: string,
  design: PrintDesign,
  format: PrintFormat,
) {
  if (design.logo) {
    // Normalize the uploaded raster before embedding it in a standalone file.
    try {
      const image = sharp(Buffer.from(design.logo.split(",")[1], "base64"), {
        limitInputPixels: 4000000,
      });
      if ((await image.metadata()).format !== "png")
        throw new Error("Invalid format");
      const png = await image
        .resize(192, 192, { fit: "inside", withoutEnlargement: true })
        .png()
        .toBuffer();
      design = {
        ...design,
        logo: "data:image/png;base64," + png.toString("base64"),
      };
    } catch {
      throw new DubApiError({
        code: "bad_request",
        message: "The logo must be a readable PNG under four megapixels.",
      });
    }
  }

  let label: ReturnType<typeof renderPrintLabel>;
  try {
    label = renderPrintLabel(shortLink, design);
  } catch (error) {
    if (error instanceof RangeError && error.message === "Data too long")
      throw new DubApiError({
        code: "unprocessable_entity",
        message: "This short link is too long to fit in a print QR code.",
      });
    throw error;
  }
  const { svg, height } = label;
  if (format === "svg")
    return { bytes: Buffer.from(svg), type: "image/svg+xml" };
  const png = await sharp(Buffer.from(svg), { density: PRINT_DPI })
    .resize(PRINT_WIDTH, height, { fit: "fill" })
    .withMetadata({ density: PRINT_DPI })
    .png()
    .toBuffer();
  if (format === "png") return { bytes: png, type: "image/png" };
  const { Document, Image, Page, renderToBuffer } = await import(
    "@react-pdf/renderer"
  );
  const widthPt = (PRINT_WIDTH * 72) / PRINT_DPI;
  const heightPt = (height * 72) / PRINT_DPI;
  const bytes = await renderToBuffer(
    <Document>
      <Page size={[widthPt, heightPt]} wrap={false}>
        <Image src={png} style={{ width: widthPt, height: heightPt }} />
      </Page>
    </Document>,
  );
  return { bytes, type: "application/pdf" };
}
