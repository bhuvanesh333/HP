# Audio chat

Use `/chat` for the organizer and `/display` for the audience. Chat replies have a player, a download link and optional text.

## Run

Start the backend, then:

```bash
npm install
HAT_BACKEND_URL=http://127.0.0.1:8027 npm start -- --host 0.0.0.0 --port 4227
```

Open http://localhost:4227 and sign in with the backend `ADMIN_TOKEN`. The root and all old page URLs lead to `/chat`. The token stays in tab session storage; sign out clears it.

Configure `GROQ_API_KEY`, `GROQ_MODEL`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` and optionally `ELEVENLABS_MODEL_ID` in the backend environment. Chat uses real providers. Credentials remain on the server.

The backend sends the last two exchanges in Free talk and up to ten in group selection as context to Groq. ElevenLabs generates voice when enabled. Chat messages remain on the page until you reload or sign out. Generated audio files remain on the backend. If an audio download fails, **Load audio** retries the file retrieval without generating another reply.

Microphone permission is unnecessary. LAN HTTP works for typed chat; use HTTPS for deployments to protect credentials and messages.

## Projector

1. Choose **Settings → Open projector display** in chat. Move the new window to the projector. On another computer, open the same site at `/display` and sign in there.
2. Click **Enable sound** once to hear a preview, then **Fullscreen**. Controls hide after a few seconds. Move the pointer or press a key to bring them back.
3. The three muted 12-second scenes in `public/video` loop automatically. **Choose videos** accepts multiple browser-compatible clips from the projector computer. They stay local and play without the title overlay. **Built-in scenes** or a reload restores the default playlist. Re-enable sound after a reload.
4. Keep using `/chat` as usual. The display receives new Hat replies from all chat modes. Voice playback stays in chat. Completing Challenge 1 by spell or by manually setting a house to **Completed** triggers a house animation and a chime. A common restart clears the announcement.

## Chat modes

Open **Settings** in Chat and choose **Group selection**, **Free talk** or **Treasure hunt**. The choice is remembered for the browser tab. Each mode keeps its own conversation while the page is open; switching back restores its messages and audio. Reloading clears conversations.

In **Group selection**, type the next person's name. The hat recognises Indian names and initials, or asks for clarification if unsure. The backend assigns an unused house and stores the person with a unique ID in SQLite. Groq writes a varied announcement inspired by the name's meaning when known, then ElevenLabs converts it to audio. There is one person per house; no house is reused once all four are occupied. People with the same name get separate IDs. Group selection does not carry a previous person's conversation into the next registration.

The **Groups** table appears below the message box in this mode. Click **Edit**, correct the name or choose an unoccupied group, then **Save**. The person ID stays unchanged. Click **Delete** and confirm to remove that person and free their group for someone else. Records persist after reloads and restarts. Free talk answers any topic with playful Harry Potter sarcasm, follows the visitor’s language or requested language, and uses simple English for English replies. Names are optional and only two exchanges are remembered. Audio-language coverage depends on the selected ElevenLabs model and voice. Press **New visitor** when a different person approaches the hat to clear Free talk context and messages. Groq failures use local magical banter. The shared character lives in backend `app/prompts/personality.py`; separate `free_talk.py` and `group_selection.py` prompt files own each mode’s instructions.

In **Treasure hunt**, say your house once. Ask for help with a paper or puzzle, then say “innum easy hint” for a simpler hint. When ready, say just the spell to finish Challenge 1. The hat remembers your house for this session even without chat history. Press **New team** before another team visits. Reloading also starts a fresh session. The **Challenge progress** table keeps showing saved results across reloads and server restarts.

Replace the sample clues, locations, cards, hints and spells in [each house’s treasure hunt folder](../data/treasure_hunt/README.md) before the event. The AI writes every reply. After a team identifies its house, the hat can refer to that house's recent conversations and continue its previous hints even after **New team** or a reload. Earlier visits stay off the screen. The backend checks spells and saves progress. Challenge 2 mechanics remain unconfigured.

Under **Challenge progress**, choose **Edit** beside a house, select **In progress** or **Completed**, and press **Save**. Completion unlocks Challenge 2. Reopening locks it again. **Restart Challenge 1 for all** starts a fresh round for all four houses. Restart resets attempts and hints, keeps saved transcripts out of the new round and preserves sorting assignments.

## Connections

**Settings → Background music** loops the supplied `Harry Potter Theme Ringtone.mp3`, bundled as `public/audio/background-theme.mp3`. Music begins on the first interaction with the chat and remembers the on/off choice for the tab. It fades to silence over 0.7 seconds when a reply starts, stays silent through the announcement and ceremony clip, then returns over 1.8 seconds when playback ends or pauses. It continues while a new reply is being generated and stops when leaving the chat.

Group assignment audio plays the first ten seconds of the supplied Sorting Ceremony clip after the spoken announcement ends. Sending a new message immediately stops and resets current playback while the next reply is generated. The browser joins the announcement and clip into one WAV, so autoplay, pause, replay and downloads include both in sequence. Free talk and name clarifications keep their original speech audio. The bundled clip is `public/audio/sorting-ceremony.wav`.

Angular proxies `/api` to the backend. Set `HAT_BACKEND_URL` when starting the dev server if the backend uses a different port. Production hosting should proxy `/api` and rewrite application routes to `index.html`.

An optional runtime configuration can set a public API URL before Angular boots:

```js
window.__HAT_CONFIG__ = {apiUrl: 'https://your-backend.example/api/v1'};
```

For a separate frontend origin, include it in the backend `CORS_ORIGINS`. No WebSocket connection is used.

The frontend uses authenticated chat and audio routes, plus `GET /api/v1/chat/participants` and `PATCH /api/v1/chat/participants/{person_id}` for the assignment table.

## Check

```bash
npm run build
npm run test:types
npm run test:music
npx playwright install chromium
npm test
```

Browser tests use isolated servers on ports 8017 and 4217, mocked provider responses and valid test audio. They cover playback, downloads, conversation context, provider failures, mobile layout, authentication and old route redirects. Paid providers are not called. To use an installed Chrome binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/absolute/path/to/chrome`.

In **Settings**, turn **ElevenLabs voice** off to receive visible text replies without ElevenLabs API calls or audio downloads. Turn it on to generate voice again. This setting applies to all three modes and is remembered for the browser tab session, including reloads. Voice is enabled by default. Autoplay only controls playback; turning voice off prevents speech generation. Existing replies remain available.
