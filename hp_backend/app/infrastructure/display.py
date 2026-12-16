"""Short-lived projector events for the single-process event server."""
from collections import deque
from time import monotonic


class DisplayFeed:
    def __init__(self):
        self.events = deque(maxlen=64)
        self.sequence = 0

    def publish(self, kind, *, key=None, **fields):
        if key is not None and any(previous == key for _, previous, _ in self.events):
            return
        self.sequence += 1
        self.events.append((monotonic(), key, {'id': self.sequence, 'kind': kind, **fields}))

    def read(self, after):
        # New screens start live. A brief disconnect can catch up without
        # repeating announcements or exposing an old conversation on startup.
        if after is None:
            after = self.sequence
        elif after > self.sequence:
            after = 0
        cutoff = monotonic() - 30
        events = [event for stamp, _, event in self.events
                  if stamp >= cutoff and event['id'] > after]
        return {'cursor': self.sequence, 'events': events}
