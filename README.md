# Chamado

Internal IT ticketing system. Requests arrive by Gmail or Google Chat; the IT team triages them in a
web panel available only on the company network.

- **Phase 1 (current):** an IT admin transcribes each incoming message into a ticket, then accepts or
  rejects it, works it and concludes it. The panel suggests the reply to send back through the
  original channel.
- **Phase 2 (pending approval):** a bot ingests Gmail and Google Chat messages, asks for missing data,
  confirms with the requester and creates the ticket through the same service function the form uses.

Ticket states: `pending` → `in_progress` → `concluded`, or `pending` → `rejected`. A ticket gets a
**priority flag** when nobody accepts it within N business minutes (default 10) counted from the
moment the message arrived; admins can clear the flag with a reason.

## Stack

TypeScript everywhere: Fastify API, React panel (Vite, GSAP), PostgreSQL. Local development uses
PGlite (embedded PostgreSQL), so no database install is needed.

## Development

Requires Node.js 22+ (24 LTS recommended).

```bash
npm install
cp .env.example .env
npm run seed          # demo admin "demo" (password printed once) + sample tickets
npm run dev           # API on :3000, panel on http://localhost:5173
```

Create a real admin account:

```bash
npm run admin:create -- --name "Full Name" --username login
```

## Tests

```bash
npm test                    # everything (PGlite in memory)
npm run test:unit
npm run test:integration
npx vitest run tests/unit/business-hours.test.ts -t "skips weekends"   # single test
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/test npm run test:integration   # real PostgreSQL (schema is dropped!)
```

CI (GitHub Actions) runs typecheck, unit tests, integration tests on PGlite and on PostgreSQL 17,
`npm audit`, the production build and the Docker image build on every push and pull request.

## Deployment (Docker)

```bash
cp .env.example .env        # set POSTGRES_PASSWORD
docker compose up -d --build
docker compose exec app node dist/server/server/cli/create-admin.js --name "Full Name" --username login
```

Migrations run automatically on startup. The panel is published on port 3000 of the server and
reached by IP over the internal (wired) network. Back up the `pgdata` volume.

### Network decisions

- **Plain HTTP by IP (accepted risk).** The company has no internal DNS or certificates, so internal
  systems run over HTTP. Login passwords and session cookies therefore cross the internal network
  unencrypted; mitigations are network-level (wired-only access) plus short idle sessions and the
  audit log. Revisit if internal TLS becomes available (then set `COOKIE_SECURE=true`).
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
