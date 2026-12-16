"""Semantic embeddings and FAISS vector index for natural-language movie search."""

from __future__ import annotations

import hashlib
import math
import re
from typing import Any, Dict, List, Optional, Tuple

try:
    import numpy as np
except ImportError:  # pragma: no cover
    np = None

try:
    from sklearn.decomposition import TruncatedSVD
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.preprocessing import normalize as sk_normalize
except ImportError:  # pragma: no cover
    TfidfVectorizer = None
    TruncatedSVD = None
    sk_normalize = None

try:
    import faiss
except ImportError:  # pragma: no cover
    faiss = None


EMBEDDING_DIM = 128

SEMANTIC_CLUSTERS: Dict[str, List[str]] = {
    "space_exploration": [
        "space", "cosmos", "galaxy", "astronaut", "planet", "mars", "interstellar",
        "universe", "wormhole", "orbit", "rocket", "starship", "voyage", "moon",
    ],
    "alien_contact": [
        "alien", "extraterrestrial", "ufo", "invasion", "first contact",
        "linguist", "spaceship", "creature", "otherworldly",
    ],
    "time_manipulation": [
        "time travel", "time loop", "timeline", "past", "future", "time machine",
        "time dilation", "relativity", "destiny", "fate", "alternate reality",
    ],
    "ai_robotics": [
        "robot", "android", "ai", "artificial intelligence", "machine", "cybernetic",
        "replicant", "operating system", "sentient", "cyberpunk", "hacker", "simulation",
    ],
    "emotional_heartfelt": [
        "emotional", "heartfelt", "moving", "tearjerker", "cry", "grief", "loss",
        "bittersweet", "heartwarming", "touching", "family", "father", "mother", "friendship", "soul",
    ],
    "romance_love": [
        "love", "romance", "relationship", "couple", "heartbreak", "breakup",
        "soulmate", "falling in love", "affection", "passion",
    ],
    "mind_bending_mystery": [
        "mind bending", "mind-bending", "twist", "psychological", "dream",
        "subconscious", "reality", "memory", "illusion", "surreal", "mystery",
        "whodunit", "detective", "puzzle", "clue",
    ],
    "heist_crime": [
        "heist", "robbery", "caper", "con artist", "thief", "espionage", "steal",
        "crime", "criminal", "gangster", "prison", "escape", "bounty",
    ],
    "horror_suspense": [
        "scary", "horror", "terrifying", "supernatural", "ghost", "monster",
        "paranoia", "haunted", "creepy", "thriller", "suspense", "dark",
    ],
    "comedy_satire": [
        "funny", "comedy", "humorous", "satire", "hilarious", "dark comedy",
        "quirky", "whimsical", "witty", "laugh",
    ],
    "survival_resilience": [
        "survival", "survive", "stranded", "isolated", "lonely", "alone",
        "apocalyptic", "wasteland", "ruined", "rescue", "escape", "hope", "redemption",
    ],
    "music_art": [
        "music", "musician", "jazz", "drummer", "band", "song", "concert", "art", "ambition",
    ],
    "fantasy_animation": [
        "anime", "animated", "animation", "magic", "magical", "spirits",
        "fantasy", "dragon", "afterlife", "dead", "enchanted", "ghibli",
    ],
    "social_drama": [
        "class", "wealth", "inequality", "society", "political", "true story",
        "biography", "historical", "justice", "revenge", "mentor", "underdog", "inspiring",
    ],
}

STOP_WORDS = {
    "a", "an", "and", "are", "about", "as", "at", "based", "be", "but", "by",
    "can", "do", "for", "from", "have", "he", "her", "his", "how", "i", "in",
    "into", "is", "it", "its", "like", "me", "movie", "movies", "film", "films",
    "my", "of", "on", "or", "out", "she", "so", "some", "story", "that", "the",
    "their", "them", "there", "they", "this", "to", "up", "very", "want", "watch",
    "what", "when", "where", "which", "who", "with", "would", "you", "your",
}


def tokenize(text: str) -> List[str]:
    return re.findall(r"[a-z0-9]+", (text or "").lower())


