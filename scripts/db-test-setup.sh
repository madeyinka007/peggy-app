#!/bin/sh
# Create (if missing) and migrate the peggy_test database used by
# `test:integration` suites. Idempotent. Requires the dev Postgres from
# docker-compose.dev.yml to be running.
set -eu
cd "$(dirname "$0")/.."
DC="docker compose -f docker-compose.dev.yml"
exists=$($DC exec -T db psql -U peggy -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='peggy_test'")
if [ "$exists" != "1" ]; then
  $DC exec -T db psql -U peggy -d postgres -c "CREATE DATABASE peggy_test"
fi
DATABASE_URL=postgres://peggy:peggy@localhost:5432/peggy_test pnpm --filter @peggy/db migrate
