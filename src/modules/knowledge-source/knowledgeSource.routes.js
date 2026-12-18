import { Router } from "express";
import { requireAnyPermission, requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { knowledgeSourceController } from "./knowledgeSource.controller.js";

const router = Router();

// Google OAuth callback (verified by signed ES256 state JWT)
router.get("/google/callback", knowledgeSourceController.googleCallback);

router.use(requireAuth);

router.get(
  "/status",
  requirePermission("knowledge_source", "view"),
  knowledgeSourceController.getStatus
);
router.get(
  "/google/auth-url",
  requirePermission("knowledge_source", "add"),
  knowledgeSourceController.getGoogleAuthUrl
);
router.get(
  "/drive/files",
  requirePermission("knowledge_source", "view"),
  knowledgeSourceController.listDriveFiles
);
router.get(
  "/slides/files",
  requirePermission("knowledge_source", "view"),
  knowledgeSourceController.listSlides
);
router.get(
  "/weather",
  requirePermission("knowledge_source", "view"),
  knowledgeSourceController.getWeather
);
router.get(
  "/custom",
  requirePermission("knowledge_source", "view"),
  knowledgeSourceController.listCustomApis
);
router.post(
  "/custom",
  requirePermission("knowledge_source", "add"),
  knowledgeSourceController.createCustomApi
);
router.post(
  "/custom/:id/test",
  requirePermission("knowledge_source", "view"),
  knowledgeSourceController.testCustomApi
);
router.delete(
  "/custom/:id",
  requirePermission("knowledge_source", "add"),
  knowledgeSourceController.deleteCustomApi
);
router.get(
  "/folders",
  requireAnyPermission(["upload_document", "knowledge_source"], "view"),
  knowledgeSourceController.listFolders
);
router.post(
  "/folders",
  requirePermission("upload_document", "add"),
  knowledgeSourceController.createFolder
);
router.delete(
  "/folders/:id",
  requirePermission("upload_document", "delete"),
  knowledgeSourceController.deleteFolder
);
router.get(
  "/documents",
  requireAnyPermission(["upload_document", "knowledge_source"], "view"),
  knowledgeSourceController.listDocuments
);
router.post(
  "/documents",
  requirePermission("upload_document", "add"),
  knowledgeSourceController.uploadDocument
);
router.get(
  "/documents/:id/download",
  requirePermission("upload_document", "download"),
  knowledgeSourceController.downloadDocument
);
router.delete(
  "/documents/:id",
  requirePermission("upload_document", "delete"),
  knowledgeSourceController.deleteDocument
);
router.post(
  "/demo/:provider/connect",
  requirePermission("knowledge_source", "add"),
  knowledgeSourceController.connectDemo
);
router.delete(
  "/:provider",
  requirePermission("knowledge_source", "add"),
  knowledgeSourceController.disconnect
);

export default router;
