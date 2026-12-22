import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { RiskTier } from "../risk-tiers/riskTier.model.js";
import { DEFAULT_TIME_ZONE, nextRun } from "../../utils/schedule.js";
import { Agent } from "./agent.model.js";
import { AgentChat } from "./agentChat.model.js";
import { AgentRun } from "./agentRun.model.js";
import { AgentReview } from "./agentReview.model.js";
import { AgentTokenUsage } from "./agentTokenUsage.model.js";
import { approvalFlowService } from "../approval-flow/approvalFlow.service.js";
import { AuditLog } from "../audit-logs/auditLog.model.js";
import { User } from "../auth/auth.model.js";
import { KnowledgeConnection } from "../knowledge-source/knowledgeSource.model.js";
import { InternalDocument } from "../knowledge-source/internalDocument.model.js";
import { DocumentFolder } from "../knowledge-source/documentFolder.model.js";
import { CustomApiConnection } from "../knowledge-source/customApi.model.js";

const isId = (id) => mongoose.Types.ObjectId.isValid(id);
const isSuperadmin = (actor) => actor.typeofUser === "superadmin";

function maskKey(key) {
  if (!key || key.length < 8) return key ? "••••••••" : "";
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

// Which agents this person can see: superadmins see all, others see their own and ones shared with them
const visibleFilter = (actor) =>
  isSuperadmin(actor) ? {} : { $or: [{ userId: actor.id }, { allowedUserIds: actor.id }] };

const canManage = (actor, agent) => isSuperadmin(actor) || agent.userId.toString() === actor.id;

export async function trackAgentTokens({ agentId, userId, provider = "", model = "", promptTokens = 0, completionTokens = 0, totalTokens = 0 }) {
  if (!agentId || (!promptTokens && !completionTokens && !totalTokens)) return;
  const used = {
    promptTokens: Number(promptTokens) || 0,
    completionTokens: Number(completionTokens) || 0,
    totalTokens: Number(totalTokens) || 0,
  };
  await Promise.all([
    Agent.findByIdAndUpdate(agentId, {
      $inc: {
        "tokenUsage.promptTokens": used.promptTokens,
        "tokenUsage.completionTokens": used.completionTokens,
        "tokenUsage.totalTokens": used.totalTokens,
      },
      $set: {
        "tokenUsage.lastProvider": provider || "",
        "tokenUsage.lastModel": model || "",
      },
    }),
    userId && AgentTokenUsage.updateOne({ agentId, userId }, { $inc: used }, { upsert: true }),
  ]);
}

// The audit log keeps the user, tokens and time of every AI reply, with the agent's name as target
const AI_ACTIONS = ["Agent Chat AI", "Agent Run Executed"];
const auditTargets = (name) => [name, `${name} (success)`, `${name} (error)`];

// When each agent was last used, as a Map of agent id -> date.
// With "before", only activity older than that date counts.
async function lastUsedTimes(agents, before = new Date()) {
  const ids = agents.map((a) => a._id);
  const [chats, runs, logs] = await Promise.all([
    AgentChat.aggregate([
      { $match: { agentId: { $in: ids } } },
      { $project: { agentId: 1, "messages.role": 1, "messages.createdAt": 1 } },
      { $unwind: "$messages" },
      { $match: { "messages.role": "agent", "messages.createdAt": { $lt: before } } },
      { $group: { _id: "$agentId", at: { $max: "$messages.createdAt" } } },
    ]),
    AgentRun.aggregate([
      { $match: { agentId: { $in: ids }, createdAt: { $lt: before } } },
      { $group: { _id: "$agentId", at: { $max: "$createdAt" } } },
    ]),
    AuditLog.aggregate([
      { $match: { action: { $in: AI_ACTIONS }, target: { $in: agents.flatMap((a) => auditTargets(a.name)) }, createdAt: { $lt: before } } },
      { $group: { _id: "$target", at: { $max: "$createdAt" } } },
    ]),
  ]);
  const byId = new Map([...chats, ...runs].map((r) => [r._id.toString(), 0]));
  for (const { _id, at } of [...chats, ...runs]) byId.set(_id.toString(), Math.max(byId.get(_id.toString()), at));
  const byTarget = new Map(logs.map((l) => [l._id, l.at]));
  const times = new Map();
  for (const a of agents) {
    // Two agents with the same name cannot be told apart in the audit log
    const ownName = agents.filter((b) => b.name === a.name).length === 1;
    const logTimes = ownName ? auditTargets(a.name).map((t) => byTarget.get(t) || 0) : [];
    const latest = Math.max(byId.get(a._id.toString()) || 0, ...logTimes);
    if (latest) times.set(a._id.toString(), new Date(latest));
  }
  return times;
}

// Adds the usage from before it was saved per user. The audit log is read newest first and only
// up to the agent's own total, so the users never add up to more than the agent.
async function addEarlierUsage(agent, rows) {
  let left = (agent.tokenUsage?.totalTokens || 0) - [...rows.values()].reduce((s, r) => s + r.totalTokens, 0);
  if (left <= 0 || (await Agent.countDocuments({ name: agent.name })) > 1) return;
  const logs = await AuditLog.find({
    action: { $in: AI_ACTIONS },
    target: { $in: auditTargets(agent.name) },
    "aiUsage.totalTokens": { $gt: 0 },
    createdAt: { $gte: agent.createdAt },
  })
    .sort({ createdAt: -1 })
    .select("actorId userName aiUsage createdAt")
    .lean();
  for (const log of logs) {
    const key = log.actorId?.toString() || log.userName;
    const row = rows.get(key);
    if (row?.trackedSince && log.createdAt >= row.trackedSince) continue; // Already in the row
    if (log.aiUsage.totalTokens > left) break;
    left -= log.aiUsage.totalTokens;
    const next = row || { userName: log.userName, promptTokens: 0, completionTokens: 0, totalTokens: 0, lastUsedAt: log.createdAt };
    next.promptTokens += log.aiUsage.promptTokens;
    next.completionTokens += log.aiUsage.completionTokens;
    next.totalTokens += log.aiUsage.totalTokens;
    next.firstUsedAt = log.createdAt;
    rows.set(key, next);
  }
}

// Keep only sources that really belong to this user (and connectors that are connected)
async function cleanSources(userId, { connectors = [], folderIds = [], documentIds = [], customApiIds = [] }) {
  const [conns, folders, docs, apis] = await Promise.all([
    KnowledgeConnection.find({ userId, provider: { $in: connectors } }).select("provider").lean(),
    DocumentFolder.find({ userId, _id: { $in: folderIds } }).select("_id").lean(),
    InternalDocument.find({ userId, _id: { $in: documentIds } }).select("_id").lean(),
    CustomApiConnection.find({ userId, _id: { $in: customApiIds } }).select("_id").lean(),
  ]);
  return {
    connectors: conns.map((c) => c.provider),
    folderIds: folders.map((f) => f._id),
    documentIds: docs.map((d) => d._id),
    customApiIds: apis.map((a) => a._id),
  };
}

// Without the keys of custom capabilities that were deleted
const tickedCapabilities = (capabilities = [], custom = []) =>
  capabilities.filter((id) => !id.startsWith("custom_") || custom.some((c) => c.key === id));

// "On demand" agents never run by themselves, whatever the schedule says
const withNextRun = (schedule, executionMode) =>
  schedule && { ...schedule, nextRunAt: executionMode === "on_demand" ? null : nextRun(schedule) };

// Keep only real, active, non-superadmin users (superadmins always have access anyway)
async function cleanAllowedUsers(ids = []) {
  if (!ids.length) return [];
  const users = await User.find({ _id: { $in: ids }, isActive: true, typeofUser: { $ne: "superadmin" } }).select("_id").lean();
  return users.map((u) => u._id);
}

// The picked risk tier must exist and be active. An agent may keep a tier that was made inactive later.
async function checkRiskTier(id, current = null) {
  if (current && current.toString() === id) return;
  const tier = isId(id) ? await RiskTier.findById(id).select("isActive").lean() : null;
  if (!tier) throw ApiError.badRequest("The selected risk tier does not exist. Select another one.");
  if (!tier.isActive) throw ApiError.badRequest("The selected risk tier is inactive. Select another one.");
}

// A rejected agent stays visible for this long, then it is deleted
export const REJECTED_KEEP_MS = 24 * 60 * 60 * 1000;

// Index of the step that is waiting, or -1 when nothing is
export const waitingStep = (agent) =>
  agent.approval?.status === "pending" ? agent.approval.steps.findIndex((s) => !s.approvedAt) : -1;

// Until it is approved an agent can only be viewed: no opening, editing or deleting
function ensureApproved(agent) {
  const status = agent.approval?.status || "approved";
  if (status === "pending") throw ApiError.forbidden("This agent is waiting for approval");
  if (status === "rejected") throw ApiError.forbidden("This agent was rejected");
}

// The approver of the waiting step decides. Superadmins can decide at every step.
export const isTurnOf = (actor, approverId) => isSuperadmin(actor) || approverId.toString() === actor.id;

// The stage's approver can ask as many questions as needed, one at a time: the next one after the creator has answered.
// Returns which of the two this person can send now, or null.
export function reviewTurn(actor, agent) {
  const index = waitingStep(agent);
  if (index === -1) return null;
  const state = agent.approval.review?.state || "none";
  // Whoever can move this stage (its approver, or a superadmin) can also ask about it
  const isOwner = agent.userId.toString() === actor.id;
  if (state !== "asked" && isTurnOf(actor, agent.approval.steps[index].approverId)) return "question";
  return state === "asked" && isOwner ? "answer" : null;
}

function approvalDto(agent, users, actor) {
  const { steps = [], status = "approved", rejectedBy, deleteAt, review } = agent.approval || {};
  const nameOf = (id) => users.get(id.toString())?.userName || "Deleted user";
  const waiting = waitingStep(agent);
  return {
    status,
    // The stage that is waiting or was rejected, 1 for the first approver. 0 when approved.
    stage: status === "approved" ? 0 : steps.findIndex((s) => !s.approvedAt) + 1,
    steps: steps.map((s) => ({ name: nameOf(s.approverId), stage: s.stageName || "", approvedAt: s.approvedAt || null, reason: s.reason || "" })),
    rejectedBy: rejectedBy ? nameOf(rejectedBy) : "",
    deleteAt: deleteAt || null,
    review: { state: review?.state || "none", count: review?.count || 0, canSend: reviewTurn(actor, agent) },
    isMyTurn: waiting !== -1 && isTurnOf(actor, steps[waiting].approverId),
  };
}

// Shape sent to the frontend, with names for the picked documents, APIs and users
function toDto(agent, maps, actor) {
  return {
    id: agent._id.toString(),
    ownerId: agent.userId.toString(),
    ownerName: maps.users.get(agent.userId.toString())?.userName || "",
    name: agent.name,
    platform: agent.platform || "agriculture",
    description: agent.description,
    instructions: agent.instructions,
    purpose: agent.purpose || "",
    control: agent.control || "",
    isActive: agent.isActive,
    connectors: agent.connectors,
    driveFileIds: agent.driveFileIds || [],
    folders: (agent.folderIds || []).map((id) => maps.folders.get(id.toString())).filter(Boolean),
    documents: agent.documentIds.map((id) => maps.docs.get(id.toString())).filter(Boolean),
    customApis: agent.customApiIds.map((id) => maps.apis.get(id.toString())).filter(Boolean),
    allowedUsers: (agent.allowedUserIds || []).map((id) => maps.users.get(id.toString())).filter(Boolean),
    capabilities: agent.capabilities || [],
    customCapabilities: (agent.customCapabilities || []).map(({ key, name, rule, description }) => ({ key, name, rule, description })),
    executionMode: agent.executionMode || "hybrid",
    requireHumanApproval: agent.requireHumanApproval ?? true,
    riskTier: (agent.riskTierId && maps.tiers.get(agent.riskTierId.toString())) || null,
    schedule: {
      every: agent.schedule?.every || "off",
      time: agent.schedule?.time || "09:00",
      weekday: agent.schedule?.weekday ?? 1,
      timeZone: agent.schedule?.timeZone || DEFAULT_TIME_ZONE,
      nextRunAt: agent.schedule?.nextRunAt || null,
      lastRunAt: agent.schedule?.lastRunAt || null,
    },
    automationRules: (agent.automationRules || []).map((r) => ({
      id: r._id.toString(),
      name: r.name,
      condition: r.condition,
      action: r.action,
      assignedTo: r.assignedTo ? maps.users.get(r.assignedTo.toString()) || null : null,
      enabled: r.enabled !== false,
    })),
    canManage: canManage(actor, agent),
    approval: approvalDto(agent, maps.users, actor),
    aiConfig: {
      provider: agent.aiConfig?.provider || "",
      model: agent.aiConfig?.model || "",
      hasApiKey: Boolean(agent.aiConfig?.apiKey),
      maskedApiKey: maskKey(agent.aiConfig?.apiKey || ""),
    },
    tokenUsage: {
      promptTokens: agent.tokenUsage?.promptTokens || 0,
      completionTokens: agent.tokenUsage?.completionTokens || 0,
      totalTokens: agent.tokenUsage?.totalTokens || 0,
      lastProvider: agent.tokenUsage?.lastProvider || "",
      lastModel: agent.tokenUsage?.lastModel || "",
    },
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
  };
}

async function withNames(actor, agents) {
  const folderIds = agents.flatMap((a) => a.folderIds || []);
  const docIds = agents.flatMap((a) => a.documentIds);
  const apiIds = agents.flatMap((a) => a.customApiIds);
  const userIds = agents.flatMap((a) => [
    a.userId,
    ...(a.allowedUserIds || []),
    ...(a.automationRules || []).map((r) => r.assignedTo).filter(Boolean),
    ...(a.approval?.steps || []).map((s) => s.approverId),
    ...(a.approval?.rejectedBy ? [a.approval.rejectedBy] : []),
  ]);
  // Sources were checked against the creator when the agent was saved, so look them up by id only
  const tierIds = agents.map((a) => a.riskTierId).filter(Boolean);
  const [folders, docs, apis, users, tiers] = await Promise.all([
    DocumentFolder.find({ _id: { $in: folderIds } }).select("name").lean(),
    InternalDocument.find({ _id: { $in: docIds } }).select("title").lean(),
    CustomApiConnection.find({ _id: { $in: apiIds } }).select("name").lean(),
    User.find({ _id: { $in: userIds } }).select("userName email").lean(),
    RiskTier.find({ _id: { $in: tierIds } }).select("level risk isActive").lean(),
  ]);
  const maps = {
    folders: new Map(folders.map((f) => [f._id.toString(), { id: f._id.toString(), name: f.name }])),
    docs: new Map(docs.map((d) => [d._id.toString(), { id: d._id.toString(), title: d.title }])),
    apis: new Map(apis.map((a) => [a._id.toString(), { id: a._id.toString(), name: a.name }])),
    users: new Map(users.map((u) => [u._id.toString(), { id: u._id.toString(), userName: u.userName, email: u.email }])),
    tiers: new Map(tiers.map((t) => [t._id.toString(), { id: t._id.toString(), level: t.level, risk: t.risk, isActive: t.isActive }])),
  };
  return agents.map((a) => toDto(a, maps, actor));
}

// alsoFor: more conditions that let this person see the agent
async function findVisible(actor, id, alsoFor = []) {
  if (!isId(id)) throw ApiError.notFound("Agent not found");
  const visible = visibleFilter(actor);
  const filter = visible.$or ? { $or: [...visible.$or, ...alsoFor] } : visible;
  const agent = await Agent.findOne({ _id: id, ...filter });
  if (!agent) throw ApiError.notFound("Agent not found");
  return agent;
}

const ALREADY_DECIDED = "This stage is already decided. Refresh the page.";

// Checks that this stage is waiting and that it is this person's turn
async function findTurn(actor, id, stage) {
  const agent = isId(id) ? await Agent.findById(id).lean() : null;
  if (!agent) throw ApiError.notFound("Agent not found");
  const index = waitingStep(agent);
  if (index + 1 !== stage) throw ApiError.conflict(ALREADY_DECIDED);
  if (!isTurnOf(actor, agent.approval.steps[index].approverId)) throw ApiError.forbidden("Only the approver of this stage can decide");
  return { index, isLast: index === agent.approval.steps.length - 1 };
}

// Saves only when the stage is still open, so two clicks at the same time cannot both count
async function saveDecision(actor, id, index, changes) {
  const updated = await Agent.findOneAndUpdate(
    { _id: id, "approval.status": "pending", [`approval.steps.${index}.approvedAt`]: null },
    { $set: changes },
    { returnDocument: "after" }
  ).lean();
  if (!updated) throw ApiError.conflict(ALREADY_DECIDED);
  const [dto] = await withNames(actor, [updated]);
  return dto;
}

export const agentService = {
  // Users that can be given access to an agent (superadmins are always included, so not listed)
  async listShareableUsers() {
    const users = await User.find({ isActive: true, typeofUser: { $ne: "superadmin" } })
      .sort({ userName: 1 })
      .select("userName email profileImage")
      .lean();
    return users.map((u) => ({ id: u._id.toString(), userName: u.userName, email: u.email, profileImage: u.profileImage || "" }));
  },

  // Id and name of every agent this person can see
  async listNames(actor) {
    const agents = await Agent.find(visibleFilter(actor)).sort({ name: 1 }).select("name").lean();
    return agents.map((a) => ({ id: a._id.toString(), name: a.name }));
  },

  // Every chat, run, rule and task of an agent goes through this check
  async canAccess(actor, agentId) {
    if (!isId(agentId)) return false;
    const agent = await Agent.findOne({ _id: agentId, ...visibleFilter(actor) }).select("approval").lean();
    if (agent) ensureApproved(agent);
    return Boolean(agent);
  },

  // Agents that went through the approvers flow: all of them for superadmins,
  // for others the ones they created or have to approve
  async listForApproval(actor) {
    const mine = { $or: [{ userId: actor.id }, { "approval.steps.approverId": actor.id }] };
    const agents = await Agent.find({ "approval.steps.0": { $exists: true }, ...(isSuperadmin(actor) ? {} : mine) })
      .sort({ createdAt: -1 })
      .lean();
    return withNames(actor, agents);
  },

  // Approves the waiting step. The agent moves to the next approver, or is approved after the last one.
  async approve(actor, id, stage, reason) {
    const { index, isLast } = await findTurn(actor, id, stage);
    await approvalFlowService.ensureCan(actor, isLast ? "approve" : "move");
    const step = `approval.steps.${index}`;
    return saveDecision(actor, id, index, {
      [`${step}.approvedAt`]: new Date(),
      [`${step}.approvedBy`]: actor.id,
      [`${step}.reason`]: reason,
      "approval.review.state": "none",
      ...(isLast && { "approval.status": "approved" }),
    });
  },

  // Ends the flow. MongoDB deletes the agent when deleteAt is reached.
  async reject(actor, id, stage, reason) {
    const { index } = await findTurn(actor, id, stage);
    const deleteAt = new Date(Date.now() + REJECTED_KEEP_MS);
    const agent = await saveDecision(actor, id, index, {
      "approval.status": "rejected",
      "approval.rejectedBy": actor.id,
      [`approval.steps.${index}.reason`]: reason,
      "approval.deleteAt": deleteAt,
    });
    await AgentReview.updateMany({ agentId: id }, { $set: { deleteAt } });
    return agent;
  },

  async list(actor) {
    const agents = await Agent.find(visibleFilter(actor)).sort({ createdAt: -1 }).lean();
    const [items, times] = await Promise.all([withNames(actor, agents), lastUsedTimes(agents)]);
    return items.map((a) => ({ ...a, tokenUsage: { ...a.tokenUsage, lastUsedAt: times.get(a.id) || null } }));
  },

  // Approvers can read the agents they decide on, even when those are not shared with them
  async get(actor, id) {
    const agent = await findVisible(actor, id, [{ "approval.steps.approverId": actor.id }]);
    const [dto] = await withNames(actor, [agent.toObject()]);
    return dto;
  },

  // Who used how many tokens on this agent. People who cannot manage it see only their own usage.
  async tokenUsage(actor, id) {
    const agent = await findVisible(actor, id);
    const tracked = await AgentTokenUsage.find({ agentId: agent._id }).lean();
    const rows = new Map(
      tracked.map((r) => [
        r.userId.toString(),
        {
          promptTokens: r.promptTokens,
          completionTokens: r.completionTokens,
          totalTokens: r.totalTokens,
          lastUsedAt: r.updatedAt,
          trackedSince: r.createdAt,
          firstUsedAt: r.createdAt,
        },
      ])
    );
    await addEarlierUsage(agent, rows);

    const people = await User.find({ _id: { $in: [...rows.keys()].filter(isId) } }).select("userName email").lean();
    const names = new Map(people.map((u) => [u._id.toString(), u]));
    const manages = canManage(actor, agent);
    const users = [...rows]
      .filter(([id]) => manages || id === actor.id)
      .map(([id, r]) => ({
        id,
        userName: names.get(id)?.userName || r.userName || "Deleted user",
        email: names.get(id)?.email || "",
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
        totalTokens: r.totalTokens,
        lastUsedAt: r.lastUsedAt,
      }))
      .sort((a, b) => b.totalTokens - a.totalTokens);

    // Time of the usage that cannot be linked to anyone
    let earlierUsedAt = null;
    if (manages) {
      const firstKnown = rows.size ? new Date(Math.min(...[...rows.values()].map((r) => r.firstUsedAt))) : undefined;
      earlierUsedAt = (await lastUsedTimes([agent], firstKnown)).get(agent._id.toString()) || null;
    }
    return { users, earlierUsedAt };
  },

  async create(actor, body) {
    await checkRiskTier(body.riskTierId);
    const [sources, allowedUserIds, approval] = await Promise.all([
      cleanSources(actor.id, body),
      cleanAllowedUsers(body.allowedUserIds),
      approvalFlowService.forNewAgent(),
    ]);
    const created = await Agent.create({
      userId: actor.id,
      name: body.name,
      platform: body.platform || "agriculture",
      description: body.description || "",
      instructions: body.instructions,
      purpose: body.purpose || "",
      control: body.control || "",
      capabilities: tickedCapabilities(body.capabilities, body.customCapabilities),
      customCapabilities: body.customCapabilities || [],
      executionMode: body.executionMode || "hybrid",
      requireHumanApproval: body.requireHumanApproval ?? true,
      riskTierId: body.riskTierId,
      schedule: withNextRun(body.schedule, body.executionMode),
      driveFileIds: Array.isArray(body.driveFileIds) ? body.driveFileIds : [],
      aiConfig: body.aiConfig?.provider
        ? {
          provider: body.aiConfig.provider,
          apiKey: body.aiConfig.apiKey || "",
          model: body.aiConfig.model || "",
        }
        : { provider: "", apiKey: "", model: "" },
      isActive: body.isActive ?? true,
      allowedUserIds,
      approval,
      ...sources,
    });
    return this.get(actor, created._id.toString());
  },

  async update(actor, id, body) {
    const agent = await findVisible(actor, id);
    if (!canManage(actor, agent)) throw ApiError.forbidden("Only the creator or a superadmin can change this agent");
    ensureApproved(agent);

    for (const key of [
      "name",
      "platform",
      "description",
      "instructions",
      "purpose",
      "control",
      "driveFileIds",
      "capabilities",
      "customCapabilities",
      "executionMode",
      "requireHumanApproval",
      "isActive",
    ]) {
      if (body[key] !== undefined) agent[key] = body[key];
    }
    if (body.riskTierId !== undefined) {
      await checkRiskTier(body.riskTierId, agent.riskTierId);
      agent.riskTierId = body.riskTierId;
    }
    if (body.capabilities || body.customCapabilities) agent.capabilities = tickedCapabilities(agent.capabilities, agent.customCapabilities);
    if (body.schedule || body.executionMode) {
      agent.schedule = { ...agent.toObject().schedule, ...withNextRun(body.schedule || agent.toObject().schedule, agent.executionMode) };
    }
    if (body.aiConfig !== undefined) {
      const nextProvider = body.aiConfig?.provider || "";
      if (!nextProvider) {
        agent.aiConfig = { provider: "", apiKey: "", model: "" };
      } else {
        const incomingKey = (body.aiConfig.apiKey || "").trim();
        const existingKey = agent.aiConfig?.provider === nextProvider ? agent.aiConfig?.apiKey || "" : "";
        agent.aiConfig = {
          provider: nextProvider,
          apiKey: incomingKey || existingKey,
          model: (body.aiConfig.model || "").trim(),
        };
      }
    }
    if (body.connectors || body.folderIds || body.documentIds || body.customApiIds) {
      // Sources always belong to the agent's creator
      const sources = await cleanSources(agent.userId, {
        connectors: body.connectors ?? agent.connectors,
        folderIds: body.folderIds ?? agent.folderIds,
        documentIds: body.documentIds ?? agent.documentIds,
        customApiIds: body.customApiIds ?? agent.customApiIds,
      });
      Object.assign(agent, sources);
    }
    if (body.allowedUserIds) agent.allowedUserIds = await cleanAllowedUsers(body.allowedUserIds);
    await agent.save();
    return this.get(actor, id);
  },

  async remove(actor, id) {
    const agent = await findVisible(actor, id);
    if (!canManage(actor, agent)) throw ApiError.forbidden("Only the creator or a superadmin can delete this agent");
    ensureApproved(agent);
    await Agent.deleteOne({ _id: agent._id });
    await AgentChat.deleteMany({ agentId: agent._id });
    await AgentTokenUsage.deleteMany({ agentId: agent._id });
    await AgentReview.deleteMany({ agentId: agent._id });
    return agent.name;
  },
};
