export const PERMISSION_ACTIONS = ["view", "add", "edit", "download", "delete", "move", "approve", "reject"];

// One entry per sidebar page (Settings has one per inner tab). Only the listed actions can be given.
export const PERMISSION_MODULES = [
  { key: "command_center", label: "Command Center", actions: ["view", "add", "edit", "delete"] },
  { key: "intelligent_hub", label: "Intelligent Hub", actions: ["view", "add", "edit", "delete"] },
  { key: "knowledge_source", label: "Knowledge Source", actions: ["view", "add"] },
  { key: "upload_document", label: "Upload Document", actions: ["view", "add", "download", "delete"] },
  { key: "reports", label: "Reports", actions: ["view", "download", "delete"] },
  { key: "actions", label: "Actions", actions: ["view"] },
  { key: "approval_governance", label: "Approval & Governance", actions: ["view", "move", "approve", "reject"] },
  { key: "teams_permission", label: "Teams & Permission", actions: ["view", "add", "edit", "delete"] },
  { key: "audit_log", label: "Audit Log", actions: ["view", "delete"] },
  { key: "settings_ai", label: "Settings - AI Models", actions: ["view", "edit"] },
  { key: "settings_tokens", label: "Settings - Token Usage", actions: ["view"] },
  { key: "settings_global", label: "Settings - Logo & Color", actions: ["view", "edit"] },
];

const toActions = (mod, entry) =>
  Object.fromEntries(PERMISSION_ACTIONS.map((a) => [a, mod.actions.includes(a) && Boolean(entry?.[a])]));

// Roles saved before Upload Document and Reports had their own rows keep the access they had,
// until someone saves the role again. Settings starts closed.
function entryBeforeOwnRow(key, get) {
  const source = get("knowledge_source");
  if (key === "upload_document") {
    return { view: source?.view, add: source?.add, download: source?.view, delete: source?.add };
  }
  if (key === "reports" && PERMISSION_MODULES.some((m) => get(m.key)?.view)) {
    return { view: true, download: true, delete: true };
  }
  return null;
}

// Full permission table of a role: every module with every action as true or false
export function resolveRolePermissions(role) {
  const raw = role?.permissions;
  const get = (key) => (raw instanceof Map ? raw.get(key) : raw?.[key]);
  return Object.fromEntries(
    PERMISSION_MODULES.map((mod) => [mod.key, toActions(mod, get(mod.key) ?? entryBeforeOwnRow(mod.key, get))])
  );
}

export function resolveUserPermissions(user) {
  if (user.typeofUser !== "superadmin") return resolveRolePermissions(user.role);
  const all = Object.fromEntries(PERMISSION_ACTIONS.map((a) => [a, true]));
  return Object.fromEntries(PERMISSION_MODULES.map((mod) => [mod.key, toActions(mod, all)]));
}
