# Voice → Subjective Assessment: design (DRAFT, nothing built)

Status: **proposal, 2026-12-13.** No code, migration, deploy or bucket exists for this.
Origin: the owner pasted a generic "VoiceToInsight" SaaS spec and said it belongs in the
subjective assessment. This doc maps the useful part onto AST9 and lists the decisions
only the owner can make.

## 1. What already exists (verified 2026-12-13)

- Edge function `subjective-transcript-assistant` (prod v6, `verify_jwt` on). Deployed logic
  matches `origin/main` (the deployed copy has comments stripped; logic compared by eye).
  Takes **pasted text**, returns a draft for the Subjective wizard. Coach/admin only,
  assigned-coach check, `rateLimit` 20 per 5 min, transcript never stored or logged.
- Client `js/transcriptAssistant.js` (modal, review-before-apply). Finalize stays the only save gate.
- Production Storage: **0 buckets, 0 `storage.objects` policies, 0 objects.** This would be the
  repo's first Storage use.
- Whether `ANTHROPIC_API_KEY` is set on the project cannot be seen from here (secrets are not
  readable). A 2026-06 note says it was unset, so output was the keyword heuristic. Unverified now.

## 2. The gap

Audio → text. Everything after the transcript exists. The pasted spec's Next.js, FastAPI,
Celery/Redis, Clerk, Stripe, S3, GPU EC2 and Grafana stack is **not** adopted: AST9 has no
servers, a second auth system is out of bounds, and billing duplicates the client
subscription system.

## 3. Constraints found

| Fact | Source | Consequence |
|---|---|---|
| Edge function: 256 MB memory, 2 s CPU per request (async I/O excluded), wall clock 150 s free / 400 s paid, idle timeout 150 s | Supabase docs, Limits | Faster-Whisper cannot run in an edge function. An edge function can only call out to something else, and must not buffer a long recording in memory. |
| Storage global file cap: 50 MB on Free, up to 500 GB on Pro; per-bucket cap and MIME allow-list are set on the bucket | Supabase docs, File limits | Which plan prod is on decides the largest recording. Not checked here. |
| Deleting `storage.objects` by SQL **orphans the file**; delete through the Storage API | Supabase docs, Delete objects | A pg_cron SQL sweep is not a valid retention mechanism. It has to call the Storage API (from an edge function). |
| `MAX_TRANSCRIPT = 16000` chars, 413 above it | function source | At roughly 800 chars per spoken minute (estimate, not measured) the cap is about 20 minutes. A 30–60 min call returns 413 today. |
| Phase 8 promise: transcript transient, never stored | function header, memory note | Storing audio breaks the spirit of this. Needs an explicit decision and a privacy-text change. |

## 4. Decision 1 (blocking): where does speech-to-text run?

| | A. Hosted STT API called from an edge function | B. Owner-hosted Faster-Whisper worker | C. In the coach's browser (Whisper in WASM/WebGPU) |
|---|---|---|---|
| New processor of client health audio | **Yes** (third party) | Yes (your own machine) | **No**, audio never leaves the device |
| Bucket and retention work | Yes | Yes | **None** |
| New secret / infra | Provider key (owner sets in dashboard) | A machine, a worker credential held outside Supabase | None |
| Cost | Per audio-minute (check provider's price page at decision time) | Machine rental | $0 |
| Arabic accuracy | Provider-dependent, **test first** | Large model good, **test first** | Smaller models, expected weaker, **test first** |
| Speaker labels | Some providers offer them | Needs a separate diarization model | No |
| Who builds the UI | Antigravity | Antigravity | Antigravity (heaviest: model download, progress) |
| My backend work | Bucket + RLS, job table, edge function, cleanup | Same, plus worker contract | Only the long-transcript fix (section 5) |

Decision (owner, 2026-12-13): **C, as a spike.** Rationale: start with C on 2–3 consented real recordings and measure Arabic
quality. It adds no processor and no backend, so it needs no consent-text change beyond what
Phase 8 already says. If quality is inadequate, move to A with a provider that signs a data
processing agreement. Choose B only if the owner wants to run a server.

## 5. Needed whatever the runtime: long transcripts (backend, mine) — DONE locally

The 16 000-char cap blocked any real call. Chosen fix: raise the server cap to 60 000
(`MAX_TRANSCRIPT`, about an hour of speech by estimate) and keep one Anthropic call. Map-reduce
chunking was rejected: more code, and a fact can be lost at a chunk boundary. The 20-per-5-min
rate limit already bounds cost, and a 60 000-char prompt is a small fraction of the model's context.

- Changed: `supabase/functions/subjective-transcript-assistant/index.ts` (one constant plus comment).
  `_shared/auth.ts` untouched. **Not deployed.**
- Guard: `tests/unit/transcript-length-cap.test.js` (4 tests, registered in `test:unit`). It fails if the
  client limit exceeds the server's, the server limit passes a 100 000 ceiling, the 413 gate stops using the
  constant, or either constant can no longer be found. Mutation-tested: 5 of 5 caught.
- The browser copy in `js/transcriptAssistant.js` is still 16 000, so **nothing changes for coaches until
  the function is deployed and Antigravity raises that copy** (frontend, see the prompt file).
- Heuristic path (no Anthropic key): per field it keeps the first three matching sentences, so on a long call
  it reflects the start of the call, not the whole. Only an Anthropic key fixes that.
- Unmeasured: edge-function latency for a 60 000-char Arabic prompt. Check on staging or first deploy.

## 6. If A or B: storage design (not drafted until Decision 1)

- One private bucket, `file_size_limit` and `allowed_mime_types` set on the bucket itself.
- Path `<client_id>/<job_id>.<ext>`; every `storage.objects` policy `TO authenticated`, scoped to
  the assigned coach or admin (a policy with no `TO` clause also evaluates for anon).
- Delete the audio on success **and** on failure; a TTL sweep for leftovers must call the Storage
  API, not SQL (section 3).
- Jobs table with status, owner, timestamps, no transcript text.
- Migration checklist (RUNBOOK): rollback file, inventory row plus three counts, `test:unit`
  registration, mutation-tested guard, aborted-`DO` rehearsal with coach / other-coach / client /
  anon probes, ACL manifest entries for any new function.

## 7. Privacy and consent (owner and lawyer)

- Recording a client call needs the client's consent. Today the legal text says nothing about audio.
  The lawyer review of the legal text is still outstanding, so this should ride on it.
- A and B change "never stored" to "stored briefly, then deleted". C keeps it true.
- Docs to update on any option that stores audio: `docs/KNOWN_LIMITATIONS.md`, the legal text,
  `docs/PROJECT_INDEX.md`.

## 8. Not mine (frontend → Antigravity prompt)

Upload or record control in the transcript modal, progress and error states, language select,
consent checkbox. I will write the prompt once Decision 1 is made.

## 9. Not building

Clerk, Stripe plans, admin revenue dashboard, Prometheus/Grafana, DOCX/PDF/SRT/VTT export,
multi-tenant public SaaS. None belong in AST9's subjective assessment.

## 10. Approvals still required before anything ships

Each is a separate go-ahead: pushing this doc, opening a PR, creating the bucket on production,
deploying or changing an edge function, setting any provider secret (owner does that in the
dashboard), and any change to the legal text.
