# Migration Rollback Inventory

## Summary

The repository contains **86** forward migrations. By the
`<version>_<name>.sql` / `<version>_<name>_down.sql` naming convention,
**51 are paired** and **35 lack a paired down-file**.

Rollback files are split across two directories:
`supabase/rollbacks/` contains **19** files, and
`supabase/migrations/rollbacks/` contains **32** files. There are **0 orphan**
rollback files and **0 duplicate** rollback files across the two directories.
The directory ranges interleave, so the split follows no rule; the inventory
must be consulted for the location of a specific rollback.

> **This inventory is enforced.**
> `tests/unit/migration-inventory-guard.test.js` runs in `test:unit` on every PR
> and deploy. Adding a migration without a row, or letting a count go stale,
> fails the build. The guard exists because the inventory previously drifted
> within hours of being written: `20260730000000` shipped in PR #141 without an
> entry here.

**How to use this:** Before assuming a rollback exists, find the forward
migration below. `irreversible-by-design` means an incident must use
restore-from-backup or a forward fix, not a down migration. The restore path in
[DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) has not yet been tested, so a
forward fix is currently the more reliable option.

The three unpaired migrations
`20260727000000_auth_user_trigger`,
`20260727000100_legal_documents_reference_data`, and
`20260728000000_rpc_execute_acl_hardening` are the same three that
[ISSUE_LOG.md](ISSUE_LOG.md) issue #18 records as verified no-ops against
current production. This is a cross-reference to that finding, not a new
verification.

## Inventory

