export function requiresInvitationGrantSource(input: {
  visibility: string;
  accessPolicy: string;
}): boolean {
  return (
    input.visibility === "INVITATION_ONLY" ||
    input.accessPolicy === "INVITATION_ONLY"
  );
}
