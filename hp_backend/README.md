# Audio chat backend

FastAPI serves a single chat workflow: message → Groq text → ElevenLabs MP3. Group selection stores participant names and assignments in SQLite. An optional device bridge reports playback; Plan A transcribes microphone input locally with WhisperX.

## Run

```bash
uv run --extra voice python main.py
```

For first-time setup, copy `.env.example` to `.env` and configure:

- `ADMIN_TOKEN`: used to sign in and authenticate requests.
- `GROQ_API_KEY`, `GROQ_MODEL`: text generation.
- `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID`: MP3 generation.
- `AUDIO_DIR`: generated files, default `./data/audio`, relative to the working directory.
- `PARTICIPANTS_DB`: SQLite participant records, default `./data/participants.db`.
- `CORS_ORIGINS`: comma-separated frontend origins.

Restart after configuration or character changes. Existing credentials in `.env` continue to work; legacy event variables are ignored. Outside `APP_ENV=development`, a unique administrator token of at least 24 characters is required.

## Character

Prompts are separated by responsibility:

- `app/prompts/personality.py`: shared hat identity and voice.
- `app/prompts/free_talk.py`: open-topic multilingual conversation, magical sarcasm, optional names and two-exchange memory.
- `app/prompts/group_selection.py`: name recognition, conversation before sorting and announcements.
- `app/prompts/sorting_fallbacks.py`: local dialogue for sorting provider failures. Free talk has no fallback; provider failures return an error.
- `app/prompts/sorting_performance.py`: 20 head jokes and 12 imagined magical strengths for offline fallback only.
- `app/prompts/treasure_hunt.py` guides all AI replies using house history and verified game events.

`app/prompts/hat_personality.py` composes the mode prompts and preserves existing imports.

## API

All routes except health require `Authorization: Bearer <ADMIN_TOKEN>`. Swagger documentation is at `/docs`.

| Route | Purpose |
| --- | --- |
| `GET /api/v1/health` | Health check |
| `GET /api/v1/chat/session` | Validate sign-in |
| `GET /api/v1/display/events` | Get the live projector cursor, then poll with `?after=<cursor>` for new replies and announcements |
| `POST /api/v1/chat/audio` | Generate text and MP3 |
| `GET /api/v1/chat/participants` | List group assignments |
| `GET /api/v1/chat/treasure-hunt/progress` | List four houses' challenge statuses without clues or answers |
| `PATCH /api/v1/chat/treasure-hunt/progress` | Edit Challenge 1 for one house or restart all four |
| `POST /api/v1/chat/treasure-hunt/restart` | Restart challenge 1, 2 or 3 for one house or `all` |
| `PATCH /api/v1/chat/participants/{person_id}` | Update a person by unique ID |
| `DELETE /api/v1/chat/participants/{person_id}` | Delete a person and free their group |
| `GET /api/v1/audio/files/{audio_id}` | Play or download the MP3 |

Chat accepts `{"text":"Hello","mode":"free_talk","history":[]}`. Mode must be `group_selection`, `treasure_hunt` or `free_talk` (default). History contains up to ten `{participant,response}` exchanges. The response contains `{response,audio_id,participant,needs_clarification}`. Group-selection requests should include a UUID `request_id`; retry with the same ID to reuse an existing assignment instead of creating another person. The frontend fetches the audio with authentication and creates a local browser URL for playback and download. Groq normally generates the text and ElevenLabs generates audio; group selection and free talk can use local dialogue when Groq fails. There is no mock provider mode. Set `audio_enabled` to `false` in a chat request to return text with `audio_id: null` and skip ElevenLabs entirely, including its credential checks. This works in every mode; group assignments and saved announcements still persist. Omitting the field keeps audio enabled. A text-only sorting retry can later enable audio with the same `request_id`, reusing the assignment and announcement.

Free-talk messages are not stored on the server. Group selection saves the identified name, assigned house, UUID, request ID, timestamps and announcement to SQLite. Audio files remain in `AUDIO_DIR`; existing generated audio is preserved. Old event database files are not opened or changed.

Errors use `{"error":{"code":"...","message":"..."}}`. Invalid input returns 422; invalid credentials return 401; missing provider configuration returns 503; provider failures return 502.

## Free talk

Casual Free Talk follows a playful question → answer → friendly joke → related question rhythm. The hat asks one easy, imaginative question at a time and uses the visitor's actual answer for the next joke, including in Tamil and Tanglish. Direct questions still get useful answers first, and serious or upset visitors get gentle responses. Local English fallback greetings also offer fun choices and recognise answers to the latest choice when Groq is unavailable.

