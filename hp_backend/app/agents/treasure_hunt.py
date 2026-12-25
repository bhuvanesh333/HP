from app.core.language import latin_text
import asyncio
import json

from app.agents.hat import HatAgent
from app.core.exceptions import DomainError
from app.infrastructure.treasure_hunt import normalized


class TreasureHuntHatAgent(HatAgent):
    mode = 'treasure_hunt'

    def __init__(self, ai):
        super().__init__(ai)
        self.lock = asyncio.Lock()

    async def reply(self, text, history, request_id=None, *, audio_enabled=True, session_id=None):
        if session_id is None or request_id is None:
            raise DomainError('Treasure hunt requires session_id and request_id.', 422)
        async with self.lock:
            hunt = self.ai.treasure_hunt
            result = hunt.interact(text, session_id, request_id)
            turn = result.pop('_turn', None)
            if turn is not None:
                if turn['action'] == 'completed':
                    self.ai.display.publish('completion', key=('completion', session_id, request_id),
                                            house=turn['house'], challenge=1)
                elif turn['action'] == 'dobby_released':
                    hunt.release(turn['house'])  # Opens the Join QR.
                    self.ai.display.publish('release', key=('release', session_id, request_id), house=turn['house'])
                config, recent = hunt.model_context(session_id, request_id, turn)
                fixed = turn.get('fixed_reply')
                result['response'] = fixed if fixed and latin_text(fixed) else await self.generate_reply(config, turn, recent)
                # Keep the exact AI reply on retries, including after speech failures.
                hunt.save_reply(session_id, request_id, result)
            if not latin_text(result['response']):
                raise DomainError('Please ask the Hat again in a new message.', 409)
            if audio_enabled and not result.get('audio_id'):
                audio = await self.ai.speech_file(result['response'])
                result['audio_id'] = audio['audio_id']
                hunt.save_reply(session_id, request_id, result)
            return {**result, 'audio_id': result.get('audio_id') if audio_enabled else None}

    async def generate_reply(self, config, turn, recent):
        previous = {normalized(entry['response']) for entry in recent}
        payload = json.dumps(turn, ensure_ascii=False)
        prompt = self.system_prompt
        for temperature in (.75, .95):
            response = (await self.ai.completion(prompt, payload, recent, temperature=temperature)).strip()
            if (not response.startswith(('{', '[')) and len(response.split()) <= 75
                    and normalized(response) not in previous
                    and self.ai.treasure_hunt.safe_response(config, response)):
                return response
            prompt += '\nTry fresh wording. Avoid previous replies and any hidden answers. Return only a short spoken reply.'
        raise DomainError('The hat could not generate a fresh, safe reply. Please retry.', 502)
