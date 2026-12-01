import { v2 as cloudinary } from "cloudinary";
import { AppError } from "../../shared/errors/app-error.js";

export type CloudinaryResourceType = "image" | "video";

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  imageUploadPreset: string;
  videoUploadPreset: string;
}

export function getCloudinaryCredentials(): CloudinaryCredentials {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  const imageUploadPreset = process.env.CLOUDINARY_IMAGE_UPLOAD_PRESET;
  const videoUploadPreset = process.env.CLOUDINARY_VIDEO_UPLOAD_PRESET;

  if (
    !cloudName ||
    !apiKey ||
    !apiSecret ||
    !imageUploadPreset ||
    !videoUploadPreset
  ) {
    throw new AppError(
      "MEDIA_PROVIDER_NOT_CONFIGURED",
      "Cloudinary media storage is not configured",
      503
    );
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true
  });

  return {
    cloudName,
    apiKey,
    apiSecret,
    imageUploadPreset,
    videoUploadPreset
  };
}

export function signCloudinaryUpload(
  params: Record<string, string | number | boolean>
) {
  const credentials = getCloudinaryCredentials();
  return cloudinary.utils.api_sign_request(params, credentials.apiSecret);
}

export function getCloudinaryAsset(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  getCloudinaryCredentials();
  return cloudinary.api.resource(publicId, {
    resource_type: resourceType,
    type: "authenticated"
  });
}

export function destroyCloudinaryAsset(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  getCloudinaryCredentials();
  return cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    invalidate: true
  });
}

export function buildAuthenticatedDeliveryUrl(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  getCloudinaryCredentials();
  return cloudinary.url(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    secure: true,
    sign_url: true,
    transformation: [{ quality: "auto", fetch_format: "auto" }]
  });
}
