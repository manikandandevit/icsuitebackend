import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import authRoutes from "./modules/auth/auth.routes.js";
import profileRoutes from "./modules/profile/profile.routes.js";
import accountSecurityRoutes from "./modules/account-security/accountSecurity.routes.js";
import roleRoutes from "./modules/roles/role.routes.js";
import teamsRoutes from "./modules/teams/teams.routes.js";
import permissionsRoutes from "./modules/permissions/permissions.routes.js";
import auditLogRoutes from "./modules/audit-logs/auditLog.routes.js";
import knowledgeSourceRoutes from "./modules/knowledge-source/knowledgeSource.routes.js";
import agentRoutes from "./modules/agents/agent.routes.js";
import settingsRoutes from "./modules/settings/aiSettings.routes.js";
import approvalFlowRoutes from "./modules/approval-flow/approvalFlow.routes.js";
import { notFoundHandler, errorHandler } from "./middlewares/error.middleware.js";

const app = express();

app.use(cors({ origin: env.clientUrl, credentials: true }));
app.use(express.json({ limit: "15mb" }));
app.use(cookieParser());

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

// Each feature module plugs in here
app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/account-security", accountSecurityRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/teams", teamsRoutes);
app.use("/api/permissions", permissionsRoutes);
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/knowledge-source", knowledgeSourceRoutes);
app.use("/api/agents", agentRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/approval-flow", approvalFlowRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
