import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { hashToken, resolveGeoLocation } from "../../utils/fingerprint.js";
import { verifyTotpCode } from "../../utils/totp.js";
import { sendPasswordResetOtpEmail } from "../../utils/mailer.js";
import { authRepository } from "./auth.repository.js";
import { toUserDto } from "./auth.dto.js";
import { User } from "./auth.model.js";

function issueSessionTokens(user, clientMeta, jti = crypto.randomUUID()) {
  const sub = user._id.toString();

  const accessToken = jwt.sign(
    {
      sub,
      typeofUser: user.typeofUser,
      jti,
      fp: clientMeta.hash,
      type: "access",
    },
    env.jwtPrivateKey,
    { algorithm: "ES256", expiresIn: env.accessTokenExpiresIn }
  );

  const decoded = jwt.decode(accessToken);
  const accessTokenExp = decoded?.exp
    ? new Date(decoded.exp * 1000)
    : new Date(Date.now() + 15 * 60 * 1000);

  const refreshToken = jwt.sign(
    {
      sub,
      jti,
      fp: clientMeta.hash,
      type: "refresh",
    },
    env.jwtPrivateKey,
    { algorithm: "ES256", expiresIn: env.refreshTokenExpiresIn }
  );

  return { accessToken, refreshToken, jti, accessTokenExp };
}

// A user can be signed in on this many browsers and devices at once. A new login past it ends the oldest one.
const MAX_SESSIONS = 10;

/** True while this session id is signed in for the user */
export const hasSession = (user, jti) =>
  Boolean(jti) && (user.activeTokenJti === jti || (user.sessions || []).some((s) => s.jti === jti));

// The user's sessions with this one added or renewed. Ended ones are left out.
function withSession(user, jti, refreshToken) {
  const expiresAt = new Date(jwt.decode(refreshToken).exp * 1000);
  const others = (user.sessions || [])
    .filter((s) => s.jti !== jti && s.expiresAt > new Date())
    .map((s) => ({ jti: s.jti, expiresAt: s.expiresAt }));
  return [...others, { jti, expiresAt }].slice(-MAX_SESSIONS);
}

// Ends every session of the user, e.g. after a password reset
async function endAllSessions(user, reason) {
  const ids = [user.activeTokenJti, ...(user.sessions || []).map((s) => s.jti)].filter(Boolean);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await Promise.all(ids.map((jti) => authRepository.blacklistToken({ jti, userId: user._id, reason, expiresAt })));
}

