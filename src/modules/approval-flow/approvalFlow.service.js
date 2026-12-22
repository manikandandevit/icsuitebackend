import { z } from "zod";
import { ApiError } from "../../utils/ApiError.js";
import { User } from "../auth/auth.model.js";
import { resolveUserPermissions } from "../permissions/permissions.constants.js";
import { LifecycleStage } from "../lifecycle/lifecycleStage.model.js";
import { ApprovalFlow } from "./approvalFlow.model.js";

const MAX_APPROVERS = 30;
const id = (what) => z.string().regex(/^[a-f\d]{24}$/i, `Invalid ${what}`);

// One row per lifecycle stage: who approves it. The same person can have several rows.
export const updateApprovalFlowSchema = z.object({
  steps: z
    .array(z.object({ approverId: id("user"), stageId: id("stage") }))
    .min(1, "Add at least one approver")
    .max(MAX_APPROVERS, `At most ${MAX_APPROVERS} approvers`)
    .refine((steps) => new Set(steps.map((s) => s.stageId)).size === steps.length, "A stage can be given to one approver only"),
});

// The saved approval steps in order, each with its stage id. A step saved with several stages becomes one step per stage.
async function savedSteps() {
  const flow = await ApprovalFlow.findOne({ key: "default" }).lean();
  if (flow?.steps?.length) {
    return flow.steps.flatMap((s) => {
      const stageIds = (s.stageIds || []).map(String);
      return stageIds.length ? stageIds.map((sid) => ({ approverId: String(s.approverId), stageIds: [sid] })) : [{ approverId: String(s.approverId), stageIds: [] }];
    });
  }
  return (flow?.approverIds || []).map((approverId) => ({ approverId: String(approverId), stageIds: [] }));
}

const savedIds = async () => (await savedSteps()).map((s) => s.approverId);

function governanceRights(user) {
  const { view, move, approve, reject } = resolveUserPermissions(user).approval_governance;
  if (user.typeofUser !== "superadmin" && !user.role?.isActive) return { view: false, move: false, approve: false, reject: false };
  return { view, move, approve, reject };
}

const toPerson = (u) => ({
  id: u._id.toString(),
  userName: u.userName,
  email: u.email,
  roleName: u.typeofUser === "superadmin" ? "Superadmin" : u.role?.name || "No role",
  // What this user may do on the Approval & Governance page: view, move, approve, reject
  can: governanceRights(u),
});

const findPeople = (filter) =>
  User.find(filter).sort({ userName: 1 }).select("userName email typeofUser role").populate("role", "name permissions isActive").lean();

export const approvalFlowService = {
  // The approvers in order
  async get() {
    const steps = await savedSteps();
    const ids = steps.map((s) => s.approverId);
    const [users, stageRows] = await Promise.all([
      findPeople({ _id: { $in: ids } }),
      LifecycleStage.find({ _id: { $in: steps.flatMap((s) => s.stageIds) } }).select("name order").lean(),
    ]);
    const people = new Map(users.map((u) => [u._id.toString(), toPerson(u)]));
    const stages = new Map(stageRows.map((st) => [st._id.toString(), { id: st._id.toString(), name: st.name, order: st.order }]));
    return {
      approvers: steps.map(({ approverId, stageIds }) => ({
        ...(people.get(approverId) || { id: approverId, userName: "Deleted user", email: "", roleName: "", can: { view: false, move: false, approve: false, reject: false } }),
        stages: stageIds.map((sid) => stages.get(sid)).filter(Boolean).sort((a, b) => a.order - b.order),
      })),
    };
  },

  // Moving to the next approver and the final approval are separate permissions
  async ensureCan(actor, action) {
    const [user] = await findPeople({ _id: { $in: [actor.id] } });
    if (!user || !governanceRights(user)[action]) throw ApiError.forbidden("You do not have permission for this action");
  },

  // Everyone who can be picked as approver
  async people() {
    return (await findPeople({ isActive: true })).map(toPerson);
  },

  // Steps are approved in the order of their lifecycle stage
  async update(userId, { steps }) {
    const people = [...new Set(steps.map((s) => s.approverId))];
    const stageIds = steps.map((s) => s.stageId);
    const [active, stageRows] = await Promise.all([
      User.countDocuments({ _id: { $in: people }, isActive: true }),
      LifecycleStage.find({ _id: { $in: stageIds }, isActive: true }).select("order").lean(),
    ]);
    if (active !== people.length) throw ApiError.badRequest("Every approver must be an active user");
    if (stageRows.length !== stageIds.length) throw ApiError.badRequest("A selected stage was deleted or made inactive. Select the stages again.");
    const orderOf = new Map(stageRows.map((st) => [st._id.toString(), st.order]));
    const sorted = steps
      .map((s) => ({ approverId: s.approverId, stageIds: [s.stageId] }))
      .sort((a, b) => orderOf.get(a.stageIds[0]) - orderOf.get(b.stageIds[0]));
    await ApprovalFlow.findOneAndUpdate(
      { key: "default" },
      { $set: { steps: sorted, approverIds: sorted.map((s) => s.approverId), updatedBy: userId } },
      { upsert: true }
    );
    return this.get();
  },

  // Approval state of an agent that is being created. It keeps its own copy of the approvers,
  // so changing the flow later does not touch agents that are already waiting.
  async forNewAgent() {
    const steps = await savedSteps();
    const stages = await LifecycleStage.find({ _id: { $in: steps.flatMap((s) => s.stageIds) } }).select("name").lean();
    const nameOf = new Map(stages.map((st) => [st._id.toString(), st.name]));
    return {
      status: steps.length ? "pending" : "approved",
      steps: steps.map((s) => ({ approverId: s.approverId, stageName: s.stageIds.map((sid) => nameOf.get(sid)).filter(Boolean).join(", ") })),
    };
  },
};
