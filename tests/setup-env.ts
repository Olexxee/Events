process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(
  32,
  23
).toString("base64");
