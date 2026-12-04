# Vybe Private Provider Evidence — Storage and Access Design

**Status:** Backend implementation merged in [PR #85](https://github.com/Olexxee/Events/pull/85); production enablement pending  
**Approved:** 2026-12-03  
**Scope:** Provider application evidence first; reusable private evidence for future inventory operations

## Approved decision

Use the existing server-managed Cloudinary media foundation as the upload transport, but introduce a distinct **private-evidence access scope** and a separate authorization/download path. Do not reuse public media attachments, do not accept arbitrary storage URLs, and do not persist or return signed delivery URLs for evidence.

Evidence files must be uploaded as Cloudinary `authenticated` assets. The API stores only server-side asset identifiers and metadata. A user who is authorized for a specific evidence record can request the file through an API endpoint; the API verifies authorization, generates a short-lived Cloudinary download URL server-side, and streams the file to the caller. The Cloudinary URL is never returned to the browser.

This avoids depending on Cloudinary's premium token-access plan. It also avoids treating a signed URL as user-bound: Cloudinary documents that signed URLs can be shared by anyone who obtains them. The API proxy keeps that bearer URL server-side and enforces application authorization on every download.

## Pre-implementation gaps (addressed by PR #85)

1. The old `VybeProviderEvidence.storageReference` was an arbitrary required string. PR #85 replaced new evidence submissions with verified `mediaAssetId` references; legacy values are retained only as non-deliverable history.
2. Provider application and additional-evidence validators now reject caller-supplied storage references.
3. The platform review queue no longer returns legacy storage references or private Cloudinary identifiers.
4. Ordinary public media continues to use its existing delivery contract; private evidence has a separate access scope and never persists a `secureUrl`.
5. Private provider evidence now uses a dedicated shared-media upload path and API-proxied download contract.
6. Stock, time-slot and accommodation inventory operations still use string evidence references. They must not be silently migrated to the provider-application evidence table.

## Implemented asset model

PR #85 extends the shared `MediaAsset` record rather than creating a second Cloudinary upload implementation.

Implemented model changes:

- Add an explicit access scope, for example `PUBLIC_MEDIA` and `PRIVATE_EVIDENCE`. Do not infer privacy from a folder name or arbitrary purpose string.
- Add a document resource kind for PDF uploads. Map images to Cloudinary `image` and PDFs to Cloudinary `raw`.
- Keep Cloudinary `publicId` and `cloudinaryAssetId` server-only.
- For `PRIVATE_EVIDENCE`, persist no `secureUrl`; the value must remain null.
- Keep organization, uploader, purpose, status, format, byte size, and timestamps in PostgreSQL.
- Add a relation from `VybeProviderEvidence` to exactly one private `MediaAsset` using `mediaAssetId`.
- Retain legacy references only as non-deliverable historical data. Rename the old field to `legacyStorageReference`, never return it from APIs, and never use it to generate a download.

The first allowed evidence formats are PDF, JPEG and PNG. Validate file signatures, not multipart MIME headers or file extensions. Limit each file to 10 MiB, one file per request, and at most 10 evidence files per application. Do not accept video, archives, Office documents, HTML or executable formats in this slice.

## Upload and application flow

1. An authenticated organization OWNER/ADMIN uploads one evidence file through `POST /api/v1/media/private-evidence/upload`, supplying only `organizationId` and one `file` part.
2. The dedicated shared-media path accepts only PDF, JPEG and PNG (10 MiB maximum), verifies the file signature, and scans the buffer through ClamAV before Cloudinary upload. It fails closed if ClamAV is unavailable or reports malware. It writes a pending private media row, uploads with Cloudinary delivery type `authenticated`, verifies the stored asset and activates the row.
3. The upload response contains only the media asset UUID, status and safe file metadata. It must not contain a Cloudinary URL, public ID, asset ID or signature.
4. Provider application submission includes `mediaAssetId`, `evidenceType` and `requirementReason`; it does not accept `storageReference`.
5. In the same database transaction, the API verifies that each asset is ACTIVE, PRIVATE_EVIDENCE, has the required purpose, belongs to the same organization, was uploaded by an authorized organization member, and has not already been attached to another evidence record.
6. Additional evidence follows the same flow and remains available only when the application is in `NEEDS_INFORMATION`.

## Download and review authorization

Provide separate applicant and reviewer evidence-content routes, scoped to an application and evidence record. The applicant route is `/api/v1/organizations/:organizationId/vybe/provider-applications/:applicationId/evidence/:evidenceId/content`; the reviewer route is `/api/v1/vybe/provider-applications/:applicationId/evidence/:evidenceId/content`.

Authorization must be checked on every request:

- Applicant-side access: active organization OWNER/ADMIN for the application's organization.
- Reviewer-side access: platform provider-review permission plus the existing independent-reviewer rule; the applicant and members of the applicant organization cannot review their own evidence.
- Evidence must belong to the requested application, reference an ACTIVE private asset, and not be superseded, rejected, expired or deleted.
- No public, guest or customer access.

The API then generates a Cloudinary `private_download_url` with:

- `type: "authenticated"`;
- the stored Cloudinary resource type (`image` or `raw`);
- `expires_at` set to a short server-controlled window (60 seconds);
- `attachment: true`.

The API fetches that URL server-side and streams the response. Do not return the signed URL to the client. Do not log it. Set `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and a safe attachment filename. Audit every successful and denied evidence-access attempt without recording the file URL or document contents.

This proxy adds application bandwidth and Cloudinary private-download requests; that cost is accepted for low-volume sensitive evidence. Enforce file-size limits and download rate limits.

## Legacy evidence migration

Existing evidence rows have no verified file ownership. Do not assume their `storageReference` values are safe URLs or Cloudinary assets.

- Add `REUPLOAD_REQUIRED` to the evidence status enum.
- Add nullable `mediaAssetId` and nullable `legacyStorageReference`.
- Move the current `storageReference` values to `legacyStorageReference`.
- Set existing evidence without a verified media asset to `REUPLOAD_REQUIRED`.
- Never expose or open a legacy reference from the review queue.
- A reviewer cannot mark legacy evidence ACCEPTED. The application must request replacement evidence; new evidence supersedes the legacy record.
- Existing applications cannot be auto-approved based on legacy references.

## Inventory evidence boundary

Provider application evidence and inventory-operation evidence are related but distinct domain records.

The shared private asset service should be reusable for future purposes such as `VYBE_INVENTORY_EVIDENCE`, but this design does not change stock movement, time-slot or accommodation schemas. Those modules must later replace free-form `evidenceReference` strings with explicit foreign keys to private media assets and enforce purpose, organization and resource ownership in the same transaction as the inventory mutation.

Until then, do not expose new evidence-dependent inventory mutations in the provider UI.

## Security and operational requirements

- Do not expose `secureUrl`, `publicId`, `cloudinaryAssetId` or signed download URLs in ordinary provider, customer or review-queue DTOs.
- Never render uploaded evidence inline in the application.
- Validate actual file signatures, byte limits and Cloudinary delivery type after upload.
- Use generated filenames; never trust the original filename for storage paths or response headers.
- Add upload and download rate limits before production rollout.
- ClamAV scanning is implemented behind a service boundary. Configure `CLAMAV_HOST` and optional `CLAMAV_PORT` (default 3310) to a ClamAV endpoint on the private service network only; do not expose the scanner port publicly. Private uploads return 503 until the scanner is reachable. Keep scanner failures fail-closed.
- Define evidence retention, deletion, legal-hold and applicant withdrawal rules before production launch. Do not invent a retention period in code.
- Add tests for wrong organization, wrong uploader, wrong purpose, duplicate attachment, forged MIME, invalid signatures, size limits, legacy re-upload, self-review, reviewer authorization, no-store headers, audit records and absence of signed URLs from API responses.

## Cloudinary references

- [Media access control and authentication](https://cloudinary.com/documentation/control_access_to_media): authenticated assets protect originals and derived assets; `private_download_url` supports expiry and image/video/raw resource types. Cloudinary also notes that signed URLs can be shared and that private-download URLs are not CDN cached.
- [Upload parameters](https://cloudinary.com/documentation/upload_parameters): delivery type can be set to `authenticated` during upload.
- [Upload API reference](https://cloudinary.com/documentation/image_upload_api_reference): Node.js SDK exposes `cloudinary.v2.utils.private_download_url(public_id, format, options)`.

## Implementation and rollout status

Merged in backend [PR #85](https://github.com/Olexxee/Events/pull/85):

- Provider application endpoints accept private media asset IDs, not caller-supplied storage URLs.
- Private uploads are authenticated Cloudinary assets with no stored or returned delivery URL.
- Uploads are signature-checked and scanned by ClamAV; missing/unreachable scanner and scan errors fail closed.
- Organization, active uploader membership, asset purpose, access scope, scan state, Cloudinary asset identity and single-use attachment are verified.
- Legacy evidence is marked `REUPLOAD_REQUIRED`; superseded historical evidence remains superseded.
- Applicant and independent reviewer downloads are separately authorized, proxied through the API and audited.
- The database prevents an active private evidence asset from having a delivery URL or missing clean-scan/upload metadata.

Production rollout remains gated on:

- Provisioning ClamAV on the private service network and configuring/verifying `CLAMAV_HOST` and `CLAMAV_PORT`.
- Upload and download rate limits.
- Evidence retention, deletion, legal-hold and applicant-withdrawal policy.
- A later, separate migration of inventory-operation evidence references; do not expose evidence-dependent inventory mutations until that domain migration is complete.
