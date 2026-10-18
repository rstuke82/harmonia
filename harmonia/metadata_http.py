"""One bounded retry for transient, read-only optional metadata requests."""

import time
from . import network, jobs


def get(url, **kwargs):
    for attempt in range(2):
        current = jobs.current()
        if current:
            current.checkpoint()
        try:
            response = network.get(url, **kwargs)
        except (network.Timeout, network.ConnectionError):
            if attempt:
                raise
        else:
            status = getattr(response, "status_code", 0)
            if not isinstance(status, int) or status not in (500, 502, 503, 504) or attempt:
                return response
        time.sleep(0.15)
