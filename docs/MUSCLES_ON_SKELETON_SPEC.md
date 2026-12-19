# All muscles on the skeleton: data format and region order (spec only)

Status: DRAFT for owner review, 2026-12-14. No meshes, no DB entries and no app code are
created by this document. Owner choices already made: all muscles, staged by region (lower
limb and trunk first), standard anatomy marked unreviewed.

## 1. What exists today (measured, not assumed)

| Item | Finding |
|---|---|
| Anatomy DB (`D:\ecorche_platform\data\anatomy_db`, schema v1, DB version 1.0.0) | 18 entities, all shoulder: 4 muscles (3 deltoid heads, supraspinatus), 2 bones, 4 attachment regions, 2 actions, 1 joint, 2 landmarks, 1 tendon, 1 nerve, 1 fascia. |
| Entity chain the schema forces | A muscle needs `origins[]` and `insertions[]` (each a `region_id`). A region needs a `parent_bone_id` and a `parametric_uv_anchor`. So a muscle cannot exist without its bones and regions. A muscle `action_id` needs an action, which needs a joint, which needs two bones. |
| Validation | `db_lint` checks referential integrity against the JSON Schemas; fixtures in `tests/db/fixtures`. |
| The skeleton model (`public/models/ecorche_humanoid.glb` in AST9_HUB) | 843 nodes, 69 meshes, one skin. Rigify rig bones (`ORG-`, `DEF-`, `MCH-`) plus `GEO-skeletion.*` bone meshes. Its own skin weights are unusable (every vertex on one finger bone), so muscles cannot ride on them. |
| "Muscle shell" in the sprint renders | NOT anatomical muscle. It is the model's body-surface mesh recoloured (confirmed by the sprint session). No overlap with this task. |

## 2. The blocker: the schema cannot say "unreviewed"

`provenance.reviewed_by` and `provenance.reviewed_at` are required, and `lifecycle.state` can
only be `active` or `deprecated`. Authoring unreviewed anatomy today would mean writing a fake
reviewer and date. That is the kind of false provenance this project refuses.

Proposed schema change (schema_version 1 to 2, DB version 1.1.0), applied to all entity schemas
through `_common.schema.json`:

- add `provenance.review_status`: enum `unreviewed` | `reviewed` (default for new content `unreviewed`);
- `reviewed_by` and `reviewed_at` required only when `review_status` is `reviewed`;
- `source_atlas` stays required; for this task it is the literal string
  `standard anatomical knowledge (unreviewed draft)`;
- a lint check: every `unreviewed` entity is listed in the build report so none ships as reviewed.

The four existing golden-fixture muscles keep `review_status: reviewed` (reviewed by the test suite).

## 3. Data format for every muscle (extends schema v1, no new concept)

One YAML file per entity, same folders and id pattern as today
(`^ANAT_(BONE|MUSCLE|LM|REGION|TENDON|NERVE|FASCIA|JOINT|ACTION)_[A-Z0-9_]+(_(L|R|M))?$`).

Per muscle, required: `id`, `canonical_name`, `side`, `display_names` (en and la),
`classification` (layer, group, shape), `origins[]`, `insertions[]`, `fiber_architecture`,
`visibility`, `lifecycle`, `provenance`. Recommended where known: `actions[]` with roles,
`innervation[]`, `antagonists[]`.

Rules:
1. **Sides.** Author the LEFT muscle and every midline muscle (`_M`) by hand. RIGHT is produced by a
   mirror script that rewrites `_L` to `_R`, `left` to `right`, and region and action ids; it is
   never hand-edited, and a test checks L and R are structurally identical.
2. **Multi-head muscles** (quadriceps, biceps, triceps, hamstrings) get one entity per head with a
   shared `group`, like the deltoid in the golden fixtures.
3. **Region ids** are named by bone and feature (`ANAT_REGION_FEMUR_GREATER_TROCHANTER_L`). Create a
   region once and reuse it; do not duplicate per muscle.
4. **No quoted atlas text.** Names, origins, insertions and actions are anatomical facts written in
   our own words. No tables or prose copied from a book (the NSCA and Neumann material stays
   reference-only, as already decided).
5. **No numbers we cannot stand behind.** `pennation_deg`, tendon lengths and similar are left out
   rather than guessed. They are optional in the schema.
6. **Bones.** Each stage first adds the bones its muscles need, with a `bone_map.yaml` that maps
   each DB bone id to the GLB node it corresponds to (for example femur to `GEO-skeletion.leg_femur`
   and the Rigify `ORG-thigh.L`). The map is data, reviewed once, and is what lets geometry be built
   later.

## 4. Region order (lower limb and trunk first, as you chose)

Each stage ships as its own pull request, passes `db_lint` and the tests, and is marked
`unreviewed`. A stage's first deliverable is a plain name list for you to read before any YAML is
written (Stage 0). Counts are filled in when the list exists; I will not guess them here.

| Stage | Region | Bones and joints needed first | Examples |
|---|---|---|---|
| 0 | Canonical muscle name list for all stages | none | names only |
| 1 | Pelvis, hip and thigh | pelvis, sacrum, femur, patella, tibia (proximal), fibula (head); hip, knee (owner added patella, tibia, fibula 2026-12-14: thigh muscles insert there) | gluteals, iliopsoas, adductors, quadriceps heads, hamstrings, TFL, sartorius, gracilis |
| 2 | Leg and foot | tibia, fibula, tarsals, metatarsals, phalanges; ankle, foot joints | gastrocnemius, soleus, tibialis, peroneals, intrinsic foot muscles |
| 3 | Trunk | vertebrae, ribs, sternum | rectus abdominis, obliques, transversus, erector spinae, multifidus, intercostals, diaphragm |
| 4 | Shoulder girdle and arm | clavicle, scapula, humerus (already in DB) | pectorals, latissimus, trapezius, rotator cuff, biceps, triceps |
| 5 | Forearm and hand | radius, ulna, carpals, metacarpals, phalanges | flexors, extensors, thenar and hypothenar, lumbricals |
| 6 | Neck, head and face | cranium, mandible, hyoid, cervical vertebrae | sternocleidomastoid, scalenes, masticators, facial muscles |

The stage order follows the sprint and gait work, which needs the lower limb and trunk first.

## 5. Geometry is a separate, later task

DB entries do not draw anything. Turning them into meshes in Blender needs a decision I am not
making here: anchor each muscle to the bone meshes through `parametric_uv_anchor` (needs a UV layout
per bone) or through named landmarks on the GLB bones. Recommendation: landmarks first for the lower
limb, because the sprint session's skeleton already carries pose for those bones. This is Stage 1b,
only after the data for Stage 1 passes lint.

## 6. Tests per stage

- `db_lint` passes with zero errors and no dangling ids;
- every muscle has at least one origin, one insertion and one action;
- every `unreviewed` entity is counted in the report and none carries a reviewer name;
- the L and R mirror is structurally identical;
- `bone_map.yaml` covers every bone the stage uses and each mapped GLB node exists.

## 7. Decisions (owner answered "yes to all", 2026-12-14)

1. Schema change in section 2 approved (`review_status`, reviewer fields only when reviewed).
2. Author left and midline only; right is generated by script (section 3, rule 1).
3. Stage order in section 4 approved, Stage 1 hip and thigh first.
4. Review source: Neumann (already supplied), checked in a later pass. Entries stay
   `unreviewed` until then.

Next step is Stage 0 (the canonical name list). `D:\ecorche_platform` is not a git
repository, so it is backed up to a dated copy before any file in it is changed.
