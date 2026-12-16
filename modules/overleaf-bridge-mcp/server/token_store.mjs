import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const TOKEN_BYTES = 32;
export const PAIRING_FILENAME = "pairing.json";

/**
 * Resolve the base state directory for overleaf-bridge-mcp.
 * Honors `opts.homeDir`, then `process.env.OVERLEAF_BRIDGE_HOME`,
 * falling back to `~/.overleaf-bridge-mcp`.
 *
 * @param {{ homeDir?: string }} [opts]
 * @returns {string}
 */
export function resolveBridgeHome(opts = {}) {
  if (opts && typeof opts.homeDir === "string" && opts.homeDir.trim().length > 0) {
    return path.resolve(opts.homeDir.trim());
  }
  const envHome = process.env.OVERLEAF_BRIDGE_HOME;
  if (typeof envHome === "string" && envHome.trim().length > 0) {
    return path.resolve(envHome.trim());
  }
  return path.join(os.homedir(), ".overleaf-bridge-mcp");
}

/**
 * Resolve the path to `pairing.json`.
 *
 * @param {{ homeDir?: string, tokenPath?: string }} [opts]
 * @returns {string}
 */
export function getTokenPath(opts = {}) {
  if (opts && typeof opts.tokenPath === "string" && opts.tokenPath.trim().length > 0) {
    return path.resolve(opts.tokenPath.trim());
  }
  return path.join(resolveBridgeHome(opts), PAIRING_FILENAME);
}

/**
 * Generate a 256-bit cryptographically secure hex token.
 *
 * @returns {string}
 */
export function generateToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString("hex");
}

/**
 * Atomically write JSON data to `targetPath` with owner-only `0o600` permissions.
 *
 * @param {string} targetPath
 * @param {Record<string, unknown>} payload
 */
function writeJsonAtomic(targetPath, payload) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Best-effort on platforms that do not enforce POSIX chmod bits.
  }

  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;

  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Best-effort on Windows.
    }
    fs.renameSync(tmpPath, targetPath);
    try {
      fs.chmodSync(targetPath, 0o600);
    } catch {
      // Best-effort on Windows.
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

/**
 * Validate a persisted pairing record.
 *
 * @param {unknown} raw
 * @returns {{ token: string, createdAt: string } | null}
 */
function parsePairingRecord(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  if (token.length < 32) {
    return null;
  }
  const createdAt =
    typeof raw.createdAt === "string" && raw.createdAt.trim().length > 0
      ? raw.createdAt.trim()
      : new Date().toISOString();
  return { token, createdAt };
}

/**
 * Load the existing 256-bit pairing token from `pairing.json`, or create and
 * atomically persist a brand-new token with `0o600` permissions.
 *
 * @param {{ homeDir?: string, tokenPath?: string }} [opts]
 * @returns {{ token: string, tokenPath: string, createdAt: string }}
 */
export function loadOrCreateToken(opts = {}) {
  const tokenPath = getTokenPath(opts);

  try {
    const rawText = fs.readFileSync(tokenPath, "utf8");
    const parsed = parsePairingRecord(JSON.parse(rawText));
    if (parsed) {
      return {
        token: parsed.token,
        tokenPath,
        createdAt: parsed.createdAt,
      };
    }
  } catch (err) {
    if (!err || (err.code !== "ENOENT" && !(err instanceof SyntaxError))) {
      // If unreadable for reasons other than missing/corrupt JSON, rethrow.
      if (err && err.code && err.code !== "ENOENT") {
        throw err;
      }
    }
  }

  return rotateToken({ tokenPath });
}

/**
 * Generate and atomically persist a brand-new 256-bit pairing token.
 *
 * @param {{ homeDir?: string, tokenPath?: string }} [opts]
 * @returns {{ token: string, tokenPath: string, createdAt: string }}
 */
export function rotateToken(opts = {}) {
  const tokenPath = getTokenPath(opts);
  const token = generateToken();
  const createdAt = new Date().toISOString();

  writeJsonAtomic(tokenPath, {
    version: 1,
    token,
    createdAt,
  });

  return { token, tokenPath, createdAt };
}

/**
 * Constant-time token verification using `crypto.timingSafeEqual` on
 * equal-length UTF-8 buffers.
 *
 * @param {unknown} candidate
 * @param {unknown} expected
 * @returns {boolean}
 */
export function verifyToken(candidate, expected) {
  if (typeof candidate !== "string" || typeof expected !== "string") {
    return false;
  }
  if (candidate.length === 0 || expected.length === 0) {
    return false;
  }

  const candidateBuf = Buffer.from(candidate, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (candidateBuf.length !== expectedBuf.length) {
    // Perform an equal-length dummy comparison to minimize timing variance.
    const dummy = Buffer.alloc(expectedBuf.length);
    candidateBuf.copy(dummy, 0, 0, Math.min(candidateBuf.length, expectedBuf.length));
    crypto.timingSafeEqual(dummy, expectedBuf);
    return false;
  }

  return crypto.timingSafeEqual(candidateBuf, expectedBuf);
}
