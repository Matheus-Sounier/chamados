# Chamado

Internal IT ticketing system. Requests arrive by Gmail or Google Chat; the IT team triages them in a
web panel available only on the company network.

- **Manual intake (always available):** an IT admin types a ticket from any message, or opens one
  from "Mensagens recebidas", the list of emails the bot could not turn into a ticket.
- **Gmail bot:** reads the IT mailbox over IMAP. A message in the `Setor:/Unidade:/Problema:` format
  becomes a ticket at once and the requester gets a summary; anything else gets the template back.
  Replying "interrompa" cancels a ticket nobody has accepted yet. Status changes are emailed back in
  the same thread. Google Chat comes later (needs Pub/Sub, i.e. a Google Cloud billing account).

Ticket states: `pending` → `in_progress` → `concluded`, or `pending` → `rejected`, or
`pending` → `cancelled` (by the requester). A ticket gets a
**priority flag** when nobody accepts it within N business minutes (default 10) counted from the
moment the message arrived; admins can clear the flag with a reason.

## Stack

TypeScript everywhere: Fastify API, React panel (Vite, GSAP), Microsoft SQL Server 2016 or later
(the company standard). Locally, SQL Server runs in Docker on Linux (Docker Engine, e.g. inside WSL2).

## Development

Requires Node.js 22+ (24 LTS recommended) and Docker Engine for the local SQL Server.

```bash
npm install
cp .env.example .env                              # then replace the example passwords
docker compose --profile localdb up -d db db-init # SQL Server on 127.0.0.1:1433 + database and login
npm run seed          # demo admin "demo" (password printed once) + sample tickets
npm run dev           # API on :3000, panel on http://localhost:5173
```

`db-init` creates the `chamado` database and the `chamado_app` login (`scripts/db-init.sql`). The
app applies its migrations itself on startup. Without Gmail settings the bot stays off; the
"Simular bot" page drives the same engine without a mailbox.

Create a real admin account:

```bash
npm run admin:create -- --name "Full Name" --username login
```

## Tests

```bash
npm test                    # everything
npm run test:unit           # no database needed
npm run test:integration    # needs the local SQL Server
npx vitest run tests/unit/business-hours.test.ts -t "skips weekends"   # single test
```

