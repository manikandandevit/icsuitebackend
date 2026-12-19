import { agentActionService } from "./agentAction.service.js";
import { documentRagService } from "../knowledge-source/documentRag.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { ApiError } from "../../utils/ApiError.js";
import { User } from "../auth/auth.model.js";
import { sendAgentAlertEmail } from "../../utils/mailer.js";
import { describeNumbers, findRisks, forecastNumbers } from "../../utils/numbers.js";
import { readDueDate, dateText } from "../../utils/schedule.js";
import { AgentAction } from "./agentAction.model.js";
import { claimNotice, releaseNotice } from "./agentNotice.model.js";

// What the AI is told about each capability. The ids must match CAPABILITY_OPTIONS in frontend CreateAgent.tsx
const CAPABILITY_GUIDANCE = {
  retrieve_information:
    "Retrieve Information: Search attached folders/knowledge sources accurately. Name a source document only when it helps the answer or the user asks; never append a list of sources.",
  analyse_data:
    "Analyse Data: For totals, averages, changes, trends or comparisons, collect the numbers and call analyse_numbers. Report its results, never calculate in your head.",
  identify_risks:
    "Identify Risks: Collect limits, expiry dates and number series from the sources and call check_risks. Report what it finds, then add risks you read in the text, such as missing clauses or compliance gaps.",
  forecast_outcomes:
    "Forecast Outcomes: Collect the past values in time order and call forecast_values. Give the value with its range and confidence. With too few past values, say so instead of guessing.",
  recommend_actions:
    "Recommend Actions: Give concrete next steps based on the sources and offer to assign them with assign_work_task.",
  generate_reports:
    "Generate Documents: Use generate_document whenever the user asks for any written document, of whatever kind they name.",
  execute_tasks:
    "Execute Tasks: When the user asks for it, assign tasks with assign_work_task and send emails with send_email_alert. Never say something is done before the tool confirms it.",
  automate_workflows:
    "Automate Workflows: Check every automation rule against current data and call record_rule_check once for each rule.",
  monitor_alert:
    "Monitor & Alert: When something needs attention now, call raise_alert. Do not raise an alert when everything is normal.",
  follow_up_escalate:
    "Follow-up & Escalate: Use get_pending_actions to check open tasks and due dates. Set a due date on new tasks, and use remind_assignee for late ones.",
};

/** Text of the emails about a task */
export const taskEmailText = (task, agentName, intro = "This task is waiting for you.") =>
  [
    intro,
    "",
    `Task: ${task.title}`,
    task.description && `Details: ${task.description}`,
    `Agent: ${agentName}`,
    task.dueAt && `Due: ${dateText(undefined, task.dueAt)}`,
    "",
    "Open iC-Suite to complete it.",
  ]
    .filter((line) => line !== undefined && line !== null && line !== false)
    .join("\n");

export const DOCUMENT_TOOL = "generate_document";
const ASSIGN_TOOL = "assign_work_task";

const cleanText = (v) => (v === null || v === undefined ? "" : String(v).trim());
const cleanList = (v) => (Array.isArray(v) ? v.map(cleanText).filter(Boolean) : []);

// Keeps only the parts the model actually filled in, so every document has its own shape
function normalizeDocument(args) {
  const sections = (Array.isArray(args.sections) ? args.sections : [])
    .map((s) => {
      const columns = cleanList(s?.table?.columns);
      const rows = (Array.isArray(s?.table?.rows) ? s.table.rows : [])
        .filter(Array.isArray)
        .map((r) => r.map(cleanText));
      return {
        heading: cleanText(s?.heading),
        paragraphs: cleanList(s?.paragraphs),
        points: cleanList(s?.points),
        numbered: s?.numbered === true,
        ...(columns.length && rows.length ? { table: { columns, rows } } : {}),
      };
    })
    .filter((s) => s.paragraphs.length || s.points.length || s.table);

  return {
    title: cleanText(args.title),
    reportType: cleanText(args.documentType),
    highlights: (Array.isArray(args.highlights) ? args.highlights : [])
      .map((h) => ({ label: cleanText(h?.label), value: cleanText(h?.value) }))
      .filter((h) => h.label && h.value),
    sections,
    generatedAt: new Date().toISOString(),
  };
}

