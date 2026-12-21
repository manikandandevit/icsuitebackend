import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { Agent } from "./agent.model.js";
import { AgentChat } from "./agentChat.model.js";
import { AgentDownload } from "./agentDownload.model.js";
import { agentService } from "./agent.service.js";
import { User } from "../auth/auth.model.js";

const isId = (id) => mongoose.Types.ObjectId.isValid(id);
const isSuperadmin = (actor) => actor.typeofUser === "superadmin";
// Superadmins see and manage the reports of every user, others only their own
const mine = (actor) => (isSuperadmin(actor) ? {} : { userId: actor.id });

const toDto = (d, users = new Map()) => ({
  id: d._id.toString(),
  user: { id: d.userId.toString(), userName: users.get(d.userId.toString()) || "" },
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
    const rows = await AgentDownload.find(mine(actor)).sort({ lastDownloadedAt: -1 }).select("-report").lean();
    const people = await User.find({ _id: { $in: [...new Set(rows.map((r) => r.userId.toString()))] } }).select("userName email").lean();
    const users = new Map(people.map((u) => [u._id.toString(), u.userName || u.email]));
    return rows.map((r) => toDto(r, users));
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
    const row = isId(id) ? await AgentDownload.findOne({ _id: id, ...mine(actor) }).lean() : null;
    if (!row?.report) throw ApiError.notFound("Document not found");
    await AgentDownload.updateOne({ _id: row._id }, { $set: { lastDownloadedAt: new Date() }, $inc: { downloads: 1 } });
    return row.report;
  },

  async remove(actor, id) {
    const deleted = isId(id) ? await AgentDownload.findOneAndDelete({ _id: id, ...mine(actor) }) : null;
    if (!deleted) throw ApiError.notFound("Report not found");
  },
};
