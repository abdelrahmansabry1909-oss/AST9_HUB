# AST9 Health Hub — Project Index

> Control-baseline entry point. This is a **map**, not the source of truth for every
> detail — it links to the canonical deep-dive docs. Created in Phase R0
> (2026-06-27) to stop project context from being lost between phases.

---

## 1. Project purpose

AST9 Health Hub ("NeuCore") is a **rehab + athletic coaching SaaS**. A single owner
(admin) runs the platform; coaches manage their assigned clients; clients follow
assigned programs, log workouts, and communicate with their coach. The app is a
vanilla-JS single-page authenticated shell (`app.html`) backed by Supabase
(Postgres + RLS + edge functions), deployed as a static site on GitHub Pages.

- **Live site:** `https://abdelrahmansabry1909-oss.github.io/AST9_HUB/`
- **Repo:** `abdelrahmansabry1909-oss/AST9_HUB`
- **Production Supabase project ref:** `byquokhcbagofshsclfy` (Postgres 17.6, eu-central-1)

## 2. Current production status

> **As of 2026-12-13**, `origin/main` @ `51f80e4` · 74 migration files (75 with
> PR #249) · 11 edge functions · 398 unit tests (404 with PR #249). Deployed to
> GitHub Pages on merge. Production, read live on 2026-12-12: 68 of 68 public
> tables have row-level security, 175 policies, 3 scheduled jobs; 11 accounts
> (1 admin, 2 coaches, 8 clients), 8 of which have ever signed in, none since
> 8 November; security advisor 29 warnings and 0 errors after the 2026-12-13
> migrations.
>
> *Previous snapshot, 2026-08-27:* `origin/main` @ `73be2be` · 73 migrations ·
> 11 edge functions · 390 unit tests.

**Landed 2026-11-04 to 2026-12-13** (no feature merges since 2026-08-31):

- **Guard skill pack complete** (PR #241): all ten AST9 guards are now tracked
  under `docs/claude-skills/ast9-skill-pack/`, including the Supabase and
  payments guards that existed only in gitignored runtime folders.
- **Two production security fixes, applied 2026-12-13** (DEV_LOG SEC1 and SEC2,
  ISSUE_LOG #30): `ensure_subscription_notifications` now checks its caller
  (PR #248, merged), and `notify()` can no longer be executed by signed-in users
  because it trusted a caller-supplied actor (PR #249, pending merge so `main`
  matches production). Both were rehearsed in aborted transactions first.
- **Corrections to the August picture:** the manual payment path is live (link
  set, 8 of 8 tiers active, 2 requests handled); one assessment with upper-body
  data exists; the system-RPC authorization suite is merged, not pending.

**Landed 2026-08-27** (PR #210 `fe86f45`, PR #211 `7d90139`, PR #212 `73be2be`)
— the assessment now survives being saved:

- **21 columns added to `rehab_objective_assessments`** and applied to
  production (migration `20260809000000`, version pinned by hand). 72 → 93
  columns, 17 rows hash-verified unchanged.
- **The write path now ships 70 columns**, up from 45 — including
  `shoulder_extension_left/right` and `ankle_supination_left/right`, which had
  columns since the table was created and were discarded on every save.
- **The upper body drives the 3D body map**, and lumbar norms are Neumann
  50°/15° across all four sources (owner ruling).
- **A failed save is no longer silent.** `supabase-js` returns `{ error }`
  rather than throwing and no insert checked it, so an RLS denial looked
  identical to success. See [ISSUE_LOG.md](ISSUE_LOG.md) #29.
- **Open:** no assessment has been saved since, so production holds 0 rows with
  upper-body data. Nobody has signed in — [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) L23.

**Landed 2026-08-26** (PR #207 merge `b07a8b4`, PR #208 merge `cb6a553`,
PR #209 merge `b98bf9a`) — frontend only, no database, edge-function or auth change:

- **Full-body movement analysis.** The analysis had been lower-body-only because
  the two gait engines had drifted apart and the missing rules were every spine
  and shoulder rule — not, as previously recorded, because of a source-scope
  limit. Engines levelled, three dead-on-supply rules repaired, upper-body fields
  delivered to scoring, and a new cross-region integration engine added. Visible
  deficit cards went from 4 to 10. See [ISSUE_LOG.md](ISSUE_LOG.md) #26.
- **Folding result panels**, toggled by the whole panel header.
- **Scapular activation chart** (PR #209) — the upper-body activation axis.
- **Known gap:** the new upper-body measurements are scored and charted but
  **never stored** — see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) L21.

**Landed 2026-08-02 → 08-03** (see [DEV_LOG.md](DEV_LOG.md) O2, BK1, FK1, DS1,
RPM2, BIZ1 for the detail):

- **Applied to production:** the account-deletion foreign-key rules (deletion had
  never worked for a real user), the D11/L12 client write gate (27 restrictive
  policies, previously merged but dormant), and `rpm_phases.duration_weeks`.
- **Observability is live:** Sentry carries the real commit SHA as its release,
  and an issue alert rule emails on new production issues — delivery verified.
- **Design system reskin:** the webfont is finally delivered, the token layer is
  consolidated (86 `!important` custom properties → 0), and the porcelain light
  ramp is live. `PRODUCT.md` and `DESIGN.md` are at the repo root.
- **The RPM graph is now a horizontal timeline**, not a diagonal — see
  [DECISIONS.md](DECISIONS.md) D13.

- **Rehab platform = the production focus.** It is the shipped, in-use product:
  assessments, programs, workout tracking, appointments, community, exercise
  library, coach/admin business tracking.
- **Athletic Performance = admin-only locked preview.** As of PR #72 (R1A) the
  Athletic lane is gated to `admin` only. Coaches see a `Performance 🔒` switcher
  that opens a "locked" modal; clients never see the switcher. It is **not
  production-ready** and is not exposed to coaches or clients.

## 3. Important phases completed (high level)

See [DEV_LOG.md](DEV_LOG.md) for the full chronological log with PRs/commits.

- Rehab core: assessments, body-map/gait, programs (Feature 6 modes), workout
  tracking, progression engine, appointments (Feature 7), community + privacy,
  coach packages/billing foundation, admin business tracking (Phase 9),
  email-auth productionization (Phase 12), system exercise library (Phase 13).
- Program versioning: effective-date program versions (E1b-1 / E1b-2).
- Athletic Performance lane: service shell (F1) → assessment foundation +
  UI (F2) → movement observations schema + RLS hardening + UI (F3) → save-payload
  hotfixes (#69–#71) → admin-only lock (R1A / #72).

## 4. Current next roadmap

- **P3A authenticated verification:** the isolated staging project is provisioned
  (P3A-2C) with five synthetic fixtures, and four database-level authorization
  suites are on `main` (subscriptions, system RPCs, workout writes, client
  writes) with a manual workflow. Browser-level write specs for assessment save,
  program publish and workout completion are still pending, and staging has no
  Edge Functions deployed (L11).
- Legal acceptance is backend-persisted and versioned. Final lawyer review of the
  legal document text and release procedure remains required before public launch.
- **Payments:** the provider-neutral foundation and the manual InstaPay
  request/approval layer are live and have been used (2 requests, 1 approved,
  1 rejected). **No provider is live.** Paymob work is postponed until the owner
  explicitly resumes it. See `BUSINESS_MODEL_AUTH_BILLING_PLAN.md`.
- Athletic Performance stays frozen as an admin-only preview until fully smoked.

### What is missing, in priority order (2026-12-13)

Nothing below is a hidden defect; each is tracked. Detail in
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

**Before the beta continues**

1. **The backup has never been restored** (L17). Owner: link the CLI, take one
   backup, restore it into the isolated staging project, record the time.
2. **No signed-in session has seen the recent assessment, timeline or sign-in
   code** (L23, L14, L1, L8). One run as coach, client and admin closes it.
3. **Leaked-password protection is off** (security advisor, 2026-12-12). The
   Phase 12 email-auth checklist listed it, so re-check its other items too.
4. **Two August owner clean-ups are unconfirmed** (ISSUE_LOG #23): rotate the
   exposed `cli_login_*` token and delete the synthetic Sentry test issue.

**Before a public paid launch**

5. **Legal text needs a lawyer** (L3). The longest lead item; start early.
6. **Payments depend on the owner checking each transfer by hand** (L4). Decide
   between staying manual with a cap on coaches and resuming Paymob.
7. **Alerting lives only in the Sentry dashboard** (L16). The scheduled health
   check is the one automated detector and it does not check the rule.
8. **Write flows have no browser-level tests** (L1, L8, L11).

**Hardening**

9. **Function permissions: production parity with the ACL manifest is
   unverified** (L13, ISSUE_LOG #16). One repository migration,
   `20260730100000` (revoke `service_role` on the role predicates), is **not
   applied** to production and is the only repo version missing from the
   registry. A bulk push would apply it unexpectedly.
10. **Open pull requests:** #249, four Dependabot updates (supabase-js, chart.js,
    three.js, dev dependencies) and the dashboard KPI card fix #231.

**Closed since August:** the plain-script parse gate (L15), the inactive-client
write gate (L12, applied 2 August), and the `notify()` actor-spoof hole
(ISSUE_LOG #30, applied 13 December).

## 5. Agent boundaries (mandatory)

| Agent | Owns |
|---|---|
| **Claude** | Audit and verification, **plus** backend, auth, data contracts, RLS, migrations, security and CI/test infrastructure (absorbed the Codex lane on 2026-07-27). Writes the plan and the ready-to-paste prompt for every frontend task, then audits the result — but never implements frontend itself (2026-08-01). |
| **Codex** | Dormant. Delegated backend implementation only, on an approved brief, when explicitly dispatched. |
| **Antigravity** | Frontend / UI / CSS / visual screens / interaction polish — implements from Claude's plan. |

**Delivered work is audited by measurement, never by report** — see
[DECISIONS.md](DECISIONS.md) D14 and [ISSUE_LOG.md](ISSUE_LOG.md) #22 for why
that rule exists.

Strict no-overwrite rule between all agents. See `AI_WORKFLOW_GUARDRAILS.md` (repo
root) and the `.claude/skills/ast9-*` guard pack for the enforced detail.

## 6. The control-baseline doc set (this folder)

| Doc | Purpose |
|---|---|
| [PROJECT_INDEX.md](PROJECT_INDEX.md) | This map |
| [DEV_LOG.md](DEV_LOG.md) | Chronological log of completed phases (PR/commit/files/verification) |
| [ISSUE_LOG.md](ISSUE_LOG.md) | Real bugs: symptom → root cause → fix → verified → remaining |
| [NOT_A_BUG.md](NOT_A_BUG.md) | Intended behaviors that look like bugs |
| [DECISIONS.md](DECISIONS.md) | Product/technical decisions of record |
| [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) | Honest current limitations |
| [TECH_STACK.md](TECH_STACK.md) | Languages, technologies, file groupings |
| [REPO_MAP.md](REPO_MAP.md) | Repository structure map |
| [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) | Incident playbook: severity levels, rollback, health checks, owner notification |
| [RUNBOOK.md](RUNBOOK.md) | Quick ops cheat-sheet: `ops_health_snapshot()`, deploy/asset checks, cron health |

## 7. Canonical deep-dive docs (repo root — pre-existing, not duplicated here)

These remain the detailed source of truth; the docs above index and summarize them:

- `README.md`, `PROJECT_STATUS.md`, `FEATURE_STATUS.md` — current shipped state.
- `ArchitectureDecisionRecords.md`, `Development.md`, `Documentation.md` — architecture/dev.
- `FEATURE_6_ARCHITECTURE.md`, `FEATURE_7_ARCHITECTURE.md`, `FEATURE_8_PROPOSAL.md`,
  `PHASE12_EMAIL_AUTH_PRODUCTIONIZATION.md`, `PHASE13_SYSTEM_EXERCISE_LIBRARY.md` — per-feature detail.
- `BUSINESS_MODEL_AUTH_BILLING_PLAN.md`, `LOAD_TEST_STAGING_PLAN.md`, `SMOKE_TEST_PLAN.md` — ops/business.
