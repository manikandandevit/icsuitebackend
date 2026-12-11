import { agentActionService } from "./agentAction.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { sendAgentAlertEmail } from "../../utils/mailer.js";

export function getAgentToolDefinitions(agent) {
  const caps = new Set(agent?.capabilities || []);
  const hasCap = (id) => caps.size === 0 || caps.has(id);

  const tools = [
    {
      type: "function",
      function: {
        name: "get_district_weather",
        description:
          "Fetch live weather, temperature, humidity, rainfall, and 3-day forecast for any district or city name (e.g. Madurai, Thanjavur, Chennai, Coimbatore).",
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
    },
    {
      type: "function",
      function: {
        name: "list_team_assignees",
        description:
          "List the team members who have access to this agent so you can assign work tasks to the right person.",
        parameters: {
          type: "object",
          properties: {},
        },
      },
    },
  ];

  if (hasCap("recommend_actions") || hasCap("execute_tasks") || hasCap("follow_up_escalate")) {
    tools.push({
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
