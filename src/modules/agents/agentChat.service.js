import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { askGroqWithTools } from "../../utils/groq.js";
import { dateText } from "../../utils/schedule.js";
import { AgentChat } from "./agentChat.model.js";
import { agentService, trackAgentTokens } from "./agent.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { agentKnowledge } from "./agentKnowledge.service.js";
import {
  DOCUMENT_TOOL,
  executeAgentTool,
  getAgentToolDefinitions,
  buildCapabilityDirectives,
  documentToToolArgs,
  rulesText,
} from "./agentTools.service.js";

// Same names the Knowledge Source page uses
const CONNECTOR_LABELS = {
  google_drive: "Google Drive",
  google_slides: "Google Slides",
  google_weather: "Weather API",
  google_solar: "Solar API",
  google_elevation: "Elevation API",
  google_air_quality: "Air Quality API",
  google_pollen: "Pollen API",
  google_earth_engine: "Google Earth Engine",
  acra: "ACRA",
  crif_bizinsights: "CRIF BizInsights",
  workday: "Workday",
};

const isId = (id) => mongoose.Types.ObjectId.isValid(id);

const approvalText = (approval) => `Approval needed before executing: ${approval.summary}. Please click Approve or Reject below.`;

const listText = (items) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

async function greetingFor(actor, agentId) {
  const agent = await agentService.get(actor, agentId);
  const sources = [
    ...agent.connectors.map((c) => CONNECTOR_LABELS[c] || c),
    ...(agent.folders || []).map((f) => `${f.name} (folder)`),
    ...agent.documents.map((d) => `${d.title} (document)`),
    ...agent.customApis.map((a) => `${a.name} (custom API)`),
  ];
  const sourceLine = sources.length
    ? `I have these knowledge sources: ${listText(sources)}.`
    : "I don't have any knowledge sources yet.";
  return `Hi! I'm ${agent.name}. ${sourceLine} How can I help you?`;
}

// One round = one AI call. Several documents in one message each need their own round, plus searches before them.
const MAX_AGENT_ROUNDS = 8;
const DOCUMENT_MAX_TOKENS = 6000;

// Chats are private to each person, but they can only chat with agents they have access to
async function ensureAgent(actor, agentId) {
  if (!(await agentService.canAccess(actor, agentId))) {
    throw ApiError.notFound("Agent not found");
  }
}

async function findChat(userId, agentId, chatId) {
  if (!isId(chatId)) throw ApiError.notFound("Chat not found");
  const chat = await AgentChat.findOne({ _id: chatId, agentId, userId });
  if (!chat) throw ApiError.notFound("Chat not found");
  return chat;
}

const toMessage = (m) => ({
  id: m._id.toString(),
  role: m.role,
  text: m.text,
  steps: m.steps || [],
  pendingApproval: m.pendingApproval || null,
  report: m.report || null,
  createdAt: m.createdAt,
});

const toDto = (chat) => ({
  id: chat._id.toString(),
  title: chat.title,
  messages: chat.messages.map(toMessage),
  createdAt: chat.createdAt,
  updatedAt: chat.updatedAt,
});