The stationary Free Talk Hat answers any topic with a cheeky, grumpy Harry Potter personality. It answers real questions directly, using magical humour as character rather than a topic restriction. It matches the visitor's language or an explicit language request, supports language switches and transliterated/mixed input, and uses simple English for English replies. Non-English reply text is sent unchanged to ElevenLabs; spoken-language coverage and accent depend on the configured model and voice. It responds without requiring a name. A volunteered name can become part of a playful joke; asking for a name is optional. It does not assign houses, create participant records or keep a hidden visitor profile. Predictions are playful guesses based on the conversation.

Both the frontend and backend limit Free Talk context to the latest two user/hat exchanges plus the current message. Older replies can remain visible on the page but are not sent to Groq. **New visitor** clears Free Talk messages, draft input and playback URLs for the next person. Visitors are not detected automatically; the organiser must press this button when people change. Group selection accepts up to ten history exchanges.

If Groq fails, Free Talk uses varied local magical replies, including greetings, volunteered-name jokes and memory jokes. Simple script and language-request heuristics select localised outage notices for Tamil, Hindi, Telugu, Kannada, Malayalam, French and Spanish; other offline cases fall back to English. Normal Groq language support is not limited to that local fallback list. Recent replies are excluded when choosing a fallback. ElevenLabs is still required for audio; speech failures remain visible as errors.

## Group selection

Each chat mode routes to a dedicated agent in `app/agents/hat.py`: `GroupSelectionHatAgent` and `FreeTalkHatAgent`. All inherit the same Sorting Hat personality from `HatAgent` and add instructions from their separate mode prompt files. The group-selection agent owns name recognition, conversational clarification, assignment, announcement validation, fallback dialogue and sorting concurrency. Free talk handles conversation. Groq completion and ElevenLabs speech remain shared provider services. Group selection and free talk use the request's conversation history.

Groq extracts a name from the latest message, recognising Indian names, regional scripts and initials. Ambiguous or invalid names receive a short in-character clarification and are not registered. Name recognition and sorting instructions live in `app/prompts/group_selection.py`; shared character instructions live in `app/prompts/personality.py`.

Common greetings, acknowledgements (including repeated "okok"), filler and keyboard noise trigger a conversational Groq reply that responds to the message before inviting the participant to share their name. Recent conversation helps vary the wording. If Groq fails, local replies match greetings, thanks, agreement, hesitation or laughter and avoid repeating the last response. The name validator also rejects chatter if Groq returns it as a name, so the same protection applies during local fallback. These conversational replies do not reserve a house.

The group agent's ongoing goal is to learn the current speaker's name. It answers questions, acknowledges feelings and engages briefly with other topics before naturally returning to that goal. It accepts a name within an introduction such as "Hello, my name is Ananya" and verifies that an extracted name appears in the latest message before registering anyone. Conversation history supplies context, never a substitute name for the current speaker.

During group selection the hat is placed on the participant's head. The short announcement prompt asks Groq to start with one Haaa/Ahhh/Hmmmm vocalisation, say the exact name with emphasis, invent a fresh playful head/brain joke, imagine a positive magical strength, then reveal the assigned group last. It targets 24–30 words for roughly 15 seconds of speech; exact duration varies with voice and name pronunciation. The backend enforces the opening/name order and a 32-word ceiling, with allowance for multiword names. Offline performances follow the same short sequence. Groq receives only the name, assigned house and previous announcements, with no prepared joke or skill to copy. Previous announcements help it avoid repetition. Strengths are clearly fictional rather than claims that a name reveals real abilities. The backend validates the name and final house reveal; prepared jokes and strengths are used only if Groq fails or returns an invalid announcement. Saved announcements and audio remain unchanged on retry; Free Talk keeps its separate stationary-visitor setting.

New sorting audio gives the exact participant name a deliberate, emphasised beat. Eleven v3/v4 use delivery tags requesting a deep, authoritative, dramatic tone and slow, clear name pronunciation. Multilingual v2 and Flash v2/v2.5 use short SSML pauses around the name and slower speech settings; other models use punctuation. These speech-only cues apply to Groq announcements and local fallback dialogue without appearing in the displayed reply. The selected voice still determines the underlying timbre and pronunciation; names are never respelled. Existing cached audio is reused.

Groq writes a fresh sorting announcement using the person's name and a well-established meaning when confidently known. When the meaning is uncertain, the prompt asks for playful imagery rather than an invented etymology. Previous announcements are supplied to encourage varied wording. The backend validates the exact name and assigned house before ElevenLabs speaks the reply. Generated text is saved, so retrying does not change the announcement. Editing a person clears their cached announcement and audio so the next request for that record regenerates them.

