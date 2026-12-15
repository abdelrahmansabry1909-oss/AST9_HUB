# Sprint, jump and landing: source sheet (DRAFT, owner approval required)

Status: **N1 to N14 APPROVED by the owner on 2026-12-13 as labelled illustration constants only.** Section 3 is not approved. Written 2026-12-13.
Owner decision 2026-12-13: **NSCA only.** Section 3 (literature) is dropped from scope and kept as a record, not a to-do.
Companion to `docs/SPRINT_JUMP_SIMULATION_SPEC.md`. Every constant that may
move the skeleton must be listed here with its source, and the owner approves
it line by line before it is used. Unapproved lines must not appear in `src/`.

Defaults in force because the owner did not answer them (2026-12-13): D8 stays (measured
values only, no grading); the lane stays admin-only (D1); findings flag and label, they do
not change the pose. N1 to N3 are block-start values: the book does not define "lower leg
angle" in the text read, so check figure 19.7 before mapping them onto the rig. A 20 m
test is likely a standing start, where only N4 and N8 clearly apply.

**Figure 19.7 checked 2026-12-13 (PDF page 545, printed p.529):** it is a photograph of one
athlete in two frames during the initial acceleration. It has no angle markup and the text on
p.530 does not define "lower leg angle" (to the ground, to the thigh, or other). So N1 to N3
cannot be mapped onto the skeleton without guessing a convention. Decision: N1 to N3 may be
shown only as labelled numbers ("elite start set position, illustration"), never applied to a
bone. N4 and N8 are unaffected.

Rules (from the spec and docs/DECISIONS.md):

- D8: no scores, norms, percentiles or "good/poor" grading. Population values
  below (elite vs novice) are **context for a labelled illustration only** and
  must never be shown as a standard the athlete is compared against.
- Nothing is copied from a table; only single values with their location.
- A value is **VERIFIED** only if I read it in the source text. Everything else is
  **UNVERIFIED** (a search summary or abstract) and may not be used.

## 1. What was actually read

