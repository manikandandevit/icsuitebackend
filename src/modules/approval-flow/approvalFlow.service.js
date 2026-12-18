import { z } from "zod";
import { ApiError } from "../../utils/ApiError.js";
import { User } from "../auth/auth.model.js";
import { resolveUserPermissions } from "../permissions/permissions.constants.js";
import { ApprovalFlow } from "./approvalFlow.model.js";

const MAX_APPROVERS = 10;

export const updateApprovalFlowSchema = z.object({
  approverIds: z
    .array(z.string().regex(/^[a-f\d]{24}$/i, "Invalid user"))
    .min(1, "Pick at least one approver")
    .max(MAX_APPROVERS, `At most ${MAX_APPROVERS} approvers`)
    .refine((ids) => new Set(ids).size === ids.length, "The same user is picked twice"),
});

const savedIds = async () => {
  const flow = await ApprovalFlow.findOne({ key: "default" }).lean();
  return (flow?.approverIds || []).map(String);
};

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
    const ids = await savedIds();
    const people = new Map((await findPeople({ _id: { $in: ids } })).map((u) => [u._id.toString(), toPerson(u)]));
    return {
      approvers: ids.map(
        (id) => people.get(id) || { id, userName: "Deleted user", email: "", roleName: "", can: { view: false, move: false, approve: false, reject: false } }
      ),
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

  async update(userId, { approverIds }) {
    const active = await User.countDocuments({ _id: { $in: approverIds }, isActive: true });
    if (active !== approverIds.length) throw ApiError.badRequest("Every approver must be an active user");
    await ApprovalFlow.findOneAndUpdate({ key: "default" }, { $set: { approverIds, updatedBy: userId } }, { upsert: true });
    return this.get();
  },

  // Approval state of an agent that is being created. It keeps its own copy of the approvers,
  // so changing the flow later does not touch agents that are already waiting.
  async forNewAgent() {
    const ids = await savedIds();
    return { status: ids.length ? "pending" : "approved", steps: ids.map((approverId) => ({ approverId })) };
  },
};