// Business logic for auth. No req/res here.
export const authService = {
  async register({ email, userName, password, profileImage }, clientMeta) {
    const existing = await authRepository.findByEmailOrUserName(email, userName);
    if (existing) {
      const field = existing.email === email ? "Email" : "UserName";
      throw ApiError.conflict(`${field} already registered`);
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await authRepository.create({
      email,
      userName,
      password: hashedPassword,
      profileImage: profileImage || "",
    });

    const { accessToken, refreshToken, jti, accessTokenExp } = issueSessionTokens(
      user,
      clientMeta
    );

    const resolvedLocation = await resolveGeoLocation(
      clientMeta.rawIp,
      clientMeta.location,
      clientMeta.geoLocation
    );

    const updatedUser = await authRepository.updateById(user._id, {
      activeTokenExp: accessTokenExp,
      refreshTokenHash: hashToken(refreshToken),
      sessions: withSession(user, jti, refreshToken),
      lastLoginAt: new Date(),
      lastLoginMeta: {
        ip: clientMeta.ip,
        device: clientMeta.device,
        browser: clientMeta.browser,
        location: resolvedLocation,
      },
    });

    return { user: toUserDto(updatedUser), accessToken, refreshToken };
  },

  async login({ identifier, password }, clientMeta) {
    const user = await authRepository.findByIdentifierWithSecrets(identifier);
    if (!user) throw ApiError.unauthorized("Invalid credentials");

    if (!user.isActive) {
      throw ApiError.forbidden("Account is disabled. Contact support.");
    }

    if (user.lockUntil && user.lockUntil > new Date()) {
      throw ApiError.forbidden(
        "Account temporarily locked due to too many failed attempts. Try again later."
      );
    }

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      const update = { failedLoginAttempts: attempts };
      if (attempts >= env.maxFailedLoginAttempts) {
        update.lockUntil = new Date(Date.now() + env.lockDurationMs);
      }
      await authRepository.updateById(user._id, update);
      throw ApiError.unauthorized("Invalid credentials");
    }

    // If 2FA is enabled, reset lockouts and return a short-lived challenge token
    if (user.twoFactorEnabled) {
      await authRepository.updateById(user._id, {
        failedLoginAttempts: 0,
        lockUntil: null,
      });
      const twoFactorToken = jwt.sign(
        {
          sub: user._id.toString(),
          fp: clientMeta.hash,
          type: "2fa_challenge",
        },
        env.jwtPrivateKey,
        { algorithm: "ES256", expiresIn: "5m" }
      );
      return { requiresTwoFactor: true, twoFactorToken };
    }

    // Every browser and device keeps its own session, so signing in here logs nobody out
    const { accessToken, refreshToken, jti, accessTokenExp } = issueSessionTokens(
      user,
      clientMeta
    );

    const resolvedLocation = await resolveGeoLocation(
      clientMeta.rawIp,
      clientMeta.location,
      clientMeta.geoLocation
    );

    const updatedUser = await authRepository.updateById(user._id, {
      failedLoginAttempts: 0,
      lockUntil: null,
      activeTokenExp: accessTokenExp,
      refreshTokenHash: hashToken(refreshToken),
      sessions: withSession(user, jti, refreshToken),
      lastLoginAt: new Date(),
      lastLoginMeta: {
        ip: clientMeta.ip,
        device: clientMeta.device,
        browser: clientMeta.browser,
        location: resolvedLocation,
      },
    });

    return { user: toUserDto(updatedUser), accessToken, refreshToken };
  },

  async verifyTwoFactorLogin({ twoFactorToken, code }, clientMeta) {
    let payload;
    try {
      payload = jwt.verify(twoFactorToken, env.jwtPublicKey, { algorithms: ["ES256"] });
    } catch {
      throw ApiError.unauthorized("2FA session expired. Please login again.");
    }

    if (payload.type !== "2fa_challenge" || !payload.sub) {
      throw ApiError.unauthorized("Invalid 2FA token");
    }

    if (!payload.fp || payload.fp !== clientMeta.hash) {
      throw ApiError.unauthorized("Device fingerprint mismatch");
    }

    const user = await authRepository.findByIdWithTwoFactor(payload.sub);
    if (!user || !user.isActive || !user.twoFactorEnabled || !user.twoFactorSecret) {
      throw ApiError.unauthorized("Two-factor authentication is not active for this account");
    }

    if (!verifyTotpCode(user.twoFactorSecret, code)) {
      throw ApiError.unauthorized("Invalid authenticator code");
    }

    const { accessToken, refreshToken, jti, accessTokenExp } = issueSessionTokens(
      user,
      clientMeta
    );

    const resolvedLocation = await resolveGeoLocation(
      clientMeta.rawIp,
      clientMeta.location,
      clientMeta.geoLocation
    );

    const updatedUser = await authRepository.updateById(user._id, {
      activeTokenExp: accessTokenExp,
      refreshTokenHash: hashToken(refreshToken),
      sessions: withSession(user, jti, refreshToken),
      lastLoginAt: new Date(),
      lastLoginMeta: {
        ip: clientMeta.ip,
        device: clientMeta.device,
        browser: clientMeta.browser,
        location: resolvedLocation,
      },
    });

    return { user: toUserDto(updatedUser), accessToken, refreshToken };
  },

  async refresh(refreshToken, clientMeta) {
    if (!refreshToken) {
      throw ApiError.unauthorized("Refresh token required");
    }

    let payload;
    try {
      payload = jwt.verify(refreshToken, env.jwtPublicKey, { algorithms: ["ES256"] });
    } catch {
      throw ApiError.unauthorized("Invalid or expired refresh token");
    }

    if (payload.type !== "refresh" || !payload.jti || !payload.sub) {
      throw ApiError.unauthorized("Invalid refresh token payload");
    }

    if (!payload.fp || payload.fp !== clientMeta.hash) {
      throw ApiError.unauthorized("Device fingerprint mismatch");
    }

    const user = await authRepository.findByIdWithRefresh(payload.sub);
    if (!user || !user.isActive) {
      throw ApiError.unauthorized("Account is inactive or not found");
    }

    if (!hasSession(user, payload.jti)) {
      throw ApiError.unauthorized("Session has been revoked");
    }

    // The session id stays the same until logout or a new login, so tabs that refresh
    // at the same time, or a page change during a refresh, do not end the session.
    const {
      accessToken,
      refreshToken: newRefreshToken,
      accessTokenExp,
    } = issueSessionTokens(user, clientMeta, payload.jti);

    // An older single session moves into the list here, and each refresh keeps the session going
    await authRepository.updateById(user._id, {
      activeTokenExp: accessTokenExp,
      sessions: withSession(user, payload.jti, newRefreshToken),
      ...(user.activeTokenJti === payload.jti && { activeTokenJti: null }),
    });

    return { accessToken, refreshToken: newRefreshToken };
  },

  async logout({ id, jti, exp }) {
    const expiresAt = exp
      ? new Date(exp * 1000)
      : new Date(Date.now() + 15 * 60 * 1000);

    await authRepository.blacklistToken({
      jti,
      userId: id,
      reason: "logout",
      expiresAt,
    });

    // Only this browser or device is logged out
    await User.updateOne({ _id: id, activeTokenJti: jti }, { $set: { activeTokenJti: null } });
    await User.updateOne({ _id: id }, { $pull: { sessions: { jti } } });
  },

  async forgotPassword(email) {
    const user = await authRepository.findByEmail(email);
    if (!user) {
      throw ApiError.notFound("No account found with this email");
    }
    if (!user.isActive) {
      throw ApiError.forbidden("Account is disabled. Contact support.");
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const resetOtpHash = hashToken(otp);
    const resetOtpExp = new Date(Date.now() + 10 * 60 * 1000);

    await authRepository.updateById(user._id, {
      resetOtpHash,
      resetOtpExp,
    });

    await sendPasswordResetOtpEmail(user.email, otp);
  },

  async resetPassword({ email, otp, newPassword }) {
    const user = await authRepository.findByEmailWithResetOtp(email);
    if (
      !user ||
      !user.isActive ||
      !user.resetOtpHash ||
      !user.resetOtpExp ||
      user.resetOtpExp <= new Date() ||
      user.resetOtpHash !== hashToken(otp)
    ) {
      throw ApiError.badRequest("Invalid or expired OTP");
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await endAllSessions(user, "revoked");

    await authRepository.updateById(user._id, {
      password: hashedPassword,
      resetOtpHash: null,
      resetOtpExp: null,
      failedLoginAttempts: 0,
      lockUntil: null,
      activeTokenJti: null,
      activeTokenExp: null,
      refreshTokenHash: null,
      sessions: [],
    });
  },
};