| Source | Read? | How |
|---|---|---|
| NSCA, *Essentials of Strength Training and Conditioning*, 4th ed. (owner's PDF) | **Yes**, Chapters 13, 18, 19 (text layer) | Local copy, owner-supplied. Reference-only: no tables are copied. |
| Literature in section 3 | **No** | Full texts could not be retrieved (see section 4). Search summaries only. |
| EXOS material | **No** | No EXOS file was found on the owner's drives. |

## 2. VERIFIED entries (NSCA 4th ed.)

Page numbers are the book's printed pages unless marked "ch.".

| ID | Quantity | Value as stated | Where | Use proposed | Approved? |
|---|---|---|---|---|---|
| N1 | Front lower-leg angle in the sprint start set position | about 90 deg, in elite sprinters | p.530, sprint checklist | Illustration of the set position only | owner, 2026-12-13 |
| N2 | Rear lower-leg angle in the set position | about 133 deg, in elite sprinters | p.530 | same | owner, 2026-12-13 |
| N3 | Front-leg knee angle leaving the blocks | about 160 deg, in elite male sprinters | p.530 | same | owner, 2026-12-13 |
| N4 | Elbow angle of the rear arm at the start | about 100 to 120 deg | ch.19, start technique | arm pose in the start | owner, 2026-12-13 |
| N5 | Body position by about 20 m | nearly upright; head neutral, rising with the torso | p.530 | when the figure becomes upright | owner, 2026-12-13 |
| N6 | Max-velocity posture | shoulders over hips over the stance foot ("stacked") | p.530 | upright posture, no lean value | owner, 2026-12-13 |
| N7 | Joint actions in max-velocity flight and support (hip, knee, ankle: concentric or eccentric, by phase) | qualitative list, no angles | p.531, figure 19.10 | **ordering of phases and which joint is flexing or extending**, not magnitudes | owner, 2026-12-13 |
| N8 | Swing-leg recovery in the first steps | low to the ground, toes barely off | p.530 | start animation cue | owner, 2026-12-13 |
| N9 | Landing position when stepping off a box (depth jump) | about 90 deg hip and knee flexion, both feet; step straight out, do not jump up | exercise 18.37, p.509 | landing pose illustration | owner, 2026-12-13 |
| N10 | Box heights for depth jumps | 16 to 42 in (41 to 107 cm) recommended; 30 to 32 in typical; 18 in or less above 100 kg | ch.18, "Depth Jumping" | label of the recorded drop height only | owner, 2026-12-13 |
| N11 | Reactive strength index | jump height divided by contact time; boxes 20, 30, 40 cm; best of three | ch.13, test 13.8 | formula (arithmetic, not a norm) | owner, 2026-12-13 |
| N12 | Change-of-direction regime | shallow cuts under 75 deg with contact under about 250 ms behave like speed work; cuts at or above 75 deg often exceed 250 ms | ch.19, agility | wording of a label only | owner, 2026-12-13 |
| N13 | Change-of-direction cues | low centre of mass, more knee flexion entering the cut, little trunk rotation, more lateral trunk tilt in 180 deg turns | ch.19 | marker semantics, no angle | owner, 2026-12-13 |
| N14 | Static squat jump start | 90 deg hip and 90 deg knee flexion | ch.18 | start pose of a squat jump | owner, 2026-12-13 |
| N15 | What a sprint split measures | a short sprint from a standing start reflects acceleration; a longer sprint reflects maximum speed | p.261 | label the 0-10 m split acceleration and the flying 30-40 m maximum speed (sprint report) | owner, 2026-12-15 |
| N16 | What sprint speed is made of | stride length times stride rate; quickly applied force and sound mechanics are the main limits | p.528 | one explanatory line in the sprint report, no number | owner, 2026-12-15 |
| N17 | Joint actions by phase at top speed (as N7) | which joint works in each phase, no angles | p.531, figure 19.10 | link each assessed joint to the phases it works in (sprint report highlight only) | owner, 2026-12-15 |
| N18 | Hamstring pain at speed | listed causes: limited mobility, anterior pelvic tilt; loaded while lengthening in the swing | p.532, table 19.1, one row | sprint report line if a hamstring pain item is recorded (no form item yet) | owner, 2026-12-15 |
| N19 | Range of motion and performance | depends on the activity; more is not always better; range without control does not maximise it | p.321 | caveat at the top of the sprint report | owner, 2026-12-15 |
| N20 | Mobility vs flexibility; posture | mobility = moving through a desired range in motion, flexibility = total range; posture is one limit on performance | p.538 | wording of the report's range section | owner, 2026-12-15 |

**Population values seen but NOT proposed for use** (D8 risk: they are
elite-versus-novice norms): max velocity about 12.6 vs 11.3 m/s, stride rate
4.63 vs 4.43 per s, stride length 2.70 vs 2.56 m, ground contact 0.087 vs 0.101 s
(p.530). They may only appear, if at all, as a clearly labelled "reference
athlete" illustration, which needs a separate owner decision.

**What the book does not contain:** hip, knee or ankle angle curves across a
stride, a jump, a landing or a shuffle. It cannot supply per-phase angles.

**N15 to N20 approved 2026-12-15 for the sprint assessment report** (`docs/data/sprint_assessment_links.json`,
`src/neucore/simulation/sprintAssessmentReport.js`). The book gives no amounts for any of them, so under the
owner's rule (change the movement only where the book gives the size) no finding changes the runner's movement;
findings only highlight the joint and phases. D8 stays: own values, left/right difference and own change only.

## 3. DROPPED: literature candidates (owner chose NSCA only; never verified, never use)

| ID | Movement | Source | What the search summary says | What must be read |
|---|---|---|---|---|
| L1 | Max-velocity sprint | Nishimura and Kinomura, systematic review (PMC6684547) | Touchdown hip angle larger in athletes; take-off knee angle differs by group | Values, convention (is 180 deg full extension?), populations, speeds |
| L2 | Sprint touchdown configuration | Springer, doi 10.1007/s40279-019-01138-1 | Faster sprinter more extended ankle and knee, more flexed hip at touchdown | Paywalled or login-gated here; what the paper is; values |
| L3 | Speed vs stance time | Biomechanics of walking, running and sprinting (PubMed 7416353, 1980) | Stance 62% (walk), 31% (run), 22% (sprint) of the cycle | Confirm the numbers in the paper |
| L4 | Drop landing | PMC5763249 | Peak hip about 61 deg, knee about 91.5 deg; initial contact about 21.6 deg | Task, group, sign convention, drop height |
| L5 | Landing, healthy controls | SAGE doi 10.1177/2325967115576100 | Peak hip about 67 deg, knee about 82.5 deg | Task, sample, convention |
| L6 | Countermovement jump | PMC10170540, PMC11208864, Konstanz proceedings | Hip and knee flexion coupling; depth affects height | Whether numeric angles are reported |
| L7 | 45 deg side-step | PMC7462170 | Triplanar trunk, hip, knee time series in figures | Whether values are in text or only in figures |
| L8 | Cutting angle effect | PMC11579863 | 90 deg cut: more knee flexion range than 45 deg | Values and definitions |
| L9 | Open mocap | CMU database; AMASS | CMU reported free with credit; AMASS non-commercial | CMU's own licence page; whether running or jump clips exist |

## 4. Why section 3 was never verified

On 2026-12-13 fetches of PMC6684547, PMC5763249, PMC7462170, PMC10170540 and
PMC11208864 returned a browser-verification page instead of the article, and the
Springer article redirected to a login. I did not try to get past either. A
programmatic route (the Europe PMC open-access full-text API) was blocked by the
session's permission check and was not repeated. To finish section 3 the owner can
either approve that route, or save the open-access PDFs locally (for example from
a normal browser) so they can be read here.

## 5. Proposed use, if lines are approved

- N1 to N3, N8: sprint-start set position and exit pose, labelled "illustration".
- N5 to N7: upright max-velocity posture and the **order** of joint actions; no
  magnitudes.
- N9, N10, N14: landing and squat-jump poses; the recorded drop height is shown as
  the athlete's own number.
- N11: reactive strength index arithmetic from the athlete's two recorded values.
- N12, N13: wording of coach-facing labels for change of direction.
- Continuous joint-angle curves for running, jumping and shuffling are **not**
  available from approved sources and stay out until section 3 is read and approved.

## 6. Owner decision, 2026-12-13: leg rate is illustration-only

Stride and cadence cannot be derived from recorded times, and no step-count test key exists.
The owner chose an **illustration-only leg rate**: one fixed constant set in code, not derived
from the athlete's speed, never shown as a number, and labelled on screen as not measured.
The NSCA elite and novice stride rates stay excluded (D8). If a real step count is ever
recorded, it replaces the constant.
