-- Optional pgvector schema for PostgreSQL semantic movie embeddings
-- Enable with PGVECTOR_ENABLED=true in backend/.env
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS movie_embeddings (
    movie_id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    overview TEXT,
    genres TEXT[],
    embedding vector(128),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_movie_embeddings_cosine
    ON movie_embeddings USING ivfflat (embedding vector_cosine_ops)
    WITH (lists = 50);