export const agentChatService = {
  // History list (without messages, newest first)
  async list(actor, agentId) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const chats = await AgentChat.find({ userId, agentId })
      .sort({ updatedAt: -1 })
      .select("title createdAt updatedAt")
      .lean();
    return chats.map((c) => ({ id: c._id.toString(), title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt }));
  },

  async get(actor, agentId, chatId) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    return toDto(await findChat(userId, agentId, chatId));
  },

  // New chat always starts with the agent introducing itself
  async create(actor, agentId) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const greeting = await greetingFor(actor, agentId);
    const chat = await AgentChat.create({
      userId,
      agentId,
      title: "New chat",
      messages: [{ role: "agent", text: greeting }],
    });
    return toDto(chat);
  },

  async rename(actor, agentId, chatId, title) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const chat = await findChat(userId, agentId, chatId);
    chat.title = title;
    await chat.save();
    return toDto(chat);
  },

  async remove(actor, agentId, chatId) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const deleted = await AgentChat.findOneAndDelete({ _id: chatId, agentId, userId });
    if (!deleted) throw ApiError.notFound("Chat not found");
  },

  // Saves the user's message, runs the Agent tool-calling loop via Groq, and saves steps + reply
  async sendMessage(actor, agentId, chatId, text) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const chat = await findChat(userId, agentId, chatId);
    const hadUserMessage = chat.messages.some((m) => m.role === "user");

    const { agent, contextText } = await agentKnowledge.buildContext(agentId, text);
    const tools = getAgentToolDefinitions(agent);
    const capabilityDirectives = buildCapabilityDirectives(agent);
    const steps = [];
    const approvals = [];
    const documents = [];

    const isGreeting = /^(hi+|hello+|hey+|good\s*(morning|afternoon|evening)|thanks?|thank\s*you|ok(ay)?)[!.,\s]*$/i.test(
      text.trim()
    );

    if (contextText && !isGreeting) {
      steps.push({
        icon: "📚",
        label: "Checked Knowledge Sources",
        detail: `${(agent?.folderIds?.length || 0)} folder(s), ${(agent?.customApiIds?.length || 0)} API(s), ${(agent?.connectors?.length || 0)} connector(s)`,
      });
    }

    const canCreateDocuments = tools.some((t) => t.function.name === DOCUMENT_TOOL);
    let documentFailed = false;

    const formatRules = [
      "How to respond:",
      "- First work out what the user wants as the result: a conversation, an answer, or a document. Deliver exactly that and nothing else.",
      "- Conversation or small talk: one short friendly sentence.",
      "- Question: answer it directly and briefly, using only as many points as it needs.",
      canCreateDocuments
        ? `- Document (the user asks you to prepare, create, draft, write, generate or revise any kind of document, in any language): call ${DOCUMENT_TOOL}. Never write the document in the chat.`
        : "- Document (the user asks you to prepare any kind of document): write the complete document as your reply, starting with its title. The brevity rule does not apply.",
      "",
      "When you create a document:",
      "- The kind of document is whatever the user named. If they asked for a proposal, it is a proposal, not a report about the topic; the same holds for every other kind. If they named no kind, choose the one that best fits their purpose.",
      "- Build it the way a professional would write that kind of document: its usual parts, order, tone and level of detail. Do not reuse one fixed outline for different kinds.",
      "- Follow any structure, length, audience or language the user gives. Otherwise write in professional English, even if the request is in another language or mixed.",
      "- Write final content only: no comments about the document, how it was made, or which files were used. Include a sources section only if the user asks for one.",
      "- Take facts and figures from the knowledge sources and tools; search them first if the excerpts below are not enough. Never invent facts. Where a needed detail is unknown, put a short placeholder in square brackets, e.g. [Client name].",
      "- If the user asks for several documents, deliver every one of them, each in its own call, one after another.",
      "- To change a document from earlier in this chat, deliver the full updated document again.",
      "",
      "Always:",
      "- No introductions, closing remarks, status messages or source lists that the user did not ask for.",
      "- Plain text only: no Markdown tables, no ** or ##, no HTML tags.",
      "- Use your other tools when the request needs them: reading links, weather, assigning work, sending email.",
    ].join("\n");

    const systemParts = [
      `You are "${agent?.name || "Assistant"}".`,
      agent?.description ? `Description: ${agent.description}` : "",
      agent?.instructions ? `Instructions: ${agent.instructions}` : "",
      agent?.purpose ? `=== AGENT PURPOSE (OPERATIONAL SCOPE) ===\n${agent.purpose}` : "",
      agent?.control
        ? `=== AGENT CONTROLS & GUARDRAILS (STRICTLY ENFORCE) ===\n${agent.control}\nYou MUST strictly obey every control above. Never violate these restrictions or issue prohibited conclusions.`
        : "",
      capabilityDirectives,
      rulesText(agent),
      `Today is ${dateText(agent?.schedule?.timeZone)}.`,
      formatRules,
      contextText
        ? `Knowledge Sources attached to this agent:\n\n=== KNOWLEDGE SOURCES ===\n${contextText}`
        : "No static knowledge sources were preloaded. Use your tools when needed, or answer clearly if the information is unavailable.",
    ].filter(Boolean);

    // Earlier documents go back as the tool call that made them. The latest keeps its content so it can be revised.
    const recent = chat.messages.slice(-4);
    const lastDocument = recent.findLast((m) => m.report);
    const history = recent.flatMap((m) => {
      if (m.role !== "agent") return [{ role: "user", content: m.text }];
      if (!m.report) return [{ role: "assistant", content: m.text }];
      if (m !== lastDocument || !canCreateDocuments) {
        return [{ role: "assistant", content: `(Delivered: ${m.report.title})` }];
      }
      const callId = `doc_${m._id}`;
      return [
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: callId,
              type: "function",
              function: { name: DOCUMENT_TOOL, arguments: JSON.stringify(documentToToolArgs(m.report)) },
            },
          ],
        },
        { role: "tool", tool_call_id: callId, content: JSON.stringify({ ok: true }) },
      ];
    });

    const loopMessages = [...history, { role: "user", content: text }];
    let replyText = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let usedProvider = "";
    let usedModel = "";
    let askedAgain = false;

    try {
      for (let stepIdx = 0; stepIdx < MAX_AGENT_ROUNDS; stepIdx++) {
        const res = await askGroqWithTools({
          systemPrompt: systemParts.join("\n\n"),
          messages: loopMessages,
          tools,
          aiConfig: agent?.aiConfig,
          ...(canCreateDocuments ? { maxTokens: DOCUMENT_MAX_TOKENS } : {}),
        });
        if (res.usage) {
          promptTokens += res.usage.promptTokens || 0;
          completionTokens += res.usage.completionTokens || 0;
          totalTokens += res.usage.totalTokens || 0;
        }
        if (res.provider) usedProvider = res.provider;
        if (res.model) usedModel = res.model;

        if (!res.toolCalls.length) {
          replyText = cleanAgentReply(res.content);
          if (replyText || documents.length || approvals.length || askedAgain) break;
          // The model sometimes stops after searching without giving any result: ask for it once more
          console.warn(`[agent chat] empty AI reply (model: ${res.model}, finish: ${res.finishReason})`);
          askedAgain = true;
          loopMessages.push({
            role: "user",
            content: "You have not given me the result yet. Using what you already found, deliver everything I asked for now. Do not repeat completed steps.",
          });
          continue;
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
            chatId: chat._id.toString(),
            toolName: tc.function?.name,
            args: parsedArgs,
          });

          if (result.step) steps.push(result.step);
          if (result.report) {
            documentFailed = false;
            const sameTitle = documents.findIndex((d) => d.title === result.report.title);
            if (sameTitle >= 0) documents[sameTitle] = result.report;
            else documents.push(result.report);
          } else if (tc.function?.name === DOCUMENT_TOOL) documentFailed = true;
          if (result.pendingApproval && !approvals.some((a) => a.summary === result.pendingApproval.summary)) {
            approvals.push(result.pendingApproval);
          }

          loopMessages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: result.output,
          });
        }
      }

      if (!replyText) {
        replyText = approvals.length
          ? approvalText(approvals[0])
          : documentFailed
            ? "I couldn't complete this document. Please try again, or ask for a shorter version."
            : "The AI did not return a result. Please try again.";
      }
    } catch (err) {
      replyText = `Unable to reach AI service: ${err.message}`;
      if (documents.length) steps.push({ icon: "⚠️", label: "Stopped early", detail: err.message || "AI service error" });
    }

    // The document is the whole answer, so nothing the model says around it is shown
    if (documents.length) replyText = "";

    chat.messages.push({ role: "user", text });
    chat.messages.push({ role: "agent", text: replyText, steps, pendingApproval: approvals[0] || null, report: documents[0] || null });
    // Each further document gets its own card
    for (const report of documents.slice(1)) chat.messages.push({ role: "agent", text: "", report });
    // Each further approval needs its own Approve and Reject buttons
    for (const approval of approvals.slice(1)) chat.messages.push({ role: "agent", text: approvalText(approval), pendingApproval: approval });
    if (!hadUserMessage && chat.title === "New chat") chat.title = text.slice(0, 60);
    await chat.save();

    if (totalTokens > 0) {
      await trackAgentTokens({
        agentId,
        userId,
        provider: usedProvider,
        model: usedModel,
        promptTokens,
        completionTokens,
        totalTokens,
      });
      await auditLogService.record({
        actorId: userId,
        module: "INTELLIGENT_HUB",
        action: "Agent Chat AI",
        target: agent.name,
        status: "SUCCESS",
        aiUsage: {
          provider: usedProvider,
          model: usedModel,
          promptTokens,
          completionTokens,
          totalTokens,
        },
      });
    }

    return toDto(chat);
  },

  // Approves or rejects a pending sensitive agent tool call
  async resolveApproval(actor, agentId, chatId, messageId, decision) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const chat = await findChat(userId, agentId, chatId);
    const msg = chat.messages.id(messageId);
    if (!msg || !msg.pendingApproval) {
      throw ApiError.notFound("Pending approval not found");
    }
    if (msg.pendingApproval.status !== "pending") {
      throw ApiError.badRequest("This action has already been resolved");
    }

    if (decision === "reject") {
      msg.pendingApproval.status = "rejected";
      chat.messages.push({
        role: "agent",
        text: `Action rejected: ${msg.pendingApproval.summary}`,
        steps: [{ icon: "✕", label: "Rejected by User", detail: msg.pendingApproval.summary }],
      });
      await chat.save();
      return toDto(chat);
    }

    const { agent } = await agentKnowledge.buildContext(agentId);
    const result = await executeAgentTool({
      actor,
      agent,
      chatId: chat._id.toString(),
      toolName: msg.pendingApproval.toolName,
      args: msg.pendingApproval.args || {},
      skipApproval: true,
    });

    msg.pendingApproval.status = "approved";
    chat.messages.push({
      role: "agent",
      text: `Approved & completed: ${msg.pendingApproval.summary}`,
      steps: result.step ? [result.step] : [],
    });
    await chat.save();
    return toDto(chat);
  },
};

