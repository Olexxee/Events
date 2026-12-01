import { v2 as cloudinary } from "cloudinary";
import { AppError } from "../../shared/errors/app-error.js";

export type CloudinaryResourceType = "image" | "video";

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadPreset: string;
}

export function getCloudinaryCredentials(): CloudinaryCredentials {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET;

  if (!cloudName || !apiKey || !apiSecret || !uploadPreset) {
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

  return { cloudName, apiKey, apiSecret, uploadPreset };
}

export function signCloudinaryUpload(params: Record<string, string | number | boolean>) {
  const credentials = getCloudinaryCredentials();
  return {
    credentials,
    signature: cloudinary.utils.api_sign_request(params, credentials.apiSecret)
  };
}

export async function getCloudinaryAsset(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  getCloudinaryCredentials();
  return cloudinary.api.resource(publicId, {
    resource_type: resourceType,
    type: "upload"
  });
}

export async function destroyCloudinaryAsset(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  getCloudinaryCredentials();
  return cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: "upload",
    invalidate: true
  });
}
