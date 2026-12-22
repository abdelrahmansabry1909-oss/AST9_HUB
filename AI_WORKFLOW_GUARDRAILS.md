# AI_WORKFLOW_GUARDRAILS.md

**Status:** Mandatory. This document defines the required development workflow for this project going forward. It applies to every contributor and every AI agent working in this repository.

**Purpose:** Make all future work **stable, guarded, testable, and production-safe**. The cost of a careless change to this codebase (auth, RLS, subscriptions, coach/client visibility, live GitHub Pages deploy) is high. These guardrails trade a little speed for predictability and safety.

**Project context (ground truth):**
- Static front end: vanilla-JS IIFE modules (`window.*` globals) + Supabase JS + Three.js + Chart.js, built with **Vite** (multi-page: `index.html` landing + `app.html` app).
- Build: `npm run build`. Syntax gate: `node --check <file>`.
- Deploy: pushing to **`main`** triggers `.github/workflows/deploy.yml` → GitHub Pages at `https://abdelrahmansabry1909-oss.github.io/AST9_HUB/`. There is no separate staging deploy.
- Backend: Supabase (Postgres + RLS + Edge Functions + pg_cron). Live verification is done against the project DB.
- Guard skills: the general-purpose pack (`clean-code-guard`, `docs-guard`, `test-guard`, `woo-guard`, `wp-guard`) plus the seven project-authored AST9 skills, whose canonical tracked copy is [`docs/claude-skills/ast9-skill-pack/`](docs/claude-skills/ast9-skill-pack/README.md). Runtime copies live in gitignored paths (`.claude/skills/`, `.agents/skills/`), so the `docs/` tree is the source of truth.
- There **is** an in-repo test suite: `npm run test:unit` (142 tests) plus a Playwright smoke project (`npm run test:smoke:public`). It covers migrations, RLS contracts, ACL manifests and guards — it does **not** execute any `js/*.js` UI module, so behavioural UI verification still requires a browser harness. A green suite is not evidence that a UI change works.

---

## 1. Phase Discipline

Every task is handled as a **single phase**. For every phase, in order:

1. **Understand scope.** Restate the objective in your own words.
2. **Confirm affected files/modules.** Name them before editing.
3. **Make the smallest safe change** that satisfies the objective.
4. **Verify** (see §3).
5. **Run guard-skills** (see §4).
6. **Fix only real findings.**
7. **Commit** (see §6).
8. **Stop and wait for approval** before the next phase.

Rules:
- **No multi-feature batches.** One logical change per phase.
- **No silent scope expansion.** If you discover adjacent work, report it and ask — do not fold it in.

---

## 2. Before Coding

Before writing any implementation, **state explicitly**:

- **Objective** — what this phase delivers.
- **Files likely affected** — the modules/files you expect to touch.
- **Data / RLS / Edge impact** — any database, policy, or edge-function effect (or "none").
- **Risk level** — Low / Medium / High, with a one-line reason.
- **Verification plan** — exactly how §3 will be satisfied for this phase.

**Architecture-first gate.** If the task touches any of:
**database · RLS · Edge Functions · auth · subscriptions · payments · user roles · production security**

then:
- Present the **architecture/design first** (no implementation code).
- **Wait for explicit approval.**
- **No direct coding until approved.**

## 2A. Fixes: never act directly without a plan (every fix, no exceptions)

Owner rule, 2026-12-22: **never act directly on a fix without a plan.** It applies to every fix, whatever its size: a bug, a cosmetic change, an audit follow-up, a revert, a "one-liner". A fix that looks too small to plan is the case this rule exists for.

1. **Understand first.** Find every layer, caller and convention involved before the first edit. A fix applied to one layer of something several layers draw or compute has failed before (the Form Check leg overlay, 2026-12-22: three layers, three wrong patches).
2. **Plan.** Get a written plan from an independent planner (an Opus subagent, read-only) and the advisor's review. The plan names the files and functions, the smallest diff, the tests that fail if the fix regresses, and how it will be verified.
3. **Owner sign-off** when the fix changes what the owner or a user sees: show the plan and wait for an explicit yes.
4. **Build** exactly the plan. If the work shows the plan is wrong, stop and re-plan; do not improvise.
5. **Audit.** An independent audit of the diff runs before any commit.
6. **Evidence.** A screenshot of an invented or synthetic input is labelled synthetic and is never reported as a pass. Real-device behaviour that was not run is reported as `NOT RUN`.
7. Push, PR, merge and production each still need explicit owner approval (§7, §8).

