from typing import Literal
from uuid import UUID, uuid4
import unicodedata
import re
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_validator

ChatMode=Literal['group_selection','free_talk','treasure_hunt']
House=Literal['gryffindor','hufflepuff','ravenclaw','slytherin']

def is_non_name_message(value):
    value=unicodedata.normalize('NFC',value).casefold().strip()
    value=re.sub(r"^(?:my name is|i am|i'm|this is)\s+",'',value)
    if '?' in value:return True
    if re.match(r"^(?:who are|what is|what are|why |when |where |how |can you|could you|would you|"
                r"are you|do you|i like|i love|i want|i need|i feel|tell me|give me|please |"
                r"choose |assign |sort me|ignore |help me|you are|let us|let's )",value):
        return True
    # Match whole messages so names such as Hina, Noman and Yasmin stay valid.
    compact=''.join(c for c in value if c.isalpha())
    chatter={'hi','hello','hey','thanks','thankyou','thanku','goodmorning',
             'goodafternoon','goodevening','goodnight','bye','goodbye','sure',
             'fine','alright','nice','cool','whatever','idk','dontknow',
             'asdf','asdfgh','qwerty','test','testing','nervous','scared','excited',
             'ready','happy','hungry','tired','bored'}
    return not compact or compact in chatter or bool(re.fullmatch(
        r'(?:o+k+(?:a+y+)?|yes|yeah|yep|no|nope|lol|ha|h+m+|u+h+|u+m+)+',compact))

def clean_name(value):
    value=unicodedata.normalize('NFC',' '.join(value.split()))
    if not any(unicodedata.category(c).startswith('L') for c in value):
        raise ValueError('Enter a person name')
    if any(not (unicodedata.category(c)[0] in ('L','M') or c in " .'-’\u200c\u200d") for c in value):
        raise ValueError('Use letters, initials, spaces, apostrophes or hyphens in the name')
    return value

class Input(BaseModel):
    model_config=ConfigDict(extra='forbid')

class ChatExchange(Input):
    participant: str = Field(min_length=1, max_length=4000)
    response: str = Field(min_length=1, max_length=8000)

class ChallengeOneUpdate(Input):
    house: House | Literal['all']
    status: Literal['restart', 'in_progress', 'completed']

    @model_validator(mode='after')
    def only_restart_all(self):
        if (self.house == 'all') != (self.status == 'restart'):
            raise ValueError('Restart applies to all houses. Edit other statuses one house at a time.')
        return self

class ChallengeRestart(Input):
    house: House | Literal['all']
    challenge: Literal[1, 2, 3]

class ChatMessage(Input):
    text: str = Field(min_length=1, max_length=4000)
    mode: ChatMode = 'free_talk'
    audio_enabled: bool = True
    request_id: UUID = Field(default_factory=uuid4)
    session_id: UUID | None = None
    history: list[ChatExchange] = Field(default_factory=list, max_length=10)

    @field_validator('text')
    @classmethod
    def clean(cls, value):
        value=value.strip()
        if not value: raise ValueError('Message cannot be blank')
        return value

    @model_validator(mode='after')
    def require_hunt_session(self):
        if self.mode == 'treasure_hunt' and self.session_id is None:
            raise ValueError('session_id is required in treasure_hunt mode')
        return self

Horcrux = Literal['diary', 'ring', 'locket', 'cup', 'diadem', 'harry', 'nagini']
QrItem = Literal['dobby'] | Horcrux

class HorcruxStrike(Input):
    horcrux: Horcrux
    weapon: str = Field(min_length=1, max_length=40)

class SocksNumber(Input):
    number: str = Field(pattern=r'^[0-9]{4}$')

class NameDecision(Input):
    name: str | None = Field(default=None,min_length=1,max_length=100)
    clarification: str = Field(default='',max_length=1000)

    @field_validator('name')
    @classmethod
    def clean(cls,value):
        if value is None:return None
        if is_non_name_message(value):raise ValueError('Enter your name rather than a greeting or acknowledgement')
        return clean_name(value)

class ParticipantUpdate(Input):
    name: str = Field(min_length=1,max_length=100)
    house: House

    @field_validator('name')
    @classmethod
    def clean(cls,value): return clean_name(value)
