import dns from "node:dns";

// Use Google/Cloudflare DNS so MongoDB Atlas (mongodb+srv) lookups work on Windows
dns.setServers(["8.8.8.8", "1.1.1.1"]);

import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import app from "./app.js";
import { startAgentScheduler } from "./modules/agents/agentScheduler.service.js";

connectDB()
  .then(() => {
    app.listen(env.port, () => console.log(`Server running on http://localhost:${env.port}`));
    startAgentScheduler();
  })
  .catch((err) => {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  });