// Turns a saved document back into tool arguments, so a follow-up like "make it shorter" can revise it
export function documentToToolArgs(doc) {
  const sections = [...(doc.sections || [])];
  if (doc.executiveSummary) sections.unshift({ paragraphs: [doc.executiveSummary] });
  return {
    title: doc.title,
    documentType: doc.reportType,
    ...(doc.highlights?.length ? { highlights: doc.highlights } : {}),
    sections,
  };
}

// Older agents were saved without any capability. They keep all of them.
const capabilityCheck = (agent) => {
  const caps = new Set(agent?.capabilities || []);
  return (...ids) => caps.size === 0 || ids.some((id) => caps.has(id));
};

export const hasCapability = (agent, id) => capabilityCheck(agent)(id);

/** The capabilities written for this agent that are ticked */
export const activeCustomCapabilities = (agent) =>
  (agent?.customCapabilities || []).filter((c) => agent.capabilities?.includes(c.key));

const customGuidance = ({ name, description, rule }) =>
  [`- ${name}${description ? `: ${description}` : ""}`, `  Rule: ${rule.replace(/\n/g, "\n  ")}`].join("\n");

export function buildCapabilityDirectives(agent) {
  const caps = agent?.capabilities || [];
  if (!caps.length) return "";
  const titleOf = (text) => text.slice(0, text.indexOf(":"));
  const custom = activeCustomCapabilities(agent);
  const off = Object.keys(CAPABILITY_GUIDANCE).filter((id) => !caps.includes(id));
  return [
    "Active Capabilities (follow these strictly):",
    ...caps.filter((id) => !id.startsWith("custom_")).map((id) => `- ${CAPABILITY_GUIDANCE[id] || id}`),
    off.length
      ? `Turned off for this agent: ${off.map((id) => titleOf(CAPABILITY_GUIDANCE[id])).join(", ")}. If the user asks for one of these, say in one sentence that it is not turned on for this agent.`
      : "",
    custom.length
      ? [
          "",
          "Custom capabilities of this agent. When a request fits one, follow its rule exactly, also where it differs from the general rules on how to respond. The agent controls always come first. Only use tools you have.",
          ...custom.map(customGuidance),
        ].join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function getAgentToolDefinitions(agent) {
  const hasCap = capabilityCheck(agent);
  const addTool = (name, description, properties = {}, required = []) =>
    tools.push({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  const text = (description) => ({ type: "string", description });
  const numberSeries = {
    type: "array",
    description: "One entry per measure, with its values in time order",
    items: {
      type: "object",
      properties: {
        name: { type: "string" },
        labels: { type: "array", items: { type: "string" }, description: "Label of each value, e.g. the month" },
        values: { type: "array", items: { type: ["number", "null"] }, description: "null where a value is missing" },
      },
      required: ["name", "values"],
    },
  };

  const tools = [];

  // These capabilities cannot work without reading the sources
  if (
    activeCustomCapabilities(agent).length ||
    hasCap("retrieve_information", "analyse_data", "identify_risks", "forecast_outcomes", "monitor_alert", "automate_workflows")
  ) {
    tools.push(
      {
        type: "function",
        function: {
          name: "search_knowledge_docs",
          description:
            "Search inside the agent's attached Document Folders using hybrid vector + keyword search for specific facts, numbers, profitability, risks, or clauses.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Search query or topic to look up in documents" },
            },
            required: ["query"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "fetch_webpage_link",
          description:
            "Fetch and scrape readable text content from a public http/https URL found inside an attached document or provided by the user.",
          parameters: {
            type: "object",
            properties: {
              url: { type: "string", description: "Public http:// or https:// URL to scrape" },
            },
            required: ["url"],
          },
        },
      }
    );
  }

  if (hasCap("retrieve_information", "forecast_outcomes", "analyse_data", "monitor_alert", "automate_workflows")) {
    tools.push({
      type: "function",
      function: {
        name: "get_district_weather",
        description:
          "Fetch live weather, temperature, humidity, rainfall, and 3-day forecast for any district or city name.",
        parameters: {
          type: "object",
          properties: {
            location: {
              type: "string",
              description: "City or district name, e.g. 'Madurai' or 'Thanjavur, Tamil Nadu'",
            },
          },
          required: ["location"],
        },
      },
    });
  }

  if (hasCap("generate_reports")) {
    tools.push({
      type: "function",
      function: {
        name: DOCUMENT_TOOL,
        description:
          "Deliver a finished document to the user as a downloadable file. Works for any kind of document the user names. You decide the structure: use only the parts that kind of document really needs.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Title of the document itself" },
            documentType: {
              type: "string",
              description: "The kind of document the user asked for, in the user's own terms",
            },
            highlights: {
              type: "array",
              description: "Optional key figures shown at the top. Leave out unless this kind of document normally opens with figures.",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  value: { type: "string" },
                },
                required: ["label", "value"],
              },
            },
            sections: {
              type: "array",
              description:
                "The complete content in reading order. Number of sections, headings and style follow the kind of document and the user's request.",
              items: {
                type: "object",
                properties: {
                  heading: { type: "string", description: "Leave out where the document would have no heading, e.g. in a letter" },
                  paragraphs: { type: "array", items: { type: "string" }, description: "Running text" },
                  points: { type: "array", items: { type: "string" }, description: "List items, only where a list reads better than text" },
                  numbered: { type: "boolean", description: "true when the order of the points matters" },
                  table: {
                    type: "object",
                    description: "Only for content that is naturally tabular",
                    properties: {
                      columns: { type: "array", items: { type: "string" } },
                      rows: { type: "array", items: { type: "array", items: { type: "string" } } },
                    },
                    required: ["columns", "rows"],
                  },
                },
              },
            },
          },
          required: ["title", "documentType", "sections"],
        },
      },
    });
  }

  if (hasCap("recommend_actions", "execute_tasks", "follow_up_escalate")) {
    tools.push(
      {
        type: "function",
        function: {
          name: "list_team_assignees",
          description:
            "List the team members who have access to this agent so you can assign work tasks to the right person.",
          parameters: { type: "object", properties: {} },
        },
      },
      {
        type: "function",
        function: {
          name: "assign_work_task",
          description:
            "Assign a work task / action item to a team member who has access to this agent. Use list_team_assignees first if unsure of exact name/email.",
          parameters: {
            type: "object",
            properties: {
              title: { type: "string", description: "Short clear task title" },
              description: { type: "string", description: "Detailed instructions for the assignee" },
              assigneeQuery: {
                type: "string",
                description: "Name or email of the user to assign this task to",
              },
              dueDate: {
                type: "string",
                description: "When it must be done, as YYYY-MM-DD or YYYY-MM-DDTHH:MM. Leave out when no date is known.",
              },
            },
            required: ["title", "assigneeQuery"],
          },
        },
      }
    );
  }

  if (hasCap("follow_up_escalate")) {
    tools.push({
      type: "function",
      function: {
        name: "get_pending_actions",
        description:
          "Check current pending and completed action tasks for this agent to follow up or escalate.",
        parameters: { type: "object", properties: {} },
      },
    });
  }

  if (hasCap("monitor_alert", "execute_tasks", "automate_workflows")) {
    tools.push({
      type: "function",
      function: {
        name: "send_email_alert",
        description: "Send an email alert or report summary to a recipient email address.",
        parameters: {
          type: "object",
          properties: {
            toEmail: { type: "string", description: "Recipient email address" },
            subject: { type: "string", description: "Email subject line" },
            body: { type: "string", description: "Plain text email message body" },
          },
          required: ["toEmail", "subject", "body"],
        },
      },
    });
  }

  if (hasCap("analyse_data")) {
    addTool("analyse_numbers", "Calculate totals, average, median, lowest, highest, change, trend and unusual values. Always use this for numbers.", { series: numberSeries }, ["series"]);
  }

  if (hasCap("identify_risks")) {
    addTool("check_risks", "Check values against limits, dates for expiry, and number series for gaps and unusual values. Also lists late tasks of this agent.", {
      limits: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            value: { type: ["number", "null"], description: "null when the value is missing" },
            min: { type: "number", description: "Lowest allowed value" },
            max: { type: "number", description: "Highest allowed value" },
          },
          required: ["name", "value"],
        },
      },
      dates: {
        type: "array",
        description: "Dates when something ends, e.g. contracts, licences, renewals",
        items: { type: "object", properties: { name: { type: "string" }, date: text("YYYY-MM-DD") }, required: ["name", "date"] },
      },
      series: numberSeries,
    });
  }

  if (hasCap("forecast_outcomes")) {
    addTool(
      "forecast_values",
      "Calculate the next values from at least 4 past values, with the likely range and confidence.",
      {
        name: text("What is measured"),
        values: { type: "array", items: { type: "number" }, description: "Past values in time order, evenly spaced" },
        periods: { type: "integer", description: "How many periods to forecast, 1 to 12" },
      },
      ["name", "values", "periods"]
    );
  }

  if (hasCap("monitor_alert")) {
    addTool(
      "raise_alert",
      "Alert the creator of this agent by email about something that needs attention now.",
      { title: text("Short and always worded the same for the same problem"), detail: text("What was found, with the numbers") },
      ["title", "detail"]
    );
  }

  if (hasCap("automate_workflows") && enabledRules(agent).length) {
    addTool(
      "record_rule_check",
      "Report the check of one automation rule. When the condition is met, the system starts the action of the rule by itself, so do not assign its task yourself.",
      {
        rule: { type: "integer", description: "Number of the rule in the list" },
        conditionMet: { type: "boolean", description: "true only when current data proves it" },
        reason: text("The data that proves it, or why it could not be checked"),
      },
      ["rule", "conditionMet", "reason"]
    );
  }

  if (hasCap("follow_up_escalate")) {
    addTool("remind_assignee", "Email a reminder to the person who has an open task.", { title: text("Title of the open task, from get_pending_actions") }, ["title"]);
  }

  return tools;
}

