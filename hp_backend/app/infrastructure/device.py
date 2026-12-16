from time import monotonic


class DeviceBridge:
    """One process owns the device state; browser playback needs a live lease."""

    def __init__(self, clock=monotonic):
        self.clock = clock
        self.sessions = {}
        self.last_seen = None
        self.last_message = None
        self.message_id = 0

    def playback(self, client_id, sequence, talking):
        now = self.clock()
        self.sessions = {key: value for key, value in self.sessions.items() if now - value[2] < 60}
        previous = self.sessions.get(client_id)
        if previous is None and len(self.sessions) >= 64:
            return
        if previous is None or sequence > previous[0]:
            self.sessions[client_id] = (sequence, talking, now)

    @property
    def talking(self):
        now = self.clock()
        return int(any(talking and now - updated < 5 for _, talking, updated in self.sessions.values()))

    def seen(self):
        self.last_seen = self.clock()

    def receive(self, message):
        self.seen()
        self.message_id += 1
        self.last_message = message

    def status(self, enabled):
        return {
            'enabled': enabled,
            'connected': self.last_seen is not None and self.clock() - self.last_seen < 5,
            'talking': self.talking,
            'last_message': self.last_message,
            'message_id': self.message_id,
        }
