import { env } from "../../config/env.js";
import { authService } from "./auth.service.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { getClientMeta } from "../../utils/fingerprint.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

const REFRESH_COOKIE_NAME = "refreshToken";

const isCrossSiteHttps = () =>
  env.nodeEnv === "production" || env.clientUrl.startsWith("https://");

function refreshCookieOptions() {
  const prod = isCrossSiteHttps();
  return {
    httpOnly: true,
    secure: prod,
    sameSite: prod ? "none" : "lax",
    path: "/api/auth",
  };
}

function setRefreshCookie(res, token) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...refreshCookieOptions(),
    maxAge: env.refreshCookieMaxAgeMs,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
}

// Controller: read the request, call the service, send the response.
export const authController = {
  async register(req, res) {
    const { user, accessToken, refreshToken } = await authService.register(
      req.body,
      getClientMeta(req)
    );
    setRefreshCookie(res, refreshToken);
    sendSuccess(res, { user, accessToken }, "Registered successfully", 201);
  },

  async login(req, res) {
    const clientMeta = getClientMeta(req);
    try {
      const result = await authService.login(req.body, clientMeta);
      if (result.requiresTwoFactor) {
        return sendSuccess(res, result, "Two-factor authentication required");
      }
      await auditLogService.record({
        req,
        actorId: result.user.id,
        userName: result.user.userName,
        module: "AUTH",
        action: "Login",
        target: result.user.email,
        status: "SUCCESS",
        meta: result.user.lastLoginMeta,
      });
      setRefreshCookie(res, result.refreshToken);
      sendSuccess(
        res,
        { user: result.user, accessToken: result.accessToken },
        "Login successful"
      );
    } catch (err) {
      await auditLogService.record({
        req,
        userName: req.body.identifier,
        module: "AUTH",
        action: "Login",
        target: err.message,
        status: "FAILED",
        meta: clientMeta,
      });
      throw err;
    }
  },

  async verifyTwoFactorLogin(req, res) {
    const clientMeta = getClientMeta(req);
    try {
      const { user, accessToken, refreshToken } = await authService.verifyTwoFactorLogin(
        req.body,
        clientMeta
      );
      await auditLogService.record({
        req,
        actorId: user.id,
        userName: user.userName,
        module: "AUTH",
        action: "2FA Login",
        target: user.email,
        status: "SUCCESS",
        meta: user.lastLoginMeta,
      });
      setRefreshCookie(res, refreshToken);
      sendSuccess(res, { user, accessToken }, "Login successful");
    } catch (err) {
      await auditLogService.record({
        req,
        module: "AUTH",
        action: "2FA Login",
        target: err.message,
        status: "FAILED",
        meta: clientMeta,
      });
      throw err;
    }
  },

  async refresh(req, res) {
    const token = req.cookies?.[REFRESH_COOKIE_NAME];
    const { accessToken, refreshToken } = await authService.refresh(
      token,
      getClientMeta(req)
    );
    setRefreshCookie(res, refreshToken);
    sendSuccess(res, { accessToken }, "Token refreshed");
  },

  async logout(req, res) {
    await authService.logout(req.user);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "AUTH",
      action: "Logout",
      target: "Session ended",
      status: "SUCCESS",
    });
    clearRefreshCookie(res);
    sendSuccess(res, null, "Logged out successfully");
  },

  async forgotPassword(req, res) {
    try {
      await authService.forgotPassword(req.body.email);
      await auditLogService.record({
        req,
        userName: req.body.email,
        module: "AUTH",
        action: "Forgot Password OTP",
        target: req.body.email,
        status: "SUCCESS",
      });
      sendSuccess(res, null, "6-digit OTP has been sent to your email.");
    } catch (err) {
      await auditLogService.record({
        req,
        userName: req.body.email,
        module: "AUTH",
        action: "Forgot Password OTP",
        target: err.message,
        status: "FAILED",
      });
      throw err;
    }
  },

  async resetPassword(req, res) {
    try {
      await authService.resetPassword(req.body);
      await auditLogService.record({
        req,
        userName: req.body.email,
        module: "AUTH",
        action: "Password Reset",
        target: req.body.email,
        status: "SUCCESS",
      });
      sendSuccess(res, null, "Password reset successful. Please login.");
    } catch (err) {
      await auditLogService.record({
        req,
        userName: req.body.email,
        module: "AUTH",
        action: "Password Reset",
        target: err.message,
        status: "FAILED",
      });
      throw err;
    }
  },
};