// The rules the AI sees, in the order of their numbers
export const enabledRules = (agent) => (agent?.automationRules || []).filter((r) => r.enabled !== false);

/** The automation rules for the AI, or an empty text when this agent does not use them */
export function rulesText(agent) {
  const rules = enabledRules(agent);
  if (!rules.length || !hasCapability(agent, "automate_workflows")) return "";
  return `Automation rules:\n${rules.map((r, i) => `${i + 1}. ${r.name}: if ${r.condition}, then ${r.action}`).join("\n")}`;
}

// Sensitive actions wait for a person, unless the agent was set up without approval
function waitForApproval(toolName, summary, args) {
  return {
    pendingApproval: { toolName, summary, args, status: "pending" },
    step: { icon: "⏸️", label: "Approval Required", detail: summary },
    output: JSON.stringify({ status: "waiting_for_approval", summary }),
  };
}

const failed = (label, error) => ({ step: { icon: "⚠️", label, detail: error }, output: JSON.stringify({ error }) });

// Emails the creator at most once a day for the same key
async function notifyOwner(agent, key, subject, body) {
  if (!(await claimNotice(agent._id, key))) return { ok: true, alreadySent: true };
  try {
    const owner = await User.findById(agent.userId).select("email");
    if (!owner) throw new Error("The creator of this agent was deleted");
    await sendAgentAlertEmail(owner.email, subject, body);
    return { ok: true, sentTo: owner.email };
  } catch (err) {
    await releaseNotice(agent._id, key);
    return { error: `The email was not sent: ${err.message}` };
  }
}