If Groq fails or produces an invalid announcement, the backend randomly chooses from 20 local dialogues for the assigned house (80 total) in `app/prompts/sorting_fallbacks.py`. These include the person's name and end with the assigned house reveal. ElevenLabs speaks the selected dialogue, which is saved for consistent retries. If Groq fails during name recognition, simple bare names and introductions such as "My name is Sai Ram" are validated locally; unclear input receives a spoken clarification. Group selection also works with a missing Groq key. ElevenLabs configuration and service availability are still required.

The server chooses randomly from the unassigned houses: Gryffindor, Hufflepuff, Ravenclaw and Slytherin. SQLite transactions and a unique constraint enforce one person per house, including concurrent requests. Once all four are assigned, further people receive an in-character message that the groups are full. Names are not used to infer traits or pick a house.

Every person has a UUID; names are not unique, so two people can share a name without conflict. Assignments survive restarts. Retrying the same request ID reuses the existing person and cached audio; speech failure does not free or duplicate the group. The table API allows updating the name and house by UUID and rejects an occupied house with 409. Deleting a person by UUID frees their house for the next assignment and leaves other people and previously generated audio untouched. If all houses are occupied, only names can change; groups cannot be reassigned to another occupied house.

## Projector feed

Use one backend worker for the event. The authenticated display feed is in memory and shared by all signed-in screens connected to that process. The initial request returns the current cursor with no past messages. Polls return up to the last 64 events from the preceding 30 seconds. Events contain Hat reply text, the house when known, verified challenge announcements or a clear signal. User messages and the answer key are excluded from the event fields. Challenge progress and saved team conversations remain in SQLite.

## Treasure hunt

Select **Treasure hunt** in Chat settings. The hat asks for a house before helping; a house alias such as `grefondor` resolves to Gryffindor. A visitor can also include their house in the first question. The original question is retained while the hat asks for the house. Each new browser session starts without a house. Press **New team** between teams to clear the conversation and house confirmation while retaining all teams' challenge progress.

Configuration defaults to [../data/treasure_hunt/](../data/treasure_hunt/README.md). Open `houses/<house>/challenge_1/` to edit `paper_1.json`, `paper_2.json`, `setup.json`, `puzzle.json` or `spell.json`. Each paper has its own `visible_clue.hints`. Shared fallback hints live in `shared/hat_behavior.json` under `default_hints`. Set `TREASURE_HUNT_CONFIG` to another folder with the same structure or an existing single JSON file.

Groq writes every reply, including house questions, ordinary conversation, hints and completion announcements. SQLite stores each original message and AI reply in `hunt_conversation`, including submitted spells. Until house confirmation, the AI can only use the current visit's unidentified messages. On confirmation, the backend associates the opening questions with that house. Returning houses resume their own hint levels and recent conversation across visits and restarts. The model receives up to 10 answered exchanges within a 12,000-character history budget. It receives the current game action, relevant progress and at most one approved hint. The backend masks spell submissions and filters configured secrets before using history. Client-supplied history is ignored.

If the model repeats a recent reply or returns an unsafe answer, the hat requests a new response once. A provider outage or a second rejected response returns an error. Retry the same request ID to resume without duplicating progress or conversation records. Speech uses the saved AI reply.

Chat requests in this mode require a UUID `session_id` and should reuse a UUID `request_id` when retrying the same message:

```json
{
  "text": "Gryffindor paper 1 hint please",
  "mode": "treasure_hunt",
  "session_id": "1be45c48-83e3-4daf-982e-c51b226cd5ad",
  "request_id": "a3ef7572-0b78-47c8-a3b8-01b24960a9a2",
  "audio_enabled": false
}
```

Send the house once, then send the full spell alone with the same `session_id` and a fresh `request_id`. For example, send `Gryffindor` and then `Lumos Maxima`. The session retains the confirmed house even through hint requests. No conversation history is required. A house and spell in one message still work. Naming a different house switches the active team. Reloading the page or choosing **New team** starts a new session.

The backend tolerates minor typos in house names, aliases and spells. For example, `Gryfndor` followed by `Lumos Maxma` works with the demo configuration. An insertion, deletion, substitution or adjacent letter swap counts as one edit. Words of 5–7 letters allow one edit and longer words allow two, with a maximum of two edits per spell. Short words and numeric codes require exact spelling. The complete spell must match the confirmed house more closely than any other house. Questions, ambiguous matches, missing spell words and completion claims cannot unlock a challenge.

A correct submission atomically marks that house's Challenge 1 `completed`, records its completion time, and sets Challenge 2 to `unlocked`. Retrying does not increment attempts or repeat completion, including after a speech failure. Missing or placeholder spells are never valid answers.

