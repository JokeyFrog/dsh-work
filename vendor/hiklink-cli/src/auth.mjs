/**
 * Check if a JWT token is expired (with 60-second buffer)
 */
export function isTokenExpired(token) {
  if (!token || typeof token !== "string") return true;
  try {
    const parts = token.split(".");
    // Opaque tokens have no locally readable expiry; the service validates them.
    if (parts.length < 2) return false;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.exp) return false;
    const now = Math.floor(Date.now() / 1000);
    return payload.exp <= now + 60;
  } catch {
    return false;
  }
}
