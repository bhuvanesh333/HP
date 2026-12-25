"""House routing, approved hints and transactional spell verification."""
import copy
import hashlib
import json
import re
import secrets
import sqlite3
import unicodedata
from contextlib import contextmanager
from datetime import datetime, timezone

from app.core.exceptions import DomainError
from app.infrastructure.hunt_config import load_hunt_config
from app.infrastructure.participants import HOUSES


def normalized(value):
    return ' '.join(unicodedata.normalize('NFKC', value).casefold().split())


def spoken(value):
    return normalized(re.sub(r'[^\w\s]', ' ', normalized(value)))


def configured(value):
    return isinstance(value, str) and bool(value.strip()) and '<' not in value and '>' not in value


def typo_distance(typed, target):
    """Count small edits, including adjacent swaps. Keep short words and codes exact."""
    if typed == target:
        return 0
    limit = 2 if len(target) >= 8 else 1
    if (len(target) < 5 or len(target) > 64 or abs(len(typed) - len(target)) > limit
            or not typed.isalpha() or not target.isalpha()):
        return None
    previous = list(range(len(target) + 1))
    older = None
    for i, char in enumerate(typed, 1):
        row = [i]
        for j, other in enumerate(target, 1):
            cost = min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (char != other))
            if i > 1 and j > 1 and char == target[j - 2] and typed[i - 2] == other:
                cost = min(cost, older[j - 2] + 1)
            row.append(cost)
        if min(row) > limit:
            return None
        older, previous = previous, row
    return previous[-1] if previous[-1] <= limit else None


def spell_distance(candidate, expected):
    if candidate == expected:
        return 0
    words, targets = candidate.split(), expected.split()
    if len(words) != len(targets):
        # Allow a joined or split word, but never skip a whole spell component.
        if any(len(w) < 3 for w in words + targets):
            return None
        return typo_distance(''.join(words), ''.join(targets))
    total = 0
    for word, target in zip(words, targets):
        distance = typo_distance(word, target)
        if distance is None:
            return None
        total += distance
    return total if total <= 2 else None


def closest_houses(typed, options, distance):
    """Return all equally close matches so the caller can reject ambiguity."""
    scores = {}
    for house, names in options.items():
        for name in names:
            score = distance(typed, name)
            if score is not None:
                scores[house] = min(scores.get(house, score), score)
    best = min(scores.values(), default=None)
    return {house for house, score in scores.items() if score == best}


