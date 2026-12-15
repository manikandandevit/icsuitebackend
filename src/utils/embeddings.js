import { env } from "../config/env.js";

/**
 * Generates a semantic embedding vector via Gemini text-embedding-004 when GEMINI_API_KEY is set.
 * Returns [] if no key is configured so Hybrid RAG gracefully uses keyword/BM25 scoring.
 */
export async function embedText(text) {
  const clean = String(text || "").trim();
  if (!clean || !env.gemini.apiKey) return [];

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(env.gemini.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "models/text-embedding-004",
        content: { parts: [{ text: clean.slice(0, 6000) }] },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data?.embedding?.values) ? data.embedding.values : [];
  } catch {
    return [];
  }
}

export function cosineSimilarity(a = [], b = []) {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

const STOP_WORDS = new Set([
  "the", "is", "at", "which", "on", "and", "a", "an", "to", "for", "of", "in",
  "with", "from", "by", "as", "are", "was", "were", "be", "this", "that", "it",
  "or", "not", "can", "will", "what", "how", "why", "when", "where", "who",
]);

export function tokenize(text = "") {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export function keywordScore(query, text) {
  const qTokens = tokenize(query);
  if (!qTokens.length) return 0;
  const lower = String(text || "").toLowerCase();
  let hits = 0;
  for (const tok of qTokens) {
    if (lower.includes(tok)) hits++;
  }
  return hits / qTokens.length;
}
