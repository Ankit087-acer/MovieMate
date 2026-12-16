import { API_TOKEN } from "../apiToken";

const BASE = "https://api.themoviedb.org/3";
const isProduction = typeof window !== "undefined" &&
  window.location.hostname !== "localhost" &&
  window.location.hostname !== "127.0.0.1";
const BACKEND_TMDB_BASE = isProduction
  ? "https://moviemate-l4ts.onrender.com/api/tmdb"
  : (import.meta.env.VITE_API_URL
    ? `${import.meta.env.VITE_API_URL.replace(/\/$/, "")}/tmdb`
    : "http://localhost:5000/api/tmdb");

export async function request(path, params = {}) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const proxyUrl = new URL(BACKEND_TMDB_BASE + cleanPath);

  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "" && v !== "Default") {
      proxyUrl.searchParams.set(k, v);
    }
  });

  // Route through backend Redis-cached TMDB proxy first
  try {
    const proxyRes = await fetch(proxyUrl);
    if (proxyRes.ok) {
      return proxyRes.json();
    }
  } catch {
    // Fallback to direct TMDB request if backend proxy is unavailable
  }

  if (!API_TOKEN) {
    console.error('❌ API_TOKEN is missing! Check your .env file');
    throw new Error('TMDB service unavailable and API_TOKEN not configured');
  }

  const url = new URL(BASE + cleanPath);

  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "" && v !== "Default") {
      url.searchParams.set(k, v);
    }
  });

  const res = await fetch(url, {
    headers: {
      accept: "application/json",
      Authorization: `Bearer ${API_TOKEN}`,
    },
  });

  if (!res.ok) {
    console.error(`❌ TMDB Error ${res.status}: ${res.statusText}`);
    throw new Error(`TMDB Error: ${res.status}`);
  }
  return res.json();
}

export function discoverMovies(params) {
  return request("/discover/movie", params);
}

export function getGenres() {
  return request("/genre/movie/list");
}

export function discoverTv(params = {}) {
  return request("/discover/tv", params);
}

export function searchTv(query, params = {}) {
  if (!query) return Promise.resolve({ results: [], total_pages: 0, page: 1 });
  return request("/search/tv", { query, ...params });
}

export function getTvGenres() {
  return request("/genre/tv/list");
}

export function getMovieDetails(id) {
  return request(`/movie/${id}`, { append_to_response: "videos" });
}

export function getTvDetails(id) {
  return request(`/tv/${id}`, { append_to_response: "videos" });
}

export function getCredits(id, type = "movie") {
  return request(`/${type}/${id}/credits`);
}

export function getRecommendations(id, type = "movie", params = {}) {
  return request(`/${type}/${id}/recommendations`, params);
}

export function getLanguages() {
  return request("/configuration/languages");
}

export const IMG = "https://image.tmdb.org/t/p/w500";