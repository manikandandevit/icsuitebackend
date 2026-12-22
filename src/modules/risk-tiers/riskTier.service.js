import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { RiskTier } from "./riskTier.model.js";

const toDto = (t) => ({
  id: t._id.toString(),
  level: t.level,
  risk: t.risk,
  description: t.description || "",
  isActive: Boolean(t.isActive),
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

const keyOf = (level) => level.trim().toLowerCase();
// "Tier 2" before "Tier 10"
const byLevel = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

async function ensureUniqueLevel(level, exceptId = null) {
  const taken = await RiskTier.exists({ levelKey: keyOf(level), ...(exceptId && { _id: { $ne: exceptId } }) });
  if (taken) throw ApiError.conflict(`"${level}" already exists`);
}

async function findTier(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw ApiError.notFound("Tier not found");
  const tier = await RiskTier.findById(id);
  if (!tier) throw ApiError.notFound("Tier not found");
  return tier;
}

export const riskTierService = {
  /** Active tiers, for picking one when an agent is made */
  async options() {
    const rows = await RiskTier.find({ isActive: true }).lean();
    return rows.sort((a, b) => byLevel.compare(a.level, b.level)).map(toDto);
  },

  async list() {
    const rows = await RiskTier.find().lean();
    return rows.sort((a, b) => byLevel.compare(a.level, b.level)).map(toDto);
  },

  async create(body) {
    await ensureUniqueLevel(body.level);
    return toDto(await RiskTier.create({ ...body, levelKey: keyOf(body.level) }));
  },

  async update(id, body) {
    const tier = await findTier(id);
    if (body.level !== undefined) {
      await ensureUniqueLevel(body.level, tier._id);
      tier.levelKey = keyOf(body.level);
    }
    Object.assign(tier, body);
    return toDto(await tier.save());
  },

  async remove(id) {
    const tier = await findTier(id);
    await tier.deleteOne();
    return toDto(tier);
  },
};
