import { randomUUID } from "node:crypto";
import { AppError } from "../../shared/errors/app-error.js";
import * as db from "./media.db.js";
import {
  destroyCloudinaryAsset,
  getCloudinaryAsset,
  getCloudinaryCredentials,
  buildAuthenticatedDeliveryUrl,
  signCloudinaryUpload,
  type CloudinaryResourceType
} from "./media.cloudinary.js";

const UPLOAD_INTENT_TTL_MS = 15 * 60 * 1000;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const IMAGE_FORMATS = new Set(["jpg", "jpeg", "png", "webp", "avif"]);
const VIDEO_FORMATS = new Set(["mp4", "mov", "webm"]);

function cloudinaryType(
  resourceType: "IMAGE" | "VIDEO"
): CloudinaryResourceType {
  return resourceType === "IMAGE" ? "image" : "video";
}

export async function createUploadIntent(input: {
  organizationId: string;
  ownerUserId: string;
  resourceType: "IMAGE" | "VIDEO";
  purpose: string;
}) {
  const credentials = getCloudinaryCredentials();
  const id = randomUUID();
  const timestamp = Math.floor(Date.now() / 1000);
  const expiresAt = new Date(Date.now() + UPLOAD_INTENT_TTL_MS);
  const publicId = `events/organizations/${input.organizationId}/${id}`;
  const uploadPreset =
    input.resourceType === "IMAGE"
      ? credentials.imageUploadPreset
      : credentials.videoUploadPreset;
  const params = {
    timestamp,
    public_id: publicId,
    overwrite: false,
    type: "authenticated",
    upload_preset: uploadPreset
  };
  const signature = signCloudinaryUpload(params);
  await db.createPendingMediaAsset({
    id,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    resourceType: input.resourceType,
    purpose: input.purpose,
    publicId,
    expiresAt
  });

  return {
    assetId: id,
    cloudName: credentials.cloudName,
    apiKey: credentials.apiKey,
    uploadPreset,
    type: "authenticated",
    timestamp,
    signature,
    publicId,
    resourceType: input.resourceType.toLowerCase(),
    uploadUrl: `https://api.cloudinary.com/v1_1/${credentials.cloudName}/${input.resourceType.toLowerCase()}/upload`,
    maxBytes:
      input.resourceType === "IMAGE" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES,
    expiresAt
  };
}

export async function completeUpload(input: {
  assetId: string;
  ownerUserId: string;
}) {
  const asset = await db.findOwnedMediaAsset(input.assetId, input.ownerUserId);
  if (!asset) {
    throw new AppError(
      "MEDIA_ASSET_NOT_FOUND",
      "Media asset was not found",
      404
    );
  }
  if (asset.status === "ACTIVE") return asset;
  if (asset.status !== "PENDING_UPLOAD") {
    throw new AppError(
      "MEDIA_UPLOAD_NOT_PENDING",
      "This upload is no longer pending",
      409
    );
  }
  if (asset.expiresAt.getTime() <= Date.now()) {
    await db.expirePendingMediaAsset(asset.id, input.ownerUserId);
    throw new AppError(
      "MEDIA_UPLOAD_INTENT_EXPIRED",
      "The upload intent has expired",
      410
    );
  }

  const resourceType = cloudinaryType(asset.resourceType);
  let remote: Awaited<ReturnType<typeof getCloudinaryAsset>>;
  try {
    remote = await getCloudinaryAsset(asset.publicId, resourceType);
  } catch {
    throw new AppError(
      "MEDIA_UPLOAD_NOT_FOUND",
      "The uploaded file could not be verified in Cloudinary",
      409
    );
  }

  const allowedFormats =
    asset.resourceType === "IMAGE" ? IMAGE_FORMATS : VIDEO_FORMATS;
  const maxBytes =
    asset.resourceType === "IMAGE" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  const format = String(remote.format ?? "").toLowerCase();
  const bytes = Number(remote.bytes ?? 0);
  const secureUrl = buildAuthenticatedDeliveryUrl(asset.publicId, resourceType);
  const cloudinaryAssetId = String(remote.asset_id ?? "");
  const valid =
    remote.public_id === asset.publicId &&
    remote.resource_type === resourceType &&
    remote.type === "authenticated" &&
    Boolean(secureUrl.startsWith("https://res.cloudinary.com/")) &&
    Boolean(cloudinaryAssetId) &&
    allowedFormats.has(format) &&
    Number.isSafeInteger(bytes) &&
    bytes > 0 &&
    bytes <= maxBytes;

  if (!valid) {
    await destroyCloudinaryAsset(asset.publicId, resourceType).catch(
      () => undefined
    );
    await db.rejectPendingMediaAsset(asset.id, input.ownerUserId);
    throw new AppError(
      "MEDIA_UPLOAD_REJECTED",
      "The uploaded file did not satisfy the media policy",
      422
    );
  }

  const completed = await db.activateMediaAsset({
    id: asset.id,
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
  if (!completed || completed.status !== "ACTIVE") {
    throw new AppError(
      "MEDIA_UPLOAD_FINALIZATION_FAILED",
      "Media upload could not be finalized",
      409
    );
  }
  return completed;
}
