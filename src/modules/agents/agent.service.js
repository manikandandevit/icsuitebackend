import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { Agent } from "./agent.model.js";
import { AgentChat } from "./agentChat.model.js";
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

export async function trackAgentTokens({ agentId, provider = "", model = "", promptTokens = 0, completionTokens = 0, totalTokens = 0 }) {
  if (!agentId || (!promptTokens && !completionTokens && !totalTokens)) return;
  await Agent.findByIdAndUpdate(agentId, {
    $inc: {
      "tokenUsage.promptTokens": Number(promptTokens) || 0,
      "tokenUsage.completionTokens": Number(completionTokens) || 0,
      "tokenUsage.totalTokens": Number(totalTokens) || 0,
    },
    $set: {
      "tokenUsage.lastProvider": provider || "",
      "tokenUsage.lastModel": model || "",
    },
  });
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

// Keep only real, active, non-superadmin users (superadmins always have access anyway)
async function cleanAllowedUsers(ids = []) {
  if (!ids.length) return [];
  const users = await User.find({ _id: { $in: ids }, isActive: true, typeofUser: { $ne: "superadmin" } }).select("_id").lean();
  return users.map((u) => u._id);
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
    executionMode: agent.executionMode || "hybrid",
    requireHumanApproval: agent.requireHumanApproval ?? true,
    automationRules: (agent.automationRules || []).map((r) => ({
      id: r._id.toString(),
      name: r.name,
      condition: r.condition,
      action: r.action,
      assignedTo: r.assignedTo ? maps.users.get(r.assignedTo.toString()) || null : null,
      enabled: r.enabled !== false,
    })),
    canManage: canManage(actor, agent),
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
  ]);
  // Sources were checked against the creator when the agent was saved, so look them up by id only
  const [folders, docs, apis, users] = await Promise.all([
    DocumentFolder.find({ _id: { $in: folderIds } }).select("name").lean(),
    InternalDocument.find({ _id: { $in: docIds } }).select("title").lean(),
    CustomApiConnection.find({ _id: { $in: apiIds } }).select("name").lean(),
    User.find({ _id: { $in: userIds } }).select("userName email").lean(),
  ]);
  const maps = {
    folders: new Map(folders.map((f) => [f._id.toString(), { id: f._id.toString(), name: f.name }])),
    docs: new Map(docs.map((d) => [d._id.toString(), { id: d._id.toString(), title: d.title }])),
    apis: new Map(apis.map((a) => [a._id.toString(), { id: a._id.toString(), name: a.name }])),
    users: new Map(users.map((u) => [u._id.toString(), { id: u._id.toString(), userName: u.userName, email: u.email }])),
  };
  return agents.map((a) => toDto(a, maps, actor));
}

async function findVisible(actor, id) {
  if (!isId(id)) throw ApiError.notFound("Agent not found");
  const agent = await Agent.findOne({ _id: id, ...visibleFilter(actor) });
  if (!agent) throw ApiError.notFound("Agent not found");
  return agent;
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

  async canAccess(actor, agentId) {
    if (!isId(agentId)) return false;
    return Boolean(await Agent.exists({ _id: agentId, ...visibleFilter(actor) }));
  },

  async list(actor) {
    const agents = await Agent.find(visibleFilter(actor)).sort({ createdAt: -1 }).lean();
    return withNames(actor, agents);
  },

  async get(actor, id) {
    const agent = await findVisible(actor, id);
    const [dto] = await withNames(actor, [agent.toObject()]);
    return dto;
  },

  async create(actor, body) {
    const [sources, allowedUserIds] = await Promise.all([
      cleanSources(actor.id, body),
      cleanAllowedUsers(body.allowedUserIds),
    ]);
    const created = await Agent.create({
      userId: actor.id,
      name: body.name,
      platform: body.platform || "agriculture",
      description: body.description || "",
      instructions: body.instructions,
      purpose: body.purpose || "",
      control: body.control || "",
      capabilities: body.capabilities || [],
      executionMode: body.executionMode || "hybrid",
      requireHumanApproval: body.requireHumanApproval ?? true,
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
      ...sources,
    });
    return this.get(actor, created._id.toString());
  },

  async update(actor, id, body) {
    const agent = await findVisible(actor, id);
    if (!canManage(actor, agent)) throw ApiError.forbidden("Only the creator or a superadmin can change this agent");

    for (const key of [
      "name",
      "platform",
      "description",
      "instructions",
      "purpose",
      "control",
      "driveFileIds",
      "capabilities",
      "executionMode",
      "requireHumanApproval",
      "isActive",
    ]) {
      if (body[key] !== undefined) agent[key] = body[key];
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
    await Agent.deleteOne({ _id: agent._id });
    await AgentChat.deleteMany({ agentId: agent._id });
    return agent.name;
  },
};