class TreasureHunt:
    def __init__(self, path, config_path):
        self.path = path
        self.config_path = config_path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS house_codes (house TEXT PRIMARY KEY, token TEXT UNIQUE);
                CREATE TABLE IF NOT EXISTS hunt_sessions (
                    id TEXT PRIMARY KEY, house TEXT, pending_question TEXT,
                    hint_counts TEXT NOT NULL DEFAULT '{}'
                );
                CREATE TABLE IF NOT EXISTS hunt_progress (
                    house TEXT PRIMARY KEY, state TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS hunt_requests (
                    session_id TEXT NOT NULL, request_id TEXT NOT NULL,
                    text_hash TEXT NOT NULL, reply TEXT NOT NULL,
                    PRIMARY KEY(session_id, request_id)
                );
                CREATE TABLE IF NOT EXISTS hunt_conversation (
                    id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, request_id TEXT NOT NULL,
                    house TEXT, participant TEXT NOT NULL, response TEXT,
                    action TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(session_id, request_id)
                );
                CREATE INDEX IF NOT EXISTS hunt_conversation_house
                    ON hunt_conversation(house, id);
            ''')

            for house in HOUSES:
                db.execute('INSERT OR IGNORE INTO house_codes VALUES (?,?)', (house, secrets.token_urlsafe(24)))

    def release(self, house):
        config = self.config()
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            state = self.state(db, config, house)
            step = state['challenge_2']
            if step['status'] != 'unlocked' or not step.get('visit'):
                raise DomainError('Unlock the challenge and have Dobby introduce their house first.', 409)
            if 'pin' not in step:
                step['pin'] = str(HOUSES.index(house)+1) + f'{secrets.randbelow(10000000):07d}'
                self.save_state(db, house, state)
            return {'pin': step['pin']}

    def scan(self, house, token, pin):
        config = self.config()
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            state = self.state(db, config, house)
            step = state['challenge_2']
            expected = db.execute('SELECT token FROM house_codes WHERE house=?', (house,)).fetchone()[0]
            if (not step.get('pin') or not secrets.compare_digest(expected, token)
                    or not secrets.compare_digest(step['pin'], pin)):
                raise DomainError('Check your house, QR and release code with the organizer.', 403)
            clue = config['houses'][house]['challenges']['challenge_2'].get('next_clue')
            if not configured(clue):
                raise DomainError('Ask the organizer to configure the next clue.', 409)
            fresh = step['status'] != 'completed'
            if fresh:
                step.update(status='completed', completed_at=datetime.now(timezone.utc).isoformat())
                state['active_challenge_id'] = 'challenge_3'
                self.save_state(db, house, state)
            return clue, fresh

    def dobby_turn(self, config, step, turn, session, explicit, text):
        house = turn['house']
        hints = config['houses'][house]['challenges']['challenge_2'].get('hints')
        if step['status'] == 'completed':
            turn.update(action='finished', fixed_reply='Your house has freed Dobby! Reopen your scan for the next clue.')
        elif hints:
            if explicit:
                step['visit'] = session
            if step.get('visit') != session:
                if re.search(r'\b(qr|hint|socks?|dobby|where|clue)\b', normalized(text)):
                    turn.update(action='introduce', fixed_reply='Dobby, tell me your house first.')
            elif explicit and not re.search(r'\b(qr|hint|where)\b', normalized(text)):
                turn.update(action='welcome', fixed_reply=f'Welcome, Dobby of {house.title()}! Ask me for a hint about your QR code.')
            else:
                safe = [h for h in hints if configured(h) and self.safe_response(config, h)]
                if safe:
                    index = step.get('hint', 0)
                    turn.update(action='qr_hint', fixed_reply=safe[min(index, len(safe)-1)])
                    step['hint'] = index + 1

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def config(self):
        try:
            data = load_hunt_config(self.config_path)
            if not all(isinstance(data['houses'][house]['challenges']['challenge_1'], dict)
                       and isinstance(data['houses'][house]['runtime_state'], dict) for house in HOUSES):
                raise ValueError()
            return data
        except (OSError, ValueError, KeyError, TypeError):
            raise DomainError('Treasure hunt configuration is missing or invalid. Ask the organizer to check it.', 503)

    def state(self, db, config, house):
        row = db.execute('SELECT state FROM hunt_progress WHERE house=?', (house,)).fetchone()
        return json.loads(row['state']) if row else copy.deepcopy(config['houses'][house]['runtime_state'])

    def save_state(self, db, house, state):
        db.execute('INSERT INTO hunt_progress VALUES(?,?) ON CONFLICT(house) DO UPDATE SET state=excluded.state',
                   (house, json.dumps(state)))

    @staticmethod
    def public_state(house, state):
        return {
            'house': house,
            'active_challenge_id': state['active_challenge_id'],
            'challenge_1': {key: state['challenge_1'][key] for key in ('status', 'completed_at', 'spell_attempt_count')},
            'challenge_2': {key: state['challenge_2'][key] for key in ('status', 'completed_at')},
        }

    def progress(self):
        config = self.config()
        with self.connect() as db:
            return [self.public_state(house, self.state(db, config, house)) for house in HOUSES]

    @staticmethod
    def complete_first(state):
        now = datetime.now(timezone.utc).isoformat()
        state['challenge_1'].update(status='completed', stage='completed', completed_at=now)
        state['challenge_2']['status'] = 'unlocked'
        state['active_challenge_id'] = 'challenge_2'

    def edit_challenge_one(self, house, status):
        config = self.config()
        targets = HOUSES if house == 'all' else (house,)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            last_id = db.execute('SELECT COALESCE(MAX(id), 0) FROM hunt_conversation').fetchone()[0]
            for team in targets:
                state = self.state(db, config, team)
                if status == 'restart':
                    state = copy.deepcopy(config['houses'][team]['runtime_state'])
                    state.update(active_challenge_id=None, hint_counts={}, sorting_completed=False)
                    state['challenge_1'].update(status='locked', stage='awaiting_sorting',
                                                completed_at=None, spell_attempt_count=0)
                    state['challenge_2'] = dict(status='locked', completed_at=None)
                    # Keep the transcript on disk but start the new round with fresh context.
                    state['history_after_id'] = last_id
                    db.execute("""UPDATE hunt_sessions SET house=NULL, pending_question=NULL,
                                  hint_counts='{}' WHERE house=?""", (team,))
                elif state['challenge_1']['status'] == status:
                    continue
                elif status == 'completed':
                    state['sorting_completed'] = True
                    self.complete_first(state)
                else:
                    if state['challenge_1']['status'] == 'completed':
                        state['history_after_id'] = last_id
                    state.update(sorting_completed=True, active_challenge_id='challenge_1')
                    state['challenge_1'].update(status='in_progress', stage='paper_clues_received', completed_at=None)
                    state['challenge_2'] = dict(status='locked', completed_at=None)
                state['edited_after_id'] = last_id
                self.save_state(db, team, state)
            if house == 'all':
                db.execute("UPDATE hunt_sessions SET pending_question=NULL WHERE pending_question IS NOT NULL")
            return [self.public_state(team, self.state(db, config, team)) for team in HOUSES]

    @staticmethod
    def aliases(config):
        return {house: sorted({normalized(house), normalized(info['display_name']),
                               *(normalized(alias) for alias in info.get('aliases', []))}, key=len, reverse=True)
                for house, info in config['houses'].items() if house in HOUSES}

    @staticmethod
    def alias_pattern(alias):
        return r'(?<!\w)' + re.escape(alias) + r'(?!\w)'

    def resolve(self, config, text):
        text = normalized(text)
        aliases = self.aliases(config)
        matches = set()

        compact = {house: [name.replace(' ', '') for name in names] for house, names in aliases.items()}

        def remove_house(match):
            names = closest_houses(match.group().replace(' ', ''), compact, typo_distance)
            matches.update(names)
            return ' ' if names else match.group()

        # Consume full aliases first, including multi-word and Tamil names. Remove
        # the actual typed name so a typo cannot become part of the submitted spell.
        exact = sorted({name for names in aliases.values() for name in names if name}, key=len, reverse=True)
        remaining = re.sub('|'.join(self.alias_pattern(name) for name in exact), remove_house, text)
        remaining = re.sub(r'\b[a-z]{4,}\b', remove_house, remaining)
        # Consider adjacent words only after single names, so "Gryffindor is"
        # cannot absorb the following word as a spelling error.
        for pair in re.finditer(r'(?=(\b[a-z]{3,} [a-z]{3,}\b))', remaining):
            start, end = pair.span(1)
            name = remaining[start:end].replace(' ', '')
            names = closest_houses(name, compact, typo_distance)
            if names:
                matches.update(names)
                remaining = remaining[:start] + ' ' * (end - start) + remaining[end:]
        return matches, remaining

    @staticmethod
    def matches_spell(config, house, candidate):
        spells = {}
        for key, info in config['houses'].items():
            spell = info['challenges']['challenge_1'].get('completion_spell')
            if configured(spell):
                spells[key] = [spoken(spell)]
        return closest_houses(candidate, spells, spell_distance) == {house}

    def submission(self, text):
        """Accept a short spoken submission, never an embedded answer in a question."""
        value = normalized(text)
        if '?' in value or re.search(
            r"\b(?:hint|help|what|where|how|which|tell|give|not|dont|don't|wrong|maybe|"
            r"if|example|suppose|guess|think|correct|right|illa|illai|enna|sariya|sariyaa|sollalama)\b", value
        ):
            return None
        value = spoken(value)
        if self.topic(value) in ('paper_1', 'paper_2', 'hidden_words', 'puzzle') and not re.search(r'\b(?:spell|code|answer)\s+(?:is|vandhu|vanthu)\b', value):
            return None
        if re.search(r'\b(?:complete|completed|mudichachu|done|hello|hi|stuck|therila|puriyala|venum|need|want)\b', value):
            return None
        # Strip conversational introductions before checking the entire spell.
        value = re.sub(r'^(?:(?:we are from|i am from|we are|i am|our house is|our group is|we belong to|enga group|enga house|naanga|naan|team|house|group)\s*)+', '', value).strip()
        value = re.sub(r'^(?:team|house|group)\b\s*', '', value).strip()
        value = re.sub(r'^(?:and\s+)?(?:our\s+)?(?:spell|code|answer)(?:\s+(?:is|vandhu|vanthu))?\s*', '', value).strip()
        value = re.sub(r'\s+(?:nu solrom|nu solren|nu sollrom|nu sollren)$', '', value).strip()
        return value if value and len(value.split()) <= 12 else None

    @staticmethod
    def topic(text):
        text = normalized(text)
        topics = [
            ('paper_2', r'\b(?:battery|batteries|paper\s*2|clue\s*2|second clue|2nd clue)\b|பேட்டரி'),
            ('paper_1', r'\b(?:torch|light|paper\s*1|clue\s*1|first clue|1st clue)\b|விளக்கு'),
            ('hidden_words', r'\b(?:hidden|invisible|reveal|words|ezhuthu|vaarthai)\b|மறை'),
            ('spell', r'\b(?:spell|code|answer|complete|completed|mudich|mudichachu)\b|மந்திர'),
            ('puzzle', r'\b(?:puzzle|cards?|assemble|pieces?|serkanum|serkka)\b|புதிர்'),
        ]
        return next((topic for topic, pattern in topics if re.search(pattern, text)), None)

    def safe_hint(self, config, house, topic, index):
        challenge = config['houses'][house]['challenges']['challenge_1']
        hints = []
        if topic.startswith('paper_'):
            paper = next((paper for paper in challenge['paper_clues'] if paper['id'] == topic), None)
            if paper:
                hints = paper['visible_clue'].get('hints', [])
        elif topic == 'puzzle':
            hints = challenge['assembly'].get('hints', [])
        elif topic == 'hidden_words':
            hints = challenge.get('hidden_words_hints', [])
        elif topic == 'spell':
            hints = challenge.get('spell_hints', [])
        hints = [hint for hint in hints if configured(hint) and self.safe_response(config, hint)]
        if not hints:
            hints = [hint for hint in config['hat_behavior'].get('default_hints', {}).get(topic, [])
                     if configured(hint) and self.safe_response(config, hint)]
        if not hints:
            return 'Paper-la irukkura oru mukkiyamaana vaarthaiya eduthu, adhu enna nyabagam varavaikkudhunu team-oda pesunga.'
        return hints[min(index, len(hints) - 1)]

    @staticmethod
    def safe_response(config, text):
        """Reject accidental echoes of configured answers, full clues and locations."""
        result = spoken(text)
        secrets = []
        for house in config['houses'].values():
            first = house['challenges']['challenge_1']
            secrets.append(first.get('completion_spell'))
            secrets.extend(obj.get('location') for obj in first.get('collectible_objects', {}).values())
            secrets.extend(item.get('location') for item in first.get('puzzle_sets', []))
            for paper in first.get('paper_clues', []):
                secrets.extend(paper[kind].get('text') for kind in ('visible_clue', 'hidden_clue'))
            second = house['challenges'].get('challenge_2', {})
            secrets.extend([second.get('qr_location'), second.get('next_clue'),
                            second.get('completion_rule', {}).get('expected_answer')])
        return bool(result) and not any(
            re.search(r'(?<!\w)' + re.escape(spoken(secret)) + r'(?!\w)', result)
            for secret in secrets if configured(secret) and spoken(secret)
        )

    def interact(self, text, session_id, request_id):
        config = self.config()
        session_id, request_id = str(session_id), str(request_id)
        digest = hashlib.sha256(text.encode()).hexdigest()
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            previous = db.execute('SELECT * FROM hunt_requests WHERE session_id=? AND request_id=?',
                                  (session_id, request_id)).fetchone()
            if previous:
                if previous['text_hash'] != digest:
                    raise DomainError('Use a new request_id for a different message.', 409)
                cached = json.loads(previous['reply'])
                team = cached.get('treasure_hunt', {}).get('house')
                if team:
                    cutoff = self.state(db, config, team).get('edited_after_id', -1)
                    row = db.execute('SELECT id FROM hunt_conversation WHERE session_id=? AND request_id=?',
                                     (session_id, request_id)).fetchone()
                    if (row['id'] if row else 0) <= cutoff:
                        raise DomainError('Challenge progress changed. Send a new message.', 409)
                return cached
            db.execute('INSERT OR IGNORE INTO hunt_sessions(id) VALUES(?)', (session_id,))
            session = dict(db.execute('SELECT * FROM hunt_sessions WHERE id=?', (session_id,)).fetchone())
            matches, without_house = self.resolve(config, text)
            house = session['house']
            result = {'response': '', 'audio_id': None, 'needs_clarification': False}
            turn = {'house': None, 'action': 'ask_house'}
            if len(matches) > 1:
                turn['action'] = 'clarify_house'
                result['needs_clarification'] = True
            elif not matches and house is None:
                db.execute('UPDATE hunt_sessions SET pending_question=? WHERE id=?', (text, session_id))
                result['needs_clarification'] = True
            else:
                explicit_house = next(iter(matches), None)
                house = explicit_house or house
                turn.update(house=house, house_confirmed_now=house != session['house'])
                if session['house'] is None:
                    # A question asked before identification belongs to this visit only.
                    db.execute('''UPDATE hunt_conversation SET house=?
                                  WHERE session_id=? AND house IS NULL AND action='ask_house' ''',
                               (house, session_id))
                db.execute('UPDATE hunt_sessions SET house=?, pending_question=NULL WHERE id=?',
                           (house, session_id))
                state = self.state(db, config, house)
                if state['challenge_1']['status'] == 'locked':
                    state['sorting_completed'] = True
                    state['active_challenge_id'] = 'challenge_1'
                    state['challenge_1'].update(status='in_progress', stage='paper_clues_received')
                challenge = config['houses'][house]['challenges']['challenge_1']
                candidate = self.submission(without_house)
                correct = candidate is not None and self.matches_spell(config, house, candidate)
                labelled = re.search(r'\b(?:spell|code|answer)\b', normalized(without_house))
                # Greetings and team updates can include a house name too.
                attempt = candidate and (correct or labelled or (
                    explicit_house and len(candidate.split()) <= 2 and self.topic(text) is None
                    and not re.search(r'\b(?:thanks|thank|welcome|back|ready|here|again|hey|okay|ok)\b', candidate)
                ))
                question = text
                if explicit_house and not candidate and self.topic(text) is None and session['pending_question']:
                    question = session['pending_question']
                    turn['pending_question'] = question
                if state['challenge_1']['status'] == 'completed':
                    turn['action'] = 'already_completed'
                    if not correct:
                        self.dobby_turn(config, state['challenge_2'], turn, session_id, explicit_house, text)
                elif attempt:
                    if not configured(challenge.get('completion_spell')):
                        turn['action'] = 'spell_unconfigured'
                    else:
                        state['challenge_1']['spell_attempt_count'] += 1
                        if correct:
                            self.complete_first(state)
                            turn['action'] = 'completed'
                        else:
                            turn['action'] = 'wrong_spell'
                else:
                    # Keep hint levels with the team, even across visits and restarts.
                    counts = state.setdefault('hint_counts', json.loads(session['hint_counts'])
                                              if house == session['house'] else {})
                    topic = self.topic(question)
                    if not topic and re.search(r'\b(?:hint|easy|easier|simpler|innum|puriyala|therila|again|more)\b', normalized(question)):
                        topic = counts.get('_last_topic')
                    if topic == 'spell' and re.search(r'\b(?:(?:spell|code)\s+(?:is|vandhu|vanthu)|complete|completed|mudichachu|done)\b', normalized(question)):
                        turn['action'] = 'ask_spell'
                        result['needs_clarification'] = True
                    elif re.search(r'\b(?:challenge\s*2|second challenge|2nd challenge)\b', normalized(question)):
                        turn['action'] = 'challenge_locked'
                    elif topic:
                        index = counts.get(topic, 0)
                        turn.update(action='hint', topic=topic, approved_hint=self.safe_hint(config, house, topic, index))
                        counts[topic] = index + 1
                        counts['_last_topic'] = topic
                    else:
                        turn['action'] = 'chat'
                if state['challenge_1']['status'] == 'completed':
                    second = config['houses'][house]['challenges']['challenge_2']
                    start = second.get('start_message')
                    if second.get('configuration_status') == 'ready' and configured(start) and self.safe_response(config, start):
                        turn['next_challenge'] = start
                self.save_state(db, house, state)
                result['treasure_hunt'] = self.public_state(house, state)
                turn['active_challenge'] = state['active_challenge_id']
            result['_turn'] = turn
            db.execute('''INSERT INTO hunt_conversation(session_id, request_id, house, participant, action)
                          VALUES(?,?,?,?,?)''', (session_id, request_id, turn['house'], text, turn['action']))
            db.execute('INSERT INTO hunt_requests VALUES(?,?,?,?)',
                       (session_id, request_id, digest, json.dumps(result)))
            return result

    def model_context(self, session_id, request_id, turn):
        """Use only previous, answered messages from this house or unconfirmed visit."""
        config = self.config()
        with self.connect() as db:
            current = db.execute('SELECT * FROM hunt_conversation WHERE session_id=? AND request_id=?',
                                 (str(session_id), str(request_id))).fetchone()
            if turn['house']:
                scope, key = 'house=?', turn['house']
                cutoff = self.state(db, config, key).get('history_after_id', 0)
            else:
                scope, key = 'house IS NULL AND session_id=?', str(session_id)
                cutoff = 0
            rows = db.execute(f'''SELECT participant, response, action FROM hunt_conversation
                                  WHERE {scope} AND id > ? AND id < ? AND response IS NOT NULL
                                  ORDER BY id DESC LIMIT 10''', (key, cutoff, current['id'])).fetchall()

        def safe_message(message, action):
            if action in ('completed', 'wrong_spell', 'spell_unconfigured'):
                return '[spell submitted]'
            if not self.safe_response(config, message):
                return '[sensitive game content omitted]'
            return message

        turn['visitor_message'] = safe_message(current['participant'], turn['action'])
        if 'pending_question' in turn:
            turn['pending_question'] = safe_message(turn['pending_question'], 'ask_house')
        history = []
        remaining = 12000
        for row in rows:
            participant = safe_message(row['participant'], row['action'])
            response = safe_message(row['response'], 'reply')
            remaining -= len(participant) + len(response)
            if remaining < 0:
                break
            history.append({'participant': participant, 'response': response})
        return config, history[::-1]

    def save_reply(self, session_id, request_id, result):
        with self.connect() as db:
            keys = (str(session_id), str(request_id))
            db.execute('UPDATE hunt_requests SET reply=? WHERE session_id=? AND request_id=?',
                       (json.dumps(result), *keys))
            db.execute('UPDATE hunt_conversation SET response=? WHERE session_id=? AND request_id=?',
                       (result['response'], *keys))
