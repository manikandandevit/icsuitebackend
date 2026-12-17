import { aiSettingsService } from "../modules/settings/aiSettings.service.js";

const GROQ_FALLBACK_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

const PROVIDER_ENDPOINTS = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  openai: "https://api.openai.com/v1/chat/completions",
};

/**
 * Calls the configured AI provider (Groq, OpenRouter, or OpenAI).
 */
export async function askGroq({ systemPrompt, messages }) {
  const res = await askGroqWithTools({ systemPrompt, messages });
  return res.content || "I could not generate a response.";
}

const DEFAULT_MAX_TOKENS = 2200;

// The provider refused because the requested output size does not fit the account's token limit or credits
const isOutputTooLarge = (status, data) =>
  [400, 402, 413, 429].includes(status) && /token|too large|credit/i.test(data?.error?.message || "");

async function callProviderModel({ provider, apiKey, model, systemPrompt, messages, tools, maxTokens }) {
  const endpoint = PROVIDER_ENDPOINTS[provider] || PROVIDER_ENDPOINTS.groq;
  const payload = {
    model,
    temperature: 0.3,
    max_tokens: maxTokens,
    messages: [{ role: "system", content: systemPrompt }, ...messages],
  };

  if (tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = "auto";
  }

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };

  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "https://icsuite.ai";
    headers["X-Title"] = "iC-Suite AI";
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(maxTokens > DEFAULT_MAX_TOKENS ? 90000 : 30000),
  });

  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function normalizeUsage(rawUsage, systemPrompt, messages, content) {
  const promptTokens = Number(rawUsage?.prompt_tokens) || 0;
  const completionTokens = Number(rawUsage?.completion_tokens) || 0;
  const totalTokens = Number(rawUsage?.total_tokens) || promptTokens + completionTokens;
  if (totalTokens > 0) {
    return { promptTokens, completionTokens, totalTokens };
  }
  const promptChars =
    (systemPrompt?.length || 0) +
    (messages || []).reduce((s, m) => s + (typeof m?.content === "string" ? m.content.length : 0), 0);
  const estPrompt = Math.max(1, Math.ceil(promptChars / 4));
  const estCompletion = Math.max(1, Math.ceil((content || "").length / 4));
  return {
    promptTokens: estPrompt,
    completionTokens: estCompletion,
    totalTokens: estPrompt + estCompletion,
  };
}

const DEFAULT_MODELS = {
  groq: "llama-3.3-70b-versatile",
  openrouter: "openai/gpt-4o-mini",
  openai: "gpt-4o-mini",
};

/**
 * Calls the configured AI provider with optional OpenAI-compatible tool definitions.
 * Uses agent-level aiConfig if set, otherwise falls back to global Settings / .env.
 */
export async function askGroqWithTools({ systemPrompt, messages, tools = [], aiConfig = null, maxTokens = DEFAULT_MAX_TOKENS }) {
  const agentProvider = aiConfig?.provider || "";
  const cfg = await aiSettingsService.getRuntimeConfig(agentProvider);
  const provider = cfg.provider;
  const configuredModel = (agentProvider && aiConfig?.model) || cfg.model || DEFAULT_MODELS[provider];
  const apiKey = (agentProvider && aiConfig?.apiKey) || cfg.apiKey;

  if (!apiKey) {
    return {
      content: `AI API key is not configured for ${provider}. Please configure it in Settings.`,
      toolCalls: [],
      rawMessage: null,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      provider,
      model: configuredModel,
    };
  }

  const candidates =
    provider === "groq"
      ? [configuredModel, ...GROQ_FALLBACK_MODELS.filter((m) => m !== configuredModel)]
      : [configuredModel];

  let lastErr = `${provider} API error`;
  for (const model of candidates) {
    const request = { provider, apiKey, model, systemPrompt, messages, tools };
    let { ok, status, data } = await callProviderModel({ ...request, maxTokens });
    if (!ok && maxTokens > DEFAULT_MAX_TOKENS && isOutputTooLarge(status, data)) {
      ({ ok, status, data } = await callProviderModel({ ...request, maxTokens: DEFAULT_MAX_TOKENS }));
    }
    if (ok) {
      const message = data?.choices?.[0]?.message || {};
      return {
        content: (message.content || "").trim(),
        toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
        rawMessage: message,
        finishReason: data?.choices?.[0]?.finish_reason || "",
        usage: normalizeUsage(data?.usage, systemPrompt, messages, message.content),
        provider,
        model: data?.model || model,
      };
    }

    lastErr = data?.error?.message || `${provider} API error (${status})`;
    if (provider !== "groq" || (status !== 429 && status !== 404)) {
      throw new Error(lastErr);
    }
  }

  throw new Error(lastErr);
}
