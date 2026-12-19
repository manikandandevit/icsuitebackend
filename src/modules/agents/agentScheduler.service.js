import { nextRun } from "../../utils/schedule.js";
import { sendAgentAlertEmail } from "../../utils/mailer.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { User } from "../auth/auth.model.js";
import { Agent } from "./agent.model.js";
import { AgentAction } from "./agentAction.model.js";
import { taskEmailText } from "./agentTools.service.js";
import { agentWorkspaceService } from "./agentWorkspace.service.js";

const CHECK_EVERY_MS = 60 * 1000;
// More agents than this wait for the next minute, so a busy hour cannot overload the server
const MAX_RUNS_PER_CHECK = 5;
const MAX_EMAILS_PER_CHECK = 50;

const READY = { isActive: true, "approval.status": { $nin: ["pending", "rejected"] } };

// Sets the next time before the run starts, so one time never runs twice, even with several servers
async function takeDueAgent(now) {
  const due = { ...READY, executionMode: { $ne: "on_demand" }, "schedule.nextRunAt": { $ne: null, $lte: now } };
  const agent = await Agent.findOne(due).sort({ "schedule.nextRunAt": 1 }).select("name userId schedule").lean();
  if (!agent) return null;
  const { modifiedCount } = await Agent.updateOne(
    { _id: agent._id, "schedule.nextRunAt": agent.schedule.nextRunAt },
    { $set: { "schedule.nextRunAt": nextRun(agent.schedule, now), "schedule.lastRunAt": now } }
  );
  return { agent, taken: modifiedCount === 1 };
}

export async function runDueAgents(now = new Date()) {
  for (let i = 0; i < MAX_RUNS_PER_CHECK; i++) {
    const next = await takeDueAgent(now);
    if (!next) return;
    if (!next.taken) continue;
    const { agent } = next;
    try {
      // The agent works with the access of its creator
      const owner = await User.findById(agent.userId);
      if (owner?.isActive) await agentWorkspaceService.runAgent(owner, agent._id.toString(), "schedule");
    } catch (err) {
      console.error(`[agent scheduler] "${agent.name}" did not run: ${err.message}`);
    }
  }
}

const USER = "userName email";

// Sends one kind of task email. The field is set first, so nobody gets the same email twice.
async function emailTasks({ filter, field, now, recipients, subject, intro }) {
  const tasks = await AgentAction.find({ ...filter, status: "pending", [field]: null })
    .limit(MAX_EMAILS_PER_CHECK)
    .populate("assignedTo", USER)
    .populate("assignedBy", USER)
    .populate({ path: "agentId", select: "name userId", populate: { path: "userId", select: USER } })
    .lean();
  for (const task of tasks) {
    const { modifiedCount } = await AgentAction.updateOne({ _id: task._id, status: "pending", [field]: null }, { $set: { [field]: now } });
    const to = [...new Set(recipients(task).map((u) => u?.email).filter(Boolean))];
    if (!modifiedCount || !to.length) continue;
    let status = "SUCCESS";
    try {
      await sendAgentAlertEmail(to.join(", "), `${subject}: ${task.title}`, taskEmailText(task, task.agentId.name, intro(task)));
    } catch (err) {
      status = "FAILED";
      console.error(`[agent scheduler] email about "${task.title}" was not sent: ${err.message}`);
    }
    await auditLogService.record({
      actorId: task.assignedBy?._id,
      module: "INTELLIGENT_HUB",
      action: field === "remindedAt" ? "Task Reminder" : "Task Escalated",
      target: `${task.title} (${task.agentId.name})`,
      status,
    });
  }
}

// Follow-up & escalate: a reminder before the due date, and an email to everyone involved after it
export async function followUpTasks(now = new Date()) {
  const agentId = { $in: await Agent.distinct("_id", { ...READY, $or: [{ capabilities: "follow_up_escalate" }, { capabilities: { $size: 0 } }] }) };
  await emailTasks({
    filter: { agentId, remindAt: { $ne: null, $lte: now }, dueAt: { $gt: now } },
    field: "remindedAt",
    now,
    recipients: (task) => [task.assignedTo],
    subject: "Reminder",
    intro: () => "This task is due soon.",
  });
  await emailTasks({
    filter: { agentId, dueAt: { $ne: null, $lte: now } },
    field: "escalatedAt",
    now,
    recipients: (task) => [task.assignedTo, task.assignedBy, task.agentId.userId],
    subject: "Late task",
    intro: (task) => `This task was not completed on time. It is assigned to ${task.assignedTo?.userName || "a deleted user"}.`,
  });
}

export function startAgentScheduler() {
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    for (const job of [followUpTasks, runDueAgents]) {
      await job().catch((err) => console.error(`[agent scheduler] ${err.message}`));
    }
    busy = false;
  };
  setInterval(check, CHECK_EVERY_MS);
  console.log("Agent scheduler started");
}
