import { z } from "zod";
import { PERMISSION_MODULES } from "./permissions.constants.js";

const validKeys = new Set(PERMISSION_MODULES.map((m) => m.key));

const modulePermSchema = z.object({
  view: z.boolean(),
  add: z.boolean(),
  edit: z.boolean(),
  delete: z.boolean(),
});

export const updatePermissionsSchema = z.object({
  permissions: z.record(z.string(), modulePermSchema).refine(
    (obj) => Object.keys(obj).every((k) => validKeys.has(k)),
    "Invalid permission module key"
  ),
});
