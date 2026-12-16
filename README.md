# Audio chat

A simple chat interface: type a message, Groq generates a reply, and ElevenLabs converts it to playable, downloadable MP3 audio.

```bash
# Terminal 1
cd hp_backend
# For first-time setup only: copy .env.example to .env and configure credentials.
uv sync
uv run uvicorn app.main:app --reload --reload-include .env --host 0.0.0.0 --port 8027
```

```bash
# Terminal 2
cd hp_frontend
npm install
HAT_BACKEND_URL=http://127.0.0.1:8027 npm start -- --host 0.0.0.0 --port 4227
```

Open http://localhost:4227 and sign in with the configured `ADMIN_TOKEN`. Configure `GROQ_API_KEY`, `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` in the backend `.env`. Keys stay on the server.

Use `/chat` to run the event. See [frontend setup and tests](hp_frontend/README.md). Group selection recognises names, assigns one person per house and saves unique person IDs in SQLite. An editable table is available within Chat. Define the hat character in `hp_backend/app/prompts/hat_personality.py`.

For a projector, choose **Settings → Open projector display** or open `/display` on a second computer connected to the same backend. Select **Enable sound** and **Fullscreen** on the projector. Three original scenes loop behind the Hat's live replies. Choose **Choose videos** to play a local playlist. Challenge completion triggers a house celebration and chime.

Choose **Treasure hunt** in Chat settings for house-specific hints and saved challenge progress. Use the [treasure hunt editing guide](data/treasure_hunt/README.md) to open each house’s clues, hints, puzzle and spell. Press **New team** between teams; the hat confirms the house before helping. See [the backend guide](hp_backend/README.md#treasure-hunt) for configuration and completion rules.
