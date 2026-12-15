# AST9 Decision Log

> Product / technical decisions of record. The detailed architecture rationale
> lives in the root `ArchitectureDecisionRecords.md`; this is the short,
> control-level list. Each entry: decision → rationale → status.

---

## D1 — Athletic Performance is frozen as an admin-only preview
- **Rationale:** The lane is unfinished and unsmoked; exposing it to coaches/clients
  would ship unreliable behavior.
- **Status:** In force (PR #72 / R1A). Unlocks only by an explicit approved phase.

## D2 — Rehab is the production priority
- **Rationale:** Rehab is the shipped, in-use product; Athletic is secondary until
  it is fully verified.
- **Status:** In force.

## D3 — Legal acceptance must be backend-persisted, not just a checkbox
- **Rationale:** A client-only checkbox is not auditable or enforceable. Acceptance
  (terms/consent) must be recorded server-side with who/when.
- **Status:** Implemented and in force; the legal text itself still awaits lawyer
  approval.

## D4 — No fake medical diagnosis
- **Rationale:** The platform must not present invented or authoritative-sounding
  medical diagnoses. Coaches record observations; the system does not diagnose.
- **Status:** In force.

## D5 — No fake AI recovery predictions
- **Rationale:** No fabricated recovery timelines, risk percentages, or predictive
  "AI" outputs. Same principle as the no-scores/no-norms athletic rule.
- **Status:** In force.

## D6 — No Athletic public launch until fully smoked
- **Rationale:** Real authenticated save/visual smoke by the owner is the system of
  record; the lane stays locked until that passes end-to-end.
- **Status:** In force.

## D7 — Owner-only admin model (exactly one admin)
- **Rationale:** The platform has exactly one admin (the owner). Multi-admin is
  intentionally never built; this is enforced server-side
  (`handle_new_user`/create-user/claim-coach/protect trigger). A future
  "Team Leader" role would be coach-scoped (team RLS), never `is_admin()`.
- **Status:** In force. Do not build multi-admin.

## D8 — Movement intelligence stores observations only (scoring deferred)
- **Rationale:** Raw values + coach qualitative rating + finding tags + pain /
  confidence + self-referential asymmetry + notes only. No score/norm/percentile/
  risk/ML, and no external normative content. Defense-in-depth: a DB-level
  controlled-vocabulary CHECK on `finding_tags`.
- **Status:** In force (F3B). See [NOT_A_BUG.md](NOT_A_BUG.md) #5.

## D9 — Cache-bust token must be bumped on every cached-module change
- **Rationale:** Stale `?v=` tokens caused live save failures (see [ISSUE_LOG.md](ISSUE_LOG.md) #5).
- **Status:** In force. Bump `js/<module>.js?v=YYYYMMDD?` in `app.html` whenever the
  referenced module changes.

## D10 — Per-phase, approval-gated workflow with branch-from-`origin/main`
- **Rationale:** Each phase is scoped, reviewed, and merged independently to keep
  production safe; documentation/control baselines (like Phase R0) precede risky work.
- **Status:** In force. See `AI_WORKFLOW_GUARDRAILS.md` and the `.claude/skills/ast9-*` pack.

## D11 — Client write access follows effective subscription state on every client-owned table
- **Rationale:** L12 gated only `workout_sessions` and `workout_exercise_logs`. Seven
  further tables still authorize client writes on ownership alone
  (`client_id = auth.uid()`), so a lapsed client can still write to them through
  direct PostgREST calls (see [ISSUE_LOG.md](ISSUE_LOG.md) #17). The locked-client
  rule is view-only, not no-access, so `SELECT` is never gated.
- **Decision (owner, 2026-07-30):** Extend the L12 RESTRICTIVE pattern to all seven
  residual tables — `daily_routine_logs`, `phase_submissions`,
  `exercise_alternative_requests`, `subjective_assessments`, `progress_logs`,
  `client_questions`, and the legacy `workout_logs`. Reuse
  `client_has_write_access(uuid)`; add no new function. INSERT/UPDATE/DELETE only.
- **Also decided:** `progress_logs`, `client_questions`, and `workout_logs` have no
  write path from any application code. They are gated now and queued for a separate
  deprecation review; gating is not a substitute for deciding whether they should exist.
- **Status:** Decided; implementation pending (phase P3A-2E). No migration written yet.

## D12 — Porcelain (light) is the product surface, not the dark theme
- **Rationale:** `_showApp()` adds `body.nc-bright` to **every** authenticated
  user — coach, admin and client alike. The dark `:root` block governs only the
  login screen and the transition into the app. The first `DESIGN.md` was written
  against a dark ground and was simply wrong about what the product looks like.
- **Consequence for anyone measuring tokens:** they are declared on
  `body.nc-bright`, so `getComputedStyle(document.body)` is the only correct read.
  `documentElement` returns the dark login values.
- **The Inverted Ramp Rule:** on a light ground the **dark** end of a colour ramp
  carries text (emerald-700 5.48:1, gold-700 4.90:1) and the **bright** end is a
  fill with dark ink on top (emerald-400 8.52:1, gold-500 7.79:1). Emerald-500 as
  text on white is 2.54:1 — a contrast bug, not a stylistic choice.
- **Status:** In force. `DESIGN.md` rebuilt for light in PR #187; ramp applied in
  PR #188.

## D13 — The RPM graph is a horizontal timeline, not a diagonal axis
- **Rationale:** The diagonal offered one dimension of space in which to place
  two-dimensional cards. Measured against the shipped CSS, **five phases collided
  at every width tested including 2560×1440** — and five is the default the AI
  generator produces. Percentage padding, alternating sides and a z-index raise
  were each attempted and each measured failing. Contiguous tiling makes overlap
  impossible by construction rather than merely unlikely.
- **Consequence:** duration is encoded as block **width**, not as position along
  an axis. When the 44px WCAG touch floor would shrink a short phase below
  tappable size, proportionality is sacrificed and the track scrolls — an
  accessible block beats an accurate ratio.
- **Status:** In force (PR #190). Do not reintroduce a positional axis without
  re-measuring the five-phase case first.

## D14 — Delegated frontend work is audited by measurement, never by report
- **Rationale:** Across four review rounds on the timeline canvas alone, three
  rounds contained a defect that the delivery report described as fixed —
  including a file that did not parse while the report cited a passing build and
  163 passing tests. Both citations were true and both were irrelevant, because
  the file is not in the Vite module graph.
- **Consequence:** a delivery claim is not evidence. Ratios come from
  `getBoundingClientRect` on a rendered page; contrast from `getComputedStyle`;
  reachability from `elementFromPoint`; parse status from `node --check`. "Build
  passed" is only evidence for files the build actually parses.
- **Status:** In force. See ISSUE_LOG #22 and KNOWN_LIMITATIONS L15.

## D15 — Normative curves are plotted; described muscles are written, not drawn
- **Rationale:** Neumann Fig. 5-51 plots three scapular upward rotators (upper
  trapezius, serratus anterior, lower trapezius). The surrounding text also
  describes the middle deltoid, supraspinatus and middle trapezius — their onset,
  their peak near 90°, their share of the abduction torque — but plots **no
  curve** for any of them. A shoulder chart without a deltoid looks incomplete; a
  shoulder chart with an invented deltoid curve is worse, because it is
  indistinguishable from a measured one.
- **Consequence:** the chart carries exactly the three curves the source plots.
  The described muscles appear beneath it in a "Described, not plotted" block, so
  the chart is not silently mistaken for the whole picture. Values read off a
  plot are labelled as graph readings accurate to about ±5 %MVIC and never
  presented as tabulated data.
- **Status:** In force (PR #209). Guarded by `tests/unit/shoulder-activation.test.js`,
  which fails if a `deltoid` or `supraspinatus` curve ever appears.

## D16 — The client's own EMG is not drawn, because we cannot measure it
- **Rationale:** The obvious shape for an activation chart is normative-versus-client.
  The source gives graded normative curves but no graded client-side modifiers for
  these muscles — only paralysis cases — so a "client" series would be invented
  data wearing the same visual language as the measured one.
- **Consequence:** what the assessment *can* state is where the arc **stops**, so
  that is what is drawn: a cutoff band over the range the client does not own,
  plus implications that each cite the page they came from. A short arc with a
  stiff thorax blames the thorax and **not** the serratus, because only one of
  those has evidence behind it.
- **Status:** In force (PR #209). If client-side EMG is ever measured for real,
  this decision is the thing to revisit — not the chart.

## D17 — Two engines that must agree are pinned by a parity test, not by discipline
- **Rationale:** `js/gaitEngine.js` and `src/neucore/gait/GaitRules.js` encode the
  same clinical rules for different consumers. They drifted to 15 rules versus 10
  without anything failing, and the 5 that went missing were every spine and
  shoulder rule — which is why the analysis read as lower-body-only for months.
  Nothing in the build, the type system or the test suite could notice.
- **Consequence:** duplicated clinical knowledge gets a parity test that fails on
  divergence. Preferred order is still to have one engine; until that
  consolidation is scoped, the test is what makes the duplication survivable.
- **Status:** In force (PR #208). See ISSUE_LOG #26.

## D18 — A failed save is reported, but never destroys the work it failed to save
- **Rationale:** The assessment save was silent in four independent ways at once
  (ISSUE_LOG #29), the load-bearing one being that `supabase-js` **returns**
  `{ error }` rather than throwing, so five inserts discarded their errors and
  the surrounding `try/catch` never ran. A coach saw "Program generated!"
  whether or not anything reached the database. Once the upper-body columns
  started carrying data, that silence lost a whole assessment rather than a
  legacy stats row.
- **Consequence, two halves.** Every insert now checks its returned error and
  names the stage that failed; the caller awaits the save and tells the coach
  plainly that nothing was stored. But a failed save **does not** block, discard
  or roll back the program — it is generated locally and remains valid and
  exportable, and telling a coach their work is gone while it is on screen would
  be its own dishonesty. The message says what was lost (the record), what
  survives (the program), and what to do (keep the tab open, retry).
- **Also:** failures reach Sentry tagged `area: 'assessment_save'`, wrapped in
  their own `try/catch` — a throw from inside the error reporter would convert a
  reported failure back into an unreported one, which is the original bug one
  level up.
- **Status:** In force (PR #212). Guarded by
  `tests/unit/assessment-save-reporting.test.js`, mutation-proven against all
  five regressions. **Never reintroduce a bare `await sb.from(x).insert({...})`
  in a write path** — it looks complete and discards the error.

## D19 — A guard that cannot be made to fail is not evidence
- **Rationale:** Twice in one session a test passed while the exact defect it
  existed to catch was live. The shoulder-chart guard sliced the file from
  `constructor(` to the first mention of `_ensureChart` and so never looked at
  `_build()`, which was calling `_initChart()` directly. And several of the
  defects fixed in ISSUE_LOG #26–#29 had survived months of a fully green suite.
- **Consequence:** every new guard is mutation-tested before it is trusted —
  reintroduce the defect, watch the suite go red, restore, watch it go green.
  The mutation scripts live in the scratchpad, not the repo; what matters is
  that the check was performed and reported, not that it is kept.
- **Status:** In force since 2026-08-26. Applied to all 23 guards added across
  PRs #208–#212.

## D20 — Close a function that trusts its caller by removing direct execution, not by editing it
- **Rationale:** `notify()` authorized from a caller-supplied actor, so any
  signed-in user could notify any other. Its nine internal callers pass that
  actor on purpose, so a body fix that distrusts the argument would have changed
  them. Revoking EXECUTE from `authenticated` changes nothing for them (all nine
  are `SECURITY DEFINER` owned by `postgres`), and nothing in the app calls the
  function directly.
- **Consequence:** this is an intentional ACL contract change, so the manifest
  entry and `ACL_CONTRACT_FINGERPRINT` move in the same commit. A test fails if
  browser code ever calls `notify`, because that would start failing for every
  user. Admin and coach lose direct execute too. Separately, an ACL manifest
  rationale is a claim, not evidence: two entries (`notify`,
  `ensure_subscription_notifications`) described checks that did not exist, so
  read the live function body before approving a grant.
- **Status:** In force since 2026-12-13 (applied to production); on `main` once
  PR #249 merges. Both new guards were mutation-tested per D19: five mutations
  of the first migration and six of the second were each caught.

## D21 — The sprint/jump scene is a grass stadium, with its own colours
- **Rationale:** the owner asked on 2026-12-13 for the sprint and jump environment to be
  a stadium and grass. Grass green, line white and stand greys are not in the identity-lock
  palette, so this is an explicit owner exception, not drift.
- **Consequence:** the exception is limited to one module, `StadiumEnvironment.js`, where
  every colour lives in one frozen `STADIUM_PALETTE` object. A test fails if a colour
  literal appears anywhere else in that file. The rest of the app, including the walking
  simulator and its dark scene, keeps the identity lock. The environment saves and restores
  the shared scene's background, fog and ground glow, so leaving the sprint view leaves
  nothing behind.
- **Status:** In force since 2026-12-13. Scope is the Athletic lane preview only (D1).

## D22 — The sprint view also appears in the rehab client record, for coaches
- **Rationale:** on 2026-12-14 the owner chose to show the sprint view in the Athletic
  Movement Twin and in the rehab lane, not only to the admin. This widens D1 (Athletic is an
  admin-only preview) for this one view.
- **Consequence:** the view is shown to the admin and to coaches, in two places: the Athletic
  Movement Twin section and a new "Sprint" tab in the coach's client record. It reads sprint
  results through the existing `athlete_test_results` policy (admin, or the assigned coach),
  so no database change is needed. **Clients do not get it yet:** they cannot read that
  table, and giving them access is a production policy change that needs its own approval.
  Everything else about the Athletic lane stays frozen under D1. D4, D5 and D8 still apply:
  observations only, no grade, no norm, no prediction. The leg movement is an illustration
  and says so. D21's colour exception covers this view's scene and nothing else.
- **Status:** In force from 2026-12-14. It needs a real signed-in smoke by an admin and a
  coach before D6 (no public launch until smoked) is met for it.

## D23 — The sprint figure runs a labelled reference cycle built only from the sourced table
- **Rationale:** on 2026-12-14 the owner replaced the frozen figure (PR #266) with a reference
  cycle. The legs follow published group means (Miyashiro 2019, 79 sprinters at 9.9 m/s), not
  this client and not Bolt. Every drawn angle comes from `docs/data/sprint_kinematics.json`.
- **Consequence:** support (foot strike to toe-off) is drawn from the measured events. The
  swing back is smooth but assumed: its timing and path are "assumed" entries, kept separate
  from "measured" and "derived", and the on-screen label says so. The trunk leans forward by the
  lean the study's hip and thigh angles imply (15.1 deg at foot strike, 12.3 at toe-off; trunk =
  greater trochanter to suprasternal notch, the paper's 4-segment model), joined by an assumed
  smooth path. These two values were marked "do not draw" until the owner approved drawing them
  on 2026-12-14, after the paper's Methods confirmed its trunk segment. Since 2026-12-15 (owner:
  "still robotic at pelvis and spine") the pelvis and chest turn and tilt sideways each step,
  from a second study: Nagahara et al., ISBS proceedings pp. 381-384 (12 sprinters, 3D capture
  over 60 m). It prints no numbers, so the foot-strike and toe-off values were read by eye off
  its Figure 2 at steps 20-25 (about +/-2 deg): late acceleration, not top speed, and a
  different group. They are a separate provenance class, `figure_read`. The pelvis turns about
  the hip-joint midpoint and the chest adds the thorax-minus-pelvis turn at the lumbosacral
  joint; the thighs and upper arms keep their world orientation, so no leg or arm angle
  changes (measured: 0.0000 deg in Blender and three.js). Pelvic forward tilt is not drawn.
  Since 2026-12-15 (owner: "head steady, eyes forward") the head keeps its turn and side tilt
  too, so it faces down the track while the chest turns under it (it turned up to 16.5 deg with
  the chest before; now within 0.3 deg of yaw and roll against the track in both engines,
  measured over consecutive frames; see DECISION_JOURNAL C10 for the first, wrong figure). It
  still pitches with the trunk lean.
  Assumed, not measured (`assumed.head.turn_against_track`; `gap.head_orientation` stays null).
  The Blender renders (only) also give the runner eyes, eyebrows, buzz-cut hair and varied skin
  tone: looks, not data. The model has no eyes, so eyeballs sit in its eye pockets looking 10 deg
  below level down the track (assumed). The face skin is tied to the skull so it follows the
  steady head. No muscle relief is added: the model has no normal maps.
  Also assumed, looks only: the lips closed, eyelids over the top of the iris with a lash line,
  and a crew-neck shirt (neckline drawn per pixel round the neck, lower at the front). Arm swing has no measured source (`gap.arm_swing` stays null); the owner approved an
  assumed stand-in: each upper arm copies the opposite thigh's table angle (arms counter the
  legs, Hinrichs 1987) and the elbow eases from 125 to 110 deg as the arm comes forward. These
  are "assumed" entries chosen by eye on this model, labelled on screen as not measured.
  Since 2026-12-14 (owner: "robotic ... ground contact fails") keys are joined by monotone
  cubic curves, not straight lines, so joint speed carries through each key without passing a
  measured extreme; the knee and ankle bend after touchdown by the measured 13.6 and 19.1 deg
  (derived minima, assumed timing chosen to stay under the measured peak velocities); and the
  foot segment is the paper's ankle to fifth metatarsal head (Figure 1B), which moved the
  model's rest ankle from 91.1 to 124.1 deg (the old value drew the foot 33 deg too far
  toes-down). The Blender runner also plants the ball of the stance foot and flies the body
  under gravity for the measured flight time, and plays 4x slower than real time; the app keeps
  the client's recorded speed, so there the feet may still slide. The step 1-4 angles are not
  shown. The start appears only as set-position knees and block timings, in text.
  The cycle is never compared with the client: no grade, norm or percentile (D4, D5, D8).
  Tests fail if an angle has no table entry, if the events are missed, or if a rate exceeds
  its measured peak. The app (`SprintView.js`) and the Blender runner (`build_stadium.py`)
  draw the same keyframes.
- **Status:** Accepted 2026-12-14. Before launch it needs a real signed-in smoke by an admin
  and a coach (D6), as D22 does.

## D24 — The sprint report reads the assessment through NSCA lines only, and never moves the runner

- **Context:** The owner asked for a sprint report built from assessment results, sourced from
  approved books only, not guessed (2026-12-15). Choices: NSCA 4th ed. only; keep D8; change the
  runner only where the book gives the size of the change; inputs are the rehab assessment and
  the athletic tests.
- **Decision:** `docs/data/sprint_assessment_links.json` links each result the book ties to
  sprinting to the phases it names, citing the owner-approved lines N15-N20
  (`docs/SPRINT_JUMP_SOURCE_SHEET.md`). `buildSprintAssessmentReport()` in
  `src/neucore/simulation/sprintAssessmentReport.js` returns the client's own values, the
  left/right difference and the change since the previous assessment, plus which joints, sides
  and phases to highlight. Linked: hip extension, hip flexion, knee-to-wall ankle dorsiflexion
  (cm), the `limited_hip_extension` and `limited_df` gait findings, the 0-10 m split
  (acceleration) and the flying 10 m (maximum speed). Everything else the assessment holds
  stays out of the sprint report.
- **Consequences:** The book gives no amounts, so no result changes the runner's movement
  (`movementChanged: false`). Two links are our reading, told to the owner: the flying
  30-40 m split is labelled maximum speed although page 261 names a 40-yard sprint, and hip
  flexion range is tied to mid flight, where figure 19.10 has the thigh driven forward. No
  hamstring-pain input exists, so N18 is unused. Gait findings carry no side. The report
  screen and the highlight are frontend work for the main session. D8 holds: no grade, norm,
  percentile or comparison with the reference runner.
- **Status:** Accepted 2026-12-15 (data and functions only; no screen yet).
