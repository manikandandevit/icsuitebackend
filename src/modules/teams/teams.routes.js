import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { teamsController } from "./teams.controller.js";
import { createTeamUserSchema, updateTeamUserSchema } from "./teams.validation.js";

const router = Router();

router.use(requireAuth);

router.get("/", requirePermission("teams_permission", "view"), teamsController.list);
router.post(
  "/",
  requirePermission("teams_permission", "add"),
  validate(createTeamUserSchema),
  teamsController.create
);
router.patch(
  "/:id",
  requirePermission("teams_permission", "edit"),
  validate(updateTeamUserSchema),
  teamsController.update
);
router.delete("/:id", requirePermission("teams_permission", "delete"), teamsController.remove);

export default router;
