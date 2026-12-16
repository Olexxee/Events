import type { VybeCategory } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import type { Express, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import * as db from "./media.db.js";
import {
  buildAuthenticatedDeliveryUrl,
  buildPrivateDownloadUrl,
  destroyCloudinaryAsset,
  getCloudinaryAsset,
  uploadCloudinaryBuffer,
  type CloudinaryResourceType
} from "./media.cloudinary.js";
import { scanBufferWithClamAv } from "./malware-scanner.js";
import { detectMediaFormat } from "./media.utils.js";

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_PRIVATE_EVIDENCE_BYTES = 10 * 1024 * 1024;
const IMAGE_FORMATS = new Set(["jpg", "jpeg", "png", "webp", "avif"]);
const VIDEO_FORMATS = new Set(["mp4", "mov", "webm"]);
const PRIVATE_EVIDENCE_FORMATS = new Set(["jpg", "png", "pdf"]);
const PROVIDER_PORTFOLIO_RIGHTS_ATTESTATION_VERSION =
  "vybe-provider-portfolio-rights-v1";

const PURPOSE_FOLDERS = {
  EVENT_COVER: "events/covers",
  EVENT_GALLERY: "events/gallery",
  ORGANIZATION_BRANDING: "organizations/branding",
  VYBE_OFFERING: "vybe/offerings"
} as const;

function cloudinaryType(
  resourceType: "IMAGE" | "VIDEO" | "DOCUMENT"
): CloudinaryResourceType {
  if (resourceType === "DOCUMENT") return "raw";
  return resourceType === "IMAGE" ? "image" : "video";
}

export async function uploadMedia(input: {
  organizationId: string;
  ownerUserId: string;
  resourceType: "IMAGE" | "VIDEO";
  purpose: keyof typeof PURPOSE_FOLDERS;
  file: Express.Multer.File;
}) {
  const detected = detectMediaFormat(input.file.buffer);
  if (!detected || detected.resourceType !== input.resourceType) {
    throw new AppError(
      "MEDIA_CONTENT_INVALID",
      "The file content does not match the selected media type",
      415
    );
  }

  const maxBytes =
    input.resourceType === "IMAGE" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  const allowedFormats =
    input.resourceType === "IMAGE" ? IMAGE_FORMATS : VIDEO_FORMATS;
  if (input.file.size > maxBytes || !allowedFormats.has(detected.format)) {
    throw new AppError(
      "MEDIA_POLICY_VIOLATION",
      "The file exceeds the media policy for this type",
      413
    );
  }

  const id = randomUUID();
  const resourceType = cloudinaryType(input.resourceType);
  const publicId = [
    "events",
    "organizations",
    input.organizationId,
    PURPOSE_FOLDERS[input.purpose],
    id
  ].join("/");
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await db.createPendingMediaAsset({
    id,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    resourceType: input.resourceType,
    purpose: input.purpose,
    publicId,
    expiresAt
  });

  try {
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
    const secureUrl = buildAuthenticatedDeliveryUrl(publicId, resourceType);
    const valid =
      remote.public_id === publicId &&
      remote.resource_type === resourceType &&
      remote.type === "authenticated" &&
      Boolean(cloudinaryAssetId) &&
      secureUrl.startsWith("https://res.cloudinary.com/") &&
      allowedFormats.has(format) &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= maxBytes &&
      format === detected.format;

    if (!valid) {
      throw new AppError(
        "MEDIA_UPLOAD_REJECTED",
        "Cloudinary verification did not satisfy the media policy",
        422
      );
    }

    const asset = await db.activateMediaAsset({
      id,
      ownerUserId: input.ownerUserId,
      cloudinaryAssetId,
      secureUrl,
      format,
      bytes,
      width: typeof remote.width === "number" ? remote.width : null,
      height: typeof remote.height === "number" ? remote.height : null,
      durationSeconds:
        typeof remote.duration === "number" ? remote.duration : null
    });
    if (!asset || asset.status !== "ACTIVE") {
      throw new AppError(
        "MEDIA_UPLOAD_FINALIZATION_FAILED",
        "Media metadata could not be finalized",
        409
      );
    }
    return asset;
  } catch (error) {
    await destroyCloudinaryAsset(publicId, resourceType).catch(() => undefined);
    await db
      .rejectPendingMediaAsset(id, input.ownerUserId)
      .catch(() => undefined);
    throw error;
  }
}

export async function uploadPrivateEvidence(input: {
  organizationId: string;
  ownerUserId: string;
  file: Express.Multer.File;
}) {
  const detected = detectMediaFormat(input.file.buffer);
  if (
    !detected ||
    !PRIVATE_EVIDENCE_FORMATS.has(detected.format) ||
    !["IMAGE", "DOCUMENT"].includes(detected.resourceType)
  ) {
    throw new AppError(
      "PRIVATE_EVIDENCE_FORMAT_INVALID",
      "Only PDF, JPEG and PNG evidence files are accepted",
      415
    );
  }
  if (input.file.size > MAX_PRIVATE_EVIDENCE_BYTES) {
    throw new AppError(
      "PRIVATE_EVIDENCE_TOO_LARGE",
      "Evidence files must not exceed 10 MiB",
      413
    );
  }

  const id = randomUUID();
  const resourceType = cloudinaryType(detected.resourceType);
  const publicId = [
    "events",
    "organizations",
    input.organizationId,
    "vybe/private-evidence",
    id
  ].join("/");
  await db.createPendingMediaAsset({
    id,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    resourceType: detected.resourceType,
    purpose: "VYBE_PROVIDER_EVIDENCE",
    accessScope: "PRIVATE_EVIDENCE",
    scanStatus: "PENDING",
    publicId,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000)
  });

  try {
    await scanBufferWithClamAv(input.file.buffer);
    const scanned = await db.markMediaAssetScannedClean(id, input.ownerUserId);
    if (scanned.count !== 1) {
      throw new AppError(
        "PRIVATE_EVIDENCE_SCAN_STATE_INVALID",
        "Evidence scan state could not be finalized",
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
      PRIVATE_EVIDENCE_FORMATS.has(format) &&
      format === detected.format &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= MAX_PRIVATE_EVIDENCE_BYTES;
    if (!valid) {
      throw new AppError(
        "PRIVATE_EVIDENCE_UPLOAD_REJECTED",
        "Private evidence storage verification failed",
        422
      );
    }

    const asset = await db.activateMediaAsset({
      id,
      ownerUserId: input.ownerUserId,
      cloudinaryAssetId,
      secureUrl: null,
      format,
      bytes,
      width: typeof remote.width === "number" ? remote.width : null,
      height: typeof remote.height === "number" ? remote.height : null,
      durationSeconds: null,
      scanStatus: "CLEAN"
    });
    if (!asset || asset.status !== "ACTIVE" || asset.secureUrl !== null) {
      throw new AppError(
        "PRIVATE_EVIDENCE_FINALIZATION_FAILED",
        "Private evidence metadata could not be finalized",
        409
      );
    }
    return asset;
  } catch (error) {
    await destroyCloudinaryAsset(publicId, resourceType).catch(() => undefined);
    if (error instanceof AppError && error.code === "MALWARE_DETECTED") {
      await db
        .markMediaAssetScanInfected(id, input.ownerUserId)
        .catch(() => undefined);
    } else {
      await db
        .rejectPendingMediaAsset(id, input.ownerUserId)
        .catch(() => undefined);
    }
    throw error;
  }
}

export async function streamPrivateMediaAsset(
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
      "PRIVATE_EVIDENCE_DOWNLOAD_FAILED",
      "The private evidence file is temporarily unavailable",
      502
    );
  }
  const upstream = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000)
  }).catch(() => null);
  if (!upstream?.ok || !upstream.body) {
    throw new AppError(
      "PRIVATE_EVIDENCE_DOWNLOAD_FAILED",
      "The private evidence file is temporarily unavailable",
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
    `attachment; filename="vybe-evidence-${asset.id}.${asset.format}"`
  );
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) response.setHeader("Content-Length", contentLength);
  await pipeline(
    Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>),
    response
  );
}


