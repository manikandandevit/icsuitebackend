import { env } from "../config/env.js";

/**
 * Calls Groq's OpenAI-compatible chat completions endpoint.
 */
export async function askGroq({ systemPrompt, messages }) {
  if (!env.groq.apiKey) {
    return "GROQ_API_KEY is not configured in backend/.env. Please add your Groq API key and restart the server.";
  }

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.groq.apiKey}`,
    },
    body: JSON.stringify({
      model: env.groq.model,
      temperature: 0.3,
      max_tokens: 1024,
      messages: [
        { role: "system", content: systemPrompt },
        ...messages,
      ],
    }),
    signal: AbortSignal.timeout(25000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Groq API error (${res.status})`;
    throw new Error(msg);
  }

  return (
    data?.choices?.[0]?.message?.content?.trim() ||
    "I could not generate a response."
  );
}
