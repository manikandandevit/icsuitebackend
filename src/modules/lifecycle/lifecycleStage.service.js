import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { ApprovalFlow } from "../approval-flow/approvalFlow.model.js";
import { LifecycleStage } from "./lifecycleStage.model.js";

const toDto = (s) => ({
  id: s._id.toString(),
  name: s.name,
  order: s.order,
  description: s.description || "",
  isActive: Boolean(s.isActive),
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});

const keyOf = (name) => name.trim().toLowerCase();

async function ensureUnique({ name, order }, exceptId = null) {
  const others = exceptId ? { _id: { $ne: exceptId } } : {};
  if (name !== undefined && (await LifecycleStage.exists({ ...others, nameKey: keyOf(name) }))) {
    throw ApiError.conflict(`"${name}" already exists`);
  }
  if (order !== undefined && (await LifecycleStage.exists({ ...others, order }))) {
    throw ApiError.conflict(`Another stage already has order ${order}`);
  }
}

async function findStage(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw ApiError.notFound("Stage not found");
  const stage = await LifecycleStage.findById(id);
  if (!stage) throw ApiError.notFound("Stage not found");
  return stage;
}

export const lifecycleStageService = {
  async list() {
    const rows = await LifecycleStage.find().sort({ order: 1 }).lean();
    return rows.map(toDto);
  },

  async create(body) {
    await ensureUnique(body);
    const last = await LifecycleStage.findOne().sort({ order: -1 }).select("order").lean();
    const order = body.order ?? (last?.order || 0) + 1;
    return toDto(await LifecycleStage.create({ ...body, order, nameKey: keyOf(body.name) }));
  },

  async update(id, body) {
    const stage = await findStage(id);
    await ensureUnique(body, stage._id);
    if (body.name !== undefined) stage.nameKey = keyOf(body.name);
    Object.assign(stage, body);
    return toDto(await stage.save());
  },

  async remove(id) {
    const stage = await findStage(id);
    // A stage given to an approver must be taken off the Approvers Flow first
    if (await ApprovalFlow.exists({ "steps.stageIds": stage._id })) {
      throw ApiError.conflict(`"${stage.name}" is given to an approver in the Approvers Flow. Remove it there first.`);
    }
    await stage.deleteOne();
    return toDto(stage);
  },
};
