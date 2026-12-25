from app.infrastructure.lips import Lips
import asyncio
from time import monotonic

from pydantic import BaseModel, Field


class PresenceSettings(BaseModel):
    detection: bool = True
    distance: int = Field(default=100, ge=2, le=250)
    arrival: int = Field(default=2, ge=0, le=60)
    departure: int = Field(default=5, ge=0, le=60)


class DeviceBridge:
    """One process owns the device state; browser playback needs a live lease."""

    def __init__(self, clock=monotonic, config_path=None):
        self.clock = clock
        self.lips = Lips(config_path.with_name('.env.lips.json') if config_path else None)
        self.config_path = config_path
        self.config = PresenceSettings()
        if config_path and config_path.exists():
            self.config = PresenceSettings.model_validate_json(config_path.read_bytes())
        self.changed = asyncio.Event()
        self.revision = 0
        self.sample_at = None
        self.present = False
        self.candidate_since = None
        self.sessions = {}
        self.listeners = set()
        self.last_seen = None
        self.nearby_at = None
        self.last_message = None
        self.message_id = 0

    def playback(self, client_id, sequence, talking):
        now = self.clock()
        self.sessions = {key: value for key, value in self.sessions.items() if now - value[2] < 60}
        previous = self.sessions.get(client_id)
        if previous is None and len(self.sessions) >= 64:
            return
        if previous is None or sequence > previous[0]:
            self.sessions[client_id] = (sequence, talking, now)
            for changed in self.listeners:
                changed.set()

    @property
    def talking(self):
        now = self.clock()
        return int(any(talking and now - updated < 5 for _, talking, updated in self.sessions.values()))

    def seen(self):
        self.last_seen = self.clock()

    def notify(self):
        self.revision += 1
        self.changed.set()
        self.changed = asyncio.Event()

    def configure(self, config):
        if self.config_path:
            tmp = self.config_path.with_suffix('.tmp')
            tmp.write_text(config.model_dump_json(), encoding='utf8')
            tmp.replace(self.config_path)
        self.config = config
        self.candidate_since = None
        if not config.detection:
            self.present = False
            self.nearby_at = None
        self.notify()

    @property
    def sensor_live(self):
        return self.sample_at is not None and self.clock() - self.sample_at < 3

    def distance(self, cm):
        now = self.clock()
        if not self.sensor_live:
            self.present = False
            self.candidate_since = None
            self.notify()
        self.sample_at = now
        close = self.config.detection and 0 < cm <= self.config.distance
        if close == self.present:
            self.candidate_since = None
            return
        if self.candidate_since is None:
            self.candidate_since = now
        delay = self.config.arrival if close else self.config.departure
        if now - self.candidate_since >= delay:
            self.present = close
            self.candidate_since = None
            self.notify()

    @property
    def nearby(self):
        if not self.config.detection:
            return False
        if self.sample_at is not None:
            return self.sensor_live and self.present
        return self.nearby_at is not None and self.clock() - self.nearby_at < 3

    def receive(self, message):
        self.seen()
        self.message_id += 1
        self.last_message = message

    def status(self, enabled):
        return {
            'enabled': enabled,
            'connected': bool(self.listeners) or (self.last_seen is not None and self.clock() - self.last_seen < 5),
            'talking': self.talking,
            'nearby': self.nearby,
            'presence': self.config.model_dump(),
            'sensor_live': self.sensor_live,
            'revision': self.revision,
            'last_message': self.last_message,
            'message_id': self.message_id,
        }
