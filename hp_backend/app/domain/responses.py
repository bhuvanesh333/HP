from pydantic import BaseModel
from app.domain.models import House

class ParticipantView(BaseModel):
    id: str
    name: str
    house: House
    created_at: str
    updated_at: str

class AudioChatReply(BaseModel):
    response: str
    audio_id: str | None = None
    participant: ParticipantView | None = None
    needs_clarification: bool = False
    treasure_hunt: dict | None = None
