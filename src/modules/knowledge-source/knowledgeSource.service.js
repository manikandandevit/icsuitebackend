import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { KnowledgeConnection } from "./knowledgeSource.model.js";
import { CustomApiConnection } from "./customApi.model.js";
import { DocumentChunk } from "./documentChunk.model.js";
import { DocumentFolder } from "./documentFolder.model.js";
import { documentRagService } from "./documentRag.service.js";
import { InternalDocument } from "./internalDocument.model.js";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads", "documents");

const PROVIDERS = [
  "google_drive",
  "google_slides",
  "google_weather",
  "google_solar",
  "google_elevation",
  "google_air_quality",
  "google_pollen",
  "google_earth_engine",
  "acra",
  "crif_bizinsights",
  "workday",
];

const DEMO_PROVIDERS = ["acra", "crif_bizinsights", "workday"];

const PROVIDER_SCOPES = {
  google_drive: [
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_slides: [
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/presentations.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_weather: [
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_solar: [
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_elevation: [
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_air_quality: [
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_pollen: [
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_earth_engine: [
    "https://www.googleapis.com/auth/earthengine.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
};

function assertGoogleConfig() {
  if (!env.google.clientId || !env.google.clientSecret) {
    throw ApiError.internal("Google OAuth is not configured in backend/.env");
  }
}

async function getValidAccessToken(userId, provider) {
  const conn = await KnowledgeConnection.findOne({ userId, provider }).select(
    "+accessToken +refreshToken"
  );
  if (!conn) {
    throw ApiError.badRequest(`${provider.replace("_", " ")} is not connected`);
  }

  if (conn.expiresAt > new Date(Date.now() + 60 * 1000)) {
    return conn.accessToken;
  }

  if (!conn.refreshToken) {
    throw ApiError.unauthorized("Google session expired. Please reconnect.");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.google.clientId,
      client_secret: env.google.clientSecret,
      refresh_token: conn.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw ApiError.unauthorized("Failed to refresh Google token. Please reconnect.");
  }

  conn.accessToken = data.access_token;
  conn.expiresAt = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000);
  await conn.save();
  return conn.accessToken;
}

export const knowledgeSourceService = {
  async getStatus(userId) {
    const conns = await KnowledgeConnection.find({ userId }).lean();
    const map = {};
    for (const p of PROVIDERS) {
      const found = conns.find((c) => c.provider === p);
      map[p] = {
        connected: Boolean(found),
        connectedEmail: found?.connectedEmail || "",
        connectedAt: found?.updatedAt || null,
      };
    }
    return map;
  },

  getGoogleAuthUrl(userId, provider) {
    if (!PROVIDERS.includes(provider)) {
      throw ApiError.badRequest("Invalid provider");
    }
    assertGoogleConfig();

    const state = jwt.sign(
      { sub: userId, provider, type: "google_oauth_state" },
      env.jwtPrivateKey,
      { algorithm: "ES256", expiresIn: "10m" }
    );

    const params = new URLSearchParams({
      client_id: env.google.clientId,
      redirect_uri: env.google.redirectUri,
      response_type: "code",
      scope: PROVIDER_SCOPES[provider].join(" "),
      access_type: "offline",
      prompt: "consent",
      state,
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async handleGoogleCallback({ code, state }) {
    if (!code || !state) {
      throw ApiError.badRequest("Missing OAuth code or state");
    }
    assertGoogleConfig();

    let payload;
    try {
      payload = jwt.verify(state, env.jwtPublicKey, { algorithms: ["ES256"] });
    } catch {
      throw ApiError.unauthorized("OAuth state expired. Please try again.");
    }

    if (payload.type !== "google_oauth_state" || !PROVIDERS.includes(payload.provider)) {
      throw ApiError.badRequest("Invalid OAuth state");
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.google.clientId,
        client_secret: env.google.clientSecret,
        redirect_uri: env.google.redirectUri,
        grant_type: "authorization_code",
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw ApiError.badRequest(
        tokenData.error_description || "Failed to exchange Google OAuth code"
      );
    }

    let connectedEmail = "";
    try {
      const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (userRes.ok) {
        const userInfo = await userRes.json();
        connectedEmail = userInfo.email || "";
      }
    } catch {
      // non-fatal
    }

    const updateFields = {
      connectedEmail,
      accessToken: tokenData.access_token,
      expiresAt: new Date(Date.now() + (Number(tokenData.expires_in) || 3600) * 1000),
    };
    if (tokenData.refresh_token) {
      updateFields.refreshToken = tokenData.refresh_token;
    }

    await KnowledgeConnection.findOneAndUpdate(
      { userId: payload.sub, provider: payload.provider },
      { $set: updateFields },
      { upsert: true, returnDocument: "after" }
    );

    return {
      userId: payload.sub,
      provider: payload.provider,
      connectedEmail,
    };
  },

  async listDriveFiles(userId) {
    const token = await getValidAccessToken(userId, "google_drive");
    const params = new URLSearchParams({
      pageSize: "15",
      fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
      q: "trashed = false",
    });
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw ApiError.badRequest(data?.error?.message || "Failed to fetch Google Drive files");
    }
    return data.files || [];
  },

  async listSlides(userId) {
    const token = await getValidAccessToken(userId, "google_slides");
    const params = new URLSearchParams({
      pageSize: "15",
      fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
      q: "mimeType = 'application/vnd.google-apps.presentation' and trashed = false",
    });
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw ApiError.badRequest(data?.error?.message || "Failed to fetch Google Slides");
    }
    return data.files || [];
  },

  async getWeather(userId, { lat = "13.0827", lon = "80.2707" }) {
    const headers = {};
    const params = new URLSearchParams({
      "location.latitude": String(lat),
      "location.longitude": String(lon),
    });

    if (env.google.apiKey) {
      params.set("key", env.google.apiKey);
    } else {
      const token = await getValidAccessToken(userId, "google_weather");
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(
      `https://weather.googleapis.com/v1/currentConditions:lookup?${params.toString()}`,
      { headers }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw ApiError.badRequest(
        data?.error?.message || "Google Weather API request failed (check API key / billing)"
      );
    }
    return data;
  },

  async disconnect(userId, provider) {
    if (!PROVIDERS.includes(provider)) {
      throw ApiError.badRequest("Invalid provider");
    }
    await KnowledgeConnection.findOneAndDelete({ userId, provider });
  },

  async connectDemoProvider(userId, provider) {
    if (!DEMO_PROVIDERS.includes(provider)) {
      throw ApiError.badRequest("Demo connect is only supported for ACRA, CRIF BizInsights and Workday");
    }
    await KnowledgeConnection.findOneAndUpdate(
      { userId, provider },
      {
        $set: {
          connectedEmail: "",
          accessToken: "demo-token",
          expiresAt: new Date("2099-12-31T00:00:00.000Z"),
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    return { provider, connected: true, connectedEmail: "" };
  },

  async listCustomApis(userId) {
    const items = await CustomApiConnection.find({ userId })
      .sort({ createdAt: -1 })
      .lean();
    return items.map((c) => ({
      id: c._id.toString(),
      name: c.name,
      endpoint: c.endpoint,
      method: c.method,
      authType: c.authType,
      headerName: c.headerName || "x-api-key",
      createdAt: c.createdAt,
    }));
  },

  async createCustomApi(userId, { name, endpoint, method = "GET", authType = "none", headerName = "x-api-key", apiKey = "" }) {
    if (!name?.trim() || !endpoint?.trim()) {
      throw ApiError.badRequest("Name and Endpoint URL are required");
    }
    if (!/^https?:\/\//i.test(endpoint.trim())) {
      throw ApiError.badRequest("Endpoint must start with http:// or https://");
    }
    const created = await CustomApiConnection.create({
      userId,
      name: name.trim(),
      endpoint: endpoint.trim(),
      method: method === "POST" ? "POST" : "GET",
      authType: ["none", "bearer", "api_key"].includes(authType) ? authType : "none",
      headerName: headerName?.trim() || "x-api-key",
      apiKey: apiKey || "",
    });
    return {
      id: created._id.toString(),
      name: created.name,
      endpoint: created.endpoint,
      method: created.method,
      authType: created.authType,
      headerName: created.headerName,
      createdAt: created.createdAt,
    };
  },

  async testCustomApi(userId, id) {
    const item = await CustomApiConnection.findOne({ _id: id, userId }).select("+apiKey");
    if (!item) throw ApiError.notFound("Custom API not found");

    const headers = { Accept: "application/json" };
    if (item.authType === "bearer" && item.apiKey) {
      headers.Authorization = `Bearer ${item.apiKey}`;
    } else if (item.authType === "api_key" && item.apiKey) {
      headers[item.headerName || "x-api-key"] = item.apiKey;
    }

    const res = await fetch(item.endpoint, {
      method: item.method,
      headers,
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // leave as text
    }
    return { status: res.status, ok: res.ok, body };
  },

  async deleteCustomApi(userId, id) {
    const deleted = await CustomApiConnection.findOneAndDelete({ _id: id, userId });
    if (!deleted) throw ApiError.notFound("Custom API not found");
    return deleted.name;
  },

  async listFolders(userId) {
    const [folders, counts] = await Promise.all([
      DocumentFolder.find({ userId }).sort({ createdAt: -1 }).lean(),
      InternalDocument.aggregate([
        { $match: { userId: new mongoose.Types.ObjectId(userId), folderId: { $ne: null } } },
        { $group: { _id: "$folderId", count: { $sum: 1 } } },
      ]),
    ]);
    const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
    return folders.map((f) => ({
      id: f._id.toString(),
      name: f.name,
      description: f.description || "",
      fileCount: countMap.get(f._id.toString()) || 0,
      createdAt: f.createdAt,
    }));
  },

  async createFolder(userId, { name, description = "" }) {
    const cleanName = String(name || "").trim();
    if (!cleanName) throw ApiError.badRequest("Folder name is required");
    const folder = await DocumentFolder.create({
      userId,
      name: cleanName.slice(0, 100),
      description: String(description || "").trim().slice(0, 300),
    });
    return {
      id: folder._id.toString(),
      name: folder.name,
      description: folder.description || "",
      fileCount: 0,
      createdAt: folder.createdAt,
    };
  },

  async deleteFolder(userId, id) {
    const folder = await DocumentFolder.findOneAndDelete({ _id: id, userId });
    if (!folder) throw ApiError.notFound("Folder not found");
    const docs = await InternalDocument.find({ userId, folderId: folder._id }).lean();
    for (const d of docs) {
      await fs.unlink(path.join(UPLOAD_DIR, d.storedName)).catch(() => {});
    }
    await DocumentChunk.deleteMany({ folderId: folder._id });
    await InternalDocument.deleteMany({ userId, folderId: folder._id });
    return folder.name;
  },

  async listDocuments(userId, folderId) {
    const filter = { userId };
    if (folderId) filter.folderId = folderId;
    const docs = await InternalDocument.find(filter)
      .sort({ createdAt: -1 })
      .lean();
    return docs.map((d) => ({
      id: d._id.toString(),
      folderId: d.folderId ? d.folderId.toString() : null,
      title: d.title,
      originalName: d.originalName,
      mimeType: d.mimeType,
      size: d.size,
      createdAt: d.createdAt,
    }));
  },

  async uploadDocument(userId, { title, fileName, mimeType, dataBase64, folderId = null }) {
    if (!fileName || !dataBase64) {
      throw ApiError.badRequest("File is required");
    }
    if (folderId) {
      const folderExists = await DocumentFolder.exists({ _id: folderId, userId });
      if (!folderExists) throw ApiError.notFound("Folder not found");
    }
    const base64Payload = dataBase64.includes(",") ? dataBase64.split(",")[1] : dataBase64;
    const buffer = Buffer.from(base64Payload, "base64");
    if (!buffer.length) throw ApiError.badRequest("Empty file");
    if (buffer.length > 10 * 1024 * 1024) {
      throw ApiError.badRequest("File size must be under 10 MB");
    }

    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    const safeExt = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12);
    const storedName = `${crypto.randomUUID()}${safeExt}`;
    await fs.writeFile(path.join(UPLOAD_DIR, storedName), buffer);

    const doc = await InternalDocument.create({
      userId,
      folderId: folderId || null,
      title: title?.trim() || fileName,
      originalName: fileName,
      storedName,
      mimeType: mimeType || "application/octet-stream",
      size: buffer.length,
    });

    await documentRagService.indexDocument(doc, buffer).catch(() => {});

    return {
      id: doc._id.toString(),
      folderId: doc.folderId ? doc.folderId.toString() : null,
      title: doc.title,
      originalName: doc.originalName,
      mimeType: doc.mimeType,
      size: doc.size,
      createdAt: doc.createdAt,
    };
  },

  async getDocumentFile(userId, id) {
    const doc = await InternalDocument.findOne({ _id: id, userId }).lean();
    if (!doc) throw ApiError.notFound("Document not found");
    const filePath = path.join(UPLOAD_DIR, doc.storedName);
    const buffer = await fs.readFile(filePath).catch(() => null);
    if (!buffer) throw ApiError.notFound("Stored file not found on disk");
    return { doc, buffer };
  },

  async deleteDocument(userId, id) {
    const doc = await InternalDocument.findOneAndDelete({ _id: id, userId });
    if (!doc) throw ApiError.notFound("Document not found");
    await DocumentChunk.deleteMany({ documentId: doc._id });
    await fs.unlink(path.join(UPLOAD_DIR, doc.storedName)).catch(() => {});
    return doc.title;
  },
};
