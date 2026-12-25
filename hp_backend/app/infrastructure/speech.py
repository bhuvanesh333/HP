"""Local WhisperX transcription. One CPU inference at a time, no audio files."""
import logging
import multiprocessing
from concurrent.futures import ProcessPoolExecutor, TimeoutError
from concurrent.futures.process import BrokenProcessPool
import os
from functools import lru_cache
from pathlib import Path
from threading import Lock

from app.core.exceptions import DomainError
from app.core.language import latin_text

_lock = Lock()
_pool = None


@lru_cache(maxsize=1)
def load_model():
    os.environ.setdefault('PYANNOTE_METRICS_ENABLED', '0')
    os.environ.setdefault('HF_HUB_DISABLE_TELEMETRY', '1')
    import whisperx

    folder = Path(__file__).resolve().parents[2] / '.venv' / 'whisper-base'
    model = os.getenv('WHISPERX_MODEL', '').strip() or 'base'
    if model == 'base' and (folder / 'model.bin').is_file():
        model = str(folder)
    return whisperx.load_model(model, device='cpu', compute_type='int8', task='translate',
                               language=os.getenv('WHISPERX_LANGUAGE') or None,
                               asr_options={'beam_size': 1})


def transcribe_pcm(data):
    # Isolate native inference so a driver failure cannot stop Chat or the projector.
    global _pool
    with _lock:
        if _pool is None:
            _pool = ProcessPoolExecutor(1, mp_context=multiprocessing.get_context('spawn'))
        try:
            return _pool.submit(_decode, data).result(timeout=150)
        except Exception as exc:
            if isinstance(exc, (BrokenProcessPool, TimeoutError)):
                _pool.shutdown(wait=False, cancel_futures=True)
                _pool = None
            logging.exception('Local transcription failed')
            raise DomainError('WhisperX could not transcribe audio. Check the backend or use Plan B.', 503) from exc


def _decode(data):
    import numpy as np

    audio = np.frombuffer(data, dtype='<i2').astype(np.float32) / 32768
    if np.max(np.abs(audio)) < .01:
        return ''
    output = load_model().transcribe(audio, batch_size=1, task='translate')
    text = ' '.join(s['text'].strip() for s in output['segments']).strip()
    return text if latin_text(text) else ''
