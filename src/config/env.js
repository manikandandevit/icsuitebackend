import "dotenv/config";

function parsePemKey(value) {
  return value ? value.replace(/\\n/g, "\n") : undefined;
}

// All environment variables are read here, in one place.
export const env = {
  port: process.env.PORT || 5000,
  mongoUri: process.env.MONGO_URI,
  clientUrl: process.env.CLIENT_URL || "http://localhost:5173",
  jwtPrivateKey: parsePemKey(process.env.JWT_PRIVATE_KEY),
  jwtPublicKey: parsePemKey(process.env.JWT_PUBLIC_KEY),
  accessTokenExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || "15m",
  refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || "7d",
  refreshCookieMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
  maxFailedLoginAttempts: 5,
  lockDurationMs: 15 * 60 * 1000,
  smtp: {
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.SMTP_FROM || process.env.SMTP_USER || "no-reply@csuite.com",
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI ||
      "http://localhost:5000/api/knowledge-source/google/callback",
    apiKey: process.env.GOOGLE_API_KEY || "",
  },
  groq: {
    apiKey: process.env.GROQ_API_KEY || "",
    model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || "",
  },
  nodeEnv: process.env.NODE_ENV || "development",
};

const required = ["mongoUri", "jwtPrivateKey", "jwtPublicKey"];
for (const key of required) {
  if (!env[key]) {
    throw new Error(`Missing env value: ${key} (check your .env file)`);
  }
}
