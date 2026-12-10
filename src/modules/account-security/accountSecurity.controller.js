import { sendSuccess } from "../../utils/ApiResponse.js";
import { accountSecurityService } from "./accountSecurity.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

export const accountSecurityController = {
  async changePassword(req, res) {
    try {
      await accountSecurityService.changePassword(req.user.id, req.body);
      await auditLogService.record({
        req,
        actorId: req.user.id,
        module: "ACCOUNT_SECURITY",
        action: "Password Changed",
        target: "Account password",
        status: "SUCCESS",
      });
      sendSuccess(res, null, "Password updated successfully");
    } catch (err) {
      await auditLogService.record({
        req,
        actorId: req.user.id,
        module: "ACCOUNT_SECURITY",
        action: "Password Changed",
        target: err.message,
        status: "FAILED",
      });
      throw err;
    }
  },

  async enableTwoFactor(req, res) {
    const user = await accountSecurityService.enableTwoFactor(req.user.id, req.body.secret);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      userName: user.userName,
      module: "ACCOUNT_SECURITY",
      action: "2FA Enabled",
      target: user.email,
      status: "SUCCESS",
    });
    sendSuccess(res, user, "Two-factor authentication enabled");
  },

  async disableTwoFactor(req, res) {
    const user = await accountSecurityService.disableTwoFactor(req.user.id);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      userName: user.userName,
      module: "ACCOUNT_SECURITY",
      action: "2FA Disabled",
      target: user.email,
      status: "SUCCESS",
    });
    sendSuccess(res, user, "Two-factor authentication disabled");
  },
};