// Ensures every agent reply is clean plain text without raw Markdown/HTML clutter
function cleanAgentReply(raw = "") {
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:b|strong|i|em|u|p|div|span)>/gi, "")
    .replace(/^\|[\s:|-]+\|$/gm, "")
    .replace(/^\|(.+)\|$/gm, (_, row) =>
      "• " +
      row
        .split("|")
        .map((c) => c.trim())
        .filter(Boolean)
        .join(" — ")
    )
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`{1,3}([^`]+)`{1,3}/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Numbers for the Command Center dashboard
export async function chatInsights(userId, tz = "UTC") {
  const timezone = /^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$|^UTC$/.test(tz) ? tz : "UTC";
  const uid = new mongoose.Types.ObjectId(userId);
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - 13);

  const [byAgent, byDay, recent] = await Promise.all([
    AgentChat.aggregate([
      { $match: { userId: uid } },
      {
        $group: {
          _id: "$agentId",
          chats: { $sum: 1 },
          messages: {
            $sum: { $size: { $filter: { input: "$messages", cond: { $eq: ["$$this.role", "user"] } } } },
          },
          lastActive: { $max: "$updatedAt" },
        },
      },
    ]),
    AgentChat.aggregate([
      { $match: { userId: uid } },
      { $unwind: "$messages" },
      { $match: { "messages.role": "user", "messages.createdAt": { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$messages.createdAt", timezone } }, count: { $sum: 1 } } },
    ]),
    AgentChat.find({ userId: uid }).sort({ updatedAt: -1 }).limit(8).select("title agentId updatedAt").lean(),
  ]);

  return {
    byAgent: byAgent.map((a) => ({ agentId: a._id.toString(), chats: a.chats, messages: a.messages, lastActive: a.lastActive })),
    messagesByDay: byDay.map((d) => ({ date: d._id, count: d.count })),
    recentChats: recent.map((c) => ({ id: c._id.toString(), title: c.title, agentId: c.agentId.toString(), updatedAt: c.updatedAt })),
  };
}
