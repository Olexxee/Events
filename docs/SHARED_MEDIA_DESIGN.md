# Shared Media — Cloudinary Foundation

**Status:** Phase 1 implementation in progress  
**Provider:** Cloudinary Node.js SDK `cloudinary@^2.11.0`  
**Scope:** Platform-wide image/video asset upload and metadata lifecycle

## Decision

Events uses Cloudinary as its managed media storage, transformation and delivery provider. The backend uses Cloudinary's official Node.js SDK. Domain modules must not call Cloudinary directly; they consume the shared Media module.

The Cloudinary API secret is server-only. Browser uploads use short-lived, server-signed upload parameters and go directly to Cloudinary. Unsigned uploads are not used.

## Ownership boundaries

- **Media module:** upload authorization, signed upload intents, Cloudinary verification, asset metadata, lifecycle state, delivery metadata and future processing.
- **Events/Vybe/Ticketing/Organizations:** authorize whether an asset may be attached to a particular domain record and own the attachment role/order.
- **Cloudinary:** binary storage, image/video transformation and delivery.
- **PostgreSQL:** authoritative ownership, purpose, status, Cloudinary asset ID, dimensions, format, size and timestamps. Binary files are never stored in PostgreSQL.

A generic upload permission does not grant permission to attach media to arbitrary records. Domain-specific attachment adapters are a separate implementation slice.

## Phase 1 API

### Create signed upload intent

`POST /api/v1/media/upload-intents`

Authenticated. Requires an active organization OWNER or ADMIN.

Request:

```json
{
  "organizationId": "uuid",
  "resourceType": "IMAGE",
  "purpose": "VYBE_OFFERING"
}
```

Allowed purposes currently: `EVENT_COVER`, `EVENT_GALLERY`, `ORGANIZATION_BRANDING`, `VYBE_OFFERING`.

Response includes the asset ID, Cloudinary upload URL, cloud name, API key, signed timestamp/signature, preset, public ID, resource type, maximum bytes and expiry. It never includes the API secret.

Upload intents expire after 15 minutes. Public IDs are server-generated and scoped under the organization path. The organization cannot choose the public ID or overwrite an existing asset.

### Upload from browser

The browser posts the file and signed parameters to the returned Cloudinary upload URL, including `type=authenticated`. It must use the matching signed image or video preset. Do not send the file through the Events API. The authenticated delivery type keeps the asset inaccessible through ordinary public URLs before server verification.

### Finalize upload

`POST /api/v1/media/assets/:id/complete`

Authenticated and owner-scoped. The server fetches the Cloudinary asset through the Admin API and verifies the exact public ID, resource type, HTTPS delivery URL, Cloudinary asset ID, file format and byte limit before marking the database record ACTIVE.

The client cannot submit a URL, format, dimensions, file size or Cloudinary asset ID as trusted metadata. The server reads those values from Cloudinary. After verification, the backend generates a signed authenticated delivery URL with the SDK and persists that URL; it does not trust or return an unsigned Cloudinary URL.

## Cloudinary console configuration

Create two **signed** upload presets in the same Cloudinary product environment. Both presets must use the **authenticated** delivery type so newly uploaded files cannot be fetched through public URLs before server verification:

| Setting | Image preset | Video preset |
|---|---|---|
| Allowed formats | jpg, jpeg, png, webp, avif | mp4, mov, webm |
| Maximum file size | 12 MiB | 100 MiB |
| Overwrite | Disabled | Disabled |
| Resource type | Image | Video |
| Delivery | Authenticated (signed delivery URL after server verification) | Authenticated (signed delivery URL after server verification) |

Set the matching preset names in `CLOUDINARY_IMAGE_UPLOAD_PRESET` and `CLOUDINARY_VIDEO_UPLOAD_PRESET`.

Configure Render environment variables:
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `CLOUDINARY_IMAGE_UPLOAD_PRESET`
- `CLOUDINARY_VIDEO_UPLOAD_PRESET`

Never add real credentials to Git, frontend build variables, client bundles, logs or PR descriptions. The API will return 503 until all five values are configured.

## Security and lifecycle

- Only authenticated organization OWNER/ADMIN members can request uploads.
- Intent ownership is bound to the requesting user and organization.
- Signed upload parameters expire and are scoped to a server-generated public ID.
- Distinct signed presets enforce image/video format and size limits at Cloudinary.
- Finalization verifies metadata server-side; browser response data is not trusted.
- Images above 12 MiB and videos above 100 MiB are rejected and deletion is attempted.
- Pending intents can expire; rejected assets are not exposed as active media.
- Signed authenticated delivery URLs are stored only after successful verification.
- Private provider evidence, identity documents and other restricted files are deliberately excluded from this public-media phase. They require a separate authenticated/private delivery design.
- No domain attachment endpoint is exposed yet. An ACTIVE asset is not automatically attached to an event or Vybe offering.

## Next slices

1. Add domain-specific attachment contracts and authorization for Event covers/gallery, organization branding and Vybe offering galleries.
2. Add owner-scoped media listing, detach and delete lifecycle with safe Cloudinary cleanup and audit/outbox behavior.
3. Add responsive image/video transformation presets and reusable frontend uploader/gallery components.
4. Add moderation/quarantine workflows before allowing user-generated media to appear in public catalogue results.
5. Design private media for provider evidence separately.
6. Add operational cleanup for expired pending intents and orphaned Cloudinary uploads.

## Explicit non-goals

This phase does not implement private documents, arbitrary file uploads, audio, media moderation automation, ticket QR codes, ticket documents, event/Vybe attachment writes, or direct Cloudinary SDK use in domain modules.