def stem_token(token: str) -> str:
    if len(token) <= 3:
        return token
    for suffix in ("ingly", "edly", "ing", "ies", "ed", "es", "s", "ly", "ment", "tion", "ness"):
        if token.endswith(suffix) and len(token) - len(suffix) >= 3:
            return token[: -len(suffix)] + ("y" if suffix == "ies" else "")
    return token


def extract_clusters(text: str) -> List[Tuple[str, float]]:
    normalized = (text or "").lower()
    tokens = set(tokenize(normalized))
    stemmed = {stem_token(t) for t in tokens}
    matched: List[Tuple[str, float]] = []

    for cluster, terms in SEMANTIC_CLUSTERS.items():
        hits = 0.0
        for term in terms:
            if " " in term:
                if term in normalized:
                    hits += 1.5
            elif term in tokens or stem_token(term) in stemmed:
                hits += 1.0
        if hits > 0:
            matched.append((cluster, min(2.5, hits)))
    return matched


def expand_semantic_text(text: str) -> str:
    clusters = extract_clusters(text)
    expansions = [text]
    for cluster, _ in clusters:
        expansions.extend(SEMANTIC_CLUSTERS[cluster][:6])
    return " ".join(expansions)


def _hash_feature(feature: str) -> Tuple[int, float]:
    digest = hashlib.sha256(feature.encode("utf-8")).digest()
    idx = int.from_bytes(digest[:4], "big") % EMBEDDING_DIM
    sign = 1.0 if (digest[4] & 1) == 0 else -1.0
    return idx, sign


