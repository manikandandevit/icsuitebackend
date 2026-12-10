import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { permissionsController } from "./permissions.controller.js";
import { updatePermissionsSchema } from "./permissions.validation.js";

const router = Router();

router.use(requireAuth);

router.get(
  "/modules",
  requirePermission("teams_permission", "view"),
  permissionsController.getModules
);
router.get(
  "/:roleId",
  requirePermission("teams_permission", "view"),
  permissionsController.getByRoleId
);
router.put(
  "/:roleId",
  requirePermission("teams_permission", "edit"),
  validate(updatePermissionsSchema),
  permissionsController.updateByRoleId
);

export default router;
