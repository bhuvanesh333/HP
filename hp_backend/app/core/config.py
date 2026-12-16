import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

DEFAULT_HUNT_CONFIG = Path(__file__).resolve().parents[3] / 'data/treasure_hunt'

@dataclass
class Settings:
    app_env: str = os.getenv('APP_ENV', 'development')
    admin_token: str = os.getenv('ADMIN_TOKEN', 'local-event-admin')
    audio_dir: Path = Path(os.getenv('AUDIO_DIR', './data/audio'))
    participants_db: Path = Path(os.getenv('PARTICIPANTS_DB', './data/participants.db'))
    treasure_hunt_config: Path = Path(os.getenv('TREASURE_HUNT_CONFIG', DEFAULT_HUNT_CONFIG))
    treasure_hunt_db: Path | None = Path(os.environ['TREASURE_HUNT_DB']) if os.getenv('TREASURE_HUNT_DB') else None
    origins: str = os.getenv('CORS_ORIGINS', 'http://localhost:4200,http://127.0.0.1:4200,http://localhost:4227,http://127.0.0.1:4227')
    groq_key: str = os.getenv('GROQ_API_KEY', '')
    groq_model: str = os.getenv('GROQ_MODEL', 'llama-3.3-70b-versatile')
    eleven_key: str = os.getenv('ELEVENLABS_API_KEY', '')
    eleven_voice: str = os.getenv('ELEVENLABS_VOICE_ID', '')
    eleven_model: str = os.getenv('ELEVENLABS_MODEL_ID', 'eleven_multilingual_v2')
    device_token: str = os.getenv('DEVICE_TOKEN', '')

    def validate(self):
        if not self.admin_token.strip():
            raise ValueError('ADMIN_TOKEN cannot be empty')
        if self.app_env != 'development' and (len(self.admin_token) < 24 or self.admin_token == 'local-event-admin'):
            raise ValueError('Set a unique ADMIN_TOKEN of at least 24 characters outside development')
