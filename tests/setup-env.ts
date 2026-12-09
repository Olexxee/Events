if (process.env.NODE_ENV === "test") {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!testDatabaseUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for integration tests."
    );
  }

  let parsedTestDatabaseUrl: URL;
  try {
    parsedTestDatabaseUrl = new URL(testDatabaseUrl);
  } catch {
    throw new Error(
      "TEST_DATABASE_URL must be a valid PostgreSQL connection URL."
    );
  }

  const databaseName = decodeURIComponent(
    parsedTestDatabaseUrl.pathname.slice(1)
  );
  const allowedHosts = new Set([
    "localhost",
    "127.0.0.1",
    "::1",
    "postgres",
  ]);
  const allowedDatabaseName = /(?:_test|_ci)$/.test(databaseName);

  if (
    !["postgres:", "postgresql:"].includes(parsedTestDatabaseUrl.protocol) ||
    !allowedHosts.has(parsedTestDatabaseUrl.hostname) ||
    !allowedDatabaseName
  ) {
    throw new Error(
      "Unsafe test database URL. Use local PostgreSQL with a _test or _ci database."
    );
  }

  process.env.DATABASE_URL = testDatabaseUrl;
}

process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(
  32,
  23
).toString("base64");

process.env.TICKETING_CREDENTIAL_KEYS ??= JSON.stringify({
  "1": Buffer.alloc(32, 41).toString("base64")
});
process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION ??= "1";
