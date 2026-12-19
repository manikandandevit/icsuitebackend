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
import {
  DOCUMENT_TOOL,
  activeCustomCapabilities,
  buildCapabilityDirectives,
  enabledRules,
  executeAgentTool,
  getAgentToolDefinitions,
  rulesText,
} from "./agentTools.service.js";
import { env } from "../../config/env.js";
import { dateText } from "../../utils/schedule.js";

// One round = one AI call
const MAX_RUN_ROUNDS = 8;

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
    trigger: run.trigger || "manual",
    approvals: (run.approvals || []).map((a) => ({ id: a._id.toString(), summary: a.summary, status: a.status })),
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
      // Alerts and reminders cannot go out without it
      emailReady: Boolean(env.smtp.user && env.smtp.pass),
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

  // trigger: "manual" from the Run Agent button, "schedule" from agentScheduler.service.js
  async runAgent(actor, agentId, trigger = "manual") {
    await ensureAccessible(actor, agentId);
    const startedAt = Date.now();
    const { agent, contextText } = await agentKnowledge.buildContext(
      agentId,
      "assessment risks profitability findings recommendations"
    );
    if (!agent) throw ApiError.notFound("Agent not found");

    // A run ends with a short summary, documents are made in the chat
    const tools = getAgentToolDefinitions(agent).filter((t) => t.function.name !== DOCUMENT_TOOL);
    const steps = [];
    if (contextText) {
      steps.push({
        icon: "📚",
        label: "Loaded Knowledge Sources",
        detail: `${agent.folderIds?.length || 0} folder(s), ${agent.customApiIds?.length || 0} API(s), ${agent.connectors?.length || 0} connector(s)`,
      });
    }

    const rules = tools.some((t) => t.function.name === "record_rule_check") ? enabledRules(agent) : [];
    const checkedRules = new Set();
    const customNames = activeCustomCapabilities(agent).map((c) => c.name);
    const approvals = [];

    const systemPrompt = [
      `You are "${agent.name}".`,
      agent.description ? `Objective: ${agent.description}` : "",
      agent.instructions ? `Instructions: ${agent.instructions}` : "",
      agent.purpose ? `=== AGENT PURPOSE (OPERATIONAL SCOPE) ===\n${agent.purpose}` : "",
      agent.control
        ? `=== AGENT CONTROLS & GUARDRAILS (STRICTLY ENFORCE) ===\n${agent.control}\nYou MUST strictly obey every control above.`
        : "",
      buildCapabilityDirectives(agent),
      rulesText(agent),
      `Today is ${dateText(agent.schedule?.timeZone)}.`,
      "Formatting & length rules (strict): Keep it short and crisp (max 4 to 6 brief points, 1 short sentence per point). Plain text only, no Markdown tables, no ** or ##, no HTML tags.",
      contextText
        ? `=== LIVE KNOWLEDGE SOURCES ===\n${contextText}`
        : "No static knowledge sources attached; use available tools if needed.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const userPrompt = [
      "Run a complete current assessment across all connected knowledge sources. Provide key findings, risks identified, and clear recommended next actions point by point.",
      rules.length ? "Check every automation rule with record_rule_check." : "",
      customNames.length ? `Also apply these custom capabilities where they fit: ${customNames.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");

    const loopMessages = [{ role: "user", content: userPrompt }];
    let summary = "";
    let status = "success";
    let error = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let usedProvider = "";
    let usedModel = "";
    let askedAgain = false;

    try {
      for (let i = 0; i < MAX_RUN_ROUNDS; i++) {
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
        // Without an answer from a provider (no API key) nothing was checked
        if (!res.rawMessage) throw new Error(res.content);
        if (!res.toolCalls.length) {
          const missed = rules.map((_, n) => n + 1).filter((n) => !checkedRules.has(n));
          if (missed.length && !askedAgain) {
            askedAgain = true;
            loopMessages.push(res.rawMessage, { role: "user", content: `You have not checked rule ${missed.join(", ")} yet. Call record_rule_check for each, then give the summary.` });
            continue;
          }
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
            // Cut-off JSON must not be sent back: providers reject the whole conversation for it
            tc.function.arguments = "{}";
          }
          const result = await executeAgentTool({
            actor,
            agent,
            chatId: null,
            toolName: tc.function?.name,
            args: parsedArgs,
          });
          if (result.step) steps.push(result.step);
          if (result.checkedRule) checkedRules.add(result.checkedRule);
          if (result.pendingApproval && !approvals.some((a) => a.summary === result.pendingApproval.summary)) approvals.push(result.pendingApproval);
          loopMessages.push({ role: "tool", tool_call_id: tc.id, content: result.output });
        }
      }
      if (!summary) summary = "Assessment completed.";
      for (const [n, rule] of rules.entries()) {
        if (!checkedRules.has(n + 1)) steps.push({ icon: "⚠️", label: `Rule: ${rule.name}`, detail: "Not checked in this run" });
      }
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
      approvals,
      trigger,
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

  // Approves or rejects something the agent wanted to do in a run
  async resolveRunApproval(actor, agentId, runId, approvalId, decision) {
    await ensureManageable(actor, agentId);
    if (!isId(runId) || !isId(approvalId)) throw ApiError.notFound("Approval not found");
    const setStatus = (from, to, resolvedBy) =>
      AgentRun.findOneAndUpdate(
        { _id: runId, agentId, approvals: { $elemMatch: { _id: approvalId, status: from } } },
        { $set: { "approvals.$.status": to, "approvals.$.resolvedBy": resolvedBy } },
        { returnDocument: "after" }
      );
    // Saved before it is done, so two clicks at the same time cannot do it twice
    const status = decision === "approve" ? "approved" : "rejected";
    const run = await setStatus("pending", status, actor.id);
    if (!run) throw ApiError.conflict("This was already decided. Refresh the page.");
    if (decision === "approve") {
      const { toolName, args } = run.approvals.id(approvalId);
      try {
        await executeAgentTool({ actor, agent: await Agent.findById(agentId).lean(), chatId: null, toolName, args, skipApproval: true });
      } catch (err) {
        await setStatus("approved", "pending", null);
        throw err;
      }
    }
    return toRunDto(await AgentRun.findById(runId).populate("triggeredBy", "userName email").lean());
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
