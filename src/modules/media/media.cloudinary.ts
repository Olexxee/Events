import { v2 as cloudinary } from "cloudinary";
import type { UploadApiOptions, UploadApiResponse } from "cloudinary";
import { AppError } from "../../shared/errors/app-error.js";

export type CloudinaryResourceType = "image" | "video" | "raw";

export function configureCloudinary() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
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
}

export function uploadCloudinaryBuffer(
  buffer: Buffer,
  options: UploadApiOptions & { resource_type: CloudinaryResourceType }
): Promise<UploadApiResponse> {
  configureCloudinary();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      options,
      (error, result) => {
        if (error) return reject(error);
        if (!result) {
          return reject(
            new Error("Cloudinary returned an empty upload result")
          );
        }
        return resolve(result);
      }
    );
    stream.end(buffer);
  });
}

export function getCloudinaryAsset(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  configureCloudinary();
  return cloudinary.api.resource(publicId, {
    resource_type: resourceType,
    type: "authenticated"
  });
}

export function destroyCloudinaryAsset(
  publicId: string,
  resourceType: CloudinaryResourceType
) {
  configureCloudinary();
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
  configureCloudinary();
  return cloudinary.url(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    secure: true,
    sign_url: true,
    transformation: [{ quality: "auto", fetch_format: "auto" }]
  });
}


export function buildPrivateDownloadUrl(
  publicId: string,
  format: string,
  resourceType: CloudinaryResourceType,
  expiresAt: number
) {
  configureCloudinary();
  return cloudinary.utils.private_download_url(publicId, format, {
    resource_type: resourceType,
    type: "authenticated",
    attachment: true,
    expires_at: expiresAt
  });
}
