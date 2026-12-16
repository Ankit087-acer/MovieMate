"""Unit tests for MovieMate Python FastAPI Intelligence Microservice."""

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

SERVICE_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if SERVICE_ROOT not in sys.path:
    sys.path.insert(0, SERVICE_ROOT)

from app.embeddings import MovieVectorIndex
from app.recommender import build_user_taste_profile, generate_hybrid_recommendations


SAMPLE_MOVIES = [
    {
        "id": 10681,
        "title": "WALL-E",
        "overview": "A small waste-collecting robot on a ruined Earth embarks on a space journey after falling in love.",
        "genres": ["Animation", "Family", "Science Fiction"],
        "genre_ids": [16, 10751, 878],
        "release_date": "2008-06-22",
        "vote_average": 8.1,
        "popularity": 85.0,
        "poster_path": "/walle.jpg",
    },
    {
        "id": 27205,
        "title": "Inception",
        "overview": "A thief steals corporate secrets using dream-sharing technology inside the subconscious.",
        "genres": ["Action", "Science Fiction", "Adventure"],
        "genre_ids": [28, 878, 12],
        "release_date": "2010-07-15",
        "vote_average": 8.4,
        "popularity": 120.0,
        "poster_path": "/inception.jpg",
    },
    {
        "id": 157336,
        "title": "Interstellar",
        "overview": "Explorers travel through a wormhole in space to ensure humanity survives.",
        "genres": ["Adventure", "Drama", "Science Fiction"],
        "genre_ids": [12, 18, 878],
        "release_date": "2014-11-05",
        "vote_average": 8.4,
        "popularity": 150.0,
        "poster_path": "/interstellar.jpg",
    },
    {
        "id": 120467,
        "title": "The Grand Budapest Hotel",
        "overview": "A quirky concierge and lobby boy get tangled in a stolen painting caper.",
        "genres": ["Comedy", "Drama"],
        "genre_ids": [35, 18],
        "release_date": "2014-02-26",
        "vote_average": 8.0,
        "popularity": 66.0,
        "poster_path": "/budapest.jpg",
    },
]

GENRES = {
    "12": "Adventure",
    "16": "Animation",
    "18": "Drama",
    "28": "Action",
    "35": "Comedy",
    "878": "Science Fiction",
    "10751": "Family",
}


class TestMovieIntelligencePython(unittest.TestCase):
    def test_semantic_vector_search_without_exact_title(self):
        index = MovieVectorIndex()
        count = index.fit_and_index(SAMPLE_MOVIES)
        self.assertEqual(count, 4)

        results = index.search("lonely robot cleaning earth falls in love", limit=3)
        self.assertGreater(len(results), 0)
        self.assertEqual(results[0]["title"], "WALL-E")

    def test_hybrid_recommendations_and_changing_tastes(self):
        now = datetime.now(timezone.utc)
        now_ms = now.timestamp() * 1000.0
        old_iso = (now - timedelta(days=90)).isoformat()
        recent_iso = (now - timedelta(days=2)).isoformat()

        library = [
            {"movieId": 120467, "title": "The Grand Budapest Hotel", "category": "history", "updatedAt": old_iso},
            {"movieId": 27205, "title": "Inception", "category": "favorites", "updatedAt": recent_iso},
        ]
        notes = [{"mediaId": 27205, "title": "Inception", "rating": 9, "isFavorite": True, "updatedAt": recent_iso}]
        seed_details = {str(m["id"]): m for m in SAMPLE_MOVIES}

        profile = build_user_taste_profile(
            library=library,
            notes=notes,
            reviews=[],
            seed_details=seed_details,
            genres_map=GENRES,
            now_ms=now_ms,
        )

        rising_names = [g["name"] for g in profile["tasteShift"]["risingGenres"]]
        self.assertIn("Science Fiction", rising_names)

        recs = generate_hybrid_recommendations(
            profile=profile,
            candidates=SAMPLE_MOVIES,
            collaborative_counts={"157336": 8},
            genres_map=GENRES,
            limit=5,
        )
        self.assertGreater(len(recs), 0)
        self.assertEqual(recs[0]["title"], "Interstellar")
        self.assertTrue(len(recs[0]["reason"]) > 10)


if __name__ == "__main__":
    unittest.main()
