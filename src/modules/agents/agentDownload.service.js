import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { Agent } from "./agent.model.js";
import { AgentChat } from "./agentChat.model.js";
import { AgentDownload } from "./agentDownload.model.js";
import { agentService } from "./agent.service.js";

const isId = (id) => mongoose.Types.ObjectId.isValid(id);

const toDto = (d) => ({
  id: d._id.toString(),
  kind: d.kind,
  title: d.title,
  type: d.type,
  sourceName: d.sourceName,
  ref: d.ref || {},
  downloads: d.downloads,
  lastDownloadedAt: d.lastDownloadedAt,
});

async function agentName(agentId) {
  const agent = await Agent.findById(agentId).select("name").lean();
  return agent?.name || "";
}

// What to store for each kind of download
async function describe(actor, body) {
  if (body.kind === "document") {
    // The content is copied from the user's own chat, never taken from the browser
    const chat = await AgentChat.findOne({ _id: body.chatId, userId: actor.id });
    const report = chat?.messages.id(body.messageId)?.report;
    if (!report) throw ApiError.notFound("Document not found");
    return {
      key: `document:${body.messageId}`,
      title: report.title || "Document",
      type: report.reportType || "Document",
      sourceName: await agentName(chat.agentId),
      report,
      ref: {},
    };
  }
  if (body.kind === "attachment") {
    if (!(await agentService.canAccess(actor, body.agentId))) throw ApiError.notFound("Agent not found");
    return {
      key: `attachment:${body.actionId}:${body.fileName}`,
      title: body.title,
      type: "Task attachment",
      sourceName: await agentName(body.agentId),
      report: null,
      ref: { agentId: body.agentId, actionId: body.actionId, fileName: body.fileName },
    };
  }
  return {
    key: `file:${body.documentId}`,
    title: body.title,
    type: "Uploaded file",
    sourceName: "Knowledge Source",
    report: null,
    ref: { documentId: body.documentId },
  };
}

export const agentDownloadService = {
  async list(actor) {
    const rows = await AgentDownload.find({ userId: actor.id }).sort({ lastDownloadedAt: -1 }).select("-report").lean();
    return rows.map(toDto);
  },

  async record(actor, body) {
    const { key, ...entry } = await describe(actor, body);
    const saved = await AgentDownload.findOneAndUpdate(
      { userId: actor.id, key },
      { $set: { kind: body.kind, ...entry, lastDownloadedAt: new Date() }, $inc: { downloads: 1 } },
      { upsert: true, returnDocument: "after" }
    ).lean();
    return toDto(saved);
  },

  // Full document for downloading again from the Reports page
  async getReport(actor, id) {
    const row = isId(id) ? await AgentDownload.findOne({ _id: id, userId: actor.id }).lean() : null;
    if (!row?.report) throw ApiError.notFound("Document not found");
    await AgentDownload.updateOne({ _id: row._id }, { $set: { lastDownloadedAt: new Date() }, $inc: { downloads: 1 } });
    return row.report;
  },

  async remove(actor, id) {
    const deleted = isId(id) ? await AgentDownload.findOneAndDelete({ _id: id, userId: actor.id }) : null;
    if (!deleted) throw ApiError.notFound("Report not found");
  },
};
