# Peggy CMS

Developer-focused headless CMS and scaffolding platform. See `docs/` for the full blueprint (v0.2.0).

## Quick start (dev)

```bash
cp .env.example .env.development
docker compose -f docker-compose.dev.yml up -d
pnpm install
pnpm --filter @peggy/db migrate # one-time: apply drizzle migrations
pnpm --filter @peggy/api dev # API on :3000
pnpm --filter @peggy/admin dev -- -p 3001 # admin on :3001
```

## Layout

- `apps/api` — Express API wrapped with `serverless-http` (AWS Lambda target)
- `apps/admin` — Next.js static export (AWS Amplify target)
- `packages/*` — shared packages (config, db, domain, auth, storage, http, shared)
- `docs/` — product, architecture, database, deployment, spike reports
- `ci/` — CI/deploy workflow samples (copy to `.github/workflows/` at implementation)
