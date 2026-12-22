import mongoose from "mongoose";
import { z } from "zod";
import { ApiError } from "../../utils/ApiError.js";
import { User } from "../auth/auth.model.js";
import { Agent } from "./agent.model.js";
import { AgentReview } from "./agentReview.model.js";
import { REJECTED_KEEP_MS, reviewTurn, waitingStep } from "./agent.service.js";

const MAX_FILES = 3;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
// Only file types that cannot run as a web page
const MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

export const sendReviewSchema = z.object({
  text: z.string().trim().min(1, "Please write a message").max(2000, "At most 2000 characters"),
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        mimeType: z.enum(MIME_TYPES, { error: "Only PDF, image, Word, Excel, CSV and text files" }),
        // Base64 without the "data:" prefix
        data: z.string().min(1).max(Math.ceil(MAX_FILE_BYTES / 3) * 4, "Each file can be up to 3 MB"),
      })
    )
    .max(MAX_FILES, `At most ${MAX_FILES} files`)
    .default([]),
});

const isOwner = (actor, agent) => agent.userId.toString() === actor.id;

// The creator, the approvers of the flow and superadmins can read the messages
async function findAgent(actor, id) {
  const agent = mongoose.Types.ObjectId.isValid(id) ? await Agent.findById(id).lean() : null;
  const inFlow = agent?.approval?.steps?.some((s) => s.approverId.toString() === actor.id);
  if (!agent || !(isOwner(actor, agent) || inFlow || actor.typeofUser === "superadmin")) {
    throw ApiError.notFound("Agent not found");
  }
  return agent;
}

export const agentReviewService = {
  async list(actor, agentId) {
    const agent = await findAgent(actor, agentId);
    const rows = await AgentReview.find({ agentId: agent._id })
      .select("-attachments.data")
      .sort({ createdAt: 1 })
      .populate("userId", "userName")
      .lean();
    // Each stage with who decided it and why, so the next approvers can read it
    const { steps = [], status, rejectedBy, deleteAt } = agent.approval || {};
    const stopped = status === "rejected" ? steps.findIndex((s) => !s.approvedAt) : -1;
    const deciderOf = (s, i) => (i === stopped ? rejectedBy : s.approvedBy || s.approverId);
    const ids = steps.flatMap((s, i) => [s.approverId, deciderOf(s, i)]).filter(Boolean);
    const users = new Map((await User.find({ _id: { $in: ids } }).select("userName").lean()).map((u) => [u._id.toString(), u.userName]));
    const nameOf = (id) => (id && users.get(id.toString())) || "Deleted user";
    return {
      canSend: reviewTurn(actor, agent),
      stages: steps.map((s, i) => {
        const decision = i === stopped ? "rejected" : s.approvedAt ? "approved" : null;
        return {
          stage: i + 1,
          stageName: s.stageName || "",
          approver: nameOf(s.approverId),
          decision,
          decidedBy: decision ? nameOf(deciderOf(s, i)) : "",
          decidedAt: decision === "rejected" ? new Date(deleteAt - REJECTED_KEEP_MS) : s.approvedAt || null,
          reason: s.reason || "",
        };
      }),
      messages: rows.map((r) => ({
        id: r._id.toString(),
        type: r.type,
        stage: r.stage,
        userName: r.userId?.userName || "Deleted user",
        text: r.text,
        attachments: r.attachments.map((a) => ({ id: a._id.toString(), name: a.name, mimeType: a.mimeType, size: a.size })),
        createdAt: r.createdAt,
      })),
    };
  },

  /** Every approver's review of every agent the actor may see, as rows for the Actions page */
  async listAsActions(actor) {
    const mine = { $or: [{ userId: actor.id }, { "approval.steps.approverId": actor.id }] };
    const user = "userName email profileImage";
    const agents = await Agent.find({ "approval.steps.0": { $exists: true }, ...(actor.typeofUser === "superadmin" ? {} : mine) })
      .select("name userId approval createdAt")
      .populate("userId", user)
      .populate("approval.steps.approverId", user)
      .populate("approval.steps.approvedBy", user)
      .populate("approval.rejectedBy", user)
      .lean();
    const messages = await AgentReview.find({ agentId: { $in: agents.map((a) => a._id) } })
      .select("-attachments.data")
      .sort({ createdAt: 1 })
      .lean();

    return agents.flatMap((agent) => {
      const { steps, status, rejectedBy, deleteAt } = agent.approval;
      const stopped = status === "rejected" ? steps.findIndex((s) => !s.approvedAt) : -1;
      // Nobody after a rejection gets a turn any more
      return (stopped < 0 ? steps : steps.slice(0, stopped + 1)).map((step, i) => {
        const rejected = i === stopped;
        const message = (type) => {
          const m = messages.find((r) => r.type === type && r.stage === i + 1 && r.agentId.equals(agent._id));
          return m
            ? { id: m._id.toString(), text: m.text, attachments: m.attachments.map((f) => ({ id: f._id.toString(), name: f.name, mimeType: f.mimeType, size: f.size })) }
            : null;
        };
        return {
          agent,
          stage: i + 1,
          stages: steps.length,
          approver: step.approverId,
          decision: rejected ? "rejected" : step.approvedAt ? "approved" : null,
          decidedBy: rejected ? rejectedBy : step.approvedBy,
          decidedAt: rejected ? new Date(deleteAt - REJECTED_KEEP_MS) : step.approvedAt,
          // An approver's turn starts when the one before has approved
          startedAt: steps[i - 1]?.approvedAt || agent.createdAt,
          isWaiting: status === "pending" && !step.approvedAt && steps.slice(0, i).every((s) => s.approvedAt),
          question: message("question"),
          answer: message("answer"),
        };
      });
    });
  },

  async send(actor, agentId, { text, attachments }) {
    const agent = await findAgent(actor, agentId);
    const type = reviewTurn(actor, agent);
    if (!type) throw ApiError.forbidden("You cannot send a message for this agent now");
    const review = new AgentReview({
      agentId: agent._id,
      userId: actor.id,
      type,
      stage: waitingStep(agent) + 1,
      text,
      attachments: attachments.map((a) => {
        const data = Buffer.from(a.data, "base64");
        if (!data.length) throw ApiError.badRequest(`"${a.name}" is empty`);
        return { name: a.name, mimeType: a.mimeType, size: data.length, data };
      }),
    });
    // Take the turn first, so two clicks at the same time cannot send two messages
    const { matchedCount } = await Agent.updateOne(
      { _id: agent._id, "approval.status": "pending", "approval.review.state": type === "answer" ? "asked" : { $ne: "asked" } },
      { $set: { "approval.review.state": type === "question" ? "asked" : "answered" }, $inc: { "approval.review.count": 1 } }
    );
    if (!matchedCount) throw ApiError.conflict("This was already sent. Refresh the page.");
    await review.save();
    return { type, agentName: agent.name };
  },

  async getAttachment(actor, agentId, reviewId, attachmentId) {
    const agent = await findAgent(actor, agentId);
    const review = mongoose.Types.ObjectId.isValid(reviewId)
      ? await AgentReview.findOne({ _id: reviewId, agentId: agent._id })
      : null;
    const file = review?.attachments.find((a) => a._id.toString() === attachmentId);
    if (!file) throw ApiError.notFound("File not found");
    return file;
  },
};
