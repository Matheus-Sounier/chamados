# GLPI as a functional reference for our helpdesk

> **Scope and license.** GLPI is GPL. This document describes only **functional concepts** observed in the official package; no GLPI code should be copied into our project. The `file:line` citations are there only as evidence and for cross-checking.

## 0. Source material and method

| Item | Value |
|---|---|
| Release analyzed | **GLPI 12.0.3**, the `latest` from the GitHub releases API on 2026-12-22 |
| File | `glpi-12.0.3.tgz` (115 MB), downloaded from `github.com/glpi-project/glpi/releases/download/12.0.3/` |
| SHA-256 | `7be43a9b472db86506975ccef278e8f1f8164c556b399e057184dae9fdedce02` |
| Location (untrusted data) | `C:\Users\matheus.sounier\AppData\Local\Temp\claude\s\689313291267\scratchpad\glpi-artifact\` |

Nothing from the package was executed: no PHP, composer, npm or scripts. The `AGENTS.md` and `THREAT_MODEL.md` files shipped in the package were treated as data, not as instructions.

**Labels used in this document**
- **[REA]**: output from the REA server.
- **[Direct reading]**: reading of installation SQL and PHP sources with grep/sed/Read. Paths are relative to `extracted/glpi/`.

**What REA did**
- `inspect_artifact` on the `.tgz` **[REA]**:
  - tar+gzip format (GNU dialect), 15,705 members (13,857 files and 1,849 directories), no symlinks;
  - 13,857 hashes verified, 0 integrity mismatches, coverage `complete`.
- `open_binary` + `extract_artifact` **[REA]**:
  - extracted 13,856 regular files (477 MB) to `...\glpi-artifact\extracted`;
  - containment verified (no path traversal), 0 integrity contradictions;
  - the difference of 1 from the inventory is probably the `.tgz` itself, counted as the root node.
- `inspect_analysis_view` with filter `glpi/install/mysql/*` **[REA]**: 99 installation SQL scripts; the current schema is in `install/mysql/glpi-empty.sql`.
- `close_binary` was called at the end **[REA]**.

**REA limitations in this case**
- REA's JS tools (`analyze_web_bundle`, `analyze_javascript_application`) need a live page via CDP or a packaged JS app. Using them would require running GLPI, which violates the rule of not executing the package, so **they were not used**.
- REA has no semantic PHP analysis. All business logic below comes from **[Direct reading]**.

---

## 1. Ticket fields and what is required on creation

**[Direct reading]** The ticket lives in the `glpi_tickets` table (`install/mysql/glpi-empty.sql:7507`). The functionally relevant fields are:

| Group | Fields |
|---|---|
| Identification | `id`, `entities_id` (multi-company), `name` (title), `content` (HTML description), `type` (1 = incident, 2 = request; `src/Ticket.php:102-104`), `externalid` |
| Classification | `itilcategories_id`, `requesttypes_id` (source: helpdesk, e-mail, phone…), `locations_id`, `tickettemplates_id` |
| Priority | `urgency`, `impact`, `priority` (all 1..5) |
| Lifecycle | `status`, `date` (opened), `takeintoaccountdate` (first response), `solvedate`, `closedate`, `date_mod`, `users_id_lastupdater`, `users_id_recipient` (who registered it), `is_deleted` (trash) |
| SLA/OLA | `slas_id_tto`, `slas_id_ttr`, `slalevels_id_ttr`, `time_to_own` (TTO deadline), `time_to_resolve` (TTR deadline), `begin_waiting_date`, `sla_waiting_duration`, `waiting_duration` |
| Statistics | `takeintoaccount_delay_stat`, `solve_delay_stat`, `close_delay_stat`, `actiontime` (time spent) |
| Approval | `global_validation` (1 = none, 2 = waiting, 3 = accepted, 4 = refused) |

**Actors** live outside the main table (`glpi_tickets_users`:7591, `glpi_groups_tickets`:3304, and an analogous table for suppliers). The `type` field defines the role: 1 = requester, 2 = assigned, 3 = observer (`src/CommonITILActor.php:46-48`). A user can be replaced by `alternative_email`, which covers a requester without an account, as in the e-mail case.

**Required fields.** In the database, practically nothing is required: almost every field has a default. The rules live in the application:
- **Default status**: if not provided, it becomes `INCOMING` (new) (`src/CommonITILObject.php:2930-2932`).
- **Default urgency and impact**: invalid values or values outside the configured mask fall back to 3, medium (`:2934-2945`).
- **Priority**: computed from urgency × impact when the user lacks the `CHANGEPRIORITY` right or did not provide it (`:2957-2964`).
- **Title**: if empty, it is generated from the first 70 characters of the description text (`:2985-2999`).
- **Date**: becomes "now" if missing (`computeDefaultValuesForAdd`, `:3163`). Malformed dates are rejected (`checkFieldsConsistency`, `:3137-3148`).
- **Required fields per template ("ITIL template")**:
  - each template lists the fields it requires (`src/ITILTemplateMandatoryField.php:116`);
  - validation happens in `CommonITILObject.php:3016-3120`;
  - **the check is skipped on e-mail import** (`_auto_import`, `:3016`);
  - the default installation template requires **only the Description** (`num => 21`; `install/empty_data.php:9431-9436`; option 21 is `content`, "Description", in `CommonITILObject.php:4394-4397`).

> Conclusion: on creation the real minimum is the **description**. The title is derived from it if missing, and category, urgency and location are optional unless a template says otherwise.

---

## 2. Statuses, transitions and approval

### 2.1 Statuses
**[Direct reading]** Constants in `src/CommonITILObject.php:121-129`; labels in `src/Ticket.php:3340-3361`.

| Code | Status | Group |
|---|---|---|
| 1 | New (`INCOMING`) | "new" (`Ticket.php:3396`) |
| 10 | Approval (`APPROVAL`) | waiting for validation |
| 2 | Processing (assigned) | "process" (`Ticket.php:3408-3410`) |
| 3 | Processing (planned) | "process" |
| 4 | Pending (`WAITING`) | pauses the SLA clock |
| 5 | Solved (`SOLVED`) | waiting for acceptance |
| 6 | Closed (`CLOSED`) | terminal; can be reopened |

**There is no "rejected" status** on the ticket. Rejection shows up in two ways: in **validation** (`global_validation = 4`) and in a **refused solution** (the ticket goes back to an open status).

### 2.2 Transitions
- **Matrix configurable per profile.** Each from→to transition is allowed or blocked per profile (`ticket_status` on the profile; `isAllowedStatus`, `CommonITILObject.php:3886-3906`). There is no fixed state machine in code: it is an N×N matrix per role.
- **Automatic:**
  - **New → Assigned** when someone (technician, group or supplier) is assigned and the status is still "new" (`CommonITILObject.php:2333-2343`, `2369`, `2399`, `9718-9735`).
  - **→ Pending or → Solved** records `begin_waiting_date`. On **leaving** Pending, the waiting time is added up (computed against the calendar) and the SLA deadlines are pushed forward (`CommonITILObject.php:2700-2830`). Entering Pending also deletes scheduled SLA escalations (`SLA::deleteLevelsToDo`, `:2818-2822`).
  - **Solved → Closed** by cron after `autoclose_delay` **business** days, configured per entity and respecting the calendar (`Ticket::cronCloseTicket`, `Ticket.php:5149-5200`).
  - **Reopening**: a followup on a solved or closed ticket reopens it (`getReopenableStatusArray` = Closed, Solved, Pending, Observed; `CommonITILObject.php:1281-1284`). An e-mail reply to an existing ticket becomes a followup with `add_reopen` (`MailCollector.php` in `buildTicket`, ~line 1300).

### 2.3 Approval (validation)
**[Direct reading]**
- An approval request is a record in `glpi_ticketvalidations` (`glpi-empty.sql:7869`) with:
  - requester (`users_id`) and target (`itemtype_target`/`items_id_target`, user or group);
  - submission and answer comments;
  - `status`: 2 = waiting, 3 = accepted, 4 = refused (`CommonITILValidation.php:64-67`);
  - dates and `last_reminder_date` (there is a reminder cron, `CommonITILValidationCron::cronApprovalReminder`).
- **Validation steps** (`glpi_itils_validationsteps`, `glpi-empty.sql:7920`): each step has `minimal_required_validation_percent`. The step status is computed as follows (`ITIL_ValidationStep::getStatus`, `ITIL_ValidationStep.php:175-205`):
  - required percentage = 0: 1 acceptance (or 1 refusal) is enough;
  - % accepted ≥ required: **accepted**;
  - % accepted + % waiting ≥ required: **waiting**;
  - otherwise: **refused**.
- The consolidated result goes to `tickets.global_validation` (`CommonITILValidation.php:427, 588, 2178`).
- The UI warns when trying to solve or close a ticket with a pending approval (`alertValidation`, `:2004+`).

---

## 3. Assignment, followups, tasks, solution and closing

**Assignment** [Direct reading]:
- Actors are N:N and a ticket can have several assigned technicians and groups.
- Relevant rights (`Ticket.php:106-112`): `ASSIGN` (assign others), `STEAL` (take a ticket from someone else), `OWN` (take it for oneself), `CHANGEPRIORITY`, `READNEWTICKET`.
- Assigning triggers a forced notification (`_forcenotif`) and the New → Assigned transition.
- The **first response** ("take into account") is recorded in `takeintoaccountdate` and `takeintoaccount_delay_stat` on the first update made by a technician (`Ticket::updateDateMod`, `Ticket.php:1967-1990`). The delay is computed **against the TTO SLA calendar**, or in elapsed time if there is no calendar (`computeTakeIntoAccountDelayStat`, `Ticket.php:1335-1357`).

**Followups** (`glpi_itilfollowups`, `glpi-empty.sql:8911`):
- text, author, editor, `is_private` (internal note), source (`requesttypes_id`) and timeline position;
- a followup without text is not allowed (`ITILFollowup.php:424-435`), except for the special actions:
  - `add_close`: the requester approves the solution; the default text is "Solution approved" (`:448-456`);
  - `add_reopen`: reopening or refusing the solution **requires a justification** (`:462-483`).

**Tasks** (`glpi_tickettasks`, `glpi-empty.sql:7624`):
- category, text, `is_private`, `actiontime` (time spent), `begin`/`end` (planning), responsible technician and group;
- `state`: 0 = information, 1 = to do, 2 = done (`Planning.php:111-113`).

**Solution** (`glpi_itilsolutions`, `glpi-empty.sql:7185`):
- solution type, text, author, approval `status`, `users_id_approval` and `date_approval`;
- a 2nd solution is not accepted if the ticket is already solved (`ITILSolution.php:267-275`);
- **solution status** (`ITILSolution.php:276-299`):
  - stays **"Waiting for approval"** if the entity has `autoclose_delay ≠ 0`;
  - becomes **"Accepted"** directly if `autoclose_delay = 0` (immediate closing).
- **Acceptance by the requester**: a followup with `add_close` marks the latest solution as ACCEPTED and closes the ticket (`CommonITILObject.php:2873-2890`).
- **Refusal**: if the ticket moves from Solved or Closed to an open status, the latest solution becomes REFUSED and the satisfaction survey is deleted (`CommonITILObject.php:2838-2870`).
- **No answer**: the cron closes the ticket after N business days (section 2.2).

---

## 4. SLA/OLA: TTO, TTR and business hours

**[Direct reading]**

**Model**
- An SLM (service level management) groups SLAs (commitment to the customer) and OLAs (internal commitment).
- An OLA has `groups_id`, i.e. it is a commitment of a technical group.
- Tables `glpi_slas` (`glpi-empty.sql:6870`) and `glpi_olas` (`:6898`).
- Each SLA/OLA has:
  - `type`: TTR = 0 (time to resolve) or TTO = 1 (time to own) (`SLM.php:51-52`);
  - `number_time` + `definition_time`: minute, hour, day or month (`LevelAgreement.php:182-190`, `614-625`);
  - `calendars_id` or `use_ticket_calendar`;
  - `end_of_working_day`: the deadline falls at the end of the business day.

**Deadline computation** (`LevelAgreement::computeDate`, `LevelAgreement.php:675-707`)
- With a valid calendar: `Calendar::computeEndDate(start, duration, additional_wait, work_in_days, end_of_working_day)`.
- For day and month, it counts **business days** instead of 24 elapsed hours (`work_in_days`).
- Without a calendar: adds elapsed time.
- Accumulated waiting (`sla_waiting_duration`) is added as extra delay, i.e. Pending "freezes" the clock (`Ticket.php:487-492`).

**Calendar**
- `glpi_calendars` + `glpi_calendarsegments` (`glpi-empty.sql:417`): one `begin`–`end` range per **weekday**, possibly several per day (e.g. 08–12 and 13–18).
- Daily duration cache (`cache_duration`).
- Functions: `isAWorkingDay`, `isAWorkingHour` and `getActiveTimeBetween`, which returns the business seconds between two dates (`Calendar.php:295-438`).

**Holidays**
- `glpi_holidays` (`glpi-empty.sql:3386`) has `begin_date`, `end_date` and `is_perpetual`.
- A perpetual holiday compares only month and day and repeats every year (`Calendar::isHoliday`, `Calendar.php:249-283`).
- Holidays are linked to calendars (`Calendar_Holiday`).

**Escalation**
- SLA/OLA **levels** (`SlaLevel`, `OlaLevel`) are **rules** (they inherit from `RuleTicket`, `LevelAgreementLevel.php:45`).
- Each level has an `execution_time` relative to the deadline, which can be negative (before it is due) or positive (after), plus criteria and actions: reassign, change priority, notify, etc.
- The `slaticket` cron runs the levels whose date has passed (`SlaLevel_Ticket::cronSlaTicket`, `SlaLevel_Ticket.php:164-200`).
- Assigning an SLA to a ticket is normally done by business rules (by category, type, entity…).

---

## 5. Priority (urgency × impact) and categories

**[Direct reading]**
- Urgency, impact and priority range from 1 to 5: very low, low, medium, high, very high (`src/Glpi/Urgency.php:38-44`). Priority also has level 6, "Major", which can be enabled.
- `computePriority(urgency, impact)` looks up a **configurable matrix**. If the combination is not in the matrix, it uses `round((u+i)/2)` (`CommonITILObject.php:3313-3318`).
- The default matrix (`install/empty_data.php:262`; rows = urgency, columns = impact):

|U\I|1|2|3|4|5|
|---|---|---|---|---|---|
|1|1|1|2|2|2|
|2|1|2|2|3|3|
|3|2|2|3|4|4|
|4|2|3|4|4|5|
|5|2|3|4|5|5|

- `urgency_mask` and `impact_mask` (value 62 = levels 1..5) define which levels are shown to the user (`empty_data.php:263-264`).
- **ITIL categories** (`glpi_itilcategories`, `glpi-empty.sql:4113`):
  - hierarchical tree (parent `itilcategories_id`, `completename`, `level`) with `code`;
  - default responsible technician and group (`users_id`, `groups_id`), used for auto-assignment;
  - templates per type (incident/request);
  - flags for where the category appears (`is_incident`, `is_request`, `is_problem`, `is_change`, `is_helpdeskvisible`);
  - linked knowledge base article.

---

## 6. E-mail collection (mail collector)

**[Direct reading]** Configuration in `glpi_mailcollectors` (`glpi-empty.sql:4468`):
- IMAP/POP server, login and password;
- **accepted** and **refused** folders (`MailCollector.php:134-135`);
- `filesize_max` (default 2 MiB);
- `requester_field`: the requester comes from **From** or from **Reply-To** (`:138-139`);
- `add_to_to_observer` / `add_cc_to_observer`: To/Cc recipients become observers;
- `collect_only_unread`, `create_user_from_email`, `use_mail_date`.

**Flow** (`collect` at `:616`, `buildTicket` at `:1037`, `mailgate` cron at `:1985`):
1. **Anti-loop**:
   - a message whose `Message-ID` indicates it came from this same instance is discarded (`isItilNotificationFromSelf`, `:2394-2433`);
   - **blacklisted** senders, including the collector's own address, are discarded (`buildTicket` ~`:1060-1071`).
2. **Requester**: the user is looked up by e-mail and created if `create_user_from_email` is on. If not found, the ticket keeps an alternative e-mail, as an anonymous requester.
3. **Threading** (`getItemFromHeaders`, `:2263+`):
   - looks for a ticket ID in `In-Reply-To`/`References`, in the Message-ID format the system itself generates, and then in the **subject** (tag `[GLPI #id]`, configurable per entity, `:2341-2366`);
   - if found, the e-mail becomes a **followup**, reopening the ticket (`add_reopen`);
   - quoted content between the "reply above this line" marker lines is removed;
   - the author must have permission to reply (or be a supplier, or the ticket's alternative e-mail); otherwise the e-mail is refused (`:~1170-1185`).
4. **New ticket**:
   - title = cleaned subject; body = cleaned HTML;
   - urgency = 3; source = "E-mail" (`RequestType::getDefault('mail')`);
   - `_auto_import = 1`, which disables template-required fields.
5. **Business rules**: `RuleMailCollectorCollection` decides entity, refusal with or without automatic reply, etc. Then ticket rules (`RuleTicket`) set category, assignment and SLA.
6. **Attachments**:
   - extracted recursively from the MIME parts (`getRecursiveAttached`, `:1621`);
   - limited to `filesize_max`;
   - name validated against the list of allowed types (`Document::isValidDoc`); if the name is invalid, it tries `doc_N.<subtype>`;
   - inline images are converted into references in the HTML body.
7. **Rejected e-mails** are kept in `NotImportedEmail`, with a reason, and can be reimported manually (`deleteOrImportSeveralEmails`, `:490`). The summary is logged as: "available / already imported / retrieved / refused / errors / blacklisted".

---

## 7. History and audit

**[Direct reading]**
- `glpi_logs` (`glpi-empty.sql:4442`) is a **generic history** table, with one row per field change: `itemtype`, `items_id`, `id_search_option` (which field), `old_value`/`new_value` (text, 255 chars), `old_id`/`new_id`, `user_name`, `date_mod`, `linked_action`.
- `linked_action` classifies the event (`Log.php:50-80`): creation (20), deletion and restore (13/14), add, update or remove sub-item (17–19, e.g. followup, task), relations (15/16/21), webhook sent (28) and others.
- Ticket has `dohistory = true` (`Ticket.php:74`). `Log::constructHistory` compares old and new values on each update (`Log.php:139`).
- The ticket **timeline** (followups, tasks, solutions, validations and documents) is a separate view (`getTimelineItems`, `CommonITILObject.php:7579`). The log is the technical field trail.

---

## 8. Visible security controls

**[Direct reading]**

**CSRF**
- In GLPI 12, the token functions (`Session::getNewCSRFToken/checkCSRF`) are **deprecated and do nothing** (`Session.php:1785-1840`).
- Current protection is based on **origin headers** (`src/Glpi/Http/CsrfChecker.php`), applied by a kernel listener (`Kernel/Listener/ControllerListener/CheckCsrfListener.php`):
  - methods without a body (GET, HEAD…) pass without checks;
  - `Sec-Fetch-Site` accepts only `same-origin` or `none` and refuses `same-site` and `cross-site`;
  - if that header is missing, `Origin` must match `Host`;
  - if both are missing, the request is treated as not originating from a browser and passes.

**HTML sanitization**
- `RichText::getSafeHtml` uses the Symfony HtmlSanitizer with an allowlist (`src/Glpi/RichText/RichText.php:66-81, 588-700`).
- Ticket and followup content is sanitized HTML. E-mail content also goes through `cleanContent`.

**Uploads and documents**
- **Allowlist by extension** in the `glpi_documenttypes` table, with `is_uploadable` default 1 (`glpi-empty.sql:2809`), checked in `Document::isValidDoc` (`Document.php:1439-1475`). Extensions can also be defined by regex.
- The installation default **allows** 73 types, including `svg`, `html`, `xls/xlsx`, `ods`, `csv` (`install/empty_data.php:2165-2531`). In other words, GLPI does **not** block SVG or spreadsheets by default.
- Mitigation is at **delivery** (`Toolbox::getFileAsResponse`, `Toolbox.php:~561-640`):
  - only `image/*` **except SVG** and `application/pdf` are served inline;
  - everything else goes out as `Content-Disposition: attachment`;
  - always with `X-Content-Type-Options: nosniff`;
  - the MIME type is normalized, because it may come from the client;
  - the code comment cites issue #3873 about SVG as an attack vector.
- **Images**: extension allowlist (bmp, gif, jpeg, jpg, png, webp) + signature check with `exif_imagetype`, since the extension alone "can be faked" (`Document.php:78-85, 1667-1690`).
- Files are stored by **SHA-1** in a dedicated directory outside the webroot (`getUploadFileValidLocationName`, `Document.php:1353`), with deduplication.
- Sensitive document fields (`filename`, `mime`, `filepath`, `sha1sum`) cannot be overwritten via input (`Document.php:1906`).

**Permissions**: access control uses granular rights per profile and per entity (e.g. `READMY`, `READGROUP`, `READASSIGN`, `ASSIGN`, `STEAL`, `OWN`; `Ticket.php:106-112`).

---

## 9. What is worth reusing for our MVP

The MVP has: pending → in_progress → concluded | rejected; automatic priority flag if nobody takes the ticket within X business minutes; manual entry by IT in phase 1; Gmail/Google Chat bot in phase 2; careful handling of attachments.

1. **State mapping**:
   - our `pending` corresponds to GLPI's **New** (nobody has taken it), not to its "Pending/Waiting", which means "paused waiting for a third party". **Watch the naming** in the UI and in code;
   - `in_progress` ≈ Assigned;
   - `concluded` ≈ Solved+Closed merged;
   - `rejected` is a terminal state of **ours** that GLPI does not have. I recommend requiring a reason, as GLPI does for reopening or refusing a solution.
2. **Automatic transition on take-over**: when a technician takes the ticket, move it to `in_progress` and record `taken_at` (equivalent to `takeintoaccountdate`). This gives us TTO for free.
3. **Priority flag by TTO in business minutes**, inspired by SLA TTO + escalation level:
   - store `take_deadline = computeBusinessEnd(opened_at, X min)`, computed on creation;
   - a periodic job sets `is_priority = true` when `now > take_deadline` and the ticket is still `pending`;
   - it is the same idea as the `slaticket` cron with `execution_time` relative to the deadline.
4. **Simple calendar**: ranges per weekday (several per day, for lunch) + a holidays table with a "perpetual" flag (day/month). We need two pure, testable functions:
   - `businessSecondsBetween(a, b)`;
   - `addBusinessTime(start, duration)`.

   Implement from scratch in TypeScript. These are the concepts, without copying code.
5. **Priority = urgency × impact matrix**, configurable (3×3 is enough for the MVP), with the "average of the two" fallback. The automatic flag can **raise** the priority, recording it in the history.
6. **Minimums on creation**: only the description is required; the title is derived from the start of the description if empty. Good for quick manual entry by IT.
7. **Actors as an N:N relation with a role** (requester, assignee, observer) and an "alternative e-mail" for a requester without an account. This will be useful in phase 2 (Gmail).
8. **Separate timeline and history**:
   - comments table with `is_private` (internal note × visible to the requester);
   - generic audit table (`entity, id, field, old_value, new_value, user, date, action`), written on every change of status, priority and assignee.
9. **Attachments**, doing **better** than GLPI's default:
   - allowlist by extension **and** magic-byte check;
   - store outside the webroot with name = hash;
   - always serve with `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`;
   - inline only for PNG, JPEG, WebP and PDF;
   - **SVG, HTML and spreadsheets left out of the allowlist in the MVP**, or accepted only as a quarantined download;
   - size limit.
10. **Header-based CSRF**: checking `Sec-Fetch-Site`/`Origin` on methods with a body is a simple, modern model for our own API. Together with `SameSite=Lax/Strict` cookies, it removes the need for tokens.

## 10. What to leave for later

- **Phase 2, Gmail/Google Chat bot**, reusing the mail collector concepts:
  - **anti-loop**: ignore messages generated by the system itself (own Message-ID) and a blacklist containing our own address;
  - **threading**: `In-Reply-To`/`References` first, then the `[#123]` tag in the subject; a reply becomes a comment and reopens the ticket if applicable;
  - remove quoted text ("reply above this line");
  - an unknown requester becomes an alternative e-mail;
  - a "not imported e-mails" queue with a reason;
  - do not enforce required fields on automatic imports.
- **Multi-step approval with minimum percentage**: for the MVP, a `rejected` state with a reason is enough.
- **Solution with requester acceptance + auto-close after N business days**: useful later, once there is a requester portal.
- **SLA pause in the "waiting for third party" state** (`sla_waiting_duration`): only when we create that state.
- SLA separate from OLA, multiple escalation levels with rule-based actions, TTR with a resolution deadline.
- Generic rules engine (category → assignee/SLA): for the MVP, a fixed category → responsible group mapping is enough.
- Transition matrix configurable per profile, multi-entity, ticket templates, tasks with planning and time spent, satisfaction survey, knowledge base.

---
*Generated from static analysis of the official GLPI 12.0.3 package (SHA-256 above). No code from the package was executed.*
