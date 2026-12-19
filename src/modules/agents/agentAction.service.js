import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { Agent } from "./agent.model.js";
import { AgentAction } from "./agentAction.model.js";
import { agentService } from "./agent.service.js";
import { agentReviewService } from "./agentReview.service.js";
import { User } from "../auth/auth.model.js";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads", "agent-actions");
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = ["image/", "application/pdf"];

const isId = (id) => mongoose.Types.ObjectId.isValid(id);
const isSuperadmin = (user) => user?.typeofUser === "superadmin";

function isAllowedMime(mime = "") {
  return ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix));
}

function userHasAgentAccess(user, agent) {
  if (!user || !user.isActive) return false;
  if (isSuperadmin(user)) return true;
  const uid = user._id.toString();
  if (agent.userId.toString() === uid) return true;
  return (agent.allowedUserIds || []).some((id) => id.toString() === uid);
}

function toUserSummary(u) {
  if (!u) return null;
  return {
    id: u._id.toString(),
    userName: u.userName || "",
    email: u.email || "",
    profileImage: u.profileImage || "",
  };
}

function toDto(action) {
  return {
    id: action._id.toString(),
    agentId: action.agentId.toString(),
    chatId: action.chatId ? action.chatId.toString() : null,
    title: action.title,
    description: action.description || "",
    assignedBy: toUserSummary(action.assignedBy),
    assignedTo: toUserSummary(action.assignedTo),
    status: action.status,
    reviewText: action.reviewText || "",
    attachments: (action.attachments || []).map((a) => ({
      fileName: a.fileName,
      originalName: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
    })),
    completedAt: action.completedAt,
    dueAt: action.dueAt || null,
    createdAt: action.createdAt,
    updatedAt: action.updatedAt,
  };
}

// A day before the due date, or halfway when there is less time than that
const reminderTime = (from, dueAt) =>
  new Date(Math.max(dueAt.getTime() - 24 * 60 * 60 * 1000, (from.getTime() + dueAt.getTime()) / 2));

async function ensureAccessibleAgent(actor, agentId) {
  if (!isId(agentId)) throw ApiError.notFound("Agent not found");
  const can = await agentService.canAccess(actor, agentId);
  if (!can) throw ApiError.notFound("Agent not found");
  const agent = await Agent.findById(agentId).lean();
  if (!agent) throw ApiError.notFound("Agent not found");
  return agent;
}