// Starts the action of a rule whose condition is met
async function startRule({ actor, agent, rule, reason }) {
  const label = `Rule: ${rule.name}`;
  const key = `rule:${rule._id}`;
  if (!rule.assignedTo) {
    const sent = await notifyOwner(agent, key, `${agent.name}: ${rule.name}`, `Condition: ${rule.condition}\nFound: ${reason}\nAction to take: ${rule.action}`);
    if (sent.error) return failed(label, sent.error);
    const detail = sent.alreadySent ? "Condition met, already reported in the last 24 hours" : `Condition met, email sent to ${sent.sentTo}`;
    return { step: { icon: "⚙️", label, detail }, output: JSON.stringify({ ok: true, result: detail }) };
  }

  const isOpen = await AgentAction.exists({ agentId: agent._id, ruleId: rule._id, status: "pending" });
  if (isOpen || !(await claimNotice(agent._id, key))) {
    const detail = isOpen ? "Condition met, the task is still open" : "Condition met, already handled in the last 24 hours";
    return { step: { icon: "⚙️", label, detail }, output: JSON.stringify({ ok: true, result: detail }) };
  }
  const result = await executeAgentTool({
    actor,
    agent,
    toolName: ASSIGN_TOOL,
    args: { title: rule.action, description: `Rule "${rule.name}": ${rule.condition}\nFound: ${reason}`, assigneeQuery: rule.assignedTo.toString(), ruleId: rule._id.toString() },
    fromRule: true,
  });
  // Nothing was started, so the next run may try again
  if (!result.pendingApproval && JSON.parse(result.output).error) await releaseNotice(agent._id, key);
  return result;
}

