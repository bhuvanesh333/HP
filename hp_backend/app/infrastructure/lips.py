"""Persist locked lip calibration independently of visitor settings."""
from pydantic import BaseModel, Field, model_validator
import json
from app.core.exceptions import DomainError


class Swing(BaseModel):
    mirror: bool = False
    offset: int = Field(default=0, ge=-30, le=30, strict=True)
    closed: int = Field(ge=0, le=180, strict=True)
    opened: int = Field(ge=0, le=180, strict=True)


class Response(BaseModel):
    reactive: bool = True
    sensitivity: int = Field(default=60, ge=0, le=100, strict=True)
    smoothing: int = Field(default=70, ge=0, le=100, strict=True)
    threshold: int = Field(default=20, ge=0, le=100, strict=True)
    maximum: int = Field(default=80, ge=0, le=100, strict=True)


class Calibration(BaseModel):
    response: Response = Field(default_factory=Response)
    locked: bool = False
    centered: bool = False
    zeroed: bool = False
    cycle_ms: int = Field(default=700, ge=300, le=3000, strict=True)
    motors: list[Swing] = Field(min_length=4, max_length=4)
    revision: int = Field(default=0, ge=0)


    def endpoints(self):
        result = []
        for i, m in enumerate(self.motors):
            if m.mirror and i % 2 == 0:
                raise ValueError('Only right motors can mirror')
            pair = [180 - x for x in result[-1]] if m.mirror else [m.closed, m.opened]
            result.append([x + m.offset for x in pair])
        return result

    @model_validator(mode='after')
    def validate_angles(self):
        if self.zeroed and self.centered:
            raise ValueError('Select only one hold position')
        if any(not 0 <= x <= 180 for pair in self.endpoints() for x in pair):
            raise ValueError('Trim exceeds servo range')
        return self


class Lips:
    def __init__(self, path):
        self.path = path
        self.settings = Calibration(motors=[Swing(closed=90, opened=90, mirror=bool(i % 2)) for i in range(4)])
        if path and path.exists():
            data = json.loads(path.read_bytes())
            if len(data['motors']) == 3:
                upper, shared, lower = data['motors']
                data.update(locked=False, zeroed=False, centered=False,
                            revision=data.get('revision', 0) + 1,
                            motors=[upper, dict(upper, mirror=True), lower, shared])
                self.persist(Calibration.model_validate(data))
            else:
                self.settings = Calibration.model_validate(data)
        self.command_id = self.settings.revision
        self.preview = {}
        self.boards = {}
        self.capable = set()
        self.level = self.opening = self.sample_id = 0
        self.owner = None

    def save(self, item):
        if item.revision != self.settings.revision:
            raise DomainError('Motor settings changed. Reload before editing.', 409)
        if item.zeroed or item.centered:
            if not self.boards:
                raise DomainError('Connect the ESP32 before resetting the motors.', 409)
            # A reset overrides motion without overwriting the calibrated angles.
            item = self.settings.model_copy(update={'locked': True, 'zeroed': item.zeroed, 'centered': item.centered})
        elif self.settings.locked:
            if item.locked or item.motors != self.settings.motors or item.cycle_ms != self.settings.cycle_ms or item.response != self.settings.response:
                raise DomainError('Unlock the motors before changing angles.', 409)
        self.commit(item)

    def stop(self):
        self.commit(self.settings.model_copy(update=dict(locked=False, zeroed=False, centered=False)))

    def test(self, item, channel):
        if not self.boards or self.settings.locked or item.revision != self.settings.revision:
            raise DomainError('Connect the board, reload and unlock before testing.', 409)
        if item.locked or item.zeroed or item.centered:
            raise DomainError('Test requires unlocked settings.', 409)
        self.command_id += 1
        self.preview = {board: (item, channel + 3) for board in self.boards}

    def commit(self, item):
        self.persist(item.model_copy(update={'revision': item.revision + 1}))
        self.preview.clear()
        self.sample(None, 0, 0)
        self.command_id += 1

    def persist(self, updated):
        if self.path:
            tmp = self.path.with_suffix('.tmp')
            tmp.write_text(updated.model_dump_json(), encoding='utf8')
            tmp.replace(self.path)
        self.settings = updated

    def follows_audio(self, board):
        cfg = self.settings
        return (board in self.capable and cfg.response.reactive and cfg.locked
                and not cfg.zeroed and not cfg.centered)

    def sample(self, owner, level, pitch):
        if owner is not self.owner:
            self.opening = 0
        self.owner = owner
        self.level = level
        self.sample_id += 1
        r = self.settings.response
        if level <= r.threshold or not any(self.follows_audio(b) for b in self.boards):
            self.opening = 0
        else:
            # Each sample represents 50 ms. Pitch adds a small accent to voiced sounds.
            gain = (level - r.threshold) / (100 - r.threshold) * (0.5 + r.sensitivity / 60)
            accent = 1 + max(-0.15, min(0.15, (pitch - 180) / 800)) if pitch else 1
            target = min(1, gain * accent) * r.maximum
            self.opening += (target - self.opening) * (1 - 0.85 * r.smoothing / 100)
        for board in self.capable:
            board.set()

    def frame(self, board):
        cfg, mode = self.preview.pop(board, (self.settings, int(self.settings.locked)))
        if mode == 1 and self.follows_audio(board):
            mode = 7
        values = [self.command_id, mode, cfg.cycle_ms]
        for pair in cfg.endpoints():
            values.extend([0, 0] if cfg.zeroed else [90, 90] if cfg.centered else pair)
        return 'lips:' + ','.join(map(str, values))

    def status(self):
        return {**self.settings.model_dump(), 'online': bool(self.boards), 'capable': bool(self.capable),
                'applied': self.command_id in self.boards.values()}
