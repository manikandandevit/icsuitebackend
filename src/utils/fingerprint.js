import crypto from "crypto";

function parseDeviceAndBrowser(ua) {
  let device = "Unknown Device";
  if (/windows nt 10\.0/i.test(ua)) device = "Windows 10/11 PC";
  else if (/windows/i.test(ua)) device = "Windows PC";
  else if (/macintosh|mac os/i.test(ua)) device = "Mac";
  else if (/android/i.test(ua)) device = "Android";
  else if (/iphone|ipad/i.test(ua)) device = "iOS Device";
  else if (/linux/i.test(ua)) device = "Linux PC";

  let browser = "Unknown Browser";
  if (/edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/opr\//i.test(ua)) browser = "Opera";
  else if (/chrome|crios/i.test(ua)) browser = "Google Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Mozilla Firefox";
  else if (/safari/i.test(ua)) browser = "Safari";

  return { device, browser };
}

function formatDisplayIp(rawIp) {
  const cleaned = rawIp.replace(/^::ffff:/, "");
  if (cleaned === "::1" || cleaned === "127.0.0.1") {
    return "127.0.0.1 (Localhost)";
  }
  return cleaned;
}

const TIMEZONE_LOCATIONS = {
  "Asia/Calcutta": "India (IST)",
  "Asia/Kolkata": "India (IST)",
  "Asia/Dubai": "UAE (GST)",
  "Asia/Singapore": "Singapore (SGT)",
  "Asia/Kuala_Lumpur": "Malaysia (MYT)",
  "Asia/Riyadh": "Saudi Arabia (AST)",
  "Europe/London": "United Kingdom (GMT)",
  "Europe/Berlin": "Germany (CET)",
  "America/New_York": "USA - Eastern",
  "America/Los_Angeles": "USA - Pacific",
  "Australia/Sydney": "Australia (AEST)",
};

function formatDisplayLocation(rawLocation) {
  if (!rawLocation || rawLocation === "unknown") return "Unknown";
  if (TIMEZONE_LOCATIONS[rawLocation]) return TIMEZONE_LOCATIONS[rawLocation];
  if (rawLocation.includes("/")) {
    const [region, city] = rawLocation.split("/");
    return `${city.replace(/_/g, " ")}, ${region}`;
  }
  return rawLocation;
}

/**
 * Extracts device, IP, and location metadata from the request
 * and computes a SHA-256 fingerprint hash to bind tokens to the client.
 * The IP is left out of the hash: it changes with Wi-Fi, mobile data or VPN and would end the session.
 */
export function getClientMeta(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const rawIp =
    (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : null) ||
    req.ip ||
    req.socket?.remoteAddress ||
    "unknown";

  const rawUa = req.headers["user-agent"] || "unknown";
  const { device, browser } = parseDeviceAndBrowser(rawUa);
  const rawLocation =
    req.headers["x-device-location"] ||
    req.headers["cf-ipcountry"] ||
    "unknown";

  const hash = crypto
    .createHash("sha256")
    .update(`${rawUa}|${rawLocation}`)
    .digest("hex");

  return {
    ip: formatDisplayIp(rawIp),
    rawIp,
    geoLocation: typeof req.headers["x-geo-location"] === "string" ? req.headers["x-geo-location"].trim() : "",
    device,
    browser,
    location: formatDisplayLocation(rawLocation),
    hash,
  };
}

/**
 * Resolves "City, District/State, Country" for login audit display without
 * affecting the deterministic token fingerprint hash.
 */
export async function resolveGeoLocation(rawIp, fallbackLocation, browserGeo = "") {
  if (browserGeo) return browserGeo;

  const cleaned = (rawIp || "").replace(/^::ffff:/, "");
  const isLocal =
    !cleaned ||
    cleaned === "unknown" ||
    cleaned === "::1" ||
    cleaned === "127.0.0.1" ||
    cleaned.startsWith("192.168.") ||
    cleaned.startsWith("10.");

  const url = isLocal ? "https://ipwho.is/" : `https://ipwho.is/${encodeURIComponent(cleaned)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return fallbackLocation;
    const data = await res.json();
    if (!data?.success) return fallbackLocation;
    const parts = [data.city, data.region, data.country].filter(Boolean);
    const uniqueParts = [...new Set(parts)];
    return uniqueParts.length > 0 ? uniqueParts.join(", ") : fallbackLocation;
  } catch {
    return fallbackLocation;
  }
}

/** Hashes a token (e.g., refresh token) with SHA-256 for safe DB storage. */
export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