| Forward migration | Status | Rollback location | Notes |
|---|---|---|---|
| `20260505124526_add_departments_and_admins.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260505124551_add_assessments_tables.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260505124620_add_body_map_gait_program_tables.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260505124642_add_coach_community_tables.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260505124706_add_client_community_tables.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260505124722_alter_programs_add_missing_columns.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260506064504_fix_rls_coach_progress_and_feed.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260506065524_security_and_performance_hardening.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260506065726_revoke_public_execute_on_internal_functions.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260506071204_fix_client_groups_write_policy.sql` | irreversible-by-design | — | Registry marker whose executable body is only `SELECT 1`; there is no repository-defined change to reverse. |
| `20260515000000_rpm_foundation.sql` | unpaired | — | A down migration would remove the RPM triggers/functions/indexes, the `programs.rpm_graph_id` column, and seven new tables in dependency order. |
| `20260516000000_rpm_phase5.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260521000000_daily_routine.sql` | unpaired | — | A down migration would remove the daily-routine policies, index, and `daily_routine_logs` table. |
| `20260521142823_case_study_approval.sql` | irreversible-by-design | — | It grandfathered all pre-existing case shares to `approved`; their prior per-row state cannot be reconstructed. |
| `20260521144757_case_study_approval_grants.sql` | unpaired | — | A down migration would revoke the added `anon`/`authenticated` helper-function grants. |
| `20260522000000_client_program_publish.sql` | unpaired | — | A down migration would remove the policies, indexes, and new `client_programs` and `client_routines` tables. |
| `20260530202156_drop_legacy_notifications.sql` | irreversible-by-design | — | Drops the legacy `notifications` table with `CASCADE`; DDL cannot restore the dropped object or any data. |
| `20260530202308_subscription_grace.sql` | unpaired | — | A down migration would drop the reactivation RPC and grace column and restore the prior subscription-state view. |
| `20260530202413_workout_tracking.sql` | unpaired | — | A down migration would remove the workout trigger/function, policies, indexes, and two tracking tables. |
| `20260530202555_notifications_inbox.sql` | unpaired | — | A down migration would remove notification triggers/functions, policies, indexes, and the two new inbox/request tables. |
| `20260530203052_progression_engine.sql` | unpaired | — | A down migration would revoke access and remove or restore the progression view and clamp helper. |
| `20260530203157_notification_guards_and_phase_upgrade.sql` | irreversible-by-design | — | Reversing the guarded trigger bodies would restore known FK failures that can roll back parent writes. |
| `20260530204349_advisor_hardening.sql` | irreversible-by-design | — | Reversal would remove fixed search paths and restore broad API-role execution on internal/trigger functions. |
| `20260531123907_alt_exercise_substitute.sql` | unpaired | — | A down migration would restore the prior trigger/view definitions and remove the substitute index and column. |
| `20260531162107_sessions_rls_tighten.sql` | irreversible-by-design | — | Reversing the RLS replacements would restore cross-coach reads and unchecked coach attribution. |
| `20260531173330_profiles_assigned_coach_index.sql` | irreversible-by-design | — | This idempotently repeats the index already created by the preceding migration; dropping it would undo that earlier migration, not this no-op. |
| `20260531191256_profiles_protect_privileged_columns.sql` | irreversible-by-design | — | Reversal would reopen self-escalation of role and unauthorized coach/phase changes. |
| `20260531192053_set_client_phase_rpc.sql` | unpaired | — | A down migration would revoke and drop the guarded `set_client_phase` RPC. |
| `20260531192602_rls_unify_legacy_tables_assigned_coach.sql` | irreversible-by-design | — | Reversal would restore role-only cross-coach clinical-data access and direct coach subscription writes. |
| `20260601020316_harden_revoke_execute_profile_guard_trigger_fn.sql` | irreversible-by-design | — | Reversal would expose an internal trigger function through API execution grants. |
| `20260603152638_handle_new_user_force_client_role.sql` | irreversible-by-design | — | Reversal would again trust signup metadata for role assignment and reopen self-registration as admin. |
| `20260604063902_cron_subscription_checker_vault_secret_header.sql` | irreversible-by-design | — | Reversal would remove the Vault-backed authentication header and return the scheduled call to its known failing/unauthenticated form. |
| `20260604064909_verify_cron_secret_rpc_vault.sql` | irreversible-by-design | — | Reversal would remove the service-role-only Vault comparison and restore dual-secret drift in cron authentication. |
| `20260609125012_feature8_v_client_pulse.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260609180000_feature8_v_client_pulse_scope.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260611063848_option_a_profiles_select_scoped.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260611195947_s4_pulse_alerts_foundation.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260611201924_s4_pulse_alerts_cron.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260614000000_coach_packages_foundation.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260614010000_coach_packages_harden.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260614020000_coach_signup_onboarding.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260614030000_coach_exercise_library.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260614040000_community_privacy_realtime.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260615000000_program_modes.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260616000000_appointments_v1.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260616010000_admin_coach_business_overview.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260616020000_coach_business_profile.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260619000000_system_exercise_library.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260624000000_client_program_versions.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260625000000_athletic_assessment_foundation.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260625010000_athletic_assessment_index_rls_fix.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260625020000_athletic_movement_observations.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260625030000_athletic_client_write_rls_hardening.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260627000000_legal_acceptance_foundation.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260629000000_program_versioning_publish_rpc.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260629160000_workout_session_auto_expire.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260701000000_ops_health_snapshot.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260701120000_ops_health_system.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260702000000_provider_neutral_payments_foundation.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. |
| `20260710000000_client_subscription_management.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260727000000_auth_user_trigger.sql` | irreversible-by-design | — | Conditional repair cannot distinguish a trigger it created from one that pre-existed; removing either would break profile provisioning. |
| `20260727000100_legal_documents_reference_data.sql` | irreversible-by-design | — | Reference-row backfill; deleting by key could remove rows that predated this idempotent insert. |
| `20260728000000_rpc_execute_acl_hardening.sql` | irreversible-by-design | — | Reversal would restore security-critical RPC execution grants to untrusted roles. |
| `20260728010000_workout_write_subscription_gate.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260730000000_client_write_subscription_gate.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. Policy-only; it deliberately does **not** drop `client_has_write_access(uuid)`, which the live L12 workout policies still depend on. |
| `20260730100000_revoke_service_role_role_predicates.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. Grants only; the rollback restores `service_role` EXECUTE and touches no function. |
| `20260803000000_manual_payment_requests.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260804000000_server_side_package_prices.sql` | paired | `supabase/rollbacks/` | Paired down migration is present. |
| `20260805000000_coach_package_expiry_enforcement.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. Replaces `coach_slot_status(uuid)` in place; the rollback restores the prior body verbatim. Signature and ACL are unchanged, so no grant moves in either direction. |
| `20260806000000_user_delete_fk_rules.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. Adds an `ON DELETE` rule to the 20 foreign keys that declared none, so account deletion stops raising a foreign-key violation. The rollback restores all 20 to their original no-clause form and **re-breaks deletion**; it cannot restore rows already removed by `CASCADE` or attribution already blanked by `SET NULL`. No function signature or ACL is touched. |
| `20260807000000_rpm_phase_duration_weeks.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. Adds a nullable `duration_weeks` integer to `rpm_phases` so the Reactive Graph axis can encode planned time, and lifts any `"(N weeks) "` prefix out of `milestone_label` back into its own column. The backfill matches **0 of 4** production rows today, so the data change is a verified no-op on current content. The rollback re-prepends the prefix before dropping the column, so no entered duration is lost. |
| `20260808000000_client_onboarding_backfill.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. Sets `onboarding_completed_at` for the **6** existing clients who still read NULL, so extending the onboarding tour to clients does not tour the entire existing client base. Data-only; no schema, function signature or ACL is touched. The rollback clears the column for every client — exact if run before the client tour ships, and merely re-shows a skippable tour if run after. |
| `20260809000000_upper_body_rom_columns.sql` | paired | `supabase/migrations/rollbacks/` | **APPLIED TO PRODUCTION 2026-08-27** (owner-approved; `execute_sql`, version pinned by hand). 72 → 93 columns, 17 rows hash-verified unchanged, policies/indexes/constraints unchanged, no new advisor finding. Paired down migration is present. Adds **21** nullable columns to `rehab_objective_assessments` for the shoulder-abduction, thoracic, cervical, elbow, wrist and lumbar measurements the form has always collected and never stored (KNOWN_LIMITATIONS L21). Additive only — no existing column, constraint, policy, function or row is modified, and both row-scoped policies plus the table-level grants cover the new columns automatically. **Apply before the frontend write path ships:** the insert in `js/dashboard.js` is all-or-nothing and its failure is swallowed by a `console.warn`, so the reverse order would silently lose every objective assessment. The rollback drops the 21 columns and is **destructive once coaches have saved into them** — usable only while they are still empty. |
| `20261213000000_advisor_function_followups.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. **APPLIED TO PRODUCTION 2026-12-13** (owner-approved; one atomic `execute_sql` block that asserted the new body's hash and the unchanged grants, version pinned by hand). Replaces `ensure_subscription_notifications(uuid)` in place to add a caller check (the client, an admin, or the assigned coach), and pins `search_path` on it and on `rpm_touch_updated_at()`. The rollback restores production's pre-migration body, verified equal by hash. Signature and ACL are unchanged. `notify()` is deliberately not changed here; see ISSUE_LOG #30. |
| `20261213000100_revoke_notify_from_authenticated.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. **APPLIED TO PRODUCTION 2026-12-13** (owner-approved; one atomic `execute_sql` block whose self-check ran the legitimate notification paths in a sub-transaction that always rolled back, version pinned by hand). Removes EXECUTE on `notify()` from `PUBLIC`, `anon` and `authenticated` and keeps `service_role`, because the function authorizes from a caller-supplied actor (ISSUE_LOG #30). The function body is unchanged. Changes the pinned ACL contract, so `tests/acl-expectations.json` and the fingerprint move in the same commit. The rollback reopens the hole and says so. Stacked on `20261213000000`. |
| `20261214000000_recovery_evidence_gate.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. **APPLIED TO PRODUCTION 2026-12-13** (owner-approved, after the null-safe frontend was live on GitHub Pages; one atomic `execute_sql` block that asserted the live definition's md5, the unchanged columns, grants, `security_invoker` and other columns, and that NULL appears only without training evidence, then pinned the version by hand; 8 of 8 clients now read NULL). Rehearsed first in a transaction that aborted (nothing persisted). Replaces `v_client_progression` so `recovery` is NULL when a client has no session started and none completed in the last 30 days (it used to read 100 for them), and `formula_version` moves 1.1 to 1.2. Every other column, the column order and types, grants and `security_invoker` are unchanged. `overall` still embeds the old recovery term, so an idle client still scores about 45. The rollback restores production's live definition (md5 52feac83a7241d58835e64db689a2bec). The null-safe display change in `js/progressionEngine.js` and `js/clientDashboard.js` shipped first (PR #253). |
| `20261222000000_client_post_notify.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. **NOT APPLIED TO PRODUCTION.** Adds an AFTER INSERT trigger on `client_posts` that writes one inbox notification each to the assigned coach and the admin, never the author. |
| `20261223000000_revoke_trigger_fn_service_role.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. **APPLIED TO PRODUCTION 2026-12-20** (owner-approved, Opus-gated; a rolled-back rehearsal first proved a client post still saves and still notifies, then one atomic `execute_sql` block with in-transaction checks, version pinned by hand, no `db push`). Grants only: removes service_role EXECUTE from the 22 `RETURNS trigger` functions in `public` (and anon/authenticated EXECUTE from two of them) so live matches `tests/acl-expectations.json`. Role predicates, `notify()` and RPCs are not touched. |
| `20261224000000_client_movement_limits.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. **APPLIED TO PRODUCTION 2026-12-21** (owner-approved, Opus-gated; a rolled-back rehearsal first proved 23 permission checks, then one atomic `execute_sql` block with in-transaction checks, version pinned by hand, no `db push`; advisors showed no new finding on the table). Adds the append-only `client_movement_limits` table (coach-set Form Check angle limits; coach/admin insert, client read, no update/delete). The down file drops the table and every limit in it. |
| `20261226000000_client_movement_limits_v2.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present (deletes v2 rows, restores the v1 shape). **APPLIED TO PRODUCTION 2026-12-21** (owner-approved, Opus-gated; read-only constraint check, then an aborted rehearsal, then one atomic `execute_sql` block; `schema_migrations` row pinned by hand). |
| `20261227000000_program_write_role_check.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present (WARNING: it reopens the hole). APPLIED TO PRODUCTION 2026-12-22 (owner-approved). Write policies on `client_program_versions`, `client_programs` and `client_routines`, and `publish_program_version()`, now require admin, or a coach assigned to that client. |
| `20261228000000_clinical_write_role_check.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present (WARNING: it reopens the hole). APPLIED TO PRODUCTION 2026-12-23 (owner-approved). Write policies on assessment, roadmap, submission, feedback, review, case-share and referral tables now require a staff role. |
| `20261229000000_coach_handover_repair.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present (WARNING: it brings back the handover bug). APPLIED TO PRODUCTION 2027-01-01 (owner-approved). Notifications and coach_name follow the client's current coach. |
| `20261229000100_access_follows_coach.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present (WARNING: a previous coach regains access). APPLIED TO PRODUCTION 2027-01-01 (owner-approved). Restrictive policies: record access follows the current coach. |
| `20261229000200_client_transfer_requests.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present (WARNING: deletes transfer history). APPLIED TO PRODUCTION 2027-01-01 (owner-approved). Client transfer requests approved by both coaches. |
| `20261229000300_admin_package_clears_period.sql` | paired | `supabase/migrations/rollbacks/` | Paired down migration is present. APPLIED TO PRODUCTION 2027-01-01 (owner-approved). Assigning a package as admin now clears the paid end date, so an expired plan no longer stays at one client place. |