Integration tests create and drop one database per test through `TEST_DATABASE_URL` (a login that
can create databases, e.g. the local container's `sa`). Never point it at the company server.

CI (GitHub Actions) runs typecheck, unit tests, integration tests against SQL Server 2022,
`npm audit`, the production build and the Docker image build on every push and pull request.

## Deployment (Docker)

The database is the company SQL Server. The DBA creates an empty `chamado` database and a SQL login
that owns only that database (`db_owner` there, nothing else), as `scripts/db-init.sql` does locally.

```bash
cp .env.example .env        # COMPOSE_DATABASE_URL = company SQL Server; remove the local-only lines
docker compose up -d --build                  # add --profile gmail for the bot
docker compose exec app node dist/server/server/cli/create-admin.js --name "Full Name" --username login
```

Migrations run automatically on startup. The panel is published on port 3000 of the server and
reached by IP over the internal (wired) network. Backups follow the company SQL Server routine.

### Network decisions

- **Plain HTTP by IP (accepted risk).** The company has no internal DNS or certificates, so internal
  systems run over HTTP. Login passwords and session cookies therefore cross the internal network
  unencrypted; mitigations are network-level (wired-only access) plus short idle sessions and the
  audit log. Revisit if internal TLS becomes available (then set `COOKIE_SECURE=true`).
- **Database connection.** Encrypted (`Encrypt=true`), but `TrustServerCertificate=true` accepts the
  server's self-signed certificate, for the same reason (no internal CA). SQL login, not Windows/AD
  authentication, because the app runs in a Linux container.
- **No inbound access from the internet.** Integrations only make outbound connections: Gmail via
  IMAP/SMTP now; Google Chat later only via Pub/Sub pull (requires a billing account on the Google
  Cloud project). Google Chat HTTP endpoints and Google sign-in are not possible without a public
  HTTPS domain.

## Security notes

- Sessions: random token in an `httpOnly`, `SameSite=Strict` cookie (`__Host-` prefixed over HTTPS); only its SHA-256 is stored; 12 h absolute and 1 h idle timeout; revoked on password change and deactivation.
- Passwords: scrypt; login is rate limited and gives the same error for unknown users.
- CSRF: SameSite cookie, JSON-only mutations and a `Sec-Fetch-Site` same-origin check.
- Strict Content-Security-Policy; React escapes all ticket text (no raw HTML rendering).
- Every ticket change is recorded in `ticket_events`; logins, admin and settings changes in `audit_log`. Both are append-only (DB trigger). Cookies are redacted from logs.
- `TRUST_PROXY=true` only when a reverse proxy sets `X-Forwarded-For`.

Reference studies: [GLPI](docs/glpi-reference.md), [OTRS and TOPdesk security](docs/security-references.md).

## Project history

What was built so far, in order, and why. Each step is one commit on `main`.

1. **Planning.** Requirements came from a brainstorm: only IT admins use the panel; employees ask
   for help by Gmail or Google Chat; statuses `pending` → `in_progress` → `concluded` or `rejected`;
   a priority flag after N business minutes without acceptance; all admins have equal permissions;
   no personal data beyond what a ticket needs. OTRS, TOPdesk and GLPI are functional and security
   references only (no code or branding copied). Constraint: nothing that costs money.
2. **Ticketing core** (`57fe71a`). TypeScript API (Fastify) with one domain layer
   (`tickets/service.ts`), compare-and-set status changes so two admins cannot accept the same
   ticket, an audit trail (`ticket_events`), and the priority rule in `src/shared` so server and
   panel compute it the same way. Priority is derived, never stored, and counts from when the
   message arrived.
3. **IT panel** (`05b21d3`). React + Vite: queue with a live waiting "fuse", ticket drawer, new
   ticket form, indicators, settings (business hours, holidays, categories) and team management.
   Text shown to users is in Portuguese; code and docs in English.
4. **Docker, CI and docs** (`b3c0d19`). Multi-stage Dockerfile running as non-root, docker compose,
   GitHub Actions (typecheck, unit and integration tests, `npm audit`, build), Dependabot.
5. **Security hardening** (`28dd3a4`, `fd4fb51`). Known OTRS/Znuny/TOPdesk/GLPI vulnerabilities were
   turned into requirements (`docs/security-references.md`): idle session timeout, sessions revoked
   on password change and deactivation, `audit_log`, append-only audit tables, proxy trust off by
   default, login rate limit, log redaction.
6. **Plain HTTP on the internal network** (`a2a2f42`). The company runs internal systems over HTTP
   by IP (no internal DNS or certificates). Accepted as a documented risk; see Network decisions.
7. **Gmail bot and manual triage** (`1e50937`). Google Chat needs Pub/Sub, which requires a Google
   Cloud billing account, so Gmail (IMAP/SMTP, free) came first and Chat was postponed. No AI: the
   bot reads a fixed template, creates the ticket without a confirmation step, and accepts
   "interrompa" to cancel. Replies go through an outbox table so nothing is lost if SMTP is down.
   Manual intake stays as the fallback: every message the bot could not handle appears in
   "Mensagens recebidas". A simulator page tests the bot without a mailbox.
8. **SQL Server** (`def14b9`). The company standardizes on Microsoft SQL Server, so PostgreSQL and
   PGlite were replaced. Production will use the company server (version unknown, so only SQL Server
   2016 features are used) with a SQL login; locally SQL Server runs in Docker Engine on Linux
   (Docker Desktop was avoided because of its licence terms for larger companies).

## Status and next steps

- **Pending verification:** the SQL Server version has passed typecheck, unit tests and the build,
  but the integration tests have not yet run against a live SQL Server. First step on a machine
  with Docker: start `localdb` and run `npm test`, then fix whatever fails.
- **Open with the company:** SQL Server version (`select @@version`), the database and login for
  production, a Gmail account for the bot (IMAP on, app password, which needs 2-Step Verification),
  and a Google Cloud billing account if Google Chat is wanted later.
- **Not decided yet:** mandatory two-factor login (TOTP) for admins; pinning GitHub Actions to
  commit SHAs.
