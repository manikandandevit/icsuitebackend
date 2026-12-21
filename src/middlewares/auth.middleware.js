import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";
import { getClientMeta } from "../utils/fingerprint.js";
import { User } from "../modules/auth/auth.model.js";
import { hasSession } from "../modules/auth/auth.service.js";
import { TokenBlacklist } from "../modules/auth/tokenBlacklist.model.js";
import { resolveUserPermissions } from "../modules/permissions/permissions.constants.js";

// Protects a route using ES256 public key, blacklist, fingerprint, and single-session check.
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const [type, token] = header.split(" ");
  if (type !== "Bearer" || !token) {
    return next(ApiError.unauthorized("Login required"));
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwtPublicKey, { algorithms: ["ES256"] });
  } catch {
    return next(ApiError.unauthorized("Invalid or expired token"));
  }

  if (payload.type !== "access" || !payload.jti || !payload.sub) {
    return next(ApiError.unauthorized("Invalid token payload"));
  }

  try {
    const blacklisted = await TokenBlacklist.exists({ jti: payload.jti });
    if (blacklisted) {
      return next(ApiError.unauthorized("Token has been revoked"));
    }

    const clientMeta = getClientMeta(req);
    if (!payload.fp || payload.fp !== clientMeta.hash) {
      return next(ApiError.unauthorized("Device fingerprint mismatch"));
    }

    const user = await User.findById(payload.sub);
    if (!user || !user.isActive) {
      return next(ApiError.unauthorized("Account is inactive or not found"));
    }

    if (!hasSession(user, payload.jti)) {
      return next(ApiError.unauthorized("Session expired. Please login again."));
    }

    req.user = {
      id: user._id.toString(),
      typeofUser: user.typeofUser,
      jti: payload.jti,
      exp: payload.exp,
    };
    next();
  } catch (err) {
    next(err);
  }
}

// Use after requireAuth, e.g. requireRole("superadmin")
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.typeofUser)) {
    return next(ApiError.forbidden("You do not have access"));
  }
  next();
};

// Use after requireAuth, e.g. requirePermission("teams_permission", "add")
export const requirePermission = (moduleKey, action) => requireAnyPermission([moduleKey], action);

// For data that more than one page needs: one of the modules is enough
export const requireAnyPermission = (moduleKeys, action) => async (req, res, next) => {
  if (!req.user) return next(ApiError.unauthorized("Login required"));
  if (req.user.typeofUser === "superadmin") return next();

  try {
    const user = await User.findById(req.user.id).populate("role", "permissions isActive");
    if (!user || !user.isActive) {
      return next(ApiError.unauthorized("Account is inactive or not found"));
    }
    if (!user.role || !user.role.isActive) {
      return next(ApiError.forbidden("No active role assigned"));
    }
    const perms = resolveUserPermissions(user);
    if (!moduleKeys.some((key) => perms[key]?.[action])) {
      return next(ApiError.forbidden("You do not have permission for this action"));
    }
    next();
  } catch (err) {
    next(err);
  }
};
