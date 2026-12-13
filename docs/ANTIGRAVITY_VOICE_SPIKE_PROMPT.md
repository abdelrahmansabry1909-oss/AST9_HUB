# Antigravity prompt: in-browser voice spike for the Subjective Transcript Assistant

Owner decision 2026-12-13: transcription runs **in the coach's browser** (option C in
`docs/VOICE_TO_SUBJECTIVE_DESIGN.md`). This is a **spike**: its job is to measure Arabic and English
accuracy on 2–3 consented recordings, not to ship a polished feature. Frontend only.

## Hard rules (AST9)

- Do not touch authentication, the auth boot code, or anything in `supabase/`.
- Reuse the existing modal `#modal-transcript` and its scoped `.ta-*` styles. No new colour, button style,
  card, shadow, radius or font; no literal hex. The Porcelain identity lock applies.
- `js/*.js` is served as plain static files: bump the `?v=` token on any script tag you change.
- Finalize stays the only save gate. Nothing from this feature is saved except what the coach applies.

## Task

1. In `js/transcriptAssistant.js` change `const MAX = 16000` to `60000`. The server cap is already 60 000
   (`tests/unit/transcript-length-cap.test.js` fails if the client value is larger).
   **Wait for the owner to confirm the edge function is deployed before merging this**, or coaches will
   get a 413 on long pastes.
2. Add an "Audio file" control above the transcript textarea: accepts `.mp3 .wav .m4a .aac .ogg .flac .mp4`.
3. Decode the file in the browser and run a Whisper model locally (transformers.js, Whisper `small` or
   `base`, WebGPU when available, WASM fallback). Pin the library and model to exact versions and load
   them from a CDN already allowed by `tests/unit/cdn-script-pinning.test.js`; if none fits, stop and
   report instead of adding a new origin.
4. Language select maps to the model's language argument (`ar`, `en`; `mixed` = auto-detect).
5. Show honest progress: model download, then transcription percentage. Offer Cancel. Show an error
   message in the same style as the modal's existing errors.
6. Put the resulting text **into the existing textarea** so the coach reads and edits it, then uses the
   existing Analyze button. No auto-analyze, no auto-apply.
7. Privacy: audio and text stay in the page. No upload, no `fetch` of the audio, no `localStorage`,
   no logging of the transcript. Release the decoded buffer when done.
8. Show a one-line notice before first use: the model downloads once (state the real size you measure)
   and the recording is processed on this device only.

## Report back (this is the actual deliverable of the spike)

For each test recording: language, length, device and whether WebGPU was used, time to transcribe, and a
list of obvious errors (names, medical terms, dialect words). Say plainly if Arabic accuracy is not good
enough to use; that result sends us to option A (hosted API) in the design doc.

## Do not

Add speaker detection, summaries, downloads (DOCX/PDF/SRT), billing, or any call to a third-party
service. Do not store audio anywhere.