---

## 3. Required Verification After Every Phase

Always run the checks relevant to what changed:

- **`node --check`** on every changed JS file. *(always, if any JS changed)*
- **`npm run build`** must pass. *(always, for any front-end change)*
- **Route / regression check** relevant to the phase (e.g. loaders, nav links, exports intact, no orphaned routes).
- **Browser smoke test** if UI changed (drive the real module behavior; confirm zero console errors / unhandled rejections).
- **Live DB verification** if database/RLS behavior changed (query the live DB; confirm policies behave as intended for each role).
- **Edge-function probe** if edge functions changed (invoke and confirm auth gating + expected response).

A phase is not "done" until its applicable checks are green.

---

## 4. Mandatory Guard-Skills Review

After implementation and **before commit**, run the applicable guard-skills.

- **Always:** `clean-code-guard`.
- **When relevant:**
  - `docs-guard` — if documentation changed.
  - `test-guard` — **only if real in-repo tests exist** (none today; skip until they do).
  - `wp-guard` / `woo-guard` — **not applicable** unless WordPress/WooCommerce is introduced.

**Order of application (strict):**
1. **Mechanical verification first** (§3 — `node --check`, build, smoke).
2. **Architecture / code review** (clean-code-guard: naming, functions, SOLID, DRY/KISS/YAGNI).
3. **AI-failure-mode review** (clean-code-guard: swallowed errors, defensive guards, premature abstraction, dead code, hallucinated APIs, mock/"success" fixtures, plausible-but-wrong code, speculative config).
4. **Docs review** (docs-guard) if relevant.

Discipline:
- **Only fix real findings.**
- **Do not invent cleanup work.**
- **Do not refactor stable code unnecessarily.**
- **Do not use guard-skills as an excuse to expand scope.**

---

## 4A. Frontend task system (every UI change, no exceptions)

Owner rule, 2026-12-15: every frontend task runs this fixed sequence and uses **all** the frontend skills. A task that skips a step reports it as `NOT RUN` with one line of why.

1. **Plan first.** State the plan before touching code. Load `impeccable` (product register, `PRODUCT.md`) and read an existing file of the surface being changed. Keep Porcelain: no new colour, font, shadow or radius; reuse existing classes and tokens.
2. **Design.** Run `ui-ux-pro-max` and `impeccable` (shape/craft) so the result is premium, calm and mobile-first. Prove every class, token and element id exists before using it.
   - **Premium pass.** Every UI change must reach premium polish (depth, hierarchy, motion, states) using only existing tokens and classes: calm, not decorative, reduced-motion safe. The plan names the premium detail before it is built (owner rule, 2026-12-22).
3. **Build** in the smallest diff that works. Panels are `.card`, buttons `.btn-*` with no inline colour or radius, pills `.badge` + `.nc-tone--*`; check the result in client Dark and client Light. `tests/unit/js-colour-tokens.test.js` ratchets ink-coloured panel backgrounds and inline-styled `.btn` elements.
4. **Run it.** Call the real changed functions in a browser (stub `sb` / `Auth` if needed), exercise allowed and denied paths, check 375, 390, 414, 768 and desktop widths, zero console errors, bump the `?v=` token for every changed `js/*.js`.
5. **Skill audit.** `ast9-frontend-delivery-guard`, `ast9-frontend-launch-guard` (landing / nav / sign-in), `clean-code-guard`, `test-guard` (any test touched), `design:accessibility-review`, `design:ux-copy`, `impeccable audit`. Fix real findings only.
6. **Gates.** `npm run test:unit` and `npm run build`.
7. **Report honestly.** Say what was run and what was not (real device, real authenticated smoke). Push, PR, merge and production each need explicit owner approval.

---

## 5. Required Guard Prompt After Every Phase

Run this checklist verbatim after every implementation phase:

> **Phase implementation complete.**
>
> Before committing:
> 1. Run the applicable guard-skills review.
> 2. Use:
>    - `clean-code-guard`
>    - `docs-guard` if docs changed
> 3. Apply the guards properly:
>    - mechanical verification first
>    - then architectural / code review
>    - then AI-failure-mode review
> 4. Only fix **REAL** findings.
> 5. Do not invent cleanup work.
> 6. Do not refactor stable code unnecessarily.
> 7. Re-run:
>    - `node --check`
>    - `npm run build`
>    - smoke verification if needed
> 8. Then provide:
>    - findings by severity
>    - what was fixed
>    - what was intentionally left
>    - final readiness verdict
>
> **Do not start another feature until the phase is approved.**