def _l2_normalize(vec: List[float]) -> List[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0.0:
        return vec
    return [v / norm for v in vec]


def hashed_semantic_embedding(text: str, weight: float = 1.0) -> List[float]:
    vec = [0.0] * EMBEDDING_DIM
    raw = (text or "").strip()
    if not raw:
        return vec

    for cluster, c_weight in extract_clusters(raw):
        for k in range(3):
            idx, sign = _hash_feature(f"cluster:{cluster}:{k}")
            vec[idx] += sign * c_weight * 2.2 * weight

    tokens = [t for t in tokenize(raw) if t not in STOP_WORDS]
    for token in tokens:
        idx, sign = _hash_feature(f"tok:{token}")
        vec[idx] += sign * 1.0 * weight
        stem = stem_token(token)
        if stem != token:
            s_idx, s_sign = _hash_feature(f"stem:{stem}")
            vec[s_idx] += s_sign * 0.8 * weight

    for i in range(len(tokens) - 1):
        idx, sign = _hash_feature(f"bi:{tokens[i]}_{tokens[i + 1]}")
        vec[idx] += sign * 1.35 * weight

    return _l2_normalize(vec)


def cosine_similarity(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    mag_a = math.sqrt(sum(x * x for x in a))
    mag_b = math.sqrt(sum(y * y for y in b))
    if mag_a == 0.0 or mag_b == 0.0:
        return 0.0
    return dot / (mag_a * mag_b)


def movie_document_text(movie: Dict[str, Any]) -> str:
    title = movie.get("title") or movie.get("name") or ""
    overview = movie.get("overview") or ""
    genres = " ".join(movie.get("genres") or [])
    keywords = " ".join(movie.get("keywords") or [])
    return expand_semantic_text(f"{title} {title} {genres} {genres} {overview} {keywords}")


class MovieVectorIndex:
    """
    Hybrid Scikit-learn TF-IDF+SVD & FAISS IndexFlatIP vector search engine,
    with automatic pure-Python cosine fallback when optional C extensions are absent.
    """

    def __init__(self) -> None:
        self.movies: List[Dict[str, Any]] = []
        self.movie_ids: List[int] = []
        self.vectors: List[List[float]] = []
        self.vectorizer: Optional[Any] = None
        self.svd: Optional[Any] = None
        self.faiss_index: Optional[Any] = None
        self.using_sklearn = False
        self.using_faiss = False

    def fit_and_index(self, movies: List[Dict[str, Any]]) -> int:
        deduped: Dict[int, Dict[str, Any]] = {}
        for m in movies:
            mid = m.get("id")
            if mid is not None:
                deduped[int(mid)] = m

        self.movies = list(deduped.values())
        self.movie_ids = [int(m["id"]) for m in self.movies]
        if not self.movies:
            self.vectors = []
            self.faiss_index = None
            return 0

        docs = [movie_document_text(m) for m in self.movies]

        if TfidfVectorizer is not None and TruncatedSVD is not None and np is not None and len(docs) >= 3:
            self.vectorizer = TfidfVectorizer(
                ngram_range=(1, 2),
                stop_words="english",
                max_features=4096,
                sublinear_tf=True,
            )
            tfidf_matrix = self.vectorizer.fit_transform(docs)
            n_components = min(EMBEDDING_DIM, tfidf_matrix.shape[0] - 1, tfidf_matrix.shape[1] - 1)
            if n_components >= 8:
                self.svd = TruncatedSVD(n_components=n_components, random_state=42)
                dense = self.svd.fit_transform(tfidf_matrix)
                dense = sk_normalize(dense, norm="l2")
                self.vectors = [row.tolist() for row in dense]
                self.using_sklearn = True
            else:
                self.svd = None
                self.vectors = [hashed_semantic_embedding(doc) for doc in docs]
                self.using_sklearn = False
        else:
            self.vectors = [hashed_semantic_embedding(doc) for doc in docs]
            self.using_sklearn = False

        if faiss is not None and np is not None and self.vectors:
            arr = np.array(self.vectors, dtype="float32")
            dim = arr.shape[1]
            index = faiss.IndexFlatIP(dim)
            index.add(arr)
            self.faiss_index = index
            self.using_faiss = True
        else:
            self.faiss_index = None
            self.using_faiss = False

        return len(self.movies)

    def encode_query(self, query: str) -> List[float]:
        expanded = expand_semantic_text(query)
        if self.using_sklearn and self.vectorizer is not None and self.svd is not None and np is not None:
            q_tfidf = self.vectorizer.transform([expanded])
            q_dense = self.svd.transform(q_tfidf)
            q_dense = sk_normalize(q_dense, norm="l2")
            return q_dense[0].tolist()
        return hashed_semantic_embedding(expanded, weight=1.5)

    def search(self, query: str, limit: int = 20) -> List[Dict[str, Any]]:
        if not self.movies:
            return []

        query_vec = self.encode_query(query)
        query_clusters = dict(extract_clusters(query))
        query_tokens = {stem_token(t) for t in tokenize(query) if t not in STOP_WORDS}
        if not query_tokens and not query_clusters:
            return []

        raw_scores: Dict[int, float] = {}
        if self.using_faiss and self.faiss_index is not None and np is not None:
            k = min(len(self.movies), max(limit * 2, 40))
            q_arr = np.array([query_vec], dtype="float32")
            sims, indices = self.faiss_index.search(q_arr, k)
            for sim, idx in zip(sims[0], indices[0]):
                if idx >= 0:
                    raw_scores[int(idx)] = float(max(0.0, sim))
        else:
            for idx, m_vec in enumerate(self.vectors):
                raw_scores[idx] = max(0.0, cosine_similarity(query_vec, m_vec))

        results: List[Dict[str, Any]] = []
        for idx, vector_sim in raw_scores.items():
            movie = self.movies[idx]
            doc_text = movie_document_text(movie)
            movie_clusters = dict(extract_clusters(doc_text))
            cluster_bonus = 0.0
            if query_clusters:
                matched = sum(
                    min(1.0, movie_clusters.get(c, 0.0) / 1.5)
                    for c in query_clusters
                    if c in movie_clusters
                )
                cluster_bonus = matched / len(query_clusters)

            movie_tokens = {stem_token(t) for t in tokenize(doc_text)}
            lexical_bonus = (
                sum(1 for t in query_tokens if t in movie_tokens) / len(query_tokens)
                if query_tokens
                else 0.0
            )

            combined = vector_sim * 0.58 + cluster_bonus * 0.27 + lexical_bonus * 0.15
            relevance = min(99, round(combined * 135))
            if relevance > 12:
                poster_path = movie.get("poster_path") or ""
                results.append(
                    {
                        **movie,
                        "year": str(movie.get("release_date") or "")[:4],
                        "poster": f"https://image.tmdb.org/t/p/w500{poster_path}" if poster_path else "",
                        "vectorSimilarity": round(vector_sim, 4),
                        "relevance": relevance,
                    }
                )

        results.sort(key=lambda item: (item["relevance"], item.get("popularity") or 0), reverse=True)
        return results[:limit]
