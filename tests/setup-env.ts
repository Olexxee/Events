process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(
  32,
  23
).toString("base64");

process.env.TICKETING_CREDENTIAL_KEYS ??= JSON.stringify({
  "1": Buffer.alloc(32, 41).toString("base64")
});
process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION ??= "1";
