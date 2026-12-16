# Implementation and verification

The repository initially contained a minimal FastAPI health server and the Angular 21 starter. There were no existing Sorting Hat services, database or personality prompts to reuse. FastAPI 0.162.5, Pydantic 2.14.4 and Angular 21 were retained. SQLite was selected before implementation for persistence and atomic transactions without requiring a database service or package.

The two applications remain independent. Their dependency lockfiles are committed as deliverable files. The original `hp_backend/main.py` launcher imports the modular application for compatibility. No ESP32 firmware or physical-device simulation was introduced; all device status is explicitly virtual.

Completed work:

1. Application/configuration setup and persistent SQLite repository.
2. Independent game engine, four houses, balanced registration, eight editable challenges, first-code validation, second-challenge admin approval, atomic completion-order winner selection, hints and scoring.
3. Runtime states, generation-based cancellation, common hardware interface, virtual browser command/ACK transport, explicit ESP32 unavailable contract.
4. Eleven Angular administration sections, reactive forms, dark/gold house theme, live dashboards, participant CRUD, challenge configuration, game corrections, audio library, histories/logs and settings.
5. Mock providers, backend-only live Groq/ElevenLabs/WhisperX adapters, structured intent validation, prompt files and secret-free LLM context.
6. Authenticated separate admin/virtual/hardware WebSockets, envelopes, heartbeat, authoritative reconnect snapshots, browser microphone recording, level meter, silence termination, playback acknowledgment and replaceable wake detector.
7. Automated game, API, provider-contract and browser verification; independent runbooks.

Validation performed:

- Backend: **20 pytest tests passed**. Includes transactional concurrent completions, duplicate prevention, leading zeros, delivery-dependent hint charging, limits, generation failure, manual cancellation, emergency stop, persisted restart state, auth/origin checks, scoped five-exchange memory and offline provider contract tests.
- Frontend: production Angular build and TypeScript checks passed.
- Browser: **3 Playwright tests passed**, covering the admin event journey, fake-microphone MediaRecorder upload, manual and automatic recording-to-response/playback flows, successful and failed hint delivery, winner display, recovery, reconnect/reload and mobile navigation/layout.
- Desktop and mobile screenshots inspected in `hp_frontend/test-results/` (ignored generated files).
- `npm audit --omit=dev` reported zero production vulnerabilities at verification time. The retained Angular development toolchain reported development-only advisories; no forced major-version upgrade was applied.

Practical boundaries:

- Mock transcription intentionally uses an editable simulated transcript. It does not claim to recognize microphone input. The real recording/upload path is exercised in browser tests.
- Browser speech is exercised with deterministic callbacks in automation. Actual audibility, permissions, system voices and optional browser-vendor wake recognition need a real event-laptop check.
- Live API and WhisperX call contracts are tested offline. Paid credentials, model downloads/inference and GPU execution were not used.
- Live hints select from administrator-approved safe indirect hints, with backend validation. This conservative policy ensures that the LLM never receives codes, exact locations, solutions, other groups' context or locked challenge data.
- One backend process and one active browser audio owner are supported. Monitoring/admin tabs may be multiple; a distributed runtime registry is required before introducing multiple server workers.
- Emergency stop remains in effect across a backend restart until explicit recovery. Other in-flight work and uncommitted hint reservations are cleared on restart; saved game progress is retained.
- Four fixed house paths have exactly two challenge slots each. Administrators edit their content; creating duplicate or extra slots is rejected. Challenge II has no code, no participant completion intent and no common final challenge.
- Existing development servers on the default ports were left untouched. Automated browser tests use isolated ports 8017 and 4217 and a separate database.
