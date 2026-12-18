import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { askGroqWithTools } from "../../utils/groq.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { Agent } from "./agent.model.js";
import { AgentAction } from "./agentAction.model.js";
import { AgentChat } from "./agentChat.model.js";
import { AgentRun } from "./agentRun.model.js";
import { agentService, trackAgentTokens } from "./agent.service.js";
import { agentActionService } from "./agentAction.service.js";
import { agentKnowledge } from "./agentKnowledge.service.js";
import { executeAgentTool, getAgentToolDefinitions, buildCapabilityDirectives } from "./agentTools.service.js";

const isId = (id) => mongoose.Types.ObjectId.isValid(id);
const isSuperadmin = (actor) => actor?.typeofUser === "superadmin";

function cleanRunText(raw = "") {
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:b|strong|i|em|u|p|div|span)>/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`{1,3}([^`]+)`{1,3}/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function toRunDto(run) {
  if (!run) return null;
  const user = run.triggeredBy && typeof run.triggeredBy === "object" ? run.triggeredBy : null;
  return {
    id: run._id.toString(),
    agentId: run.agentId.toString(),
    triggeredBy: user
      ? { id: user._id?.toString?.() || "", userName: user.userName || "", email: user.email || "" }
      : null,
    mode: run.mode || "manual",
    status: run.status,
    summary: run.summary || "",
    steps: run.steps || [],
    error: run.error || "",
    durationMs: run.durationMs || 0,
    createdAt: run.createdAt,
  };
}

async function ensureAccessible(actor, agentId) {
  if (!isId(agentId)) throw ApiError.notFound("Agent not found");
  const can = await agentService.canAccess(actor, agentId);
  if (!can) throw ApiError.notFound("Agent not found");
}

async function ensureManageable(actor, agentId) {
  await ensureAccessible(actor, agentId);
  const agent = await Agent.findById(agentId);
  if (!agent) throw ApiError.notFound("Agent not found");
  if (!isSuperadmin(actor) && agent.userId.toString() !== actor.id) {
    throw ApiError.forbidden("Only the agent creator or superadmin can modify automation rules");
  }
  return agent;
}

export const agentWorkspaceService = {
  async getOverview(actor, agentId) {
    await ensureAccessible(actor, agentId);
    const agent = await agentService.get(actor, agentId);

    const actionFilter = isSuperadmin(actor)
      ? { agentId }
      : { agentId, $or: [{ assignedBy: actor.id }, { assignedTo: actor.id }] };

    const [totalChats, totalRuns, pendingActions, completedActions, latestRunDoc, recentActionDocs] =
      await Promise.all([
        AgentChat.countDocuments({ agentId, userId: actor.id }),
        AgentRun.countDocuments({ agentId }),
        AgentAction.countDocuments({ ...actionFilter, status: "pending" }),
        AgentAction.countDocuments({ ...actionFilter, status: "completed" }),
        AgentRun.findOne({ agentId })
          .sort({ createdAt: -1 })
          .populate("triggeredBy", "userName email")
          .lean(),
        AgentAction.find(actionFilter)
          .sort({ createdAt: -1 })
          .limit(5)
          .populate("assignedBy", "userName email")
          .populate("assignedTo", "userName email")
          .lean(),
      ]);

    const sourcesCount =
      (agent.connectors?.length || 0) +
      (agent.folders?.length || 0) +
      (agent.documents?.length || 0) +
      (agent.customApis?.length || 0);

    return {
      agent,
      stats: {
        sourcesCount,
        totalRuns,
        totalChats,
        pendingActions,
        completedActions,
      },
      latestRun: toRunDto(latestRunDoc),
      recentActions: recentActionDocs.map((a) => ({
        id: a._id.toString(),
        title: a.title,
        status: a.status,
        assignedByName: a.assignedBy?.userName || a.assignedBy?.email || "",
        assignedToName: a.assignedTo?.userName || a.assignedTo?.email || "",
        createdAt: a.createdAt,
      })),
    };
  },

  async listRuns(actor, agentId) {
    await ensureAccessible(actor, agentId);
    const runs = await AgentRun.find({ agentId })
      .sort({ createdAt: -1 })
      .limit(30)
      .populate("triggeredBy", "userName email")
      .lean();
    return runs.map(toRunDto);
  },

  async runAgent(actor, agentId) {
    await ensureAccessible(actor, agentId);
    const startedAt = Date.now();
    const { agent, contextText } = await agentKnowledge.buildContext(
      agentId,
      "assessment risks profitability findings recommendations"
    );
    if (!agent) throw ApiError.notFound("Agent not found");

    const tools = getAgentToolDefinitions(agent);
    const steps = [];
    if (contextText) {
      steps.push({
        icon: "📚",
        label: "Loaded Knowledge Sources",
        detail: `${agent.folderIds?.length || 0} folder(s), ${agent.customApiIds?.length || 0} API(s), ${agent.connectors?.length || 0} connector(s)`,
      });
    }

    const enabledRules = (agent.automationRules || []).filter((r) => r.enabled !== false);
    const assigneeMap = new Map(
      (await agentActionService.listAssignees(actor, agentId)).map((u) => [u.id, u.userName || u.email])
    );
    const rulesText = enabledRules.length
      ? enabledRules
          .map((r, i) => {
            const who = r.assignedTo ? assigneeMap.get(r.assignedTo.toString()) || "" : "";
            return `${i + 1}. ${r.name} — If ${r.condition} -> ${r.action}${who ? ` (Assign To: ${who})` : ""}`;
          })
          .join("\n")
      : "None configured.";

    const systemPrompt = [
      `You are "${agent.name}".`,
      agent.description ? `Objective: ${agent.description}` : "",
      agent.instructions ? `Instructions: ${agent.instructions}` : "",
      agent.purpose ? `=== AGENT PURPOSE (OPERATIONAL SCOPE) ===\n${agent.purpose}` : "",
      agent.control
        ? `=== AGENT CONTROLS & GUARDRAILS (STRICTLY ENFORCE) ===\n${agent.control}\nYou MUST strictly obey every control above.`
        : "",
      `Enabled Capabilities: ${(agent.capabilities || []).join(", ") || "General analysis"}`,
      buildCapabilityDirectives(agent),
      `Active Automation Rules:\n${rulesText}`,
      "Formatting & length rules (strict): Keep it short and crisp (max 4 to 6 brief points, 1 short sentence per point). Plain text only, no Markdown tables, no ** or ##, no HTML tags.",
      contextText
        ? `=== LIVE KNOWLEDGE SOURCES ===\n${contextText}`
        : "No static knowledge sources attached; use available tools if needed.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const userPrompt =
      "Run a complete current assessment across all connected knowledge sources and active automation rules. Provide key findings, risks identified, and clear recommended next actions point by point.";

    const loopMessages = [{ role: "user", content: userPrompt }];
    let summary = "";
    let status = "success";
    let error = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let usedProvider = "";
    let usedModel = "";

    try {
      for (let i = 0; i < 4; i++) {
        const res = await askGroqWithTools({
          systemPrompt,
          messages: loopMessages,
          tools,
          aiConfig: agent?.aiConfig,
        });
        if (res.usage) {
          promptTokens += res.usage.promptTokens || 0;
          completionTokens += res.usage.completionTokens || 0;
          totalTokens += res.usage.totalTokens || 0;
        }
        if (res.provider) usedProvider = res.provider;
        if (res.model) usedModel = res.model;
        if (!res.toolCalls.length) {
          summary = cleanRunText(res.content || "Assessment completed.");
          break;
        }
        loopMessages.push(res.rawMessage);
        for (const tc of res.toolCalls) {
          let parsedArgs = {};
          try {
            parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch {
            parsedArgs = {};
          }
          const result = await executeAgentTool({
            actor,
            agent,
            chatId: null,
            toolName: tc.function?.name,
            args: parsedArgs,
          });
          if (result.step) steps.push(result.step);
          loopMessages.push({ role: "tool", tool_call_id: tc.id, content: result.output });
        }
      }
      if (!summary) summary = "Assessment completed.";
    } catch (err) {
      status = "error";
      error = err.message || "Agent run failed";
      summary = `Run failed: ${error}`;
    }

    const created = await AgentRun.create({
      agentId,
      triggeredBy: actor.id,
      mode: agent.executionMode || "hybrid",
      status,
      summary,
      steps,
      error,
      durationMs: Date.now() - startedAt,
    });

    if (totalTokens > 0) {
      await trackAgentTokens({
        agentId,
        userId: actor.id,
        provider: usedProvider,
        model: usedModel,
        promptTokens,
        completionTokens,
        totalTokens,
      });
    }

    await auditLogService.record({
      actorId: actor.id,
      module: "INTELLIGENT_HUB",
      action: "Agent Run Executed",
      target: `${agent.name} (${status})`,
      status: status === "success" ? "SUCCESS" : "FAILED",
      ...(totalTokens > 0 && {
        aiUsage: {
          provider: usedProvider,
          model: usedModel,
          promptTokens,
          completionTokens,
          totalTokens,
        },
      }),
    });

    const populated = await AgentRun.findById(created._id)
      .populate("triggeredBy", "userName email")
      .lean();
    return toRunDto(populated);
  },

  async addAutomationRule(actor, agentId, { name, condition, action, assignedTo = null }) {
    const agent = await ensureManageable(actor, agentId);
    agent.automationRules.push({ name, condition, action, assignedTo: assignedTo || null, enabled: true });
    await agent.save();
    return agentService.get(actor, agentId);
  },

  async toggleAutomationRule(actor, agentId, ruleId) {
    const agent = await ensureManageable(actor, agentId);
    const rule = agent.automationRules.id(ruleId);
    if (!rule) throw ApiError.notFound("Automation rule not found");
    rule.enabled = !rule.enabled;
    await agent.save();
    return agentService.get(actor, agentId);
  },

  async deleteAutomationRule(actor, agentId, ruleId) {
    const agent = await ensureManageable(actor, agentId);
    const rule = agent.automationRules.id(ruleId);
    if (!rule) throw ApiError.notFound("Automation rule not found");
    rule.deleteOne();
    await agent.save();
    return agentService.get(actor, agentId);
  },
};