export async function uploadProviderPortfolioMedia(input: {
  providerEntityId: string;
  ownerUserId: string;
  category?: VybeCategory;
  caption?: string;
  altText?: string;
  rightsAttested: true;
  file: Express.Multer.File;
}) {
  if (input.rightsAttested !== true) {
    throw new AppError(
      "PROVIDER_PORTFOLIO_RIGHTS_ATTESTATION_REQUIRED",
      "You must confirm that you have permission to submit and authorize use of this image",
      400
    );
  }

  const detected = detectMediaFormat(input.file.buffer);
  if (
    !detected ||
    detected.resourceType !== "IMAGE" ||
    !IMAGE_FORMATS.has(detected.format)
  ) {
    throw new AppError(
      "PROVIDER_PORTFOLIO_IMAGE_INVALID",
      "Only supported image files can be added to a provider portfolio",
      415
    );
  }
  if (input.file.size > MAX_IMAGE_BYTES) {
    throw new AppError(
      "PROVIDER_PORTFOLIO_IMAGE_TOO_LARGE",
      "Provider portfolio images must not exceed 12 MiB",
      413
    );
  }

  const id = randomUUID();
  const resourceType: CloudinaryResourceType = "image";
  const publicId = [
    "events",
    "provider-entities",
    input.providerEntityId,
    "vybe",
    "portfolio",
    id
  ].join("/");

  await db.createPendingProviderPortfolioAsset({
    id,
    providerEntityId: input.providerEntityId,
    ownerUserId: input.ownerUserId,
    publicId,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000)
  });

  try {
    await scanBufferWithClamAv(input.file.buffer);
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
    const width = Number(remote.width ?? 0);
    const height = Number(remote.height ?? 0);
    const cloudinaryAssetId = String(remote.asset_id ?? "");
    const valid =
      remote.public_id === publicId &&
      remote.resource_type === resourceType &&
      remote.type === "authenticated" &&
      Boolean(cloudinaryAssetId) &&
      IMAGE_FORMATS.has(format) &&
      format === detected.format &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= MAX_IMAGE_BYTES &&
      Number.isSafeInteger(width) &&
      Number.isSafeInteger(height) &&
      width > 0 &&
      height > 0 &&
      width * height <= 40_000_000;

    if (!valid) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_IMAGE_REJECTED",
        "Stored image metadata did not satisfy the provider portfolio policy",
        422
      );
    }

    return await db.activateProviderPortfolioMediaAsset({
      id,
      providerEntityId: input.providerEntityId,
      ownerUserId: input.ownerUserId,
      cloudinaryAssetId,
      format,
      bytes,
      width,
      height,
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.caption !== undefined ? { caption: input.caption } : {}),
      ...(input.altText !== undefined ? { altText: input.altText } : {}),
      rightsAttestationVersion:
        PROVIDER_PORTFOLIO_RIGHTS_ATTESTATION_VERSION
    });
  } catch (error) {
    await destroyCloudinaryAsset(publicId, resourceType).catch(() => undefined);
    await db
      .rejectPendingMediaAsset(id, input.ownerUserId)
      .catch(() => undefined);
    throw error;
  }
}


