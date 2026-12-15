# Sprint, jump and landing simulation: specification (DRAFT for owner decision)

Status: **draft, nothing built.** Written 2026-12-13. This is a spec, not an
implementation. It names what exists, what is missing, what the owner must
decide, and a phased plan. Nothing in it is a clinical or normative claim.

## 1. What the owner asked for

Add a sprinting mechanism to the 3D hologram, and add sprint, jump, lateral
jump, single-leg jump and drop-down tests. All of them must read real assessment
data, and the assessment must visibly affect them.

## 2. Hard constraints already on record (docs/DECISIONS.md)

| Decision | Consequence for this feature |
|---|---|
| D1 Athletic Performance is an admin-only preview | The feature ships inside the locked Athletic lane. No coach or client exposure until an explicitly approved phase unlocks it. |
| D4 No fake medical diagnosis | The simulation shows what was measured and observed. It never names a condition. |
| D5 No fake AI recovery predictions | No injury-risk percentages, no "predicted" outcomes. |
| D6 No Athletic public launch until fully smoked | Real signed-in smoke by the owner is the gate. |
| D8 Observations only: no score, norm, percentile, risk or ML, and no external normative content | The hologram may display **measured values, left/right difference within the same person, and change against that person's own earlier results**. It may not grade a result "good/poor" against a population table. |
| Frontend rule | `src/` and `js/` work is delegated to Codex and audited by Claude; tests, SQL and migrations are Claude's lane. |
| Identity lock | No new colours, buttons, cards or fonts. Reuse existing helpers and tokens. |

If the owner wants graded results ("good / needs work"), that **reverses D8** and
needs its own decision and a named normative source. This spec does not assume it.

## 3. What already exists (verified 2026-12-13)

- **Data model (live on production):** `athlete_assessments`, `athlete_test_results`
  (long format: `test_key`, `raw_value`, `unit`, `side`, `trial_n`, `best_of`,
  `asymmetry_pct`, `trend_dir`, `protocol_version`, `is_retest`),
  `athletic_movement_observations` (domains `accel`, `maxv`, `jump_takeoff`,
  `landing`, `decel`, `cod`, `sl_control`, `lateral`, `rotation`, `dyn_mobility`;
  region, plane, side, observed range, quality rating, finding tags, pain flag,
  confidence), `athlete_profiles`. RLS: admin, owning coach, assigned coach.
- **Seeded test keys (original AST9 keys):** `cmj_height`, `broad_jump`, `rsi`,
  `sprint_20m`, `split_0_10m`, `fly_30_40m`, `proagility`, `reactive_cod`,
  `drop_land_grade`, `sl_hop_dist`, plus mobility, strength and readiness keys.
- **Production data today:** 3 assessments, 6 results across 2 distinct tests,
  0 movement observations, 0 athlete profiles. There is almost no real athletic
  data yet, so the first slice must work from what a coach can record in minutes.
- **Rehab assessment fields** already drive the gait simulator through
  `GaitRules` ids (`limited_df`, `limited_hip_extension`, `trendelenburg`,
  `poor_balance_eo`, `poor_sl_balance_ec`, ...). Plyometric exercises are already
  blocked by `RuleEngine` for `limited_df`, `over_pronation`, `trendelenburg`.
- **Simulator:** `MovementSimulator` animates walking only, on a bone rig with
  periodic curves (`GaitTiming.js`). It is deliberately an in-place loop
  (KNOWN_LIMITATIONS L24): the body does not travel and the ground does not move.
- **Not present:** any sprint, run, jump, hop or landing animation; keys for
  lateral jump, single-leg vertical jump and drop-jump; any translating
  locomotion scene.

## 4. The core rule: no invented movement

Every number that moves the skeleton must be one of:

1. **A measured value** from the client's own results (distance, time, height,
   a coach's recorded range or rating).
