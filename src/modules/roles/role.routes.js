import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { roleController } from "./role.controller.js";
import { createRoleSchema, updateRoleSchema } from "./role.validation.js";

const router = Router();

router.use(requireAuth);

router.get("/", requirePermission("teams_permission", "view"), roleController.list);
router.post(
  "/",
  requirePermission("teams_permission", "add"),
  validate(createRoleSchema),
  roleController.create
);
router.patch(
  "/:id",
  requirePermission("teams_permission", "edit"),
  validate(updateRoleSchema),
  roleController.update
);
router.delete("/:id", requirePermission("teams_permission", "delete"), roleController.remove);

export default router;
