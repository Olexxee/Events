import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import * as db from "./media.db.js";
import {
  buildAuthenticatedDeliveryUrl,
  destroyCloudinaryAsset,
  getCloudinaryAsset,
  uploadCloudinaryBuffer,
  type CloudinaryResourceType
} from "./media.cloudinary.js";
import { detectMediaFormat } from "./media.utils.js";

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const IMAGE_FORMATS = new Set(["jpg", "jpeg", "png", "webp", "avif"]);
const VIDEO_FORMATS = new Set(["mp4", "mov", "webm"]);

const PURPOSE_FOLDERS = {
  EVENT_COVER: "events/covers",
  EVENT_GALLERY: "events/gallery",
  ORGANIZATION_BRANDING: "organizations/branding",
  VYBE_OFFERING: "vybe/offerings"
} as const;

function cloudinaryType(
  resourceType: "IMAGE" | "VIDEO"
): CloudinaryResourceType {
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

  // This database operation checks organization OWNER/ADMIN authority before any Cloudinary write.
  await db.createPendingMediaAsset({
    id,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    resourceType: input.resourceType,
    purpose: input.purpose,
    publicId,
    expiresAt
  });

  let uploaded = false;
  try {
    await uploadCloudinaryBuffer(input.file.buffer, {
      resource_type: resourceType,
      type: "authenticated",
      public_id: publicId,
      overwrite: false,
      unique_filename: false,
      use_filename: false,
      filename_override: input.file.originalname
    });
    uploaded = true;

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
    if (uploaded) {
      await destroyCloudinaryAsset(publicId, resourceType).catch(
        () => undefined
      );
    }
    await db.rejectPendingMediaAsset(id, input.ownerUserId).catch(
      () => undefined
    );
    throw error;
  }
}
