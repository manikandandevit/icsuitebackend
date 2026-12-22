import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { riskTierService } from "./riskTier.service.js";

const audit = (req, action, tier) =>
  auditLogService.record({
    req,
    actorId: req.user.id,
    module: "SETTINGS",
    action,
    target: `${tier.level} (${tier.risk} risk)`,
    status: "SUCCESS",
  });

export const riskTierController = {
  async options(req, res) {
    sendSuccess(res, await riskTierService.options());
  },

  async list(req, res) {
    sendSuccess(res, await riskTierService.list());
  },

  async create(req, res) {
    const tier = await riskTierService.create(req.body);
    await audit(req, "Risk Tier Added", tier);
    sendSuccess(res, tier, "Tier added", 201);
  },

  async update(req, res) {
    const tier = await riskTierService.update(req.params.id, req.body);
    await audit(req, "Risk Tier Updated", tier);
    sendSuccess(res, tier, "Tier saved");
  },

  async remove(req, res) {
    const tier = await riskTierService.remove(req.params.id);
    await audit(req, "Risk Tier Deleted", tier);
    sendSuccess(res, tier, "Tier deleted");
  },
};