2. **Arithmetic or physics on measured values**, shown as such. Examples:
   speed = distance / time; flight time and take-off velocity from jump height
   under constant gravity (`t = 2*sqrt(2h/g)`, `v = sqrt(2*g*h)`); contact time
   from a recorded value.
3. **A named, owner-approved source**, cited in code next to the constant. Joint
   angle timing for running, jumping or landing is in this category.
4. **An explicit "illustration" pose**, labelled on screen as not measured.

Anything else (a plausible-looking hip angle at 40% of a stride) is invented and
is not allowed. Neumann (Ch.15) covers walking only; it is not a source for
sprint or jump joint kinematics.

## 5. Decision needed first: where do the joint poses come from?

| Option | What it gives | Cost and risk |
|---|---|---|
| **A. Physics only, generic pose** | Centre-of-mass path, flight and contact times, stride length and cadence derived from the client's numbers; limbs use a simple, clearly labelled illustration pose. | Smallest, fully honest, no licensing question. Limb detail is not realistic. **Recommended first slice.** |
| B. Owner-supplied book | Realistic phase timing and angles with citations. | Owner must supply the book and approve use. The NSCA book on record is reference-only: tables may not be copied. |
| C. Published biomechanics papers | Cited per constant. | Each paper needs owner approval; extraction effort is high; values vary by athlete type. |
| D. Real motion-capture clips retargeted to the GLB rig | Realistic motion from real data. | The licence of any capture set must be checked before use; retargeting to this rig is a large separate task. |

Recommendation: ship **A** for every test, then upgrade individual tests to B/C/D
as sources are approved, without changing the data model.

## 6. How real data reaches the simulation

### 6.1 Test to input mapping

| Test | Data it reads | What the hologram shows (no scoring) |
|---|---|---|
| Sprint | `sprint_20m`, `split_0_10m`, `fly_30_40m` (time + distance) | Average and split speeds by arithmetic; the figure travels at those speeds; start vs top-speed phase shown from the splits. |
| Vertical jump (CMJ) | `cmj_height` | Take-off velocity and flight time from height by physics; body rises to the measured height. |
| Broad jump | `broad_jump` | Horizontal distance flown; take-off angle is **not** measured, so it is not shown as fact. |
| Reactive strength | `rsi` (needs jump height and contact time recorded) | Contact vs flight time ratio drawn from the two recorded values. |
| Single-leg hop | `sl_hop_dist`, side L/R | Left and right hops side by side; difference as `asymmetry_pct` within the athlete. |
| Drop landing | `drop_land_grade` plus coach observations in domain `landing` | Landing animation driven by the coach's recorded findings (for example knee collapse side) as markers, not as a diagnosis. |
| Lateral jump | **no key yet** | New keys needed (section 6.3). |
| Single-leg vertical jump, drop jump | **no keys yet** | New keys needed. |

### 6.2 How the assessment affects them

Two layers, both self-referential:

1. **Rehab assessment (existing fields).** Findings already computed by
   `GaitRules` (for example limited dorsiflexion, reduced hip extension,
   Trendelenburg, poor single-leg balance) become **flags** on the relevant limb
   and phase of the sprint or jump, shown the way gait highlights are shown. The
   existing walking modifiers (for example `trunk_lean += 8`) are heuristic
   magnitudes with no cited source; they are **not** reused for running. For the
   new tests the finding is flagged on screen without changing the pose by an
   invented amount, unless a source for the magnitude is approved.
2. **Athlete test results.** Left/right difference and change against the
   athlete's own previous result (`asymmetry_pct`, `trend_dir`, `is_retest`).
   The thresholds that decide "meaningful difference" are a clinical choice and
   need an approved source; until then the raw difference is shown without a
   verdict.

**Built 2026-12-15 (D24):** the report half of 6.2 is `buildSprintAssessmentReport()`, driven by
`docs/data/sprint_assessment_links.json` and NSCA lines N15-N20. NSCA gives no amounts, so the runner's
movement is not modified by any finding; findings only highlight joints and phases.

