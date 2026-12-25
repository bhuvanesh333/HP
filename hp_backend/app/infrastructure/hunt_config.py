"""Read the organizer's shared and house files into the game's configuration."""
import copy
import json
from pathlib import Path

from app.core.exceptions import DomainError
from app.infrastructure.participants import HOUSES


def _read(path: Path, *required: str) -> dict:
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data, dict) or not all(key in data for key in required):
            raise ValueError()
        return data
    except (OSError, ValueError) as exc:
        # Point the organizer to the file without exposing answers or absolute paths.
        name = '/'.join(path.parts[-3:]) if path.parent.name == 'challenge_1' else path.name
        line = f' at line {exc.lineno}' if isinstance(exc, json.JSONDecodeError) else ''
        raise DomainError(f'Missing or invalid treasure hunt file: {name}{line}.', 503) from exc


def _optional(path: Path, *required: str) -> dict:
    # Folders made before Challenge 3 still work without it.
    return {'challenge_3': _read(path, *required)} if path.is_file() else {}


def _house(folder: Path, initial_state: dict) -> dict:
    first = folder / 'challenge_1'
    papers = []
    for paper_id in ('paper_1', 'paper_2'):
        paper = _read(first / f'{paper_id}.json', 'visible_clue', 'hidden_clue')
        if paper.get('id') != paper_id:
            raise DomainError(f'Check the id in {folder.name}/challenge_1/{paper_id}.json.', 503)
        papers.append(paper)
    return {
        **_read(folder / 'house.json', 'display_name'),
        'runtime_state': copy.deepcopy(initial_state),
        'challenges': {
            'challenge_1': {
                **_read(first / 'setup.json', 'collectible_objects'),
                **_read(first / 'puzzle.json', 'puzzle_sets', 'assembly'),
                **_read(first / 'spell.json', 'completion_spell'),
                'paper_clues': papers,
            },
            'challenge_2': _read(folder / 'challenge_2.json'),
            **_optional(folder / 'challenge_3.json', 'horcruxes'),
        },
    }


def load_hunt_config(path: Path) -> dict:
    if not path.is_dir():
        # Existing TREASURE_HUNT_CONFIG overrides can still use one JSON file.
        return _read(path, 'houses')

    shared = path / 'shared'
    initial = _read(shared / 'initial_state.json', 'challenge_1', 'challenge_2')
    return {
        **_read(shared / 'event.json', 'event'),
        **_read(shared / 'rules.json', 'shared_challenge_1', 'challenge_2_configuration'),
        'hat_behavior': _read(shared / 'hat_behavior.json'),
        **_optional(shared / 'challenge_3.json', 'weapons', 'horcruxes'),
        'houses': {name: _house(path / 'houses' / name, initial) for name in HOUSES},
    }
