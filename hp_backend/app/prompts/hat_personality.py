"""Compose mode prompts; existing imports remain supported here."""
from app.prompts.personality import PROMPT, FREE_TALK_PROMPT
from app.prompts.free_talk import INSTRUCTIONS as FREE_TALK
from app.prompts.treasure_hunt import INSTRUCTIONS as TREASURE_HUNT
from app.prompts.group_selection import (
    INSTRUCTIONS as GROUP_SELECTION, NAME_IDENTIFICATION, NAME_CLARIFICATION,
    NAME_CHAT_REPLY, GROUPS_FULL, SORTING_ANNOUNCEMENT,
)

MODE_INSTRUCTIONS = {
    'group_selection':GROUP_SELECTION,
    'free_talk':FREE_TALK,
    'treasure_hunt':TREASURE_HUNT,
}


# Free Talk borrows only the hat's voice, not its Sorting Hat identity.
PERSONALITIES = {
    'group_selection':PROMPT,
    'free_talk':FREE_TALK_PROMPT,
    'treasure_hunt':PROMPT,
}


def prompt_for_mode(mode):
    return PERSONALITIES[mode]+'\n\n'+MODE_INSTRUCTIONS[mode]
