import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import type { Express, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import {
  buildPrivateDownloadUrl,
  destroyCloudinaryAsset,
  getCloudinaryAsset,
  uploadCloudinaryBuffer
} from "./media.cloudinary.js";
import { scanBufferWithClamAv } from "./malware-scanner.js";
import { detectMediaFormat } from "./media.utils.js";
import * as db from "./verification-materials.db.js";

const MAX_VERIFICATION_MATERIAL_BYTES = 10 * 1024 * 1024;
const VERIFICATION_MATERIAL_FORMATS = new Set(["jpg", "png", "pdf"]);

function cloudinaryType(resourceType: "IMAGE" | "DOCUMENT") {
  return resourceType === "DOCUMENT" ? "raw" : "image";
}

export async function uploadVerificationMaterials(input: {
  providerProfileId: string;
  ownerUserId: string;
  purpose?: "VYBE_PROVIDER_EVIDENCE" | "VYBE_INVENTORY_EVIDENCE";
  file: Express.Multer.File;
}) {
  const purpose = input.purpose ?? "VYBE_PROVIDER_EVIDENCE";
  const detected = detectMediaFormat(input.file.buffer);
  if (
    !detected ||
    !VERIFICATION_MATERIAL_FORMATS.has(detected.format) ||
    (detected.resourceType !== "IMAGE" && detected.resourceType !== "DOCUMENT")
  ) {
    throw new AppError(
      "VERIFICATION_MATERIAL_FORMAT_INVALID",
      "Only PDF, JPEG and PNG files are accepted",
      415
    );
  }
  if (
    input.file.size > MAX_VERIFICATION_MATERIAL_BYTES ||
    input.file.buffer.length > MAX_VERIFICATION_MATERIAL_BYTES
  ) {
    throw new AppError(
      "VERIFICATION_MATERIAL_TOO_LARGE",
      "Verification Materials files must not exceed 10 MiB",
      413
    );
  }

  const id = randomUUID();
  const resourceType = cloudinaryType(detected.resourceType);
  const publicId = [
    "events",
    "provider-profiles",
    input.providerProfileId,
    purpose === "VYBE_INVENTORY_EVIDENCE"
      ? "inventory-evidence"
      : "verification-materials",
    id
  ].join("/");

  await db.createPendingVerificationMaterialAsset({
    id,
    providerProfileId: input.providerProfileId,
    ownerUserId: input.ownerUserId,
    resourceType: detected.resourceType,
    purpose,
    publicId,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000)
  });

  try {
    await scanBufferWithClamAv(input.file.buffer);
    const scanned = await db.markVerificationMaterialScannedClean(
      id,
      input.ownerUserId,
      purpose
    );
    if (scanned.count !== 1) {
      throw new AppError(
        "VERIFICATION_MATERIAL_SCAN_STATE_INVALID",
        "The file could not be cleared for storage",
        409
      );
    }

    await uploadCloudinaryBuffer(input.file.buffer, {
      resource_type: resourceType,
      type: "authenticated",
      public_id: publicId,
      overwrite: false,
      unique_filename: false,
      use_filename: false
    });

    const remote = await getCloudinaryAsset(publicId, resourceType);
    const format = String(remote.format ?? "").toLowerCase();
    const bytes = Number(remote.bytes ?? 0);
    const cloudinaryAssetId = String(remote.asset_id ?? "");
    const valid =
      remote.public_id === publicId &&
      remote.resource_type === resourceType &&
      remote.type === "authenticated" &&
      Boolean(cloudinaryAssetId) &&
      VERIFICATION_MATERIAL_FORMATS.has(format) &&
      format === detected.format &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= MAX_VERIFICATION_MATERIAL_BYTES;
    if (!valid) {
      throw new AppError(
        "VERIFICATION_MATERIAL_UPLOAD_REJECTED",
        "Stored file metadata failed the Verification Materials policy",
        422
      );
    }

    const asset = await db.activateVerificationMaterialAsset({
      id,
      ownerUserId: input.ownerUserId,
      cloudinaryAssetId,
      format,
      bytes,
      width: typeof remote.width === "number" ? remote.width : null,
      height: typeof remote.height === "number" ? remote.height : null,
      purpose
    });
    if (
      !asset ||
      asset.status !== "ACTIVE" ||
      asset.secureUrl !== null ||
      asset.scanStatus !== "CLEAN"
    ) {
      throw new AppError(
        "VERIFICATION_MATERIAL_FINALIZATION_FAILED",
        "Verification Materials could not be finalized",
        409
      );
    }
    return asset;
  } catch (error) {
    await destroyCloudinaryAsset(publicId, resourceType).catch(() => undefined);
    if (error instanceof AppError && error.code === "MALWARE_DETECTED") {
      await db
        .markVerificationMaterialScanInfected(id, input.ownerUserId, purpose)
        .catch(() => undefined);
    } else {
      await db
        .rejectPendingVerificationMaterial(id, input.ownerUserId, purpose)
        .catch(() => undefined);
    }
    throw error;
  }
}

export async function streamVerificationMaterial(
  asset: {
    id: string;
    publicId: string;
    resourceType: "IMAGE" | "DOCUMENT";
    format: string;
    bytes: number | null;
  },
  response: Response
) {
  const resourceType = cloudinaryType(asset.resourceType);
  let url: string;
  try {
    url = buildPrivateDownloadUrl(
      asset.publicId,
      asset.format,
      resourceType,
      Math.floor(Date.now() / 1000) + 60
    );
  } catch {
    throw new AppError(
      "VERIFICATION_MATERIAL_DOWNLOAD_FAILED",
      "The file is temporarily unavailable",
      502
    );
  }

  const upstream = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000)
  }).catch(() => null);
  if (!upstream?.ok || !upstream.body) {
    throw new AppError(
      "VERIFICATION_MATERIAL_DOWNLOAD_FAILED",
      "The file is temporarily unavailable",
      502
    );
  }

  const upstreamLength = upstream.headers.get("content-length");
  if (
    asset.bytes !== null &&
    upstreamLength !== null &&
    Number(upstreamLength) !== asset.bytes
  ) {
    await upstream.body.cancel().catch(() => undefined);
    throw new AppError(
      "VERIFICATION_MATERIAL_DOWNLOAD_FAILED",
      "The stored file could not be verified",
      502
    );
  }

  const contentType =
    asset.format === "pdf"
      ? "application/pdf"
      : asset.format === "png"
        ? "image/png"
        : "image/jpeg";
  response.status(200);
  response.setHeader("Content-Type", contentType);
  response.setHeader(
    "Content-Disposition",
    `attachment; filename="verification-material-${asset.id}.${asset.format}"`
  );
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  if (asset.bytes !== null) {
    response.setHeader("Content-Length", String(asset.bytes));
  }
  await pipeline(
    Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>),
    response
  );
}
