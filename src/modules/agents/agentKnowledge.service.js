import fs from "fs/promises";
import path from "path";
import { createRequire } from "module";
import { Agent } from "./agent.model.js";
import { documentRagService } from "../knowledge-source/documentRag.service.js";
import { CustomApiConnection } from "../knowledge-source/customApi.model.js";
import { KnowledgeConnection } from "../knowledge-source/knowledgeSource.model.js";
import { knowledgeSourceService } from "../knowledge-source/knowledgeSource.service.js";
import { env } from "../../config/env.js";

const require = createRequire(import.meta.url);
const { PDFParse } = require("pdf-parse");

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads", "documents");
const MAX_DOC_CHARS = 2000;
const MAX_API_CHARS = 1500;
const MAX_TOTAL_CHARS = 6500;

function truncate(text, max) {
  if (!text) return "";
  const cleaned = String(text).trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}... [truncated]` : cleaned;
}

async function extractDocumentText(doc) {
  const filePath = path.join(UPLOAD_DIR, doc.storedName);
  const buffer = await fs.readFile(filePath).catch(() => null);
  if (!buffer) return null;

  const ext = path.extname(doc.originalName || "").toLowerCase();
  const isPdf = doc.mimeType === "application/pdf" || ext === ".pdf";
  if (isPdf) {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return truncate(result?.text || "", MAX_DOC_CHARS);
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  const isText =
    doc.mimeType?.startsWith("text/") ||
    [".txt", ".csv", ".json", ".md", ".log", ".xml", ".yaml", ".yml"].includes(ext);
  if (isText) {
    return truncate(buffer.toString("utf8"), MAX_DOC_CHARS);
  }

  return `[Binary file: ${doc.originalName} (${doc.mimeType}), ${Math.round((doc.size || 0) / 1024)} KB]`;
}

async function fetchCustomApiContext(api) {
  const headers = { Accept: "application/json" };
  if (api.authType === "bearer" && api.apiKey) {
    headers.Authorization = `Bearer ${api.apiKey}`;
  } else if (api.authType === "api_key" && api.apiKey) {
    headers[api.headerName || "x-api-key"] = api.apiKey;
  }

  const res = await fetch(api.endpoint, {
    method: api.method || "GET",
    headers,
    signal: AbortSignal.timeout(5000),
  });
  const text = await res.text();
  return `[API ${api.name} (${api.method} ${api.endpoint}) - HTTP ${res.status}]:\n${truncate(text, MAX_API_CHARS)}`;
}

async function getGoogleToken(ownerId, provider) {
  const conn = await KnowledgeConnection.findOne({ userId: ownerId, provider }).select(
    "+accessToken +refreshToken"
  );
  if (!conn) return null;
  if (conn.expiresAt > new Date(Date.now() + 60 * 1000)) return conn.accessToken;
  if (!conn.refreshToken || !env.google.clientId || !env.google.clientSecret) return null;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.google.clientId,
      client_secret: env.google.clientSecret,
      refresh_token: conn.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) return null;
  conn.accessToken = data.access_token;
  conn.expiresAt = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000);
  await conn.save();
  return conn.accessToken;
}

async function fetchGoogleDriveOrSlides(ownerId, provider, selectedDriveIds = []) {
  const token = await getGoogleToken(ownerId, provider);
  if (!token) return `[${provider}: not connected or expired]`;

  const isSlides = provider === "google_slides";
  const q = isSlides
    ? "mimeType = 'application/vnd.google-apps.presentation' and trashed = false"
    : "trashed = false";
  const params = new URLSearchParams({
    pageSize: "50",
    fields: "files(id,name,mimeType)",
    q,
  });

  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }
  );
  const listData = await listRes.json().catch(() => ({}));
  if (!listRes.ok) {
    return `[${provider} error: ${listData?.error?.message || listRes.status}]`;
  }

  let files = listData.files || [];
  if (provider === "google_drive" && Array.isArray(selectedDriveIds) && selectedDriveIds.length > 0) {
    const idSet = new Set(selectedDriveIds);
    files = files.filter((f) => idSet.has(f.id));
  }
  if (files.length === 0) return `[${provider}: no files found]`;

  const lines = [`[${provider} files]: ${files.map((f) => f.name).join(", ")}`];

  // Export text from up to 3 Google Docs / Slides / plain text files
  let exported = 0;
  for (const f of files) {
    if (exported >= 3) break;
    let exportUrl = null;
    if (
      f.mimeType === "application/vnd.google-apps.document" ||
      f.mimeType === "application/vnd.google-apps.presentation"
    ) {
      exportUrl = `https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/plain`;
    } else if (f.mimeType?.startsWith("text/")) {
      exportUrl = `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`;
    }
    if (!exportUrl) continue;

    try {
      const contentRes = await fetch(exportUrl, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
      });
      if (contentRes.ok) {
        const txt = await contentRes.text();
        if (txt.trim()) {
          lines.push(`--- ${f.name} ---\n${truncate(txt, 2500)}`);
          exported++;
        }
      }
    } catch {
      // skip single file failure
    }
  }

  return lines.join("\n");
}

export const agentKnowledge = {
  async buildContext(agentId, query = "") {
    const agent = await Agent.findById(agentId).lean();
    if (!agent) return { agent: null, contextText: "" };

    const ownerId = agent.userId;
    const sections = [];

    // 1. Internal Documents via Hybrid RAG (Per-File Summaries + Top Relevant Chunks)
    const rag = await documentRagService.searchAgentDocuments(agent, query, 5).catch(() => null);
    if (rag && rag.totalDocs > 0) {
      const summaryLines = rag.summaries
        .map((s) => `• ${s.originalName}: ${s.summary || "(no summary)"}`)
        .join("\n");
      sections.push(`### Document Summaries (${rag.totalDocs} files)\n${summaryLines}`);

      if (rag.topChunks.length > 0) {
        const chunkText = rag.topChunks
          .map((c) => `[${c.originalName} · chunk ${c.chunkIndex + 1}]\n${c.text}`)
          .join("\n\n");
        sections.push(`### Most Relevant Document Excerpts\n${chunkText}`);
      }
    }

    // 2. Custom APIs
    if (agent.customApiIds?.length) {
      const apis = await CustomApiConnection.find({ _id: { $in: agent.customApiIds } })
        .select("+apiKey")
        .lean();
      const results = await Promise.allSettled(apis.map((api) => fetchCustomApiContext(api)));
      results.forEach((r, i) => {
        if (r.status === "fulfilled") sections.push(r.value);
        else sections.push(`[API ${apis[i].name} error: ${r.reason?.message || "request failed"}]`);
      });
    }

    // 3. Google Connectors
    for (const provider of agent.connectors || []) {
      try {
        if (provider === "google_drive" || provider === "google_slides") {
          sections.push(await fetchGoogleDriveOrSlides(ownerId, provider, agent.driveFileIds || []));
        } else if (provider === "google_weather") {
          const weather = await knowledgeSourceService.getWeather(ownerId, {});
          sections.push(`### Google Weather API:\n${truncate(JSON.stringify(weather), 2000)}`);
        } else {
          sections.push(`[Connector ${provider} is attached]`);
        }
      } catch (err) {
        sections.push(`[Connector ${provider} error: ${err.message}]`);
      }
    }

    const contextText = truncate(sections.join("\n\n"), MAX_TOTAL_CHARS);
    return { agent, contextText };
  },
};