Live progress and conversation routing are stored in `treasure_hunt.db` beside `PARTICIPANTS_DB`; override with `TREASURE_HUNT_DB`. The backend reads `shared/initial_state.json` for starting values and leaves the configuration files unchanged. `GET /api/v1/chat/treasure-hunt/progress` and the chat response's `treasure_hunt` field expose statuses without the answer key. Configuration is read on each request, so clue edits do not require restarting. The frontend displays a progress table and refreshes it after each hunt message. Each team's first visit in this mode starts its first challenge; sorting assignments remain separate.

An administrator can send `{"house":"gryffindor","status":"in_progress"}` to the progress endpoint with PATCH. Use `completed` to unlock Challenge 2 or `in_progress` to reopen Challenge 1 and lock Challenge 2. A manual correction keeps the attempt count. Restart is available only for all four houses together. Send `{"house":"all","status":"restart"}` to clear attempts, hints and completion times. The UI labels the initial Challenge 1 state `Not started`. The first visit starts it automatically. A restart keeps the old transcript on disk and excludes it from the next round.

### Free Dobby

Edit each house's `challenge_2.json` in `data/treasure_hunt/houses`. Replace the example `qr_location`, matching `hints` and the `next_clue` shown after a scan. Write each house's four-digit `socks_number` on its socks. Prepare any follow-up props.

In Chat choose Treasure hunt, then open QR codes (`/qr-codes`). Check that the phone address is this PC's address on the trusted event Wi-Fi, with the main server's port. Click Generate QR codes, choose a house, then print or download its eight codes. Each code shows where to hide it. To print every house on one sheet instead, run:

```
uv run --extra voice python print_codes.py http://192.168.31.133:4020
```

Everyone who scans must join the same Wi-Fi as this PC. Mobile data cannot reach it. Turn off guest or client isolation on that Wi-Fi.

The print command writes the private `.env.codes.html` sheet. Hide each QR code at its matching location. Reprint after a server address, port or database change. Chat, the projector and scans share TCP 4020.

On /display click House progress to see every house with only its current challenge. Close returns to the normal scene. The next challenge appears after the current one is complete, and Previous challenge shows the finished one. In Chat choose Treasure hunt and New team for each visit. Have Dobby name the house and request hints. When the socks return, Dobby clicks Dobby's socks on the house card and enters the number on them. Dobby can also tell it to the Hat in the same visit. The correct number releases Dobby and the projector announces it. Another house's number does not work. Confirm socks in the progress table is an organizer backup. Scanning the matching QR then completes Challenge 2 at once. The projector announces the completed house, and only the phone shows the next clue. Rescans reopen it. A scan before release completes nothing. Reopening Challenge 1 cancels the release.

### Join phones

Releasing Dobby shows that house's Join QR on the projector for two minutes. Up to five phones scan it, and Done closes it early. A joined phone can scan only its own house's codes. Other phones are refused and see no clue. To show a new Join QR, open House progress, choose Join phones and enter the socks PIN. In Chat, Reset beside the phone count removes a house's phones. Restarting or reopening Challenge 1 also removes them.

A phone remembers its house for the address in the QR code. The Join QR uses the address from the last generated QR codes, so generate them again after a network change.

### Voldemort's Seven Lives

Dobby's house scan starts Challenge 3 and lists seven clues on that phone. Edit each clue and `qr_location` in the house's `challenge_3.json`. The names, weapons and correct matches are in `shared/challenge_3.json`. The sample locations must match your venue before play.

The QR codes page lists each house's seven Horcrux codes beside its Dobby code. Hide each at its `qr_location`. Every scan adds that Horcrux to the house, and the projector shows all that house has found. A code works only for its own house and only after Dobby's scan.

With all seven found, the house returns to the projector, opens House progress and chooses Destroy the Horcruxes. Players drag a weapon onto each Horcrux. One wrong match clears every match, and they start again. Seven correct matches complete the challenge. Reopening Challenge 1 or restarting clears Challenge 3.

## Tests

```bash
uv run pytest -q
```

Tests use temporary audio directories and mocked HTTP responses. They verify the Groq-to-ElevenLabs sequence, character prompt, audio downloads, authentication, validation, provider failures removal of old routes, duplicate-name IDs, name clarification, concurrent group allocation, persistence, retry safety and table editing. No paid API calls are made.

Tamil replies use present-day conversational spoken Tamil by default, including local Free Talk outage notices. The hat keeps its magical humour without literary or old-fashioned Tamil. Tamil-script input gets Tamil script; Tanglish input gets Tanglish unless the visitor requests another script. An explicit request for formal Tamil is still honoured.

