import crypto from "crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32ToBuffer(secret) {
  let bits = "";
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) {
    const val = BASE32.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, "0");
  }
  const bytes = Buffer.alloc(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  return bytes;
}

function totpAt(secret, counter) {
  const key = base32ToBuffer(secret);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(counter, 4);
  const hmac = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const num =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return (num % 1_000_000).toString().padStart(6, "0");
}

/** Verifies a 6-digit TOTP code with a ±1 step (30s) clock drift window. */
export function verifyTotpCode(secret, code) {
  if (!secret || !/^\d{6}$/.test(code)) return false;
  const counter = Math.floor(Date.now() / 1000 / 30);
  for (const step of [0, -1, 1]) {
    if (totpAt(secret, counter + step) === code) return true;
  }
  return false;
}