async function fetchLiveWeatherForLocation(location) {
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`;
  const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(6000) });
  const geoData = await geoRes.json().catch(() => ({}));
  const place = geoData?.results?.[0];
  if (!place) {
    return { ok: false, error: `Could not find coordinates for "${location}"` };
  }

  const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,precipitation,rain,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum&forecast_days=3&timezone=Asia/Kolkata`;
  const wxRes = await fetch(wxUrl, { signal: AbortSignal.timeout(6000) });
  const wxData = await wxRes.json().catch(() => ({}));
  if (!wxRes.ok) {
    return { ok: false, error: "Weather API request failed" };
  }

  return {
    ok: true,
    location: `${place.name}${place.admin1 ? `, ${place.admin1}` : ""}${place.country ? `, ${place.country}` : ""}`,
    current: wxData.current,
    daily: wxData.daily,
  };
}

// One failing tool must not end the whole chat or run. The AI gets the error and can tell the user.
// An action someone approved is different: they have to see that it did not work.
export async function executeAgentTool(input) {
  if (input.skipApproval) {
    const result = await runTool(input);
    const { error } = JSON.parse(result.output);
    if (error) throw ApiError.badRequest(error);
    return result;
  }
  try {
    return await runTool(input);
  } catch (err) {
    return failed("Step Failed", err.message || "Something went wrong");
  }
}

