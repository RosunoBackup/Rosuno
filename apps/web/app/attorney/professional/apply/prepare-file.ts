"use client";

// Gets a chosen file ready to upload (DEV-001, the application redesign).
//
// The platform stores a PDF, PNG or JPEG of at most 1,000,000 bytes. An
// ordinary phone photograph is several megabytes, so a photo is resized and
// re-encoded here, on the device, until it fits: the longest side stays at
// 2,400 pixels or less first (plenty for a document to stay readable), then
// the quality and size step down together. A PNG or JPEG that already fits
// is sent untouched. A PDF cannot be shrunk here: one over the ceiling is
// refused with what to do instead. Nothing leaves the device before the
// applicant has chosen the file, and the server inspects the bytes again.

export const UPLOAD_CEILING = 1_000_000;
// A little under the ceiling, so headers and rounding never tip it over.
const TARGET = 960_000;

export type Prepared =
  | {
      readonly ok: true;
      readonly file: File;
      readonly mimeType: "image/jpeg" | "image/png" | "application/pdf";
      readonly bitmap: ImageBitmap | null;
      readonly shrunk: boolean;
    }
  | { readonly ok: false; readonly message: string };

const STEPS: readonly { readonly edge: number; readonly quality: number }[] = [
  { edge: 2400, quality: 0.86 },
  { edge: 2000, quality: 0.8 },
  { edge: 1700, quality: 0.74 },
  { edge: 1400, quality: 0.68 },
  { edge: 1100, quality: 0.6 },
];

function encode(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality),
  );
}

const sniff = async (file: File): Promise<string> => {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (
    head[0] === 0x25 &&
    head[1] === 0x50 &&
    head[2] === 0x44 &&
    head[3] === 0x46
  ) {
    return "application/pdf";
  }
  if (
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47
  ) {
    return "image/png";
  }
  if (head[0] === 0xff && head[1] === 0xd8) {
    return "image/jpeg";
  }
  return "other";
};

export async function prepareFile(file: File): Promise<Prepared> {
  if (file.size === 0) {
    return { ok: false, message: "That file is empty. Choose another." };
  }
  const kind = await sniff(file);
  if (kind === "application/pdf") {
    return file.size <= UPLOAD_CEILING
      ? {
          ok: true,
          file,
          mimeType: "application/pdf",
          bitmap: null,
          shrunk: false,
        }
      : {
          ok: false,
          message:
            "That PDF is over 1 MB. Take a photo of the document instead, or save a smaller PDF.",
        };
  }
  // An image: decode it (this also reads photos other formats can be saved
  // as, such as WebP or HEIC where the browser can open them).
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return {
      ok: false,
      message:
        kind === "other"
          ? "Choose a photo, a PNG or JPEG image, or a PDF."
          : "That image couldn't be opened. Try another photo.",
    };
  }
  if ((kind === "image/jpeg" || kind === "image/png") && file.size <= TARGET) {
    return {
      ok: true,
      file,
      mimeType: kind,
      bitmap,
      shrunk: false,
    };
  }
  for (const step of STEPS) {
    const scale = Math.min(
      1,
      step.edge / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (context === null) {
      break;
    }
    // A white ground, so a transparent PNG doesn't turn black as a JPEG.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await encode(canvas, step.quality);
    if (blob !== null && blob.size <= TARGET) {
      return {
        ok: true,
        file: new File([blob], "document.jpg", { type: "image/jpeg" }),
        mimeType: "image/jpeg",
        bitmap,
        shrunk: true,
      };
    }
  }
  bitmap.close();
  return {
    ok: false,
    message: "That photo is too large to shrink here. Try another photo.",
  };
}

// Draws a bitmap into a small preview canvas (a canvas draws from memory, so
// the page needs no permission to load images from anywhere).
export function drawPreview(
  canvas: HTMLCanvasElement,
  bitmap: ImageBitmap,
  maxEdge = 560,
): void {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
}

export function sizeText(bytes: number | null): string {
  if (bytes === null) {
    return "";
  }
  return bytes >= 1_000_000
    ? `${(bytes / 1_000_000).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}
