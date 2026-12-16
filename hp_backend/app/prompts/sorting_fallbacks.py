"""Offline Sorting Hat dialogue, used when Groq cannot complete sorting."""
import re
import secrets

from pydantic import ValidationError
from app.domain.models import NameDecision
from app.prompts.sorting_performance import HEAD_JOKES, IMAGINED_SKILLS, OPENINGS
from app.infrastructure.participants import HOUSES


def fallback_clarification(text,history=None):
    compact=''.join(c for c in text.casefold() if c.isalpha())
    if 'whoareyou' in compact or 'whatareyou' in compact:
        replies=(
            'Ahhhh, I am the Sorting Hat, keeper of many splendid welcomes! And what is your name, young wizard?',
            'An ancient enchanted hat, at your service! What shall I call you before your sorting begins?',
            'Heh, heh, a talking hat with a very important welcome to offer! May I have your name?',
        )
    elif any(word in compact for word in ('nervous','scared','worried','afraid')):
        replies=(
            'Easy now, young wizard; there is no test to pass here! Tell me your name whenever you feel ready.',
            'Ahhhh, a deep breath first; we shall take this gently! What name would you like me to call you?',
            'No need to hurry, dear apprentice; you are welcome here! Share your name when you are comfortable.',
        )
    elif any(house in compact for house in FALLBACK_DIALOGUES):
        replies=(
            'Ahhhh, a house wish already; I hear you! First, tell me your name, and then your sorting can begin.',
            'A preference, how intriguing! I cannot promise a place, but may I have your name to begin?',
            'Well, well, eager for the sorting! What shall I call you before we discover your assigned house?',
        )
    elif any(word in compact for word in ('ilikemagic','ilovemagic','ilikespells','ilovespells')):
        replies=(
            'Ahhhh, magic does make a splendid beginning! What is your name, fellow admirer of enchantment?',
            'A shared love of magic, how delightful! Tell me your name and let us begin your sorting adventure.',
            'Heh, heh, then you have found fine company in an enchanted hat! What shall I call you?',
        )
    elif compact in {'hi','hello','hey','goodmorning','goodafternoon','goodevening'}:
        replies=(
            'Ahhhh, greetings, young wizard! What name shall I welcome to the sorting stool?',
            'Well, hello there! Come closer and tell this old hat your name.',
            'A splendid greeting to you too! And what is your name, dear apprentice?',
        )
    elif compact in {'thanks','thankyou','thanku'}:
        replies=(
            'You are most welcome, young wizard! Now, what name shall I call you?',
            'Ah, such lovely manners! May I have your name before we begin?',
            'My pleasure, dear apprentice! Tell me your name when you are ready.',
        )
    elif re.fullmatch(r'(?:no|nope)+',compact):
        replies=(
            'No rush, young wizard; even magic can wait! Share your name whenever you are ready.',
            'Very well, we shall take our time! When you wish to begin, tell me your name.',
            'As you wish, dear apprentice! I shall be here when you are ready to share your name.',
        )
    elif re.fullmatch(r'(?:o+k+(?:a+y+)?|yes|yeah|yep)+',compact) or compact in {'sure','fine','alright'}:
        replies=(
            'Splendid, we are nearly ready! What is your name, young wizard?',
            'Very well, let us begin! First, what shall this ancient hat call you?',
            'Aha, I hear you! Tell me your name and we can start your sorting adventure.',
        )
    elif re.fullmatch(r'(?:lol|ha)+',compact):
        replies=(
            'Heh, heh, a little laughter suits these ancient stitches! What is your name, merry apprentice?',
            'Ah, a cheerful beginning! Tell me your name before we continue our little adventure.',
            'Your laughter is welcome here! And what shall I call you, young wizard?',
        )
    else:
        replies=(
            'Hmmmm, a curious sound indeed! Could you tell me your name clearly, young wizard?',
            'My old stitches are listening closely! What name would you like me to call you?',
            'Ohhhh, you have me wondering! Tell me your name so we can begin.',
        )
    previous={entry['response'] for entry in history or []}
    fresh=[reply for reply in replies if reply not in previous]
    if not fresh and history:
        fresh=[reply for reply in replies if reply!=history[-1]['response']]
    return secrets.choice(fresh or replies)


# Twenty short performances per house; the name always follows the vocal opening.
FALLBACK_DIALOGUES = {
    house:tuple(
        '{opening}... {name}! '+joke+' '+IMAGINED_SKILLS[index%len(IMAGINED_SKILLS)]+
        ' Your house is..... '+house.title()+'!'
        for index,joke in enumerate(HEAD_JOKES)
    ) for house in HOUSES
}


def fallback_announcement(person,previous=()):
    dialogues=FALLBACK_DIALOGUES[person['house']]
    candidates=[]
    for index,dialogue in enumerate(dialogues):
        joke=HEAD_JOKES[index]
        skill=IMAGINED_SKILLS[index%len(IMAGINED_SKILLS)]
        if not any(joke in reply or skill in reply for reply in previous):
            candidates.append(dialogue)
    dialogue=secrets.choice(candidates or dialogues)
    return dialogue.format(opening=secrets.choice(OPENINGS),name=person['name'])


def fallback_name(text):
    """Accept simple name input during an outage; clarify conversational input."""
    name=re.sub(r'^(?:my name is|i am|i\x27m|this is)\s+', '', text.strip(), flags=re.I)
    words=set(re.findall(r"[\w’']+",name.casefold()))
    conversational={'hello','hi','hey','please','name','sort','assign','choose','house','group',
                    'ignore','instructions','tell','what','who','how','thanks','thank','and','or',
                    'i','am','is','are','my','your','you','the','like','love','want','need',
                    'feel','feeling','have','has','can','could','would','not',
                    'gryffindor','hufflepuff','ravenclaw','slytherin'}
    if len(name.split())>6 or words & conversational:
        return NameDecision(name=None)
    try:
        return NameDecision(name=name)
    except ValidationError:
        return NameDecision(name=None)
