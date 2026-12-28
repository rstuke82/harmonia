"""Aggregate one listener's mapped plays without persisting session records."""

from collections import Counter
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


def summarize(history, now):
    timed = []
    for artist, album, title, *extra in history:
        stamp = played_at(extra[0]) if extra else None
        if stamp is not None and 0 <= now - stamp < 90 * 86400:
            timed.append(
                (
                    int((now - stamp) // 86400),
                    artist.strip(),
                    (album or "").strip(),
                    (title or "").strip(),
                )
            )
    result = {}
    for days in (7, 30, 90):
        counts = [0] * days
        artists, albums, tracks = Counter(), Counter(), Counter()
        names = {}
        for age, artist, album, title in timed:
            if age >= days:
                continue
            counts[days - 1 - age] += 1
            for counter, name, by in (
                (artists, artist, ""),
                (albums, album, artist),
                (tracks, title, artist),
            ):
                if name:
                    key = (name.casefold(), by.casefold())
                    names[key] = (name, by)
                    counter[key] += 1

        def top(counter):
            return [
                dict(name=names[key][0], artist=names[key][1], plays=value)
                for key, value in counter.most_common(5)
            ]

        result[str(days)] = dict(
            plays=sum(counts),
            daily=counts,
            active_days=sum(bool(n) for n in counts),
            artist_count=len(artists),
            track_count=len(tracks),
            artists=top(artists),
            albums=top(albums),
            tracks=top(tracks),
        )
    return result
