# Audio chat

A simple chat interface: type a message, Groq generates a reply, and ElevenLabs converts it to playable, downloadable MP3 audio.

Run `.env.tools/start.cmd` on the configured Windows machine. For a fresh installation, copy `hp_backend/.env.example` to `hp_backend/.env` and configure credentials. Then run

```bash
cd hp_frontend
npm ci
npm run build
cd ../hp_backend
uv run --extra voice python main.py
```

The server reads `HOST=0.0.0.0` and `PORT=4020` from the backend environment. Use a trusted network. Other devices use the server's LAN address. Use localhost or HTTPS for microphone access.

Open http://localhost:4020 and sign in with the configured `ADMIN_TOKEN`. Configure `GROQ_API_KEY`, `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` in the backend `.env`. Keys stay on the server.

Use `/chat` to run the event. See [frontend setup and tests](hp_frontend/README.md). Group selection recognises names, assigns one person per house and saves unique person IDs in SQLite. An editable table is available within Chat. Define the hat character in `hp_backend/app/prompts/hat_personality.py`.

For a projector, choose **Settings → Open projector display** or open `/display` on a second computer connected to the same backend. Select **Enable sound** and **Fullscreen** on the projector. Three original scenes loop behind the Hat's live replies. Choose **Choose videos** to play a local playlist. Challenge completion triggers a house celebration and chime.

Choose **Treasure hunt** in Chat settings for house-specific hints and saved challenge progress. Use the [treasure hunt editing guide](data/treasure_hunt/README.md) to open each house’s clues, hints, puzzle and spell. Press **New team** between teams; the hat confirms the house before helping. See [the backend guide](hp_backend/README.md#treasure-hunt) for configuration and completion rules.
