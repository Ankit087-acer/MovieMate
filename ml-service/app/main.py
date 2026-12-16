"""FastAPI entry point for MovieMate AI Semantic Search & Smart Intelligence Engine."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import FastAPI
from pydantic import BaseModel, Field

from .embeddings import MovieVectorIndex
from .recommender import build_user_taste_profile, generate_hybrid_recommendations

app = FastAPI(
    title="MovieMate Intelligence Engine",
    version="1.0.0",
    description="Semantic vector search (FAISS/Scikit-learn) and hybrid movie recommendation engine.",
)

vector_index = MovieVectorIndex()


class SemanticSearchRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=200)
    limit: int = Field(default=20, ge=1, le=50)
    movies: List[Dict[str, Any]] = Field(default_factory=list)


class IndexMoviesRequest(BaseModel):
    movies: List[Dict[str, Any]] = Field(default_factory=list)


class RecommendationRequest(BaseModel):
    userId: str
    library: List[Dict[str, Any]] = Field(default_factory=list)
    notes: List[Dict[str, Any]] = Field(default_factory=list)
    reviews: List[Dict[str, Any]] = Field(default_factory=list)
    collaborativeCounts: Dict[str, float] = Field(default_factory=dict)
    seedDetails: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    genres: Dict[str, str] = Field(default_factory=dict)
    candidates: List[Dict[str, Any]] = Field(default_factory=list)
    limit: int = Field(default=20, ge=1, le=50)


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "indexedMovies": len(vector_index.movies),
        "usingSklearn": vector_index.using_sklearn,
        "usingFaiss": vector_index.using_faiss,
    }


@app.post("/index-movies")
def index_movies(payload: IndexMoviesRequest) -> Dict[str, Any]:
    count = vector_index.fit_and_index(payload.movies)
    return {
        "indexed": count,
        "usingSklearn": vector_index.using_sklearn,
        "usingFaiss": vector_index.using_faiss,
    }


@app.post("/semantic-search")
def semantic_search(payload: SemanticSearchRequest) -> Dict[str, Any]:
    if payload.movies:
        vector_index.fit_and_index(payload.movies)
    results = vector_index.search(payload.query, limit=payload.limit)
    return {
        "query": payload.query,
        "usingSklearn": vector_index.using_sklearn,
        "usingFaiss": vector_index.using_faiss,
        "results": results,
    }


@app.post("/recommendations")
def recommendations(payload: RecommendationRequest) -> Dict[str, Any]:
    profile = build_user_taste_profile(
        library=payload.library,
        notes=payload.notes,
        reviews=payload.reviews,
        seed_details=payload.seedDetails,
        genres_map=payload.genres,
    )
    recs = generate_hybrid_recommendations(
        profile=profile,
        candidates=payload.candidates,
        collaborative_counts=payload.collaborativeCounts,
        genres_map=payload.genres,
        limit=payload.limit,
    )
    return {
        "recommendations": recs,
        "tasteProfile": {
            "topGenres": profile["topGenres"],
            "topThemes": profile["topThemes"],
            "tasteShift": profile["tasteShift"],
        },
    }


@app.post("/taste-profile")
def taste_profile(payload: RecommendationRequest) -> Dict[str, Any]:
    profile = build_user_taste_profile(
        library=payload.library,
        notes=payload.notes,
        reviews=payload.reviews,
        seed_details=payload.seedDetails,
        genres_map=payload.genres,
    )
    return {
        "totalSignals": profile["signalsCount"],
        "topGenres": profile["topGenres"],
        "topThemes": profile["topThemes"],
        "tasteShift": profile["tasteShift"],
    }
