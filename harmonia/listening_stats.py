"""Parse playback timestamps for recommendation ranking."""

from datetime import datetime, timezone


def played_at(raw):
    try:
        if isinstance(raw, str) and not raw.isdigit():
            stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return (stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)).timestamp()
        stamp = float(raw)
        return stamp / 1000 if stamp > 1e11 else stamp
    except (ValueError, TypeError, OverflowError, OSError):
        return None
