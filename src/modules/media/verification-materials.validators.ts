import { z } from "zod";

const uuid = z.string().uuid();

export const verificationMaterialsUploadSchema = z
  .object({
    providerProfileId: uuid
  })
  .strict();

export const verificationMaterialsDownloadParamsSchema = z
  .object({
    id: uuid
  })
  .strict();
