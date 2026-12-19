# Client Light view: strict plan and rules

Status: **Approved 2026-12-19 (new branch, Dark default, this device only). Steps 0 to 7 done on `feat/client-light-theme`; step 8 (owner sign-off on a real client account and phone) is open.**
Owner request (2026-12-19): add a **Light view** (Porcelain, "option B") to the client app, switched by a tap, **without changing the Dark view that ships today** and without breaking anything else.

## 1. What is true today (measured, not assumed)

- Clients get `body.nc-bright nc-client`. The Porcelain tokens are defined only under `body.nc-bright:not(.nc-client)`, so the client lane resolves to the **dark** palette. Verified live by adding `nc-client` to the page: card background `rgb(10,36,26)`, accent `#10B981`.
- `DESIGN.md` and `docs/DECISIONS.md` D12 say clients are Porcelain. They are wrong about what ships. They get corrected in step 7.
- About 950 light-theme component rules (`body.nc-bright:not(.nc-client) ...`) apply to coach/admin only.
- Client screens use dark-only literals: `#052e2b` ink on a teal fill (about 15 places), bright score hues, Chart.js colours, a navy mobile tab bar.
- Six selectors of the form `body.nc-bright:not(.nc-client).nc-client` can never match. One of them forces `display:flex !important` with no media query, so it must never be activated carelessly.
- I cannot sign in as a client (subscription gate). Real-client checks are the owner's.

## 2. Goal and non-goals

**Goal:** a "Dark | Light" control in the client app. Dark is the default and stays byte-for-byte what ships. Light is Porcelain.
**Non-goals (do not touch):** coach and admin appearance, the login and landing screens, the 3D hologram stage, auth, database, edge functions, migrations, any `supabase/` file, the Objective/Subjective work already in PR #280.

## 3. Strict rules (every one is a gate; breaking one stops the work)

**R1. Dark is frozen.** With the Light class off, every computed style on client screens must equal the pre-change value. Proof: a before/after computed-style diff on the client screens (step 0 captures the baseline). Any difference in Dark is a bug, not a trade-off.
**R2. Coach and admin are frozen.** The selector rewrite must keep the same specificity for non-clients. Proof: before/after computed-style diff on the coach dashboard, Clients, Programs, Objective and Subjective at 390 and 1440 px. Zero differences allowed.
**R3. Opt-in only.** Light applies only when `body` has `nc-client-light`. The default is Dark. First paint must not flash the wrong theme.
**R4. No literal colours in new CSS or JS** except in token definitions. New values live in tokens with a Dark value equal to today's and a Light value.
**R5. Never `display:... !important` on anything script toggles.** The six dead selectors are rewritten, not just re-enabled. The tab-bar rule gets a phone-only media query and no forced `display`.
**R6. No auth, no data, no storage of health data.** The preference is one non-sensitive string (`dark` or `light`) in this device's local storage. Nothing is written to the database.
**R7. Plan, then one change, then look.** One step at a time. After each step: unit tests, build, and a live look. No batching of steps. No step starts until the previous gate is green.
**R8. Keep what the owner sees.** Do not stop the preview server I started. Do not sign the pane out except for a reload I announce. Never press Generate or write to production. Never screenshot client names or payments; measure instead.
**R9. All views.** Check 320, 390, 414, 768, 1024 and 1440 px for every step. Any width not checked is reported as NOT RUN.
**R10. Cache-busting.** Every changed `js/*.js` gets a new `?v=` in `app.html` in the same change.
**R11. Honest report.** State what was run, what was not, and what could not be verified (a real client account, a real phone). No "works" without a measurement.
**R12. Commit discipline.** Small commits per step on a **new branch**. No push, PR or merge without the owner's explicit word. If any gate fails, revert that step's commit (a new revert commit, no history rewriting).

## 4. Steps and gates

| # | Step | Gate (all must pass before the next step) |
|---|------|-------------------------------------------|
| 0 | **Baseline.** New branch `feat/client-light-theme` from `feat/objective-3d-studio`. Capture computed styles for the coach screens and the client screens (Dark) at the R9 widths. Save them in the scratchpad. | Baseline files exist; 601 tests pass; build OK. |
| 1 | **Light tokens for clients.** Define the Porcelain token blocks for `body.nc-bright.nc-client.nc-client-light` (same values as the coach block). Add `--nc-accent-fill` and `--nc-on-accent` (Dark: today's teal and `#052e2b`; Light: `--emerald-700` and white). | Class off: R1 diff empty. Class on: tokens resolve to Porcelain values. R2 diff empty. |
| 2 | **Component rules.** Rewrite `body.nc-bright:not(.nc-client)` to `body.nc-bright:is(:not(.nc-client), .nc-client-light)` mechanically in `neucore-premium.css` and `neucore-design-system.css`. The six dead selectors become `.nc-client-light` rules. | The rewrite is scripted and the script counts matches (expected count asserted). R2 diff empty. R1 diff empty. A unit test fails if a `:not(.nc-client).nc-client` selector returns. |
| 3 | **Client files.** Replace `color:#052e2b` and teal-as-background with the accent tokens. Replace the score and status hues with data-colour tokens (Dark equals today's; Light is darker and readable). | Dark computed colours identical (R1). `?v=` bumped (R10). Unit tests pin the token use. |
| 4 | **Charts and tab bar.** Chart.js reads tick, grid and tooltip colours from the theme at draw time. Light versions of the mobile tab bar and More sheet. | Dark identical. Light charts legible. Tab bar phone-only (R5). |
| 5 | **The control.** A Dark/Light segmented control in the More sheet (phone) and the sidebar footer (desktop). Applied before first paint, persisted per device. Keyboard focus, 44 px targets, `aria-pressed`. | Reload keeps the choice; default is Dark; no flash; works with keyboard and touch. |
| 6 | **Contrast and overflow sweep.** Render every client screen in the pane in Light and in Dark at the R9 widths (empty states, no client data). Automated pass: every visible text node must be at least 4.5:1 (3:1 for 18px+ and icons), and no page may scroll sideways. | Zero failures in Light. Zero new failures in Dark. |
| 7 | **Docs.** Correct `DESIGN.md` and DECISIONS D12: Dark is the default client view, Light is chosen by the client. Record this plan's outcome. | Docs match what ships. |
| 8 | **Report.** Full list of what was checked, what was NOT RUN, and the owner's final check on a real client account and phone. | Owner signs off before any merge. |

## 5. Rollback

Every step is its own commit. If a gate fails: stop, do not patch forward blindly, revert that commit, and report. The master switch is a single class; removing `nc-client-light` from the body restores Dark instantly, even if a Light rule is wrong.

## 6. Definition of done

1. All gates 0 to 7 green, recorded in the report.
2. R1 and R2 diffs empty. Tests and build pass.
3. The owner has looked at Light on a real client account and a real phone and said so.
4. Nothing merged, pushed, or published without the owner's explicit approval.

## 7. Open questions for the owner

1. **Branch:** a new branch and PR (recommended, stacked on PR #280), or new commits in PR #280?
2. **Default:** Dark (recommended: nothing changes for current clients), or Light for new clients?
3. **Where the choice lives:** this device only (planned), or saved to the client's profile so it follows them to every device? The second needs a database column and a migration, which is outside this plan unless you ask.
