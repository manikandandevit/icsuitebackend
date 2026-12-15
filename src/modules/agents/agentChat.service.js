import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { askGroqWithTools } from "../../utils/groq.js";
import { AgentChat } from "./agentChat.model.js";
import { agentService } from "./agent.service.js";
import { agentKnowledge } from "./agentKnowledge.service.js";
import { executeAgentTool, getAgentToolDefinitions, buildCapabilityDirectives } from "./agentTools.service.js";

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
};

const isId = (id) => mongoose.Types.ObjectId.isValid(id);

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
    let pendingApproval = null;
    let generatedReport = null;

    if (contextText) {
      steps.push({
        icon: "📚",
        label: "Checked Knowledge Sources",
        detail: `${(agent?.folderIds?.length || 0)} folder(s), ${(agent?.customApiIds?.length || 0)} API(s), ${(agent?.connectors?.length || 0)} connector(s)`,
      });
    }

    const formatRules = [
      "Formatting & length rules (strict):",
      "- Keep normal chat replies short and direct (3 to 5 brief points, 1 sentence per point). Exception: when calling generate_structured_report, make all sections and points thorough, data-rich, and tailored to the user's exact question.",
      "- Write only 1 short sentence per point (max ~18 words). No long paragraphs, no intro/outro fluff.",
      "- Use plain text with numbered points (1., 2., 3.) or bullets (•) only. Do NOT use Markdown tables (| ... |), HTML tags (<br>, <b>), or raw markdown (** or ##).",
      "- You are an AI Agent with tools. Use get_district_weather for any city/district weather, list_team_assignees + assign_work_task to assign work, and send_email_alert to send emails.",
    ].join("\n");

    const systemParts = [
      `You are "${agent?.name || "Assistant"}".`,
      agent?.description ? `Description: ${agent.description}` : "",
      agent?.instructions ? `Instructions: ${agent.instructions}` : "",
      capabilityDirectives,
      formatRules,
      contextText
        ? `Knowledge Sources attached to this agent:\n\n=== KNOWLEDGE SOURCES ===\n${contextText}`
        : "No static knowledge sources were preloaded. Use your tools when needed, or answer clearly if the information is unavailable.",
    ].filter(Boolean);

    const history = chat.messages.slice(-4).map((m) => ({
      role: m.role === "agent" ? "assistant" : "user",
      content: m.text,
    }));

    const loopMessages = [...history, { role: "user", content: text }];
    let replyText = "";

    try {
      for (let stepIdx = 0; stepIdx < 4; stepIdx++) {
        const res = await askGroqWithTools({
          systemPrompt: systemParts.join("\n\n"),
          messages: loopMessages,
          tools,
        });

        if (!res.toolCalls.length) {
          replyText = cleanAgentReply(res.content || "Done.");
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
            chatId: chat._id.toString(),
            toolName: tc.function?.name,
            args: parsedArgs,
          });

          if (result.step) steps.push(result.step);
          if (result.report) generatedReport = result.report;
          if (result.pendingApproval && !pendingApproval) {
            pendingApproval = result.pendingApproval;
          }

          loopMessages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: result.output,
          });
        }
      }

      if (!replyText) {
        replyText = pendingApproval
          ? `Approval needed before executing: ${pendingApproval.summary}. Please click Approve or Reject below.`
          : "Completed the requested agent steps.";
      }
    } catch (err) {
      replyText = `Unable to reach AI service: ${err.message}`;
    }

    chat.messages.push({ role: "user", text });
    chat.messages.push({ role: "agent", text: replyText, steps, pendingApproval, report: generatedReport });
    if (!hadUserMessage && chat.title === "New chat") chat.title = text.slice(0, 60);
    await chat.save();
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
