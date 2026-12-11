import { env } from "../config/env.js";

const FALLBACK_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

/**
 * Calls Groq's OpenAI-compatible chat completions endpoint.
 */
export async function askGroq({ systemPrompt, messages }) {
  const res = await askGroqWithTools({ systemPrompt, messages });
  return res.content || "I could not generate a response.";
}

async function callGroqModel({ model, systemPrompt, messages, tools }) {
  const payload = {
    model,
    temperature: 0.3,
    max_tokens: 1500,
    messages: [{ role: "system", content: systemPrompt }, ...messages],
  };

  if (tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = "auto";
  }

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.groq.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25000),
  });

  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/**
 * Calls Groq with optional OpenAI-compatible tool definitions.
 * Automatically falls back to another enabled model if 429 rate-limit is hit.
 */
export async function askGroqWithTools({ systemPrompt, messages, tools = [] }) {
  if (!env.groq.apiKey) {
    return {
      content:
        "GROQ_API_KEY is not configured in backend/.env. Please add your Groq API key and restart the server.",
      toolCalls: [],
      rawMessage: null,
    };
  }

  const candidates = [
    env.groq.model,
    ...FALLBACK_MODELS.filter((m) => m !== env.groq.model),
  ];

  let lastErr = "Groq API error";
  for (const model of candidates) {
    const { ok, status, data } = await callGroqModel({ model, systemPrompt, messages, tools });
    if (ok) {
      const message = data?.choices?.[0]?.message || {};
      return {
        content: (message.content || "").trim(),
        toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
        rawMessage: message,
      };
    }

    lastErr = data?.error?.message || `Groq API error (${status})`;
    // Only retry next fallback model on rate-limit (429) or model access/availability (404/400)
    if (status !== 429 && status !== 404) {
      throw new Error(lastErr);
    }
  }

  throw new Error(lastErr);
}
