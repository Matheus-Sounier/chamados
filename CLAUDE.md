# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — API (tsx watch, :3000) + Vite panel (:5173, proxies `/api`).
- `npm run build` / `npm start` — production build (`dist/web`, `dist/server`) and run.
- `npm run typecheck` — two projects: `tsconfig.json` (web + shared, bundler resolution) and `tsconfig.server.json` (server + shared, NodeNext).
- `npm test`, `npm run test:unit`, `npm run test:integration`; single test: `npx vitest run <file> -t "<name>"`.
- `npm run seed` (demo data, refuses to run with `DATABASE_URL` unless `ALLOW_SEED=true`), `npm run admin:create`.

## Architecture

- `src/shared/` is imported by both server and web. `business-hours.ts` holds the priority rule (`isPriority`, `waitingMs`, `businessMsBetween`); the server uses it for API responses and the panel uses it to tick the waiting "fuse" live between polls. Change the rule in one place only.
- `src/server/tickets/service.ts` is the single domain layer. Every mutation takes an `Actor` (`admin` or `bot`); `createTicket` is the one intake path for both the phase 1 form and the future phase 2 Gmail/Chat bot. State changes go through `transition()`, a compare-and-set `UPDATE ... WHERE status = $from` inside a transaction that also writes a `ticket_events` row — keep that pattern so concurrent accepts stay safe and the audit trail complete.
- Priority is never stored: it is derived from `received_at`, `accepted_at`, `priority_cleared_at` and the current settings. Waiting time counts from when the message arrived, not when the ticket was registered.
- `src/server/db/db.ts` abstracts PGlite (no `DATABASE_URL`) vs `pg` Pool. Use plain parameterized SQL through `Db`/`Queryable`; migrations are ordered `.sql` files in `migrations/`, applied on startup. Tests get a fresh migrated DB per test (`tests/helpers.ts`); with `TEST_DATABASE_URL` the public schema is dropped and files run serially.
- `src/server/app.ts` wires Fastify: session lookup and the JSON-only CSRF guard in one `onRequest` hook, `HttpError`/Zod errors mapped to `{ error, fields }`, static panel served from `dist/web` with SPA fallback.
- Web: hash router in `hooks.ts` (`#/fila/:id` opens the ticket drawer), API client in `api.ts`, GSAP registered in `motion.ts`; every animation must respect `reducedMotion()`.

## Conventions

- Language split: code, identifiers, DB values, docstrings, logs, commits and docs in English; everything shown to IT staff in the UI (labels, API error messages, seed content) in Brazilian Portuguese.
- Prefer docstrings on exported functions over inline comments.
- Security is the top priority of the project (requirements and their sources: `docs/security-references.md`): never render ticket text as HTML, keep the CSP strict, keep mutations JSON-only and same-origin, take the actor only from the session, record ticket actions as `ticket_events` and other security-relevant actions via `recordAudit` (`audit_log`). Both tables are append-only through a DB trigger; never write secrets into them.
- Timezone: business hours use a fixed `utcOffsetMinutes` setting (Manaus, UTC-4, no DST).
