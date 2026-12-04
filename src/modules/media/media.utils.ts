export type DetectedMedia = {
  resourceType: "IMAGE" | "VIDEO" | "DOCUMENT";
  format: "jpg" | "png" | "webp" | "avif" | "mp4" | "mov" | "webm" | "pdf";
};

export function detectMediaFormat(buffer: Buffer): DetectedMedia | null {
  if (buffer.length >= 5 && buffer.toString("ascii", 0, 5) === "%PDF-") {
    return { resourceType: "DOCUMENT", format: "pdf" };
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return { resourceType: "IMAGE", format: "jpg" };
  }
  if (
    buffer.length >= 8 &&
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { resourceType: "IMAGE", format: "png" };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { resourceType: "IMAGE", format: "webp" };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 4, 8) === "ftyp" &&
    /^(avif|avis)$/.test(buffer.toString("ascii", 8, 12))
  ) {
    return { resourceType: "IMAGE", format: "avif" };
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    return {
      resourceType: "VIDEO",
      format: buffer.toString("ascii", 8, 12) === "qt  " ? "mov" : "mp4"
    };
  }
  if (
    buffer.length >= 4 &&
    buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
  ) {
    return { resourceType: "VIDEO", format: "webm" };
  }
  return null;
}