export async function streamProviderPortfolioMedia(
  asset: {
    id: string;
    publicId: string;
    resourceType: "IMAGE";
    format: string;
    bytes: number | null;
  },
  response: Response
) {
  const allowedContentTypes: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    avif: "image/avif"
  };
  const contentType = allowedContentTypes[asset.format];
  if (!contentType) {
    throw new AppError(
      "PROVIDER_PORTFOLIO_MEDIA_UNAVAILABLE",
      "The provider portfolio image is unavailable",
      404
    );
  }

  let url: string;
  try {
    url = buildAuthenticatedDeliveryUrl(asset.publicId, "image");
  } catch {
    throw new AppError(
      "PROVIDER_PORTFOLIO_MEDIA_DELIVERY_FAILED",
      "The provider portfolio image is temporarily unavailable",
      502
    );
  }
  const upstream = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000)
  }).catch(() => null);
  if (!upstream?.ok || !upstream.body) {
    throw new AppError(
      "PROVIDER_PORTFOLIO_MEDIA_DELIVERY_FAILED",
      "The provider portfolio image is temporarily unavailable",
      502
    );
  }

  response.status(200);
  response.setHeader("Content-Type", contentType);
  response.setHeader(
    "Content-Disposition",
    `inline; filename="vybe-provider-${asset.id}.${asset.format}"`
  );
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) response.setHeader("Content-Length", contentLength);
  await pipeline(
    Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>),
    response
  );
}
