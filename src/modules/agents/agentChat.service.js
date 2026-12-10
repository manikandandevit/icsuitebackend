import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { askGroq } from "../../utils/groq.js";
import { AgentChat } from "./agentChat.model.js";
import { agentService } from "./agent.service.js";
import { agentKnowledge } from "./agentKnowledge.service.js";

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

const toMessage = (m) => ({ id: m._id.toString(), role: m.role, text: m.text, createdAt: m.createdAt });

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

  // Saves the user's message, builds knowledge context, and generates reply via Groq
  async sendMessage(actor, agentId, chatId, text) {
    const userId = actor.id;
    await ensureAgent(actor, agentId);
    const chat = await findChat(userId, agentId, chatId);
    const hadUserMessage = chat.messages.some((m) => m.role === "user");

    const { agent, contextText } = await agentKnowledge.buildContext(agentId);

    const formatRules = [
      "Formatting rules (strict):",
      "- Always present your answer neatly, point by point, using numbered points (1., 2., 3.) or bullet points (•).",
      "- Use plain text with clean line breaks only. Do NOT use Markdown tables (| ... |), HTML tags (<br>, <b>, etc.), or raw markdown symbols (** or ##).",
      "- Keep each point concise, clear, and easy to scan.",
    ].join("\n");

    const systemParts = [
      `You are "${agent?.name || "Assistant"}".`,
      agent?.description ? `Description: ${agent.description}` : "",
      agent?.instructions ? `Instructions: ${agent.instructions}` : "",
      formatRules,
      contextText
        ? `Answer the user's question using the Knowledge Sources below. Be accurate, clear, and concise. If the answer is not in the provided sources, clearly say you do not have that information in the connected knowledge sources.\n\n=== KNOWLEDGE SOURCES ===\n${contextText}`
        : "No knowledge sources are currently attached or readable for this agent. Answer generally if appropriate, or let the user know no knowledge sources were found.",
    ].filter(Boolean);

    const history = chat.messages.slice(-8).map((m) => ({
      role: m.role === "agent" ? "assistant" : "user",
      content: m.text,
    }));

    let replyText;
    try {
      replyText = cleanAgentReply(
        await askGroq({
          systemPrompt: systemParts.join("\n\n"),
          messages: [...history, { role: "user", content: text }],
        })
      );
    } catch (err) {
      replyText = `Unable to reach AI service: ${err.message}`;
    }

    chat.messages.push({ role: "user", text });
    chat.messages.push({ role: "agent", text: replyText });
    if (!hadUserMessage && chat.title === "New chat") chat.title = text.slice(0, 60);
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