async function runTool({
  actor,
  agent,
  chatId,
  toolName,
  args = {},
  skipApproval = false,
  fromRule = false,
}) {
  const agentId = agent._id.toString();

  // The AI can only use what is turned on. Approved actions and rules were checked when they were started.
  if (!skipApproval && !fromRule && !getAgentToolDefinitions(agent).some((t) => t.function.name === toolName)) {
    return failed("Not Turned On", `"${toolName}" is not turned on for this agent`);
  }

  if (toolName === "analyse_numbers") {
    const series = (Array.isArray(args.series) ? args.series : []).filter((s) => Array.isArray(s?.values)).slice(0, 30);
    if (!series.length) return failed("Analysis Failed", "No numbers were given");
    return {
      step: { icon: "📊", label: "Calculated Numbers", detail: series.map((s) => s.name).join(", ").slice(0, 200) },
      output: JSON.stringify(series.map(describeNumbers)),
    };
  }

  if (toolName === "check_risks") {
    const list = (value) => (Array.isArray(value) ? value.filter((v) => v && typeof v === "object").slice(0, 100) : []);
    const checked = { limits: list(args.limits), dates: list(args.dates), series: list(args.series) };
    const open = await agentActionService.list(actor, agentId);
    const late = open.filter((a) => a.status === "pending" && a.dueAt && a.dueAt < new Date());
    const risks = [
      ...findRisks(checked),
      ...late.map((a) => ({ level: "high", name: a.title, reason: `The task of ${a.assignedTo?.userName || "a deleted user"} is past its due date` })),
    ];
    const checks = checked.limits.length + checked.dates.length + checked.series.length;
    return {
      step: { icon: "🛡️", label: "Checked Risks", detail: `${risks.length} found in ${checks} check(s)` },
      output: JSON.stringify({ checks, risks }),
    };
  }

  if (toolName === "forecast_values") {
    const result = forecastNumbers({ name: cleanText(args.name), values: args.values, periods: Number(args.periods) });
    if (result.error) return failed("Forecast Not Possible", result.error);
    return {
      step: { icon: "📈", label: `Forecast: ${result.name}`, detail: `${result.forecast.length} period(s), ${result.confidence} confidence` },
      output: JSON.stringify(result),
    };
  }

  if (toolName === "raise_alert") {
    const title = cleanText(args.title).slice(0, 150);
    if (!title) return failed("Alert Failed", "The alert has no title");
    const sent = await notifyOwner(agent, `alert:${title.toLowerCase()}`, `${agent.name} alert: ${title}`, cleanText(args.detail) || title);
    if (sent.error) return failed(`Alert: ${title}`, sent.error);
    return {
      step: { icon: "🔔", label: `Alert: ${title}`, detail: sent.alreadySent ? "Already sent in the last 24 hours" : `Sent to ${sent.sentTo}` },
      output: JSON.stringify(sent),
    };
  }

  if (toolName === "record_rule_check") {
    const rule = enabledRules(agent)[Number(args.rule) - 1];
    if (!rule) return failed("Rule Not Found", `There is no rule ${args.rule}`);
    const reason = cleanText(args.reason).slice(0, 1000);
    if (args.conditionMet !== true) {
      return { checkedRule: Number(args.rule), step: { icon: "⚙️", label: `Rule: ${rule.name}`, detail: `Condition not met. ${reason}` }, output: JSON.stringify({ ok: true }) };
    }
    return { checkedRule: Number(args.rule), ...(await startRule({ actor, agent, rule, reason })) };
  }

  if (toolName === "remind_assignee") {
    const title = cleanText(args.title).toLowerCase();
    const open = (await agentActionService.list(actor, agentId)).filter((a) => a.status === "pending" && a.assignedTo);
    const task = title && (open.find((a) => a.title.toLowerCase() === title) || open.find((a) => a.title.toLowerCase().includes(title)));
    if (!task) return failed("Reminder Failed", "No open task with this title");
    if (agent.requireHumanApproval !== false && !skipApproval) {
      return waitForApproval(toolName, `Remind ${task.assignedTo.userName} about "${task.title}"`, { title: task.title });
    }
    await sendAgentAlertEmail(task.assignedTo.email, `Reminder: ${task.title}`, taskEmailText(task, agent.name));
    return {
      step: { icon: "📨", label: `Reminded ${task.assignedTo.userName}`, detail: task.title },
      output: JSON.stringify({ ok: true, reminded: task.assignedTo.userName }),
    };
  }

  if (toolName === "search_knowledge_docs") {
    const query = String(args.query || "").trim();
    const rag = await documentRagService.searchAgentDocuments(agent, query, 5);
    return {
      step: {
        icon: "🔍",
        label: `Searched Docs: "${query.slice(0, 32)}"`,
        detail: `${rag.topChunks.length} matching chunk(s) across ${rag.totalDocs} file(s)`,
      },
      output: JSON.stringify(rag),
    };
  }

  if (toolName === DOCUMENT_TOOL) {
    const report = normalizeDocument(args);
    if (!report.title || !report.sections.length) {
      return {
        step: { icon: "⚠️", label: "Document Incomplete", detail: "No usable content was produced" },
        output: JSON.stringify({
          error: "The document was empty or cut off. Call the tool again with a title and complete sections, written more concisely.",
        }),
      };
    }
    return {
      report,
      step: {
        icon: "📄",
        label: `Prepared ${report.reportType || "Document"}`,
        detail: report.title,
      },
      output: JSON.stringify({ ok: true, note: "Delivered to the user. Finish any other steps they asked for; write nothing about the document." }),
    };
  }

  if (toolName === "get_pending_actions") {
    const actions = await agentActionService.list(actor, agentId);
    const pending = actions.filter((a) => a.status === "pending");
    return {
      step: {
        icon: "📋",
        label: "Checked Open Actions",
        detail: `${pending.length} pending, ${actions.length - pending.length} completed`,
      },
      output: JSON.stringify(
        actions.slice(0, 15).map((a) => ({
          title: a.title,
          status: a.status,
          assignedBy: a.assignedBy?.userName || a.assignedBy?.email,
          assignedTo: a.assignedTo?.userName || a.assignedTo?.email,
          createdAt: a.createdAt,
          dueAt: a.dueAt,
          isLate: a.status === "pending" && Boolean(a.dueAt) && a.dueAt < new Date(),
        }))
      ),
    };
  }

  if (toolName === "get_district_weather") {
    const location = String(args.location || "").trim();
    if (!location) {
      return {
        step: { icon: "⚠️", label: "Weather Lookup", detail: "Missing location" },
        output: JSON.stringify({ error: "Location is required" }),
      };
    }
    const result = await fetchLiveWeatherForLocation(location);
    return {
      step: {
        icon: "🌦️",
        label: `Checked Weather: ${result.location || location}`,
        detail: result.ok
          ? `${result.current?.temperature_2m ?? "-"}°C, Rain ${result.current?.rain ?? 0} mm`
          : result.error,
      },
      output: JSON.stringify(result),
    };
  }

  if (toolName === "list_team_assignees") {
    const users = await agentActionService.listAssignees(actor, agentId);
    return {
      step: {
        icon: "👥",
        label: "Checked Team Members",
        detail: `${users.length} accessible user(s)`,
      },
      output: JSON.stringify(users.map((u) => ({ id: u.id, userName: u.userName, email: u.email }))),
    };
  }

  if (toolName === ASSIGN_TOOL) {
    const users = await agentActionService.listAssignees(actor, agentId);
    const q = String(args.assigneeQuery || "").trim().toLowerCase();
    const target = q && users.find(
      (u) =>
        u.id === q ||
        u.email.toLowerCase() === q ||
        u.userName.toLowerCase() === q ||
        u.userName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );

    if (!target) {
      return {
        step: { icon: "⚠️", label: "Assign Work Failed", detail: `User "${args.assigneeQuery}" not found` },
        output: JSON.stringify({
          error: `No accessible user matching "${args.assigneeQuery}". Available users: ${users.map((u) => u.userName || u.email).join(", ")}`,
        }),
      };
    }

    const title = String(args.title || "Agent Task").trim().slice(0, 200);
    const description = String(args.description || "").trim().slice(0, 4000);
    const targetLabel = target.userName || target.email;
    const dueAt = readDueDate(args.dueDate, agent.schedule?.timeZone);
    // A date that has passed before someone approved the task is left out
    if (dueAt && dueAt <= new Date() && !skipApproval) return failed("Assign Work Failed", "The due date is in the past");

    if (agent.requireHumanApproval !== false && !skipApproval) {
      return waitForApproval(toolName, `Assign task "${title}" to ${targetLabel}`, {
        title,
        description,
        assigneeQuery: target.id,
        targetLabel,
        dueDate: dueAt?.toISOString(),
        ruleId: args.ruleId,
      });
    }

    const { action } = await agentActionService.create(actor, agentId, {
      title,
      description,
      assignedTo: target.id,
      chatId,
      dueAt: dueAt > new Date() ? dueAt : null,
      ruleId: args.ruleId || null,
    });

    await auditLogService.record({
      actorId: actor.id,
      module: "INTELLIGENT_HUB",
      action: "Agent Assigned Work",
      target: `${action.title} -> ${targetLabel} (${agent.name})`,
      status: "SUCCESS",
    });

    return {
      step: { icon: "⚡", label: `Assigned Work to ${targetLabel}`, detail: action.title },
      output: JSON.stringify({ ok: true, actionId: action.id, title: action.title, assignedTo: targetLabel }),
    };
  }

  if (toolName === "send_email_alert") {
    const toEmail = String(args.toEmail || "").trim();
    const subject = String(args.subject || `${agent.name} Alert`).trim();
    const body = String(args.body || "").trim();

    if (!toEmail.includes("@")) {
      return {
        step: { icon: "⚠️", label: "Email Alert Failed", detail: "Invalid email address" },
        output: JSON.stringify({ error: "Valid recipient email is required" }),
      };
    }

    if (agent.requireHumanApproval !== false && !skipApproval) {
      return waitForApproval(toolName, `Send email "${subject}" to ${toEmail}`, { toEmail, subject, body });
    }

    await sendAgentAlertEmail(toEmail, subject, body);
    await auditLogService.record({
      actorId: actor.id,
      module: "INTELLIGENT_HUB",
      action: "Agent Sent Email",
      target: `${subject} -> ${toEmail} (${agent.name})`,
      status: "SUCCESS",
    });

    return {
      step: { icon: "📧", label: `Sent Email to ${toEmail}`, detail: subject },
      output: JSON.stringify({ ok: true, sentTo: toEmail, subject }),
    };
  }

  if (toolName === "fetch_webpage_link") {
    const rawUrl = String(args.url || "").trim();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return {
        step: { icon: "⚠️", label: "Invalid URL", detail: rawUrl },
        output: JSON.stringify({ error: "Invalid URL" }),
      };
    }

    const host = parsed.hostname.toLowerCase();
    const isBlockedHost =
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);

    if (isBlockedHost) {
      return {
        step: { icon: "⚠️", label: "Blocked URL", detail: host },
        output: JSON.stringify({ error: "Only public http/https URLs are allowed" }),
      };
    }

    try {
      const res = await fetch(parsed.toString(), {
        headers: {
          "User-Agent": "iC-Suite-Agent/1.0 (+https://icsuite.ai)",
          Accept: "text/html,application/xhtml+xml,text/plain,application/json",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return {
          step: { icon: "⚠️", label: `Link Fetch Failed (${res.status})`, detail: host },
          output: JSON.stringify({ error: `HTTP ${res.status} from ${host}` }),
        };
      }
      const rawText = await res.text();
      const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : host;
      const cleaned = rawText
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 6000);

      return {
        step: { icon: "🌐", label: `Scraped Link: ${host}`, detail: title.slice(0, 80) },
        output: JSON.stringify({ url: parsed.toString(), title, content: cleaned }),
      };
    } catch (err) {
      return {
        step: { icon: "⚠️", label: "Link Scrape Error", detail: host },
        output: JSON.stringify({ error: err.message || "Failed to fetch URL" }),
      };
    }
  }

  return {
    step: { icon: "⚠️", label: `Unknown tool: ${toolName}`, detail: "" },
    output: JSON.stringify({ error: `Unknown tool: ${toolName}` }),
  };
}
