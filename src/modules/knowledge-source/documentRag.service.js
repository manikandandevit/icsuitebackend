import fs from "fs/promises";
import path from "path";
import { createRequire } from "module";
import mammoth from "mammoth";
import { cosineSimilarity, embedText, keywordScore } from "../../utils/embeddings.js";
import { askGroq } from "../../utils/groq.js";
import { DocumentChunk } from "./documentChunk.model.js";
import { InternalDocument } from "./internalDocument.model.js";

const require = createRequire(import.meta.url);
const { PDFParse } = require("pdf-parse");

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads", "documents");
const CHUNK_SIZE = 750;
const CHUNK_OVERLAP = 120;
const MAX_CHUNKS_PER_DOC = 80;

export async function extractFullDocumentText(doc, buffer) {
  const ext = path.extname(doc.originalName || "").toLowerCase();

  if (doc.mimeType === "application/pdf" || ext === ".pdf") {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return String(result?.text || "").trim();
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (
    ext === ".docx" ||
    doc.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return String(result?.value || "").trim();
  }

  const isText =
    doc.mimeType?.startsWith("text/") ||
    [".txt", ".csv", ".json", ".md", ".log", ".xml", ".yaml", ".yml"].includes(ext);
  if (isText) {
    return buffer.toString("utf8").trim();
  }

  return "";
}

export function splitIntoChunks(text, chunkSize = CHUNK_SIZE, overlap = CHUNK_OVERLAP) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) return [];
  if (normalized.length <= chunkSize) return [normalized];

  const chunks = [];
  let start = 0;
  while (start < normalized.length && chunks.length < MAX_CHUNKS_PER_DOC) {
    let end = Math.min(start + chunkSize, normalized.length);
    if (end < normalized.length) {
      const lastBreak = Math.max(
        normalized.lastIndexOf("\n", end),
        normalized.lastIndexOf(". ", end)
      );
      if (lastBreak > start + Math.floor(chunkSize * 0.45)) {
        end = lastBreak + 1;
      }
    }
    const piece = normalized.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= normalized.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

async function buildShortSummary(doc, fullText) {
  const clean = String(fullText || "").trim();
  if (!clean) return "";
  const fallback = clean.slice(0, 360).replace(/\s+/g, " ").trim();
  try {
    const summary = await askGroq({
      systemPrompt: "Summarize the document in 2 concise plain-text sentences (max 50 words). Focus on key topics, entities, and numbers.",
      messages: [{ role: "user", content: `File: ${doc.originalName}\n\n${clean.slice(0, 3500)}` }],
    });
    if (summary && !summary.startsWith("GROQ_API_KEY is not configured")) {
      return summary.slice(0, 450);
    }
  } catch {
    // fallback if rate-limited or offline
  }
  return fallback;
}

export const documentRagService = {
  async indexDocument(doc, bufferOverride = null) {
    const buffer =
      bufferOverride ||
      (await fs.readFile(path.join(UPLOAD_DIR, doc.storedName)).catch(() => null));
    if (!buffer) return 0;

    const fullText = await extractFullDocumentText(doc, buffer).catch(() => "");
    const pieces = splitIntoChunks(fullText);

    await DocumentChunk.deleteMany({ documentId: doc._id });

    if (!pieces.length) {
      await InternalDocument.updateOne(
        { _id: doc._id },
        { summary: `[Binary or empty file: ${doc.originalName}]`, chunkCount: 0, indexedAt: new Date() }
      );
      return 0;
    }

    const embeddings = await Promise.all(pieces.map((p) => embedText(p)));
    const chunkDocs = pieces.map((text, idx) => ({
      userId: doc.userId,
      folderId: doc.folderId || null,
      documentId: doc._id,
      originalName: doc.originalName,
      chunkIndex: idx,
      text,
      embedding: embeddings[idx] || [],
    }));

    await DocumentChunk.insertMany(chunkDocs);
    const summary = await buildShortSummary(doc, fullText);

    await InternalDocument.updateOne(
      { _id: doc._id },
      { summary, chunkCount: chunkDocs.length, indexedAt: new Date() }
    );

    return chunkDocs.length;
  },

  async searchAgentDocuments(agent, query, topK = 5) {
    const docFilters = [];
    if (agent?.folderIds?.length) docFilters.push({ folderId: { $in: agent.folderIds } });
    if (agent?.documentIds?.length) docFilters.push({ _id: { $in: agent.documentIds } });
    if (!docFilters.length) return { summaries: [], topChunks: [], totalDocs: 0 };

    const docs = await InternalDocument.find({ $or: docFilters }).lean();
    if (!docs.length) return { summaries: [], topChunks: [], totalDocs: 0 };

    // Auto-index any legacy documents that were uploaded before chunking was enabled
    for (const d of docs) {
      if (!d.indexedAt) {
        await this.indexDocument(d).catch(() => {});
      }
    }

    const refreshedDocs = await InternalDocument.find({ _id: { $in: docs.map((d) => d._id) } })
      .select("title originalName summary chunkCount")
      .lean();

    const chunks = await DocumentChunk.find({
      documentId: { $in: refreshedDocs.map((d) => d._id) },
    })
      .select("documentId originalName chunkIndex text embedding")
      .lean();

    const queryEmbedding = query ? await embedText(query) : [];
    const scored = chunks.map((c) => {
      const kw = keywordScore(query, c.text);
      const hasVec = queryEmbedding.length > 0 && c.embedding?.length === queryEmbedding.length;
      const vec = hasVec ? Math.max(0, cosineSimilarity(queryEmbedding, c.embedding)) : 0;
      const score = hasVec ? 0.7 * vec + 0.3 * kw : kw + (c.chunkIndex === 0 ? 0.05 : 0);
      return {
        originalName: c.originalName,
        chunkIndex: c.chunkIndex,
        text: c.text,
        score,
      };
    });

    scored.sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex);

    return {
      totalDocs: refreshedDocs.length,
      summaries: refreshedDocs.map((d) => ({
        title: d.title,
        originalName: d.originalName,
        summary: d.summary || "",
      })),
      topChunks: scored.slice(0, topK),
    };
  },
};
