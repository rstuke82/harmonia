"""Optimistic bounds for automatic matching; retain exhaustive winner semantics."""


def fallback(cls, source, library, pre_scored):
    candidates = []
    possible = False
    for index, row in enumerate(library):
        title, _ = cls._title_score(str(source.get("title", "")), str(row.get("title", "")))
        artist = (
            100
            if title >= 95
            else cls._artist_score(
                str(source.get("artist", "")),
                str(row.get("artist", "")),
                str(source.get("title", "")),
                str(row.get("title", "")),
            )
        )
        identity = title * 0.65 + (artist if artist >= 70 else artist * 0.3) * 0.35
        bound = min(100, identity + (12 if title >= 95 else 4 if title >= 85 else 0))
        possible |= (identity >= cls.MATCH_THRESHOLD and title >= 75) or (
            bound >= cls.MATCH_THRESHOLD and title >= 95 and artist >= 70
        )
        candidates.append((bound, index, row))
    if not possible:
        return []
    candidates.sort(key=lambda item: (-item[0], item[1]))
    winner = None
    best = None
    for bound, index, row in candidates:
        if best is not None and bound < best[0]:
            break
        if cls._recording_version_mismatch(source, row):
            continue
        details = pre_scored.get(index)
        if details is None:
            details = cls.score_candidate(source, row)
        key = (
            details["adjusted_score"],
            details["identity_score"],
            details["title_score"],
            details["raw_title_score"],
            details["album_score"] or 0,
            -index,
        )
        if best is None or key > best:
            winner, best = (details, row), key
    # Strong identities have already been exhaustively checked by the caller;
    # the fallback cannot contain an omitted-guest strong-identity tie.
    return [winner] if winner else []
