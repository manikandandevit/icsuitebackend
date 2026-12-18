import rateLimit from "express-rate-limit";

function createLimiter(windowMs, max, message) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({ success: false, message });
    },
  });
}

export const loginRateLimiter = createLimiter(
  15 * 60 * 1000,
  10,
  "Too many login attempts. Please try again after 15 minutes."
);

export const refreshRateLimiter = createLimiter(
  15 * 60 * 1000,
  300,
  "Too many token refresh attempts. Please try again later."
);

export const forgotPasswordRateLimiter = createLimiter(
  15 * 60 * 1000,
  5,
  "Too many password reset requests. Please try again after 15 minutes."
);
