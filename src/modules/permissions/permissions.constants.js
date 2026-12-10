export const PERMISSION_MODULES = [
  { key: "command_center", label: "Command Center", actions: ["view", "add", "edit", "delete"] },
  { key: "intelligent_hub", label: "Intelligent Hub", actions: ["view", "add", "edit", "delete"] },
  { key: "teams_permission", label: "Teams & Permission", actions: ["view", "add", "edit", "delete"] },
  { key: "audit_log", label: "Audit Log", actions: ["view", "delete"] },
  { key: "knowledge_source", label: "Knowledge Source", actions: ["view", "add"] },
];

export const FULL_MODULE_PERMISSION = {
  view: true,
  add: true,
  edit: true,
  delete: true,
};

export const EMPTY_MODULE_PERMISSION = {
  view: false,
  add: false,
  edit: false,
  delete: false,
};

export function resolveUserPermissions(user) {
  const result = {};
  if (user.typeofUser === "superadmin") {
    for (const mod of PERMISSION_MODULES) {
      result[mod.key] = {
        view: mod.actions.includes("view"),
        add: mod.actions.includes("add"),
        edit: mod.actions.includes("edit"),
        delete: mod.actions.includes("delete"),
      };
    }
    return result;
  }

  const raw = user.role?.permissions;
  for (const mod of PERMISSION_MODULES) {
    const entry =
      raw instanceof Map ? raw.get(mod.key) : raw?.[mod.key];
    result[mod.key] = {
      view: Boolean(entry?.view),
      add: Boolean(entry?.add),
      edit: Boolean(entry?.edit),
      delete: Boolean(entry?.delete),
    };
  }
  return result;
}
