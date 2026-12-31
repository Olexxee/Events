# One-time SUPER_ADMIN bootstrap

This command provisions the first platform administrator without putting credentials in source control or running the operation during normal application startup.

## Preconditions

- Apply the repository's existing Prisma migrations before running the command.
- Configure `DATABASE_URL` for the intended database.
- Set `ADMIN_BOOTSTRAP_EMAIL` to the administrator's email address.
- If the account does not exist, or exists without a password credential, set `ADMIN_BOOTSTRAP_PASSWORD` to a unique password of at least 14 characters through the hosting provider's protected environment-secret interface.
- Never commit the password, paste it into a pull request, or include it in logs.

For the initial administrator, set `ADMIN_BOOTSTRAP_EMAIL=olexxee14@gmail.com`.

## Run once

From a controlled backend shell or one-off job, run:

```sh
npm run admin:bootstrap-super-admin
```

The command uses the existing scrypt password hashing implementation. It creates the account if absent, or preserves the existing password if a credential already exists. It marks the bootstrap email verified, assigns `SUPER_ADMIN`, and writes an audit record. It does not reset an existing password.

A PostgreSQL advisory transaction lock serializes concurrent bootstrap attempts. If another SUPER_ADMIN already exists, the command fails closed. If the target account already has SUPER_ADMIN, it makes no changes.

After successful execution, remove `ADMIN_BOOTSTRAP_PASSWORD` from the hosting environment. Keep `ADMIN_BOOTSTRAP_EMAIL` only if needed for operational records; neither variable is required by normal application startup.

## Important

This is a one-time operational command, not a deployment hook. Do not add it to the server start command, release command, or automatic migration workflow. No schema migration is required.
