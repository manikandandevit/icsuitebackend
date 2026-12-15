import { agentActionService } from "./agentAction.service.js";
import { documentRagService } from "../knowledge-source/documentRag.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { sendAgentAlertEmail } from "../../utils/mailer.js";

const CAPABILITY_GUIDANCE = {
  retrieve_information:
    "Retrieve Information: Search attached folders/knowledge sources accurately and cite document names.",
  analyse_data:
    "Analyse Data: Compare metrics, spot patterns, and break down key numbers clearly.",
  identify_risks:
    "Identify Risks: Proactively flag anomalies, missing data, compliance gaps, or red flags.",
  forecast_outcomes:
    "Forecast Outcomes: Highlight short-term trends, projections, and upcoming risks.",
  recommend_actions:
    "Recommend Actions: Provide concrete next steps and offer or assign follow-up work tasks.",
  generate_reports:
    "Generate Reports: Use generate_structured_report when the user asks for a formal report (Profitability, Due Diligence, Risk, Executive Brief).",
  execute_tasks:
    "Execute Tasks: Carry out authorised system actions (assigning tasks, sending alerts) via tools.",
  automate_workflows:
    "Automate Workflows: Evaluate active automation rules and propose/trigger matching actions.",
  monitor_alert:
    "Monitor & Alert: Watch thresholds and send email alerts via send_email_alert when requested.",
  follow_up_escalate:
    "Follow-up & Escalate: Use get_pending_actions to check open tasks and escalate/follow up.",
};

export function buildCapabilityDirectives(agent) {
  const caps = agent?.capabilities || [];
  if (!caps.length) return "";
  const lines = caps.map((c) => `- ${CAPABILITY_GUIDANCE[c] || c}`);
  return `Active Capabilities (follow these strictly):\n${lines.join("\n")}`;
}

export function getAgentToolDefinitions(agent) {
  const caps = new Set(agent?.capabilities || []);
  const hasCap = (id) => caps.size === 0 || caps.has(id);

  const tools = [];

  if (hasCap("retrieve_information") || hasCap("analyse_data")) {
    tools.push({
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
    });
  }

  if (hasCap("retrieve_information") || hasCap("forecast_outcomes") || hasCap("analyse_data") || hasCap("monitor_alert")) {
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
        name: "generate_structured_report",
        description:
          "Generate a detailed, multi-section structured report with custom section headings tailored directly to the user's question. Provide 4 to 6 thorough, data-backed points per section.",
        parameters: {
          type: "object",
          properties: {
            reportTitle: { type: "string", description: "Title of the report matching the user's request" },
            reportType: { type: "string", description: "Report category, e.g. Profitability, Due Diligence, Risk, Valuation" },
            executiveSummary: { type: "string", description: "Detailed 3-4 sentence executive summary with key numbers" },
            highlights: {
              type: "array",
              description: "3 to 4 key KPI highlight metrics extracted from the sources (e.g. Revenue: $392.8B, Margin: 33.5%)",
              items: {
                type: "object",
                properties: {
                  label: { type: "string", description: "Short metric name" },
                  value: { type: "string", description: "Formatted metric value" },
                },
                required: ["label", "value"],
              },
            },
            sections: {
              type: "array",
              description: "4 to 6 topic-specific sections whose headings are chosen dynamically based on the user's question (never generic headings)",
              items: {
                type: "object",
                properties: {
                  heading: { type: "string", description: "Specific heading tailored to the user's question" },
                  points: {
                    type: "array",
                    items: { type: "string" },
                    description: "4 to 6 detailed point-by-point facts, numbers, and analysis for this section",
                  },
                },
                required: ["heading", "points"],
              },
            },
            sourcesCited: {
              type: "array",
              items: { type: "string" },
              description: "Exact document filenames, APIs, or connectors used to build this report",
            },
          },
          required: ["reportTitle", "reportType", "executiveSummary", "sections"],
        },
      },
    });
  }

  if (hasCap("recommend_actions") || hasCap("execute_tasks") || hasCap("follow_up_escalate")) {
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

  if (hasCap("monitor_alert") || hasCap("execute_tasks") || hasCap("automate_workflows")) {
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

  return tools;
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

export async function executeAgentTool({
  actor,
  agent,
  chatId,
  toolName,
  args = {},
  skipApproval = false,
}) {
  const agentId = agent._id.toString();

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

  if (toolName === "generate_structured_report") {
    const title = String(args.reportTitle || "Agent Report").trim();
    const type = String(args.reportType || "Analysis").trim();
    const sections = Array.isArray(args.sections)
      ? args.sections
          .filter((s) => s?.heading && Array.isArray(s?.points))
          .map((s) => ({
            heading: String(s.heading).trim(),
            points: s.points.map((p) => String(p).trim()).filter(Boolean),
          }))
      : [];
    const highlights = Array.isArray(args.highlights)
      ? args.highlights
          .filter((h) => h?.label && h?.value)
          .slice(0, 4)
          .map((h) => ({ label: String(h.label).trim(), value: String(h.value).trim() }))
      : [];
    const sourcesCited = Array.isArray(args.sourcesCited)
      ? args.sourcesCited.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const report = {
      title,
      reportType: type,
      executiveSummary: String(args.executiveSummary || "").trim(),
      highlights,
      sections,
      sourcesCited,
      keyFindings: Array.isArray(args.keyFindings) ? args.keyFindings : [],
      recommendations: Array.isArray(args.recommendations) ? args.recommendations : [],
      generatedAt: new Date().toISOString(),
    };
    return {
      report,
      step: {
        icon: "📊",
        label: `Generated ${type} Report`,
        detail: `${title} (${sections.length} sections)`,
      },
      output: JSON.stringify({
        ok: true,
        ...report,
        note: "A detailed multi-section downloadable report card is attached automatically. Keep your chat message to a 1-2 line summary.",
      }),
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

  if (toolName === "assign_work_task") {
    const users = await agentActionService.listAssignees(actor, agentId);
    const q = String(args.assigneeQuery || "").trim().toLowerCase();
    const target = users.find(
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

    if (agent.requireHumanApproval !== false && !skipApproval) {
      const summary = `Assign task "${title}" to ${targetLabel}`;
      return {
        pendingApproval: {
          toolName: "assign_work_task",
          summary,
          args: { title, description, assigneeQuery: target.id, targetLabel },
          status: "pending",
        },
        step: { icon: "⏸️", label: "Approval Required", detail: summary },
        output: JSON.stringify({
          status: "waiting_for_approval",
          summary,
        }),
      };
    }

    const { action } = await agentActionService.create(actor, agentId, {
      title,
      description,
      assignedTo: target.id,
      chatId,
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
      const summary = `Send email "${subject}" to ${toEmail}`;
      return {
        pendingApproval: {
          toolName: "send_email_alert",
          summary,
          args: { toEmail, subject, body },
          status: "pending",
        },
        step: { icon: "⏸️", label: "Approval Required", detail: summary },
        output: JSON.stringify({
          status: "waiting_for_approval",
          summary,
        }),
      };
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

  return {
    step: { icon: "⚠️", label: `Unknown tool: ${toolName}`, detail: "" },
    output: JSON.stringify({ error: `Unknown tool: ${toolName}` }),
  };
}
