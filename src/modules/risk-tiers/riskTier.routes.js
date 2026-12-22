import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { riskTierController } from "./riskTier.controller.js";
import { createRiskTierSchema, updateRiskTierSchema } from "./riskTier.validation.js";

const router = Router();

router.use(requireAuth);

// Anyone signed in can pick a tier for an agent they make
router.get("/options", riskTierController.options);
router.get("/", requirePermission("teams_permission", "view"), riskTierController.list);
router.post("/", requirePermission("teams_permission", "add"), validate(createRiskTierSchema), riskTierController.create);
router.patch("/:id", requirePermission("teams_permission", "edit"), validate(updateRiskTierSchema), riskTierController.update);
router.delete("/:id", requirePermission("teams_permission", "delete"), riskTierController.remove);

export default router;
