# One-time SUPER_ADMIN bootstrap

This command provisions the first platform administrator without putting credentials in source control or running the operation during normal application startup.

## Preconditions

- Apply the repository's existing Prisma migrations before running the command.
- Configure `DATABASE_URL` for the intended production database.
- Set `ADMIN_BOOTSTRAP_EMAIL` to the administrator's email address.
- If the account does not exist, or exists without a password credential, set `ADMIN_BOOTSTRAP_PASSWORD` to a unique password of at least 14 characters through a protected secret interface.
- Never commit the password, paste it into a pull request, or include it in logs.

For the initial administrator, set `ADMIN_BOOTSTRAP_EMAIL=olexxee14@gmail.com`.

## Run once

The preferred non-interactive route is the manually dispatched GitHub Actions workflow:

1. In the `Olexxee/Events` repository, open **Settings → Secrets and variables → Actions → New repository secret**.
2. Add `DATABASE_URL` with the production Neon connection string currently used by the Render Events backend. Do not use a development or preview database.
3. Add `ADMIN_BOOTSTRAP_PASSWORD` with the same protected password already configured for this bootstrap in Render. The password must be at least 14 characters.
4. Open **Actions → One-time SUPER_ADMIN bootstrap → Run workflow**.
5. Select the `main` branch and enter exactly `BOOTSTRAP_SUPER_ADMIN` in the confirmation field.
6. Inspect the run. Treat the operation as successful only if the bootstrap step completes successfully.

The workflow installs the locked dependencies, generates the Prisma client, and runs the existing `npm run admin:bootstrap-super-admin` command. It does not run migrations, alter schema, or run as part of normal deployment. It is restricted to a manual dispatch from `main` and serializes concurrent attempts.

The command uses the existing scrypt password hashing implementation. It creates the account if absent, or preserves the existing password if a credential already exists. It marks the bootstrap email verified, assigns `SUPER_ADMIN`, and writes an audit record. It does not reset an existing password.

A PostgreSQL advisory transaction lock serializes concurrent bootstrap attempts. If another SUPER_ADMIN already exists, the command fails closed. If the target account already has SUPER_ADMIN, it makes no changes.

After successful execution and independent verification of the role, remove `ADMIN_BOOTSTRAP_PASSWORD` from both GitHub Actions secrets and the Render environment. Keep `ADMIN_BOOTSTRAP_EMAIL` only if needed for operational records; neither variable is required by normal application startup.

## Shell alternative

From a controlled backend shell or one-off job, run:

```sh
npm run admin:bootstrap-super-admin
```

## Important

This is a one-time operational command, not a deployment hook. Do not add it to the server start command, release command, or automatic migration workflow. No schema migration is required.