### 6.3 Catalogue additions (backend, mine)

`test_key` is free text and `test_order` is jsonb, so new keys need **no schema
change**, only seeded battery entries, units and protocol text, written as
original AST9 keys (no external test names). Proposed first additions, to be
confirmed with the owner: `lateral_bound_dist` (cm, side), `sl_cmj_height` (cm,
side), `drop_jump_height` and `drop_jump_contact_ms` (for RSI), with the recorded
box height stored in `conditions`. A migration only if a constraint or index is
needed; if so it follows the migration checklist (inventory row, rollback,
production rehearsal, separate approval to apply).

## 7. Phased plan

| Phase | Work | Lane | Gate |
|---|---|---|---|
| 0 | Owner answers the questions in section 9 | owner | none |
| 1 | Catalogue + unit conversion + derived-metric functions (pure, tested): speeds from splits, take-off velocity and flight time from height, asymmetry. No UI. | Claude (tests, SQL if any); pure functions in `src/neucore/simulation/` delegated to Codex | unit tests; no `!important`/hex; mutation checks |
| 2 | Locomotion scene: forward-translating root plus following camera and moving ground. Removes KNOWN_LIMITATIONS L24 for the new tests only; the walking loop is untouched. | Codex, Claude audits | real-browser render check at 375/768/1280, no overflow |
| 3 | Sprint (option A) reading real splits | Codex | same + signed-in smoke by owner |
| 4 | Vertical and broad jump, reactive strength | Codex | same |
| 5 | Single-leg hop (left/right) and drop landing with coach observations as markers | Codex | same |
| 6 | Lateral and single-leg vertical jump (needs the new keys from 6.3 and the owner's protocol definitions) | Claude (catalogue) + Codex | same |
| 7 | Source upgrades (B/C/D) test by test, if approved | owner decision | cited constants, parity tests |

Every phase ends with: unit tests green, build green, a render check, the guard
skills applied, and an honest statement of what was **not** verified. Nothing in
this plan unlocks the lane for coaches or clients (D1/D6).

## 8. Test plan

- Pure-function tests: unit conversions, speed from splits, flight time and
  take-off velocity from height, asymmetry. Boundary cases: zero, missing,
  negative, left or right missing, retest.
- Data-honesty tests: with no result for a test, the hologram shows "no data",
  never a default animation presented as the athlete's. With a result, a mutation
  of the input changes the output (proves it reads real data).
- Constraint tests: no score, grade, percentile or risk string is produced
  (guards D8); no normative table is present in the source.
- Render checks in a real browser at the three widths; reload and screen-to-screen
  navigation per the layout sweep.
- Signed-in smoke is the owner's, on staging. It is **not** claimed by anyone else.

## 9. Questions for the owner (these block Phase 1)

1. **Pose source:** start with option A (physics only, labelled illustration
   limbs), or do you have a book or paper to approve for joint timing?
2. **First slice:** sprint plus vertical jump plus single-leg hop first (these use
   keys that already exist), with lateral jump and drop jump after? (Recommended.)
3. **Display rule:** keep D8 (measured values and own-history differences only,
   no good/poor grading), or reverse it? Reversing needs a named normative source.
4. **Who sees it:** stays admin-only until an approved unlock phase (D1)?
5. **Protocol definitions** for lateral jump, single-leg vertical jump and drop
   jump (drop height, landing surface, number of trials, which value is recorded).
6. **Data entry:** who records these tests today, and is a coach able to enter
   split times and heights in the existing Record Assessment screen?

## 10. Explicitly not in scope

Running a diagnosis; injury-risk or return-to-sport prediction; score or percentile
grading; copying any table from the NSCA book or any other copyrighted source;
changing the walking simulator; exposing the Athletic lane to coaches or clients;
changing authentication.
