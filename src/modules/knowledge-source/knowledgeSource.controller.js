import { env } from "../../config/env.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { knowledgeSourceService } from "./knowledgeSource.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

export const knowledgeSourceController = {
  async getStatus(req, res) {
    const status = await knowledgeSourceService.getStatus(req.user.id);
    sendSuccess(res, status);
  },

  async getGoogleAuthUrl(req, res) {
    const provider = String(req.query.provider || "google_drive");
    const url = knowledgeSourceService.getGoogleAuthUrl(req.user.id, provider);
    sendSuccess(res, { url });
  },

  async googleCallback(req, res) {
    const redirectBase = `${env.clientUrl}/knowledge-source`;
    if (req.query.error) {
      return res.redirect(
        `${redirectBase}?oauthError=${encodeURIComponent(String(req.query.error))}`
      );
    }

    try {
      const result = await knowledgeSourceService.handleGoogleCallback({
        code: req.query.code,
        state: req.query.state,
      });
      await auditLogService.record({
        req,
        actorId: result.userId,
        module: "KNOWLEDGE_SOURCE",
        action: "Connector Connected",
        target: `${result.provider} (${result.connectedEmail || "connected"})`,
        status: "SUCCESS",
      });
      return res.redirect(`${redirectBase}?connected=${encodeURIComponent(result.provider)}`);
    } catch (err) {
      return res.redirect(
        `${redirectBase}?oauthError=${encodeURIComponent(err.message || "OAuth failed")}`
      );
    }
  },

  async listDriveFiles(req, res) {
    const files = await knowledgeSourceService.listDriveFiles(req.user.id);
    sendSuccess(res, files);
  },

  async listSlides(req, res) {
    const files = await knowledgeSourceService.listSlides(req.user.id);
    sendSuccess(res, files);
  },

  async getWeather(req, res) {
    const data = await knowledgeSourceService.getWeather(req.user.id, req.query);
    sendSuccess(res, data);
  },

  async disconnect(req, res) {
    const { provider } = req.params;
    await knowledgeSourceService.disconnect(req.user.id, provider);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Connector Disconnected",
      target: provider,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "Disconnected successfully");
  },

  async connectDemo(req, res) {
    const { provider } = req.params;
    const result = await knowledgeSourceService.connectDemoProvider(req.user.id, provider);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Connector Connected",
      target: `${provider} (Demo)`,
      status: "SUCCESS",
    });
    sendSuccess(res, result, "Connected successfully");
  },

  async listCustomApis(req, res) {
    const items = await knowledgeSourceService.listCustomApis(req.user.id);
    sendSuccess(res, items);
  },

  async createCustomApi(req, res) {
    const item = await knowledgeSourceService.createCustomApi(req.user.id, req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Custom API Added",
      target: `${item.name} (${item.method} ${item.endpoint})`,
      status: "SUCCESS",
    });
    sendSuccess(res, item, "Custom API connected", 201);
  },

  async testCustomApi(req, res) {
    const result = await knowledgeSourceService.testCustomApi(req.user.id, req.params.id);
    sendSuccess(res, result);
  },

  async deleteCustomApi(req, res) {
    const name = await knowledgeSourceService.deleteCustomApi(req.user.id, req.params.id);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Custom API Deleted",
      target: name,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "Custom API removed");
  },

  async listFolders(req, res) {
    const folders = await knowledgeSourceService.listFolders(req.user.id);
    sendSuccess(res, folders);
  },

  async createFolder(req, res) {
    const folder = await knowledgeSourceService.createFolder(req.user.id, req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Folder Created",
      target: folder.name,
      status: "SUCCESS",
    });
    sendSuccess(res, folder, "Folder created", 201);
  },

  async deleteFolder(req, res) {
    const name = await knowledgeSourceService.deleteFolder(req.user.id, req.params.id);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Folder Deleted",
      target: name,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "Folder deleted");
  },

  async listDocuments(req, res) {
    const docs = await knowledgeSourceService.listDocuments(
      req.user.id,
      req.query.folderId ? String(req.query.folderId) : undefined
    );
    sendSuccess(res, docs);
  },

  async uploadDocument(req, res) {
    const doc = await knowledgeSourceService.uploadDocument(req.user.id, req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Document Uploaded",
      target: `${doc.title} (${doc.originalName})`,
      status: "SUCCESS",
    });
    sendSuccess(res, doc, "Document uploaded successfully", 201);
  },

  async downloadDocument(req, res) {
    const { doc, buffer } = await knowledgeSourceService.getDocumentFile(
      req.user.id,
      req.params.id
    );
    res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${encodeURIComponent(doc.originalName)}"`
    );
    res.send(buffer);
  },

  async deleteDocument(req, res) {
    const title = await knowledgeSourceService.deleteDocument(req.user.id, req.params.id);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "KNOWLEDGE_SOURCE",
      action: "Document Deleted",
      target: title,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "Document deleted");
  },
};