Tamil Free Talk adds playful theatrical reactions (such as “ஹ்ம்ம்ம்... ஆஹா...”), friendly teasing, magical boasts and short chuckles while continuing from the visitor’s actual answer. Name questions are optional, and mind-reading jokes are playful guesses. The same style applies in Tanglish.

### Voice input on Windows

Use Python 3.12 and run `uv sync --extra voice` from hp_backend. Keep the extra enabled with `uv run --extra voice python main.py`. The first utterance loads WhisperX on CPU and downloads the multilingual base model if no local model exists. Set WHISPERX_MODEL to a local CTranslate2 model directory to use a preloaded model. Language detection is automatic unless you set WHISPERX_LANGUAGE (for example ta or en).

Open Chat on localhost or HTTPS. In Settings select Plan A, then Start microphone and allow access. The browser sends 16 kHz mono PCM to the authenticated backend after a one-second pause or 29 seconds of speech. WhisperX translates speech locally into English before sending it to the selected chat mode. Replies use English or Tanglish in Latin letters. Keyboard input stays as typed. Stop microphone before private conversations. Plan B keeps keyboard input. ElevenLabs voice is a separate output setting.

### ESP32 talking output over WebSocket

Use one backend process and a trusted local Wi-Fi network. Install the Arduino WebSockets library by Markus Sattler (tested with 2.7.2). In firmware/nodemcu_talking/config.h keep BACKEND_URL in the form `http://PC_IP:4020` and set DEVICE_TOKEN to match the server. Upload nodemcu_talking.ino and open Serial Monitor at 115200 baud.

The board opens `ws://PC_IP:4020/api/v1/device/ws` using a Bearer authorization header. The server pushes the current state on connection and on changes, e.g. `{"talking":1}`. Idle heartbeats run every 15 seconds. Active state refreshes once per second so the board can clear TALKING_PIN after three seconds without updates. Playback leases expire after five seconds without browser activity. The same socket carries proximity readings and serial messages. GET /api/v1/device/talking and POST /api/v1/device/messages remain available to old firmware.

The output is a binary talking signal, not a servo PWM driver. Thinking voice and spoken replies share this signal. Browser status and projector requests are separate from the device connection.

### Lip motors

Open Arduino controls from Chat or visit /arduino. With power disconnected, move the upper-right signal from GPIO27 to GPIO25. Upper left and right use GPIO14 and GPIO25. Lower left and right use GPIO26 and GPIO27. The three-channel upgrade clears holds and unlocks all motors. D25 mirrors D14 by default. Enable D27 mirroring to replace its independent output with the reverse of D26.

Mirrored output equals 180 degrees minus the trimmed left angle plus the right trim. Tests run one cycle without saving. Center and reset hold all motors at 90 or 0 degrees regardless of trim until unlocked, even after reconnect. Emergency stop requests PWM shutdown over the network. It cannot cut power.

Enter closed and open angles in degrees. A lower open value reverses the sweep. Equal angles hold a channel still. The full swing time is the duration of a closed-open-closed cycle in milliseconds. All outputs use the same phase. Angles are nominal, with 50 Hz PWM and 500 to 2500 microsecond pulses across the full scale. Calibrate the linkage with small movements first.

Save and lock applies the closed angles immediately and enables movement during reported speech, including the thinking voice. After speech the firmware returns to closed. Unlock and stop disables PWM and preserves the values for editing. The server saves calibration in an ignored .env.lips.json file alongside the participants database. Board acknowledgement confirms configuration only. There is no position feedback. Unlocked is the initial state.

### Audio-reactive movement

Refresh Chat and Arduino controls after updating. Choose Unlock and stop, choose a movement mode, adjust the controls, then Save and lock. Audio reactive uses the current time of Chat playback, including local recordings, the speaker test and the thinking clip. Keep Chat open. Audio from other apps is outside this feature. Each clip is decoded locally in memory, so short recordings work best.

Chat sends level and pitch estimates at 50 ms intervals. Sensitivity increases response to quieter speech. Smoothness slows changes, while the silence threshold closes the mouth immediately below the gate. Maximum opening limits the fraction of each calibrated range during reactive speech. Tests use the full range. Fixed swing uses the ESP32 to pick varied targets within that range for as long as the Hat is speaking. Each stroke takes 25 to 56 percent of the base swing time. All four motors follow the same opening fraction and return to their calibrated closed angles when speech ends. The live target indicates a command, not measured servo position. Firmware closes the mouth after 300 ms without a level update while connected. A disconnected board releases PWM. Use fixed swing if a recording fails to decode or the browser cannot keep up.