---

## 6. Commit Rules

Every commit must be:
- **one logical phase**,
- **small enough to review**,
- **verified before commit**,
- **described clearly**.

**Commit message format:**
- `feat(scope): ...`
- `fix(scope): ...`
- `chore(scope): ...`
- `docs(scope): ...`
- `security(scope): ...`

**Never commit:**
- unrelated files,
- local temp files,
- generated artifacts (unless explicitly required),
- secret values,
- accidental tool files (e.g. `.agents/`, `skills-lock.json`, smoke harnesses, lockfiles for local tooling).

Stage files **explicitly by path** — never `git add .` / `git add -A` — so unrelated working-tree changes never slip into a commit.

---

## 7. GitHub / Deployment Rules

**Do not merge to `main` unless ALL hold:**
- build passes,
- guards pass,
- smoke test passes,
- **no Critical or High issues remain**,
- **user approves the merge**.

**After merge:**
- monitor the GitHub Pages deploy (`Deploy to GitHub Pages` workflow run),
- verify the deployed URL responds and serves the new build,
- run a production smoke check (app loads, login/landing loads, routes load, auth guard works, no new console errors),
- report the deployment result (deployed commit, run status, smoke verdict).

Pushing to `main` **is** deploying — treat every `main` merge as a production release.

---

## 8. Production Safety Rules

Work involving any of the following requires **extra caution**:
**auth · user roles · subscriptions · RLS · Edge Functions · database migrations · cron jobs · payments · messaging permissions · coach/client visibility.**

For these:
- **architecture first** (design + approval before code),
- **live verification after** (prove the behavior against the real DB / function per role),
- **rollback plan required** (know how to revert: migration down-path, previous deploy, or feature toggle),
- **no assumptions** — confirm RLS/role behavior empirically; never infer it.

---

## 9. Documentation Rules

Update documentation when any of these change:
- architecture,
- workflow,
- security behavior,
- user-facing navigation,
- deployment process.

If docs changed in a phase, **run `docs-guard`** (verify every referenced symbol/flag/endpoint/path against the source; fix drift in the same phase).

---

## 9A. Agent Ownership

- **Claude:** read-only audit, planning, risk review, and revision review. Claude
  does not implement changes and must not request credentials or elevated access.
- **Codex:** backend, auth, product/data contracts, Supabase schema/RLS/RPCs,
  security, CI, and test infrastructure.
- **Antigravity:** frontend visual implementation, HTML/CSS layout, responsive
  behavior, interaction presentation, and visual verification.
- No agent may cross into another agent's files or responsibilities without an
  explicit owner-approved exception.
- No agent may retrieve credentials from Git Credential Manager, environment
  stores, browser storage, or local secret files. Missing access stays missing;
  report the manual owner action instead of asking again.

---

## 10. Final Phase Report

After every phase, report:
- **files changed**,
- **verification results** (§3 outcomes),
- **guard-skills findings** (by severity),
- **what was fixed**,
- **what was intentionally left** (with reason),
- **commit hash**,
- **remaining risks**,
- **next recommended step**.

---

## AST9 Claude Skills Pack

In addition to the general guard skills in §4, this repo has a **project-specific** AST9 Claude
skills pack that encodes the real regressions and process mistakes already hit during AST9
development: client-login landing bounce, mobile Sign-In reachability, realtime smoke testing,
cleanup/worktree safety, agent boundaries, and production verification.

- **Runtime (active) location:** `.claude/skills/` — auto-discovered by Claude Code, but **gitignored** (local-only).
- **Canonical tracked copy:** [`docs/claude-skills/ast9-skill-pack/`](docs/claude-skills/ast9-skill-pack/) — the version-controlled source of truth. Its `README.md` lists the six skills, what each one prevents, and how to reinstall them into `.claude/skills/`.

Keep the runtime and canonical copies in sync when a skill changes. Installing or copying skills must never edit production app code.

---

## Standing constraints

- **Do not start Feature 8.**
- **Do not implement referrals** (design-only until explicitly approved).
- No product/behavior changes outside an approved phase.
- One focused commit per phase; stop and wait for approval between phases.
