# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — API (tsx watch, :3000) + Vite panel (:5173, proxies `/api`).
- `npm run build` / `npm start` — production build (`dist/web`, `dist/server`) and run.
- `npm run typecheck` — two projects: `tsconfig.json` (web + shared, bundler resolution) and `tsconfig.server.json` (server + shared, NodeNext).
- `npm test`, `npm run test:unit`, `npm run test:integration`; single test: `npx vitest run <file> -t "<name>"`.
- `docker compose --profile localdb up -d db db-init` — local SQL Server 2022 (Developer) on 127.0.0.1:1433 plus the `chamado` database and `chamado_app` login. Needed by `npm run dev` and integration tests.
- `npm run seed` (demo data, only with `ALLOW_SEED=true`), `npm run admin:create`, `npm run bot` (Gmail worker).

## Architecture

- `src/shared/` is imported by both server and web. `business-hours.ts` holds the priority rule (`isPriority`, `waitingMs`, `businessMsBetween`); the server uses it for API responses and the panel uses it to tick the waiting "fuse" live between polls. Change the rule in one place only.
- `src/server/tickets/service.ts` is the single domain layer. Every mutation takes an `Actor` (`admin` or `bot`); `insertTicket`/`createTicket` is the one intake path for the admin form, the Gmail bot and manual triage. State changes go through `transition()`, a compare-and-set `UPDATE ... WHERE status = $from` inside a transaction that also writes a `ticket_events` row — keep that pattern so concurrent accepts stay safe and the audit trail complete.
- Priority is never stored: it is derived from `received_at`, `accepted_at`, `priority_cleared_at` and the current settings. Waiting time counts from when the message arrived, not when the ticket was registered.
- Database is Microsoft SQL Server 2016+ (company standard) via `mssql`. `src/server/db/db.ts` exposes `Db`/`Queryable`; write T-SQL with `$1, $2` placeholders (rewritten to typed `@p1` parameters). Dialect rules: `output inserted.x` instead of `returning`, `sysutcdatetime()`, `top`/`offset ... fetch`, `bit` compared with `= 1`, JSON as `nvarchar(max)` parsed in code, row locks with `with (updlock, readpast, rowlock)`. Avoid features newer than 2016 (no `string_agg`, `create or alter`). All times are UTC `datetime2(3)`.
- Migrations are ordered T-SQL files in `migrations/` split into batches on `GO`, each file in one transaction, applied on startup. Tests create and drop one database per test (`tests/helpers.ts`) through `TEST_DATABASE_URL`, loaded from `.env` by `vitest.config.ts`.
- Gmail bot (`src/server/bot/`): `engine.ts` handles one inbound message per transaction (dedupe, filters, rate limit, ticket/template/interrupt/follow-up); replies go to the `outbox` table in the same transaction and `gmail.ts` delivers them over SMTP. Messages that did not become tickets are listed for manual triage (`triage.ts`, page "Mensagens recebidas"). The "Simular bot" page drives the same engine with transport `simulator`.
- `src/server/app.ts` wires Fastify: session lookup and the JSON-only CSRF guard in one `onRequest` hook, `HttpError`/Zod errors mapped to `{ error, fields }`, static panel served from `dist/web` with SPA fallback.
- Web: hash router in `hooks.ts` (`#/fila/:id` opens the ticket drawer), API client in `api.ts`, GSAP registered in `motion.ts`; every animation must respect `reducedMotion()`.

## Conventions

- Language split: code, identifiers, DB values, docstrings, logs, commits and docs in English; everything shown to IT staff in the UI (labels, API error messages, seed content) in Brazilian Portuguese.
- Prefer docstrings on exported functions over inline comments.
- Security is the top priority of the project (requirements and their sources: `docs/security-references.md`): never render ticket text as HTML, keep the CSP strict, keep mutations JSON-only and same-origin, take the actor only from the session, record ticket actions as `ticket_events` and other security-relevant actions via `recordAudit` (`audit_log`). Both tables are append-only through a DB trigger; never write secrets into them.
- Timezone: business hours use a fixed `utcOffsetMinutes` setting (Manaus, UTC-4, no DST).

## Working on this project

- The owner is an IT intern building this for internal use; the history of decisions and the current status are in README ("Project history", "Status and next steps"). Read them before proposing changes.
- Ask before deciding anything that is not settled in the README or code (technology, behaviour, infrastructure, company data). Do not build on guesses.
- No paid services or licences (the company refuses costs): no paid AI, no Docker Desktop, no Google Cloud billing unless the owner confirms it.
- Commit progressively with English messages; never push (the owner runs `git push origin main`). Do not commit `.env`.
- Keep the manual path working: any message the bot cannot handle must still reach IT through "Mensagens recebidas".
- Internal deployment is plain HTTP by IP and `TrustServerCertificate=true` for SQL Server; both are accepted, documented risks, not bugs to fix.
- Current priority: run the integration tests against the local SQL Server (they have never run on it since the switch from PostgreSQL) and fix what fails before adding features.
