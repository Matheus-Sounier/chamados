# Security lessons from OTRS, Znuny and TOPdesk

Research date: 2026-12-22. Only public sources were used: vendor advisories, vendor documentation and CVE databases. No OTRS, Znuny or TOPdesk instance was accessed.

This complements [`glpi-reference.md`](glpi-reference.md) §8 (GLPI's CSRF origin check, HTML sanitizer allowlist, SVG served as download, image magic-byte check, hashed storage outside webroot). Those controls are not repeated here; requirements below that overlap say "see GLPI §8".

The document has two parts:

- **Part A – Facts**: what the vendors published, with links. Nothing in Part A is our opinion.
- **Part B – Requirements**: our recommendations, each with a phase tag and the source that motivated it.

Phase tags: **MVP** = phase 1 web panel for IT admins; **P2** = phase 2 bot (Gmail / Google Chat) and attachments; **Later** = after that (SSO, customer portal, exports, etc.).

---

## Part A – Facts

### A.1 OTRS (commercial line, OTRS AG)

Primary index: [OTRS security advisories overview](https://otrs.com/otrs-software-solutions/otrs/overview-release-notes-security-advisories/security-advisories/) (lists OSA-2019-01 onwards). Each advisory lives at `https://otrs.com/release-notes/otrs-security-advisory-YYYY-NN/`.

Pre-2019 issues are not on that index; they come from CVE databases:

| CVE | Date | Class | Note | Source |
|---|---|---|---|---|
| CVE-2017-16921 | 2017-12-08 | OS command injection (CVSS 8.8) | Authenticated agent could tamper with PGP-related form parameters and run shell commands as the OTRS/web user. OTRS ≤6.0.1, ≤5.0.24, ≤4.0.26. | [CIRCL](https://cve.circl.lu/cve/CVE-2017-16921) |
| CVE-2018-20800 | 2019-03-13 | Data loss on upgrade | Agent preferences table lost data when upgrading to 6.0.13 / 5.0.31 (OSA-2018-10). | [cvefeed](https://cvefeed.io/vuln/detail/CVE-2018-20800) |
| CVE-2018-10231/10232 | — | (TOPdesk, see A.3) | | |

Selected advisories 2019–2026, grouped by vulnerability class (dates as MM/DD/YYYY on the vendor index):

**Cross-site scripting (stored/reflected), including via email content**
- OSA-2019-01 Stored XSS, CVE-2019-9752 (01/18/2019); OSA-2019-05/06 stored/reflected XSS, CVE-2019-10067 / CVE-2019-10066 (04/26/2019); OSA-2019-13 stored XSS, CVE-2019-16375.
- OSA-2021-11 XSS in ticket overview screens, CVE-2021-21441, **High** (06/16/2021).
- OSA-2021-15 **XSS using a special link in an email**, CVE-2021-36092 (07/26/2021).
- OSA-2021-05 / OSA-2024-04: XSS in the bundled rich-text editor (CKEditor), CVE-2018-17960, CVE-2021-33829.
- OSA-2022-11, OSA-2023-09: stored XSS in customer information (CVE-2022-39050, CVE-2023-5421); OSA-2023-06 stored XSS in survey answers (CVE-2023-38057); OSA-2024-10/11 stored XSS in system configuration / process management (CVE-2024-43442/43443); OSA-2026-08 reflected XSS (CVE-2026-48209); OSA-2026-11 stored XSS in external pages (CVE-2026-48212).

**Remote content and privacy leaks from HTML email**
- [OSA-2019-08](https://otrs.com/release-notes/otrs-security-advisory-2019-08/), CVE-2019-12248 (05/31/2019): a crafted email, when quoted by an agent, made the browser load external images (leaks agent IP / read receipt). Fix introduced the setting `Ticket::Frontend::BlockLoadingRemoteContent`, **disabled by default** at the time.
- OSA-2023-08, CVE-2023-38059 (10/16/2023): "External pictures load despite configuration".

**Denial of service via inbound email / content**
- OSA-2019-15 DoS, CVE-2019-18180.
- [OSA-2021-09](https://otrs.com/release-notes/otrs-security-advisory-2021-09/), CVE-2021-21439 (06/14/2021): crafted URL in an email body causes high CPU, up to halting the system ([cvefeed](https://cvefeed.io/vuln/detail/CVE-2021-21439)).
- OSA-2021-16 DoS using PostMaster filters, CVE-2021-36093; OSA-2022-13 **DoS using email**, CVE-2022-39052, High; OSA-2026-06 email with special content → DoS, CVE-2026-48187; **OSA-2026-07 DoS via SVG rendering in ticket**, CVE-2026-48208, High.
- Third-party ReDoS: OSA-2021-06 (jquery-validate, CVE-2021-21252), OSA-2021-19 (postcss, CVE-2021-23368).

**SQL injection**
- OSA-2022-15 SQL injection via TicketSearch web service, CVE-2022-4427.
- OSA-2026-02 SQL injection via MySQL quote method, CVE-2026-48188, **Critical**; OSA-2026-19 unauthenticated SQL injection in external survey endpoint, CVE-2026-93584, High.

**Code execution through admin/configuration features**
- OSA-2022-03 authenticated RCE, CVE-2021-36100; OSA-2022-12 Perl code execution in Template Toolkit, CVE-2022-39051; OSA-2023-02 code execution through ACL creation, CVE-2023-1250, High; OSA-2023-05 code execution via System Configuration, CVE-2023-38056, High.

**File upload / path handling**
- OSA-2020-02 improper handling of uploaded inline images, CVE-2020-1766.
- OSA-2024-01 missing file type check in avatar upload, CVE-2024-23790.
- OSA-2024-05 upload of files outside the application directory, CVE-2024-23793.
- **OSA-2025-01 missing `X-Content-Type-Options: nosniff`**, CVE-2024-43445.
- OSA-2026-12 path traversal in SendSupportBundle (file deletion), CVE-2026-78355, High.

**Session, authentication and identity**
- OSA-2019-10, CVE-2019-12746: information disclosure (session-related).
- OSA-2020-04 external interface does not invalidate user session, CVE-2020-1768; **OSA-2020-13 invalidating or changing a user does not invalidate the session**, CVE-2020-1776.
- **OSA-2020-10 session / password token leak**, CVE-2020-1773, High.
- OSA-2020-06 autocomplete on login forms, CVE-2020-1769.
- OSA-2020-16 bypassing user account validation, CVE-2020-1778.
- OSA-2021-18 user enumeration via "lost password", CVE-2021-36095; OSA-2022-09 info disclosure in "Request New Password", CVE-2022-32741; OSA-2025-07 possible user enumeration, CVE-2025-24391.
- **OSA-2023-11 password is sent back to the client**, CVE-2023-6254, High.
- **OSA-2025-04 missing cookie flags**, CVE-2025-24390, High.
- OSA-2026-14 insufficient session revocation for JWT authentication, CVE-2026-78357, Critical.
- **OSA-2026-18 auth bypass via spoofed `Remote-User` header**, CVE-2026-93582, Critical.
- OSA-2026-16 duplicate identity / identity shadowing across customer-user backends, CVE-2026-78359.

**CSRF**
- OSA-2025-05 missing CSRF protection, CVE-2025-24387; OSA-2026-10 CSRF in Import/Export admin, CVE-2026-48211; OSA-2026-15 CSRF in administrative actions, CVE-2026-78358.

**Authorization (agent vs agent, agent vs customer)**
- OSA-2019-14, CVE-2019-18179: an agent could list tickets assigned to other agents in queues without permission.
- OSA-2021-20 / OSA-2024-06: agents can lock a ticket without "Owner" permission (CVE-2021-36097, CVE-2024-23794).
- OSA-2023-07 tickets can be moved without permission, CVE-2023-38058.
- OSA-2024-03 insufficient access control, CVE-2024-23792.
- OSA-2025-02 improper permission check in Generic Interface (API), CVE-2024-43446.
- OSA-2026-03 bypass of `DedicatedAgentToCustomerGroups`, CVE-2026-48189; OSA-2026-04/05 permission handling in list/search filters.
- OSA-2020-01 **spoofing of From field** in several screens, CVE-2020-1765; OSA-2020-03 drafted messages sent as the wrong agent, CVE-2020-1767.

**Information disclosure**
- [OSA-2020-12](https://otrs.com/release-notes/otrs-security-advisory-2020-12/), CVE-2020-1775: BCC recipients visible in article detail on the external interface.
- OSA-2020-07 / OSA-2021-10: **support bundle included S/MIME and PGP keys and secrets** (CVE-2020-1770, CVE-2021-21440, CVE-2021-36096).
- OSA-2021-02 information exposure in PDF export, CVE-2021-21435; OSA-2021-03 dynamic templates reveal sensitive data, CVE-2020-1779.
- OSA-2023-03 information disclosure and DoS via websocket push events, CVE-2023-2534, High.
- OSA-2023-04 **host header injection** by attachments in web service, CVE-2023-38060.
- OSA-2024-02 unnecessary data written to log, CVE-2024-23791; **OSA-2024-12 passwords written to admin log**, CVE-2024-43444, High; OSA-2025-03 SMTP password shown in clear text on some errors, CVE-2025-24389.
- OSA-2026-13 unauthenticated disclosure of agent frontend configuration, CVE-2026-78356.

**Other**
- **OSA-2023-10 TLS certificates not checked for email handling**, CVE-2023-5422, High.
- OSA-2019-04 XXE processing, CVE-2019-9892.
- **OSA-2026-17 formula elements in CSV exports not neutralized**, CVE-2026-93581.
- Third-party library advisories: jQuery (OSA-2020-05, OSA-2020-14), npm modules (OSA-2022-04), OpenSSH (OSA-2024-08).
- Vendor notice 12/23/2020: "Maximum security risk with OTRS 4 and OTRS 5" / "Security risk with OTRS 6" (end of support).

### A.2 Znuny (community fork of ((OTRS)) Community Edition)

Primary index: [Znuny advisories](https://www.znuny.org/en/advisories) (ZSA-2021-01 to ZSA-2026-43). Many issues share code with OTRS and appear in both lists (the indexes even list the same CVE for some of them, e.g. CVE-2026-48188 and CVE-2026-78357, though the titles differ).

| Advisory | Date | Class | Note |
|---|---|---|---|
| ZSA-2021-06 | 2021-04-21 | XSS (high) | "Critical XSS vulnerability". |
| ZSA-2022-02, -04, -05, -06 | 2022-04/06 | Code execution through admin features | Authenticated RCE; Template Toolkit privilege elevation; Perl code in AdminUser and in ACLs. |
| ZSA-2022-07 | 2022-12-19 | SQL injection | TicketSearch, CVE-2022-4427. |
| ZSA-2023-01 | 2023-06-14 | Remote content | **Protocol-relative links displayed external images without confirmation.** |
| [ZSA-2024-01](https://www.znuny.org/en/advisories/zsa-2024-01) | 2024-04-17 | **Path traversal via file upload** (high) | CVE-2024-32491. An authenticated user could write files outside the intended directory; if web-served, leads to code execution. |
| ZSA-2024-02 / -03 | 2024-04-17 | XSS in customer portal ticket view / SQL injection | CVE-2024-32492, CVE-2024-32493. |
| [ZSA-2024-04](https://www.znuny.org/en/advisories/zsa-2024-04) | 2024-10-02 | **DoS/ReDoS via email** | CVE-2024-48938. Emails with HTML copied from Microsoft Word could cause high CPU and block parsing. |
| ZSA-2025-01 | 2025-02-12 | Info disclosure of S/MIME-encrypted email | CVE-2025-26842. |
| ZSA-2025-04 / -05 | 2025-02-12 | **Missing HTTP headers / cookie not set correctly** | CVE-2025-26844 for cookies. |
| ZSA-2025-06, ZSA-2026-06 | 2025-04, 2026-03 | **Passwords in support bundles** | CVE-2025-26847, CVE-2025-59393. |
| ZSA-2026-05 / -07 | 2026-03-25 | Weak CSP; zero-padded XSS sanitizer bypass | |
| ZSA-2026-13 | 2026-09-16 | **SQL injection in agent login** (high) | CVE-2026-48188. |
| [ZSA-2026-14](https://www.znuny.org/en/advisories/zsa-2026-14) | 2026-09-16 | **Authentication bypass** (high) | CVE-2026-93483. HTTPBasicAuth modules used a client-supplied request value as fallback login name instead of only the web-server-authenticated user. |
| ZSA-2026-16 | 2026-10-14 | Insecure form ID generation for attachment uploads | |
| ZSA-2026-17 | 2026-11-25 | **Missing signature verification of SAML assertions** (high) | CVE-2026-18089/18092/18108. |
| ZSA-2026-18 | 2026-11-25 | RCE via Generic Interface XSLT mapping (high) | |
| ZSA-2026-19 / -20 | 2026-11-25 | SQL injection via ticket link keys in merge (high); via `Limit`/`Start` parameters | |
| ZSA-2026-21 | 2026-11-25 | Stored XSS in activity notifications (high) | |
| ZSA-2026-22 | 2026-11-25 | **Agent-only fields settable by customer users via API** | Mass-assignment class. |
| ZSA-2026-23 | 2026-11-25 | Unauthorized access to articles on **PostgreSQL 16+** | DB-specific permission query behaviour. |
| ZSA-2026-24 … -29 | 2026-11-25 | **Missing permission checks** on secondary paths | Webservice dynamic fields, bulk merge/link targets, note to linked ticket, form drafts across tickets, calendar, splitting into process ticket. |
| [ZSA-2026-30](https://www.znuny.org/en/advisories/zsa-2026-30) | 2026-11-25 | **Sessions not removed after password change or deactivation** | CVE-2026-78357. Fix removes sessions, except the session used for a self-service password change. |
| ZSA-2026-33 / -34 | 2026-11-25 | CSRF + stored XSS in statistics; missing challenge-token checks | |
| [ZSA-2026-37](https://www.znuny.org/en/advisories/zsa-2026-37) | 2026-11-25 | **Rich-text editor uploads served inline without sandbox CSP; attachments lacked `nosniff`** | A crafted SVG with script could run when opened directly. Fix: sandbox CSP + nosniff. |
| ZSA-2026-40 | 2026-11-25 | **SAML user sync used attributes from unsigned parts of the response** (high) | |
| ZSA-2026-41 | 2026-11-25 | Path traversal in OAuth2 token configuration templates | |

#### Documented security features (OTRS / Znuny)

- **2FA (TOTP)**: optional `AuthTwoFactorModule` = Google Authenticator, commented out by default; `AllowEmptySecret` decides whether users without a secret can skip 2FA; `AllowPreviousToken` accepts the previous 30 s code. Agents enroll in personal settings once an admin enables it. Sources: [Defaults.pm](https://github.com/znuny/Znuny/blob/dev/Kernel/Config/Defaults.pm), [Personal settings docs](https://doc.znuny.org/znuny/agentinterface/personalsettings/index.html), [Provider docs (`TwoFactorToken`)](https://doc.znuny.org/znuny/admin/webservices/provider/index.html).
- **Sessions**: `SessionMaxTime` default 16 h, `SessionMaxIdleTime` default 6 h, `SessionCheckRemoteIP` = 1 (session bound to the creating IP), `SessionDeleteIfNotRemoteID` = 1. Source: [Defaults.pm](https://github.com/znuny/Znuny/blob/dev/Kernel/Config/Defaults.pm); IP binding trade-off discussed in the [community forum](https://community.znuny.org/viewtopic.php?t=41278).
- **HTML email rendering**: HTML articles are shown in a **sandboxed iframe** (`AgentTicketArticleContent;Subaction=HTMLView`; browsers report blocked script because `allow-scripts` is not set) – [community thread](https://community.znuny.org/viewtopic.php?t=42859). `Ticket::Frontend::BlockLoadingRemoteContent` blocks external content ([config reference 6.0](https://doc.znuny.org/legacy/manual/admin/6.0/en/html/ConfigReference_Section_Frontend_Base.html), [ZSA-2019-06](https://www.znuny.com/en/advisories/zsa-2019-06)).
- **Attachment delivery**: `AttachmentDownloadType` = `inline` or `attachment`; the code falls back to `attachment` ([Download.pm](https://fossies.org/linux/Znuny/Kernel/Output/HTML/ArticleAttachment/Download.pm)).
- **Mail ingestion trust**: control headers (`X-OTRS-*`) that set ticket fields are only honoured when the mail account is marked **Trusted** ([E-mail headers](https://doc.znuny.org/znuny/annexes/x_headers/index.html), [mailbox collection](https://doc.znuny.org/znuny/admin/email/postmaster_mail_account.html)).
- **Loop protection**: `PostmasterMaxEmails` (max auto-responses per address per day, default 40, cannot be disabled), loop-protection module backed by the DB, `SendNoAutoResponseRegExp` default `(MAILER-DAEMON|postmaster|abuse)@…`, and auto-responses are suppressed for mail carrying `Precedence`, `X-Loop`, `X-No-Loop`, `Mailing-List`, `X-OTRS-Loop` ([PostMaster config reference](https://academy.otrs.com/doc/config-reference/postmaster/), [Znuny blog: loop protection](https://www.znuny.org/en/blog/loop-protection-and-znuny), [forum](https://community.znuny.org/viewtopic.php?t=16694)).
- **History**: every ticket keeps a per-ticket history of actions (standard OTRS/Znuny feature; not further researched here).

### A.3 TOPdesk

**Public CVEs** (few; TOPdesk is mostly SaaS, so fixes are rolled out by the vendor):

| CVE | Date | Class | Note | Source |
|---|---|---|---|---|
| CVE-2017-7276 | 2017 | Reflected XSS | Before 5.7.6 and 7.03.019. | [cvefeed](https://cvefeed.io/vuln/detail/CVE-2017-7276), vendor page `page.topdesk.com/cve-2017-7276` |
| CVE-2018-10231 | 2018-07-11 | XSS (CVSS 6.1) | ≤8.05.016 and ≤5.7.SR8; fixed 8.05.017 (June 2018). | [Vendor advisory](https://page.topdesk.com/cve-2018-10231-and-cve-2018-10232) |
| CVE-2018-10232 | 2018-07-11 | CSRF (CVSS 6.5) | Same versions; could hijack the logged-in user's authentication. | Same advisory |
| CVE-2023-34923 | 2023-06 | **SAML XML Signature Wrapping** | TOPdesk v12.10.12: a user who can authenticate at the IdP could impersonate any TOPdesk user by manipulating the SAML response. | [cvedetails vendor list](https://www.cvedetails.com/vulnerability-list/vendor_id-16695/Topdesk.html), [vulners](https://vulners.com/search/vendors/topdesk/products/topdesk) |

**Documented security / compliance features**

- **Login methods** for the operator section: TOPdesk authentication, LDAP, SAML 2.0 SSO. TOPdesk authentication options: password required, self-service reset, **"Hide user existence" on password reset**, minimum password length. Order tried: SAML → TOPdesk → LDAP; TOPdesk recommends keeping local auth on as fallback if SAML breaks. [Login settings](https://docs.topdesk.com/en/login-settings-for-the-operator-section.html).
- **SAML SSO**: identity (UUID) must match between IdP and TOPdesk; generated SAML keys expire after 13 months. [SAML SSO](https://docs.topdesk.com/en/single-sign-on-via-saml.html), [Entra ID tutorial](https://learn.microsoft.com/en-us/entra/identity/saas-apps/topdesk-public-tutorial). No built-in TOTP was found in the docs; MFA is delegated to the IdP (inference, also seen in the [SafeNet integration guide](https://resources.safenetid.com/help/TOPdesk/Index.htm)).
- **API**: operators use separate **application passwords** for the API, distinct from their login password. [Authorizing API access](https://docs.topdesk.com/VA2023R2/en/authorizing-access-to-topdesk-api.html).
- **Roles**: permission groups grouped by task (e.g. "First Line Operator"), linked to operator groups; effective permissions are the sum of groups and read-only on the operator card; only administrators can grant administrator rights. Change management splits "edit" from "authorize". [Permission groups](https://docs.topdesk.com/en/permission-groups.html), [Authorizations and roles in change management](https://docs.topdesk.com/en/authorizations-and-roles-in-change-management.html).
- **Audit trail**: tracks nearly all field changes on cards; viewing it is itself a permission; permissions for downloading log files and reading execution logs are advised to be given to few operators. [Audit trail](https://docs.topdesk.com/en/tracking-changes-to-cards--audit-trail-in-the-web-interface.html), [Details about certain permissions](https://docs.topdesk.com/en/details-about-certain-permissions.html).
- **GDPR / retention**: anonymization of archived persons/operators after a configurable archive period (default: anonymize after 6 months), run daily; per card type choose "anonymize" or "delete content"; anonymization also removes attached emails, anonymizes log entries and `mailto` links; free text replaced with `*****`; irreversible; anonymized users can't log in; on-prem customers are told to limit backup retention. [Personal data protection](https://docs.topdesk.com/en/personal-data-protection.html), [Responsible data management](https://docs.topdesk.com/en/responsible-data-management.html), [Which data is personal](https://docs.topdesk.com/VA2023R2/en/which-data-does-topdesk-consider-personal-.html).
- **Email import**: sender matched to a non-archived person card; for unknown senders, choose **use sender data / create new person card / don't import**; optional notification when mail is refused for unknown sender. [Importing email](https://docs.topdesk.com/en/importing-email.html), [Defining the caller](https://docs.topdesk.com/en/defining-the-caller.html), [Failure notifications](https://docs.topdesk.com/en/failure-notifications-289261.html), [Gmail mailbox](https://docs.topdesk.com/en/connecting-to-a-gmail-mailbox.html).

### A.4 Patterns across the three products (observation)

1. **Missing permission checks on secondary paths** (search, bulk actions, merge/link, drafts, export, API, websocket events) are the most frequent class in 2019–2026, not the main ticket screen.
2. **XSS keeps coming back** through every place that renders user/email content, plus bundled editors (CKEditor) and sanitizer bypasses (zero-padding, scrambled tags).
3. **Inbound email is an unauthenticated attack surface**: DoS via crafted HTML/URLs, remote-image tracking, spoofed headers.
4. **Admin features that evaluate code** (templates, ACLs, XSLT, system config) repeatedly led to RCE.
5. **Secrets leak through side channels**: support bundles, logs, error messages, API responses.
6. **Sessions survive** password change/deactivation; session tokens leak; cookie flags missing.
7. **SSO bugs are about signature verification** (TOPdesk XSW, Znuny unsigned assertions/attributes) and **trusting proxy headers** (`Remote-User`).

---

## Part B – Requirements for our system (recommendations)

Each requirement is written to be testable. "Test" says how CI can check it (unit = Vitest/Jest on functions; integration = Fastify `inject` against a real Postgres in Docker; e2e = Playwright).

### B.1 Authentication and session

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| AUTH-01 | Passwords hashed with Argon2id (or bcrypt cost ≥12); never logged, never returned by any endpoint, never present in error messages. | MVP | Unit: hash/verify. Integration: snapshot of every user-related response has no `password*` field; log capture contains no password. | OSA-2023-11, OSA-2024-12, OSA-2025-03 |
| AUTH-02 | Server-side sessions stored in Postgres; cookie holds only a random 256-bit ID; cookie `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, `__Host-` prefix. | MVP | Integration: login response `Set-Cookie` asserts flags. | OSA-2025-04, ZSA-2025-05 |
| AUTH-03 | Idle timeout (e.g. 30 min) and absolute lifetime (e.g. 10 h), both enforced server-side. | MVP | Integration with fake clock: expired session → 401. | Znuny `SessionMaxIdleTime`/`SessionMaxTime` |
| AUTH-04 | Rotate session ID on login and privilege change (prevents fixation). | MVP | Integration: pre-login cookie ≠ post-login cookie. | General; session classes in OSA-2020-10 |
| AUTH-05 | **All sessions of a user are revoked** on password change, deactivation, role change and admin "force logout" (keep only the session doing a self-service change). | MVP | Integration: change password in session A → session B gets 401. | OSA-2020-04, OSA-2020-13, ZSA-2026-30, OSA-2026-14 |
| AUTH-06 | Session tokens never appear in URLs, query strings or `Referer`; set `Referrer-Policy: no-referrer` / `same-origin`. | MVP | Integration: grep responses/redirects for session ID; header check. | CVE-2019-12746, OSA-2020-10 |
| AUTH-07 | Login, password reset and "user exists" paths return **identical responses and similar timing** for existing/non-existing users. | MVP | Integration: compare status/body for known vs unknown user. | OSA-2021-18, OSA-2022-09, OSA-2025-07, TOPdesk "Hide user existence" |
| AUTH-08 | Rate limiting and progressive lockout on login and reset (per account and per IP), e.g. `@fastify/rate-limit`; lockout events audited. | MVP | Integration: N+1 attempts → 429. | General brute-force; TOPdesk/OTRS password policies |
| AUTH-09 | **TOTP 2FA mandatory for all IT admin accounts** (no "empty secret" bypass); recovery codes hashed; accept at most ±1 time step; replay of a used code rejected. | MVP | Unit: TOTP window; integration: login without code → 401; reused code → 401. | Znuny `AuthTwoFactorModule`, `AllowEmptySecret` |
| AUTH-10 | Never derive identity from client-controllable headers (`Remote-User`, `X-Forwarded-User`, etc.). If a reverse proxy is ever used for auth, the app must only accept it from a pinned proxy and strip the header at the edge. | MVP | Integration: request with `Remote-User: admin` and no cookie → 401. | ZSA-2026-14, OSA-2026-18 |
| AUTH-11 | Login form: `autocomplete="username"` / `"current-password"` only; no password values pre-filled or echoed back. | MVP | E2e / unit on component. | OSA-2020-06 |
| AUTH-12 | Bot and integration credentials are separate service accounts/tokens (like TOPdesk application passwords), scoped to the minimum API, revocable, never a human admin's password. | P2 | Integration: bot token cannot call admin endpoints. | TOPdesk API application passwords |
| AUTH-13 | If SSO (Google Workspace OIDC/SAML) is added: use a maintained library, verify the signature over the **whole** assertion/ID token, take identity and attributes only from the signed part, check audience/issuer/expiry/nonce, keep a local MFA-protected break-glass account. | Later | Integration with tampered/unsigned assertions. | CVE-2023-34923 (TOPdesk), ZSA-2026-17, ZSA-2026-40, TOPdesk fallback recommendation |

### B.2 Authorization

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| AUTHZ-01 | Central, deny-by-default authorization (one policy function per action and resource), called by **every** route, including list, search, bulk, merge/link, export, attachment download and realtime events. Lint/test fails if a route has no policy. | MVP | Integration: route inventory test asserts each registered route declares a policy. | OSA-2019-14, OSA-2023-07, ZSA-2026-24…29 |
| AUTHZ-02 | Object-level checks (IDOR): every query with an ID filters by what the caller may see; return 404 for objects the caller cannot see. | MVP | Integration: user B fetching user A's restricted ticket/attachment → 404. | OSA-2024-03, ZSA-2026-27 |
| AUTHZ-03 | Explicit input schemas per role (Fastify JSON schema / Zod) with `additionalProperties: false`; fields like status, assignee, priority, author, created_by can only be set by roles allowed to. | MVP | Integration: extra/privileged field in body → 400, not silently stored. | ZSA-2026-22 (mass assignment) |
| AUTHZ-04 | Author/actor of every comment, status change and attachment comes from the session, never from the request body. | MVP | Integration: body with `authorId` of another user is ignored/rejected. | OSA-2020-01, OSA-2020-03, OSA-2024-03 |
| AUTHZ-05 | Roles at least `admin` (manages users/config) and `agent` (works tickets); only admins grant admin; role changes audited and revoke sessions (AUTH-05). | MVP | Integration: agent cannot create admin. | TOPdesk permission groups |
| AUTHZ-06 | Permission queries tested on the **same PostgreSQL major version** as production (pin version in Docker and CI). | MVP | CI uses the production image tag. | ZSA-2026-23 |
| AUTHZ-07 | Separation of duties for future approval flows ("edit" ≠ "authorize"). | Later | — | TOPdesk change management roles |

### B.3 Input, output and XSS (including rendering email bodies)

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| XSS-01 | React renders text by default; **no `dangerouslySetInnerHTML`** outside one reviewed `SafeHtml` component. ESLint rule enforces it. | MVP | Lint in CI. | All OTRS/Znuny XSS advisories |
| XSS-02 | Ticket descriptions/comments in MVP are **plain text or Markdown rendered without raw HTML**; no WYSIWYG HTML editor in MVP. | MVP | Unit: Markdown renderer with `<script>`, `javascript:` links, `onerror` → inert. | OSA-2021-05, OSA-2024-04 (CKEditor), ZSA-2026-37 |
| XSS-03 | Strict CSP via `@fastify/helmet`: `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; img-src 'self' data:`; no `unsafe-inline` scripts. | MVP | Integration: header assertion. | ZSA-2026-05 (weak CSP), ZSA-2025-04 |
| XSS-04 | Security headers: `X-Content-Type-Options: nosniff` on **every** response, `Referrer-Policy`, `Permissions-Policy`, HSTS when served over HTTPS. | MVP | Integration: header assertion on HTML, JSON and file responses. | OSA-2025-01, ZSA-2025-04, ZSA-2026-37 |
| XSS-05 | CSRF: state-changing requests require `SameSite=Strict` cookie **and** an Origin/`Sec-Fetch-Site` check (see GLPI §8), plus `Content-Type: application/json` only; reject requests missing both Origin and Sec-Fetch-Site on authenticated routes. | MVP | Integration: cross-site POST → 403. | TOPdesk CVE-2018-10232, OSA-2025-05, OSA-2026-10, OSA-2026-15 |
| XSS-06 | All SQL parameterized via the query builder/ORM; `LIMIT`, `OFFSET`, `ORDER BY` and sort direction validated against allowlists/integers; no string-built SQL, including search. | MVP | Unit + integration with malicious sort/limit values; Semgrep rule in CI. | ZSA-2026-13, ZSA-2026-15, ZSA-2026-19, ZSA-2026-20, OSA-2022-15, OSA-2026-02 |
| XSS-07 | Absolute URLs (links in emails/notifications) built from a configured `PUBLIC_BASE_URL`, never from the `Host` header; Fastify `trustProxy` set only to known proxies. | MVP | Integration: spoofed `Host` does not change generated links. | OSA-2023-04 |
| XSS-08 | No admin feature evaluates code or templates (no user-editable templates with logic, no eval'd rules, no XSLT). Configuration is data validated by schema. | MVP | Design review; Semgrep bans `eval`, `new Function`, `vm`. | OSA-2022-03/12, OSA-2023-02/05, ZSA-2022-02/04/05/06, ZSA-2026-18 |
| XSS-09 | **Email HTML bodies**: sanitize server-side with an allowlist sanitizer (e.g. `sanitize-html`/DOMPurify+jsdom), store both raw (for evidence, never rendered) and sanitized versions; render sanitized HTML only inside an `<iframe sandbox>` (no `allow-scripts`, no `allow-same-origin`) served with `Content-Security-Policy: default-src 'none'; img-src cid: data:; style-src 'unsafe-inline'`. Default view is plain text. | P2 | Unit: corpus of XSS payloads (incl. zero-padded entities, scrambled tags, SVG, `<base>`, `<meta refresh>`) → no active content. Integration: iframe endpoint headers. | Znuny HTML view sandbox, OSA-2021-15, ZSA-2026-07, ZSA-2026-09 |
| XSS-10 | **Remote content blocked by default** in email view: strip/neutralize `http:`, `https:` and protocol-relative (`//`) URLs in `src`, `srcset`, CSS `url()`, `background`; optional per-message "load images" via an image proxy. | P2 | Unit: each vector stripped. | OSA-2019-08 (CVE-2019-12248), OSA-2023-08, ZSA-2023-01 |
| XSS-11 | Links in email bodies rendered with `rel="noopener noreferrer"`, `target="_blank"`, only `http/https/mailto` schemes. | P2 | Unit. | OSA-2021-15 |
| XSS-12 | Email/chat parsing bounded: max message size, max MIME parts/depth, time budget per message (worker thread + timeout), regexes reviewed for catastrophic backtracking (or use RE2). A message that exceeds limits is quarantined, not retried forever. | P2 | Unit: large Word-generated HTML and long URLs parse under budget. | OSA-2021-09, OSA-2022-13, OSA-2026-06, ZSA-2024-04 |

### B.4 Email and chat ingestion (bot)

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| ING-01 | **Identity binding**: link a ticket to a requester only if the sender address matches a registered, active person; unknown senders handled by an explicit configurable policy (reject + notify / create unverified requester flagged in UI). Default: do not auto-create users. | P2 | Integration: unknown sender per policy. | TOPdesk "Defining the caller", GLPI `create_user_from_email` |
| ING-02 | **Spoofing**: use Gmail's `Authentication-Results` (DMARC/DKIM/SPF) of the receiving Google server only; mail failing DMARC for the company domain is not linked to an internal user (marked "unverified"). | P2 | Unit: header parser with pass/fail fixtures. | OSA-2020-01 (From spoofing); general email security |
| ING-03 | **Never trust control headers** in incoming mail (no `X-*` header may set priority, status, assignee or requester). | P2 | Unit: mail with such headers does not change fields. | Znuny "Trusted" mail accounts / `X-OTRS-*` headers |
| ING-04 | **Loop protection**: no auto-reply to messages with `Auto-Submitted` ≠ `no` (RFC 3834), `Precedence: bulk/list/junk`, `List-*`, `X-Loop`, our own `Message-ID` domain, or `MAILER-DAEMON|postmaster|noreply` senders; per-address daily cap on auto-replies (e.g. 20); our outgoing mail sets `Auto-Submitted: auto-replied` and our own `Message-ID` domain. | P2 | Unit: each header case; integration: cap hit → no send, audit entry. | OTRS `PostmasterMaxEmails`, `SendNoAutoResponseRegExp`, Znuny loop-protection blog, GLPI anti-loop |
| ING-05 | Threading by our own `Message-ID`/`In-Reply-To` and a ticket tag in the subject; a reply is attached to a ticket only if the sender is an authorized participant of that ticket, otherwise quarantined. | P2 | Integration: reply from non-participant with valid tag → quarantined. | GLPI §6 (reply permission), OSA-2019-14 class |
| ING-06 | Google Chat: verify every incoming event (Google-signed bearer token, audience = our project) and bind the requester to the **Google user ID** from the verified event, not to display name or message text. | P2 | Unit: invalid/expired token → 401. | Identity-shadowing class (OSA-2026-16) |
| ING-07 | IMAP/SMTP/Google APIs only over TLS with certificate validation on; no "ignore certificate" option. Prefer Gmail API + OAuth with least scopes over IMAP passwords. | P2 | Unit/config test: TLS options. | OSA-2023-10 (CVE-2023-5422) |
| ING-08 | Rejected/failed messages kept in a quarantine table with reason, viewable and reimportable by admins only. | P2 | Integration. | GLPI `NotImportedEmail`, TOPdesk failure notifications |
| ING-09 | BCC and internal recipients never shown to requesters; outgoing notifications contain no other requesters' addresses. | P2 | Unit on notification builder. | OSA-2020-12, OSA-2022-02 |

### B.5 Attachments (JPG, PNG, WEBP, XLSX, SVG, CSV)

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| ATT-01 | Allowlist by **detected content type** (magic bytes, e.g. `file-type`) and extension; both must agree. Reject everything else. | P2 | Unit: renamed `.exe` → rejected; PNG with `.jpg` → normalized or rejected. | OSA-2024-01 (avatar type check), GLPI §8 |
| ATT-02 | Stored under a server-generated random ID in a volume **outside the web root**; original filename only as metadata (sanitized, length-limited); never used in a path. | P2 | Unit: `../`, absolute paths, NUL, Unicode tricks → no path effect. | ZSA-2024-01, OSA-2024-05, OSA-2026-12, ZSA-2026-38 |
| ATT-03 | Upload IDs/form tokens are random and bound to the session and ticket. | P2 | Integration: other user's upload ID → 404. | ZSA-2026-16, ZSA-2026-27 |
| ATT-04 | Download always `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, `Cache-Control: private, no-store`; type from our stored value, never from the client. Inline preview only for re-encoded raster images. | P2 | Integration: header assertions per type. | ZSA-2026-37, OSA-2025-01, GLPI §8 |
| ATT-05 | **SVG**: never served inline and never rendered by our UI; either convert to PNG server-side in a resource-limited sandbox or offer download only. Limit size and element count. | P2 | Unit: SVG with `<script>`/`foreignObject`/huge `viewBox` → not rendered, preview bounded. | ZSA-2026-37, OSA-2026-07 (DoS via SVG rendering), GLPI issue #3873 |
| ATT-06 | Raster images (JPG/PNG/WEBP): re-encode with `sharp` with pixel limit (decompression bomb) and strip EXIF/GPS metadata (LGPD). | P2 | Unit: oversized-dimension image rejected; EXIF removed. | OSA-2026-07 (rendering DoS), LGPD minimization |
| ATT-07 | XLSX: treat as opaque download; if ever parsed, enforce zip entry count/ratio limits and disable external entities. CSV: download only. | P2 | Unit: zip bomb fixture rejected. | OSA-2019-04 (XXE) |
| ATT-08 | Size limits per file and per ticket (e.g. 10 MiB / 50 MiB) enforced while streaming (`@fastify/multipart` limits), not after full buffering. | P2 | Integration: oversized upload → 413. | GLPI `filesize_max`, DoS classes |
| ATT-09 | Malware scan (ClamAV container) before an attachment becomes downloadable; status "pending scan" until then. | Later | Integration with EICAR test file. | General defence in depth |
| ATT-10 | Any CSV/XLSX **export** neutralizes cells starting with `=`, `+`, `-`, `@`, tab, CR (prefix `'`). | Later (when exports exist) | Unit. | OSA-2026-17 (CVE-2026-93581) |

### B.6 Audit and logging

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| LOG-01 | Append-only audit table: who, when, action, entity, old/new values (for tickets), source IP; app DB user has no `UPDATE/DELETE` on it. | MVP | Integration: every mutating route writes an audit row; DB permission test. | TOPdesk audit trail, GLPI `glpi_logs` |
| LOG-02 | Security events audited: login success/failure, 2FA enrolment/reset, lockout, password change, session revocation, role change, user (de)activation, config change. | MVP | Integration per event. | OSA-2020-13, TOPdesk permission logs |
| LOG-03 | Structured logs (pino) with **redaction** of `password`, `token`, `cookie`, `authorization`, `secret`, TOTP codes, full email bodies; no request bodies logged by default. | MVP | Unit: logger redaction test; integration log capture. | OSA-2024-02, OSA-2024-12, OSA-2025-03 |
| LOG-04 | Viewing the audit trail is a distinct permission (admin only); exports of logs are themselves audited. | MVP | Integration. | TOPdesk "read audit trail" permission |
| LOG-05 | No "support bundle"/diagnostic export that includes config secrets; if ever added, secrets are masked by allowlist. Error responses never include stack traces or config in production. | MVP | Integration: forced 500 → generic body. | OSA-2020-07, OSA-2021-10, ZSA-2025-06, ZSA-2026-06, OSA-2026-13 |

### B.7 Data retention and privacy (LGPD)

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| PRIV-01 | Inventory of personal data fields (requester name, email, phone, chat ID, free text, attachments, IPs in audit). | MVP | Documented in repo; reviewed. | TOPdesk "Which data does TOPdesk consider personal?" |
| PRIV-02 | Configurable retention: closed tickets older than N months are anonymized (personal fields replaced, attachments and raw emails deleted, audit entries pseudonymized) by a daily job; irreversible; job audited. | Later (design schema for it in MVP) | Integration with time travel. | TOPdesk anonymization (default 6 months, daily) |
| PRIV-03 | Deactivated users cannot log in and are anonymizable; anonymization keeps non-personal statistics (category, dates). | Later | Integration. | TOPdesk responsible data management |
| PRIV-04 | Backups encrypted and rotated with a time limit consistent with the retention policy. | MVP (deployment) | Runbook check. | TOPdesk backup advice |
| PRIV-05 | Raw email kept only as long as needed (e.g. 90 days) then dropped, keeping the sanitized text. | P2 | Integration. | LGPD minimization; TOPdesk removes attached emails |

### B.8 Dependencies and supply chain

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| DEP-01 | Lockfile committed; `npm ci` only; `npm audit --audit-level=high` (or OSV-Scanner) fails CI. | MVP | CI step. | OSA-2020-05/14 (jQuery), OSA-2022-04 (npm), OSA-2021-19 (postcss), ZSA-2022-01 |
| DEP-02 | Dependabot/Renovate for npm, Docker base images and GitHub Actions; actions pinned by SHA. | MVP | Config present. | Same |
| DEP-03 | Minimal dependency set; rich-text editors and HTML sanitizers are high-risk dependencies and get explicit review on upgrade. | MVP | PR checklist. | OSA-2021-05, OSA-2024-04 (CKEditor) |
| DEP-04 | Static analysis in CI: ESLint security rules + Semgrep (SQL string building, `eval`, `dangerouslySetInnerHTML`). | MVP | CI step. | Classes in A.4 |
| DEP-05 | Container image scan (Trivy) and SBOM generation in CI. | Later | CI step. | OSA-2024-08 (OpenSSH in appliance) |

### B.9 Deployment

| ID | Requirement | Phase | Test | Motivated by |
|---|---|---|---|---|
| DEP-10 | HTTPS even on the internal network (internal CA or reverse proxy), so `Secure` cookies and HSTS work. | MVP | Smoke test. | OSA-2025-04 |
| DEP-11 | Containers run as non-root, read-only root FS where possible; Postgres not exposed outside the Docker network; app DB role without superuser/DDL in runtime. | MVP | `docker inspect` checks in CI. | OSA-2024-05 / ZSA-2024-01 (impact of file writes) |
| DEP-12 | Secrets via environment/Docker secrets, never in the image or repo; secret scanning (gitleaks) in CI. | MVP | CI step. | OSA-2021-10, ZSA-2025-06 |
| DEP-13 | Admin panel reachable only from the internal network/VPN; installer/setup endpoints disabled after first run. | MVP | Integration: setup route → 404 once configured. | ZSA-2026-36 (installer XSS), OSA-2026-13 |
| DEP-14 | Defined patch process: watch our dependencies' advisories, monthly update window, emergency path for critical CVEs; no running unsupported major versions. | MVP | Documented runbook. | OTRS notice 12/23/2020 (OTRS 4/5/6 end-of-support risk) |
| DEP-15 | Realtime channels (if added): authenticate the socket with the session and authorize each pushed event per recipient. | Later | Integration. | OSA-2023-03 |

---

## Limitations

- Facts were gathered through web search and page-fetch tools that summarize pages; advisory titles, dates and CVE IDs come from the vendor index pages, but descriptions of many individual OTRS advisories were not opened one by one. Re-check an advisory page before quoting details.
- Some search queries were blocked by the research tool's safety filter, so the 2017–2018 OTRS period relies on CVE databases (CIRCL, cvefeed) rather than the vendor's own (no longer indexed) advisories, and is incomplete.
- The NVD page for CVE-2023-34923 could not be read; its details come from cvedetails/vulners listings.
- Several 2026 Znuny advisories still show "CVE requested". The OTRS and Znuny indexes list the same CVE ID for some differently titled issues (e.g. CVE-2026-78357); this is reported as found.
- TOPdesk publishes little about its internal security (it is mostly SaaS); no native TOTP setting was found in its docs, only IdP-based MFA.
