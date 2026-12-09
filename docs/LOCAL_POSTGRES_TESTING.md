# Local PostgreSQL integration tests

The integration suite must use a disposable PostgreSQL database. It deliberately refuses a remote database host so a test run cannot accidentally write fixtures into a development or production Neon database.

## Requirements

- Node.js 22
- Docker Desktop with Docker Compose
- Dependencies installed with `npm ci`

## Start the test database

From the repository root:

```powershell
docker compose -f docker-compose.test.yml up -d
$env:TEST_DATABASE_URL = "postgresql://events_test:events_test@localhost:55432/events_test?schema=public"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm run prisma:migrate:deploy
npm test
```

The same commands work in PowerShell. In Bash, export the variables instead:

```bash
docker compose -f docker-compose.test.yml up -d
export TEST_DATABASE_URL="postgresql://events_test:events_test@localhost:55432/events_test?schema=public"
export DATABASE_URL="$TEST_DATABASE_URL"
npm run prisma:migrate:deploy
npm test
```

The test setup copies `TEST_DATABASE_URL` into `DATABASE_URL` for Prisma and validates the protocol, local host and database suffix (`_test` or `_ci`). A missing or unsafe URL fails immediately instead of silently skipping database-backed tests.

## Reset or stop the database

To remove all test records and start from a clean database:

```powershell
docker compose -f docker-compose.test.yml down -v
docker compose -f docker-compose.test.yml up -d
$env:TEST_DATABASE_URL = "postgresql://events_test:events_test@localhost:55432/events_test?schema=public"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm run prisma:migrate:deploy
npm test
```

To stop the service without deleting its volume, run:

```powershell
docker compose -f docker-compose.test.yml down
```

Never substitute a production or development database URL. The local test database is intentionally separate from the application's normal `.env` configuration.
