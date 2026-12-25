# Edit the treasure hunt

Choose a house and open the paper you want to change. The current clues and spells are examples.

| House | Paper 1 | Paper 2 | Objects and hidden words | Puzzle | Final spell |
| --- | --- | --- | --- | --- | --- |
| Gryffindor | [Light](houses/gryffindor/challenge_1/paper_1.json) | [Battery](houses/gryffindor/challenge_1/paper_2.json) | [Setup](houses/gryffindor/challenge_1/setup.json) | [Cards](houses/gryffindor/challenge_1/puzzle.json) | [Spell](houses/gryffindor/challenge_1/spell.json) |
| Hufflepuff | [Light](houses/hufflepuff/challenge_1/paper_1.json) | [Battery](houses/hufflepuff/challenge_1/paper_2.json) | [Setup](houses/hufflepuff/challenge_1/setup.json) | [Cards](houses/hufflepuff/challenge_1/puzzle.json) | [Spell](houses/hufflepuff/challenge_1/spell.json) |
| Ravenclaw | [Light](houses/ravenclaw/challenge_1/paper_1.json) | [Battery](houses/ravenclaw/challenge_1/paper_2.json) | [Setup](houses/ravenclaw/challenge_1/setup.json) | [Cards](houses/ravenclaw/challenge_1/puzzle.json) | [Spell](houses/ravenclaw/challenge_1/spell.json) |
| Slytherin | [Light](houses/slytherin/challenge_1/paper_1.json) | [Battery](houses/slytherin/challenge_1/paper_2.json) | [Setup](houses/slytherin/challenge_1/setup.json) | [Cards](houses/slytherin/challenge_1/puzzle.json) | [Spell](houses/slytherin/challenge_1/spell.json) |

## Change a clue

1. Edit `visible_clue.text` for the printed riddle and `hidden_clue.text` for the words revealed by the light. Keep the paper's `id` unchanged.
2. Update `visible_clue.hints` in the same file. Put a small hint first and an easier hint second. The Hat uses these for paper questions. It does not read the full riddle aloud.
3. If you move the light or battery, update `collectible_objects` in `setup.json`. The Hat uses `hidden_words_hints` in that file for help revealing the words. The paper's `hidden_clue.hints` are organizer notes.
4. Save the JSON and send a fresh message such as “Gryffindor paper 1 hint”. Each house keeps its hint level and progress. Retrying the same request replays the previous reply.

## Change the puzzle or answer

- In `puzzle.json`, edit puzzle set locations, card faces, positions and `assembly.hints`.
- In `spell.json`, edit `completion_spell` and `spell_hints`. Make sure the assembled card backs still spell the answer.
- Each house also has `house.json` for its name and aliases and `challenge_2.json` for the next challenge. Edit the sample QR locations, hints and next clues before play. Write each house's `socks_number` on its socks. Use four digits and a different number for each house. See the backend README for printing.

## Challenge 3

Edit the seven clues and QR locations in each house's `challenge_3.json`. Names and correct weapons are in [Challenge 3](shared/challenge_3.json). Keep every `id` unchanged.

## Shared files

- [Event](shared/event.json) contains event and sorting details.
- [Rules](shared/rules.json) describes the game flow. The [backend](../../hp_backend/app/infrastructure/treasure_hunt.py) enforces spell matching and challenge unlocks.
- [Hat behavior](shared/hat_behavior.json) contains fallback hints in `default_hints`. The [prompt](../../hp_backend/app/prompts/treasure_hunt.py) controls how the Hat speaks.
- [Initial state](shared/initial_state.json) supplies starting values for all four houses. Live progress stays in SQLite.

Keep this folder private. It contains locations and answers for all teams.
