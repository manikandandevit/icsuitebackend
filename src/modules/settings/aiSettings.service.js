import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { AiSettings } from "./aiSettings.model.js";

const VALID_PROVIDERS = ["groq", "openrouter", "openai"];

const DEFAULT_MODELS = {
  groq: env.groq.model || "llama-3.3-70b-versatile",
  openrouter: "openai/gpt-4o-mini",
  openai: "gpt-4o-mini",
};

function maskKey(key) {
  if (!key || key.length < 8) return key ? "••••••••" : "";
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

function buildProviderSummary(provider, doc, defaultDoc) {
  const docKey = doc?.apiKey || (defaultDoc?.provider === provider ? defaultDoc.apiKey : "");
  const effectiveKey = docKey || (provider === "groq" ? env.groq.apiKey || "" : "");
  const model =
    doc?.model ||
    (defaultDoc?.provider === provider ? defaultDoc.model : "") ||
    DEFAULT_MODELS[provider];

  return {
    provider,
    model,
    hasApiKey: Boolean(effectiveKey),
    maskedApiKey: maskKey(effectiveKey),
    source: docKey ? "database" : effectiveKey ? "env" : "none",
    updatedAt: doc?.updatedAt || (defaultDoc?.provider === provider ? defaultDoc.updatedAt : null) || null,
  };
}

export const aiSettingsService = {
  async getPublicSettings() {
    const docs = await AiSettings.find({
      key: { $in: ["default", ...VALID_PROVIDERS.map((p) => `provider:${p}`)] },
    }).lean();

    const byKey = new Map(docs.map((d) => [d.key, d]));
    const defaultDoc = byKey.get("default") || null;
    const activeProvider = VALID_PROVIDERS.includes(defaultDoc?.provider) ? defaultDoc.provider : "groq";

    const providers = {};
    for (const p of VALID_PROVIDERS) {
      providers[p] = buildProviderSummary(p, byKey.get(`provider:${p}`) || null, defaultDoc);
    }

    const active = providers[activeProvider];
    return {
      ...active,
      providers,
    };
  },

  async getRuntimeConfig(preferredProvider = "") {
    const targetProvider = VALID_PROVIDERS.includes(preferredProvider) ? preferredProvider : "";
    const docs = await AiSettings.find({
      key: { $in: ["default", ...VALID_PROVIDERS.map((p) => `provider:${p}`)] },
    }).lean();

    const byKey = new Map(docs.map((d) => [d.key, d]));
    const defaultDoc = byKey.get("default") || null;
    const provider =
      targetProvider ||
      (VALID_PROVIDERS.includes(defaultDoc?.provider) ? defaultDoc.provider : "groq");

    const providerDoc = byKey.get(`provider:${provider}`) || null;
    const apiKey =
      providerDoc?.apiKey ||
      (defaultDoc?.provider === provider ? defaultDoc.apiKey : "") ||
      (provider === "groq" ? env.groq.apiKey || "" : "");
    const model =
      providerDoc?.model ||
      (defaultDoc?.provider === provider ? defaultDoc.model : "") ||
      DEFAULT_MODELS[provider];

    return { provider, apiKey, model };
  },

  async updateSettings(actorId, { provider, apiKey, model }) {
    if (!VALID_PROVIDERS.includes(provider)) {
      throw ApiError.badRequest("Provider must be groq, openrouter, or openai");
    }
    const cleanModel = String(model || "").trim() || DEFAULT_MODELS[provider];
    const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";

    const [existingProviderDoc, existingDefaultDoc] = await Promise.all([
      AiSettings.findOne({ key: `provider:${provider}` }).lean(),
      AiSettings.findOne({ key: "default" }).lean(),
    ]);

    const nextApiKey =
      cleanKey ||
      existingProviderDoc?.apiKey ||
      (existingDefaultDoc?.provider === provider ? existingDefaultDoc.apiKey : "") ||
      (provider === "groq" ? env.groq.apiKey || "" : "");

    if (!nextApiKey) {
      throw ApiError.badRequest(`API key is required for ${provider}`);
    }

    await Promise.all([
      AiSettings.findOneAndUpdate(
        { key: `provider:${provider}` },
        {
          $set: {
            provider,
            apiKey: nextApiKey,
            model: cleanModel,
            updatedBy: actorId,
          },
        },
        { upsert: true, returnDocument: "after" }
      ),
      AiSettings.findOneAndUpdate(
        { key: "default" },
        {
          $set: {
            provider,
            apiKey: nextApiKey,
            model: cleanModel,
            updatedBy: actorId,
          },
        },
        { upsert: true, returnDocument: "after" }
      ),
    ]);

    return this.getPublicSettings();
  },
};