export const agentActionService = {
  /** Users who have access to this agent and can be assigned work */
  async listAssignees(actor, agentId) {
    const agent = await ensureAccessibleAgent(actor, agentId);
    const candidateIds = [agent.userId, ...(agent.allowedUserIds || [])];
    const users = await User.find({
      isActive: true,
      $or: [{ _id: { $in: candidateIds } }, { typeofUser: "superadmin" }],
    })
      .sort({ userName: 1 })
      .select("userName email profileImage")
      .lean();

    return users.map(toUserSummary);
  },

  /** Actions visible to the actor for this agent (assignedBy or assignedTo, or all for superadmin) */
  async list(actor, agentId) {
    await ensureAccessibleAgent(actor, agentId);
    const filter = isSuperadmin(actor)
      ? { agentId }
      : {
          agentId,
          $or: [{ assignedBy: actor.id }, { assignedTo: actor.id }],
        };

    const rows = await AgentAction.find(filter)
      .sort({ status: 1, createdAt: -1 })
      .populate("assignedBy", "userName email profileImage")
      .populate("assignedTo", "userName email profileImage")
      .lean();

    return rows.map(toDto);
  },

  /** Actions page: assigned work (the same as in list()) and approver reviews, of every agent the actor can see */
  async listAll(actor) {
    const agents = await agentService.listNames(actor);
    const names = new Map(agents.map((a) => [a.id, a.name]));
    const rows = await AgentAction.find({
      agentId: { $in: agents.map((a) => a.id) },
      ...(isSuperadmin(actor) ? {} : { $or: [{ assignedBy: actor.id }, { assignedTo: actor.id }] }),
    })
      .sort({ createdAt: -1 })
      .populate("assignedBy", "userName email profileImage")
      .populate("assignedTo", "userName email profileImage")
      .lean();

    const work = rows.map((row) => ({ ...toDto(row), kind: "work", agentName: names.get(row.agentId.toString()) }));

    const reviews = (await agentReviewService.listAsActions(actor)).map((r) => {
      const agentId = r.agent._id.toString();
      // An approver can see agents here that are not shared with them
      names.set(agentId, r.agent.name);
      return {
        id: `${agentId}-${r.stage}`,
        kind: "review",
        agentId,
        agentName: r.agent.name,
        title: `Approver review, stage ${r.stage} of ${r.stages}`,
        assignedBy: toUserSummary(r.agent.userId),
        assignedTo: toUserSummary(r.approver),
        status: r.decision ? "completed" : "pending",
        createdAt: r.startedAt,
        completedAt: r.decidedAt,
        review: { decision: r.decision, decidedBy: r.decidedBy?.userName || "", isWaiting: r.isWaiting, question: r.question, answer: r.answer },
      };
    });

    return {
      agents: [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      actions: [...work, ...reviews].sort((a, b) => b.createdAt - a.createdAt),
    };
  },

  /** Assign a new work item to another user who has access to this agent */
  async create(actor, agentId, { title, description = "", assignedTo, chatId = null, dueAt = null, ruleId = null }) {
    const agent = await ensureAccessibleAgent(actor, agentId);
    if (!isId(assignedTo)) throw ApiError.badRequest("Valid assignee is required");

    const targetUser = await User.findById(assignedTo)
      .select("userName email profileImage isActive typeofUser")
      .lean();
    if (!userHasAgentAccess(targetUser, agent)) {
      throw ApiError.badRequest("Selected user does not have access to this agent");
    }

    const created = await AgentAction.create({
      agentId,
      chatId: chatId && isId(chatId) ? chatId : null,
      title,
      description,
      assignedBy: actor.id,
      assignedTo,
      status: "pending",
      dueAt,
      remindAt: dueAt && reminderTime(new Date(), dueAt),
      ruleId,
    });

    const populated = await AgentAction.findById(created._id)
      .populate("assignedBy", "userName email profileImage")
      .populate("assignedTo", "userName email profileImage")
      .lean();

    return {
      action: toDto(populated),
      agentName: agent.name,
      assigneeName: targetUser.userName || targetUser.email,
    };
  },

  /** Assignee submits review + optional image/PDF attachments and marks work complete */
  async complete(actor, agentId, actionId, { reviewText = "", attachments = [] }) {
    await ensureAccessibleAgent(actor, agentId);
    if (!isId(actionId)) throw ApiError.notFound("Action not found");

    const action = await AgentAction.findOne({ _id: actionId, agentId });
    if (!action) throw ApiError.notFound("Action not found");

    if (action.assignedTo.toString() !== actor.id && !isSuperadmin(actor)) {
      throw ApiError.forbidden("Only the assigned user can complete this action");
    }
    if (action.status === "completed") {
      throw ApiError.badRequest("This action is already completed");
    }

    const savedAttachments = [];
    if (attachments.length > 0) {
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
      for (const file of attachments) {
        if (!file.fileName || !file.dataBase64) {
          throw ApiError.badRequest("Invalid attachment");
        }
        const mime = file.mimeType || "application/octet-stream";
        if (!isAllowedMime(mime)) {
          throw ApiError.badRequest("Only image and PDF attachments are allowed");
        }
        const payload = file.dataBase64.includes(",")
          ? file.dataBase64.split(",")[1]
          : file.dataBase64;
        const buffer = Buffer.from(payload, "base64");
        if (!buffer.length) throw ApiError.badRequest("Empty attachment file");
        if (buffer.length > MAX_FILE_BYTES) {
          throw ApiError.badRequest("Each attachment must be under 10 MB");
        }

        const safeExt = path.extname(file.fileName).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12);
        const storedName = `${crypto.randomUUID()}${safeExt}`;
        await fs.writeFile(path.join(UPLOAD_DIR, storedName), buffer);

        savedAttachments.push({
          fileName: storedName,
          originalName: path.basename(file.fileName).slice(0, 160),
          mimeType: mime,
          size: buffer.length,
        });
      }
    }

    action.reviewText = reviewText;
    action.attachments = savedAttachments;
    action.status = "completed";
    action.completedAt = new Date();
    await action.save();

    const populated = await AgentAction.findById(action._id)
      .populate("assignedBy", "userName email profileImage")
      .populate("assignedTo", "userName email profileImage")
      .lean();

    return toDto(populated);
  },

  /** Download/preview an attachment for an action visible to the actor */
  async getAttachment(actor, agentId, actionId, fileName) {
    await ensureAccessibleAgent(actor, agentId);
    if (!isId(actionId)) throw ApiError.notFound("Action not found");

    const action = await AgentAction.findOne({ _id: actionId, agentId }).lean();
    if (!action) throw ApiError.notFound("Action not found");

    const allowed =
      isSuperadmin(actor) ||
      action.assignedBy.toString() === actor.id ||
      action.assignedTo.toString() === actor.id;
    if (!allowed) throw ApiError.forbidden("Access denied");

    const attachment = (action.attachments || []).find((a) => a.fileName === fileName);
    if (!attachment) throw ApiError.notFound("Attachment not found");

    const filePath = path.join(UPLOAD_DIR, path.basename(attachment.fileName));
    const buffer = await fs.readFile(filePath);
    return { attachment, buffer };
  },

  /** Delete an action (only creator of the action or superadmin) */
  async remove(actor, agentId, actionId) {
    await ensureAccessibleAgent(actor, agentId);
    if (!isId(actionId)) throw ApiError.notFound("Action not found");

    const action = await AgentAction.findOne({ _id: actionId, agentId });
    if (!action) throw ApiError.notFound("Action not found");

    if (action.assignedBy.toString() !== actor.id && !isSuperadmin(actor)) {
      throw ApiError.forbidden("Only the person who assigned this action can delete it");
    }

    for (const att of action.attachments || []) {
      await fs.unlink(path.join(UPLOAD_DIR, path.basename(att.fileName))).catch(() => {});
    }
    const title = action.title;
    await action.deleteOne();
    return title;
  },
};
