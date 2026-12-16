"""Hybrid recommendation engine with temporal taste drift tracking and explainability."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from .embeddings import (
    EMBEDDING_DIM,
    cosine_similarity,
    extract_clusters,
    hashed_semantic_embedding,
    movie_document_text,
)

HALF_LIFE_DAYS = 30.0


def _parse_timestamp_ms(value: Any, fallback_ms: float) -> float:
    if not value:
        return fallback_ms
    if isinstance(value, (int, float)):
        return float(value)
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp() * 1000.0
    except ValueError:
        return fallback_ms


def compute_decay_weight(timestamp_ms: float, now_ms: float) -> float:
    age_days = max(0.0, (now_ms - timestamp_ms) / (1000.0 * 60.0 * 60.0 * 24.0))
    return math.exp((-math.log(2.0) * age_days) / HALF_LIFE_DAYS)


def _vector_add_scaled(target: List[float], source: List[float], scale: float) -> None:
    for i in range(len(target)):
        target[i] += source[i] * scale


def _l2_norm(vec: List[float]) -> Tuple[List[float], bool]:
    mag = math.sqrt(sum(v * v for v in vec))
    if mag == 0.0:
        return vec, False
    return [v / mag for v in vec], True


def build_user_taste_profile(
    library: List[Dict[str, Any]],
    notes: List[Dict[str, Any]],
    reviews: List[Dict[str, Any]],
    seed_details: Dict[str, Dict[str, Any]],
    genres_map: Dict[str, str],
    now_ms: Optional[float] = None,
) -> Dict[str, Any]:
    now = now_ms if now_ms is not None else datetime.now(timezone.utc).timestamp() * 1000.0
    signals: Dict[int, Dict[str, Any]] = {}

    def add_signal(movie_id: Any, title: str, weight: float, ts_raw: Any, category: str) -> None:
        if movie_id is None:
            return
        mid = int(movie_id)
        ts_ms = _parse_timestamp_ms(ts_raw, now)
        decay = compute_decay_weight(ts_ms, now)
        entry = signals.setdefault(
            mid,
            {
                "movieId": mid,
                "title": title,
                "rawWeight": 0.0,
                "decayedWeight": 0.0,
                "latestAt": 0.0,
                "categories": set(),
            },
        )
        entry["title"] = entry["title"] or title
        entry["rawWeight"] += weight
        entry["decayedWeight"] += weight * decay
        entry["latestAt"] = max(entry["latestAt"], ts_ms)
        entry["categories"].add(category)

    for item in library:
        cat = item.get("category", "history")
        base_w = 3.2 if cat == "favorites" else 2.0 if cat == "history" else 1.2
        add_signal(
            item.get("movieId"),
            item.get("title", ""),
            base_w,
            item.get("updatedAt") or item.get("createdAt"),
            cat,
        )

    for note in notes:
        rating = float(note.get("rating") or 0)
        rating_boost = 2.5 if rating >= 7 else 1.0 if rating >= 5 else -0.5
        fav_boost = 2.0 if note.get("isFavorite") else 0.0
        add_signal(
            note.get("mediaId"),
            note.get("title", ""),
            max(0.2, rating_boost + fav_boost),
            note.get("updatedAt") or note.get("createdAt"),
            "favorites" if note.get("isFavorite") else "rated",
        )

    for rev in reviews:
        rating10 = float(rev.get("rating") or 0) * 2.0
        weight = 2.4 if rating10 >= 7 else 1.0 if rating10 >= 5 else 0.3
        add_signal(
            rev.get("mediaId"),
            rev.get("title", ""),
            weight,
            rev.get("updatedAt") or rev.get("createdAt"),
            "reviewed",
        )

    sorted_signals = sorted(signals.values(), key=lambda s: s["decayedWeight"], reverse=True)
    seen_ids = set(signals.keys())

    genre_weights: Dict[int, float] = {}
    recent_genres: Dict[int, float] = {}
    older_genres: Dict[int, float] = {}
    theme_weights: Dict[str, float] = {}
    seed_by_genre: Dict[int, Dict[str, Any]] = {}
    user_embedding = [0.0] * EMBEDDING_DIM

    recent_cutoff = now - 30.0 * 24.0 * 60.0 * 60.0 * 1000.0
    recent_total = 0.0
    older_total = 0.0

    for sig in sorted_signals:
        detail = seed_details.get(str(sig["movieId"])) or seed_details.get(sig["movieId"])
        if not detail:
            continue

        raw_genres = detail.get("genres")
        reverse_genres = {v.lower(): int(k) for k, v in genres_map.items()}
        if raw_genres and isinstance(raw_genres[0], dict):
            movie_genres = raw_genres
        elif raw_genres and isinstance(raw_genres[0], str):
            movie_genres = [
                {"id": reverse_genres[name.lower()], "name": name}
                for name in raw_genres
                if name.lower() in reverse_genres
            ]
        else:
            movie_genres = [
                {"id": gid, "name": genres_map.get(str(gid), "")}
                for gid in (detail.get("genre_ids") or [])
            ]
        genre_names = [g.get("name", "") for g in movie_genres if g.get("name")]
        vec = hashed_semantic_embedding(
            movie_document_text({**detail, "genres": genre_names}), weight=1.4
        )
        _vector_add_scaled(user_embedding, vec, sig["decayedWeight"])

        is_recent = sig["latestAt"] >= recent_cutoff
        for g in movie_genres:
            gid = int(g["id"])
            genre_weights[gid] = genre_weights.get(gid, 0.0) + sig["decayedWeight"]
            if gid not in seed_by_genre:
                seed_by_genre[gid] = {
                    "movieId": sig["movieId"],
                    "title": detail.get("title") or sig["title"],
                    "categories": sorted(sig["categories"]),
                }
            if is_recent:
                recent_genres[gid] = recent_genres.get(gid, 0.0) + sig["rawWeight"]
                recent_total += sig["rawWeight"]
            else:
                older_genres[gid] = older_genres.get(gid, 0.0) + sig["rawWeight"]
                older_total += sig["rawWeight"]

        for cluster, c_w in extract_clusters(f"{detail.get('title', '')} {detail.get('overview', '')}"):
            theme_weights[cluster] = theme_weights.get(cluster, 0.0) + c_w * sig["decayedWeight"]

    user_embedding, has_embedding = _l2_norm(user_embedding)

    rising_genres: List[Dict[str, Any]] = []
    fading_genres: List[Dict[str, Any]] = []
    if recent_total > 0 and older_total > 0:
        for gid in set(recent_genres) | set(older_genres):
            delta = (recent_genres.get(gid, 0.0) / recent_total) - (
                older_genres.get(gid, 0.0) / older_total
            )
            name = genres_map.get(str(gid)) or f"Genre {gid}"
            if delta >= 0.08:
                rising_genres.append({"id": gid, "name": name, "deltaPct": round(delta * 100)})
            elif delta <= -0.08:
                fading_genres.append({"id": gid, "name": name, "deltaPct": round(delta * 100)})
        rising_genres.sort(key=lambda x: x["deltaPct"], reverse=True)
        fading_genres.sort(key=lambda x: x["deltaPct"])

    top_genres = [
        {"id": gid, "name": genres_map.get(str(gid), f"Genre {gid}"), "weight": round(w, 2)}
        for gid, w in sorted(genre_weights.items(), key=lambda x: x[1], reverse=True)[:5]
    ]
    top_themes = [
        {"theme": t.replace("_", " "), "weight": round(w, 2)}
        for t, w in sorted(theme_weights.items(), key=lambda x: x[1], reverse=True)[:4]
    ]

    summary = "Your taste profile is currently steady across your library."
    if rising_genres and fading_genres:
        summary = (
            f"Trending toward {rising_genres[0]['name']} (+{rising_genres[0]['deltaPct']}%) "
            f"and away from {fading_genres[0]['name']}."
        )
    elif rising_genres:
        names = " & ".join(g["name"] for g in rising_genres[:2])
        summary = f"Growing recent interest in {names}."
    elif not sorted_signals:
        summary = "Add movies to your library, favorites, or ratings to track your evolving taste."

    return {
        "seenIds": seen_ids,
        "signalsCount": len(sorted_signals),
        "genreWeights": genre_weights,
        "seedByGenre": seed_by_genre,
        "userEmbedding": user_embedding,
        "hasEmbedding": has_embedding,
        "topGenres": top_genres,
        "topThemes": top_themes,
        "tasteShift": {
            "risingGenres": rising_genres[:3],
            "fadingGenres": fading_genres[:3],
            "summary": summary,
        },
    }


def generate_hybrid_recommendations(
    profile: Dict[str, Any],
    candidates: List[Dict[str, Any]],
    collaborative_counts: Dict[str, float],
    genres_map: Dict[str, str],
    limit: int = 20,
) -> List[Dict[str, Any]]:
    genre_weights = profile["genreWeights"]
    genre_total = sum(genre_weights.values())
    rising_ids = {g["id"] for g in profile["tasteShift"]["risingGenres"]}
    max_collab = max([1.0] + [float(v) for v in collaborative_counts.values()])

    scored: List[Dict[str, Any]] = []
    for movie in candidates:
        mid = movie.get("id")
        if mid is None or movie.get("adult") or int(mid) in profile["seenIds"]:
            continue

        movie_genres = movie.get("genre_ids") or [g["id"] for g in (movie.get("genres") or [])]
        genre_names = [genres_map.get(str(gid), "") for gid in movie_genres if genres_map.get(str(gid))]
        movie_vec = hashed_semantic_embedding(
            movie_document_text({**movie, "genres": genre_names}), weight=1.4
        )

        emb_sim = (
            max(0.0, cosine_similarity(profile["userEmbedding"], movie_vec))
            if profile["hasEmbedding"]
            else 0.0
        )
        overlap_w = sum(genre_weights.get(int(gid), 0.0) for gid in movie_genres)
        genre_match = min(1.0, overlap_w / (genre_total * 0.6)) if genre_total > 0 else 0.0
        content_score = emb_sim * 0.55 + genre_match * 0.45 if profile["hasEmbedding"] else genre_match

        collab_raw = float(collaborative_counts.get(str(mid)) or collaborative_counts.get(int(mid)) or 0.0)
        collab_score = min(1.0, collab_raw / max_collab) if collab_raw > 0 else 0.0

        rating_prior = min(float(movie.get("vote_average") or 0.0) / 10.0, 1.0)
        pop_prior = min(float(movie.get("popularity") or 0.0) / 120.0, 1.0)
        prior_score = rating_prior * 0.7 + pop_prior * 0.3

        matched_rising = next((int(gid) for gid in movie_genres if int(gid) in rising_ids), None)
        shift_boost = 0.08 if matched_rising is not None else 0.0

        raw_hybrid = (
            content_score * 0.58 + collab_score * 0.22 + prior_score * 0.20 + shift_boost
            if (genre_total > 0 or profile["hasEmbedding"])
            else prior_score * 0.85 + collab_score * 0.15
        )
        match_score = min(99, max(35, round(raw_hybrid * 100)))

        best_gid = (
            sorted(movie_genres, key=lambda gid: genre_weights.get(int(gid), 0.0), reverse=True)[0]
            if movie_genres
            else None
        )
        best_genre = genres_map.get(str(best_gid)) if best_gid is not None else None
        seed = profile["seedByGenre"].get(int(best_gid)) if best_gid is not None else None

        reason = "Highly rated and trending pick while we learn your movie taste."
        if matched_rising is not None and genres_map.get(str(matched_rising)):
            rising_name = genres_map[str(matched_rising)]
            reason = (
                f"Matches your recent shift toward {rising_name} and connects with {seed['title']}."
                if seed
                else f"Matches your growing recent interest in {rising_name} movies."
            )
        elif best_genre and seed:
            cats = seed["categories"]
            verb = (
                "favorited"
                if "favorites" in cats
                else "rated"
                if "rated" in cats
                else "watched"
                if "history" in cats
                else "saved"
            )
            reason = (
                f"Because you {verb} {seed['title']} ({best_genre}) and viewers with similar taste also loved it."
                if collab_score > 0.35
                else f"Because you {verb} {seed['title']} and enjoy {best_genre} movies."
            )
        elif collab_score > 0.35:
            reason = "Popular among MovieMate viewers with similar watch history and ratings."
        elif best_genre:
            reason = f"Matches your affinity for {best_genre} storytelling."

        scored.append(
            {
                **movie,
                "genres": genre_names,
                "matchScore": match_score,
                "reason": reason,
                "scoreBreakdown": {
                    "content": round(content_score, 3),
                    "collaborative": round(collab_score, 3),
                    "prior": round(prior_score, 3),
                    "tasteShiftBoost": shift_boost,
                },
            }
        )

    scored.sort(key=lambda item: item["matchScore"], reverse=True)
    selected: List[Dict[str, Any]] = []
    deferred: List[Dict[str, Any]] = []
    genre_counts: Dict[Any, int] = {}

    for item in scored:
        primary = (item.get("genre_ids") or ["other"])[0]
        if genre_counts.get(primary, 0) < 4:
            selected.append(item)
            genre_counts[primary] = genre_counts.get(primary, 0) + 1
        else:
            deferred.append(item)
        if len(selected) >= limit:
            break

    while len(selected) < limit and deferred:
        selected.append(deferred.pop(0))

    return selected
