import crypto from "node:crypto";
import http from "node:http";
import { verifyToken } from "./token_store.mjs";

export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const SERVER_VERSION = "1.0.0";
export const DEFAULT_PORTS = Object.freeze([27123, 27124, 27125, 27126, 27127]);
export const MAX_MESSAGE_BYTES = 16 * 1024 * 1024; // 16 MiB (post-auth)
export const PRE_AUTH_MAX_MESSAGE_BYTES = 8 * 1024; // 8 KiB (pre-auth DoS guard)
export const MAX_UNAUTH_CONNECTIONS = 4;
export const DEFAULT_AUTH_TIMEOUT_MS = 3000;
export const DEFAULT_RPC_TIMEOUT_MS = 20000;

export const WS_OPCODE = Object.freeze({
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
});

const HOST_REGEX = /^(?:127\.0\.0\.1|localhost):(\d+)$/i;
const ORIGIN_REGEX = /^chrome-extension:\/\/([A-Za-z0-9._-]+)$/;
const WS_KEY_REGEX = /^[A-Za-z0-9+/]{22}==$/;
const HEX_NONCE_REGEX = /^[0-9a-f]{16,256}$/i;
const HEX_HMAC_REGEX = /^[0-9a-f]{64}$/i;

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Return a masked preview of a secret pairing token (e.g. `ab12...ef89`)
 * so raw secrets are never leaked into LLM context or MCP tool outputs.
 *
 * @param {unknown} token
 * @returns {string}
 */
export function maskToken(token) {
  if (typeof token !== "string" || token.length < 8) {
    return "***";
  }
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

/**
 * Compute client HMAC-SHA256 proof for mutual challenge-response authentication.
 *
 * @param {string} token
 * @param {string} serverNonce
 * @param {string} clientNonce
 * @returns {string}
 */
export function computeClientProof(token, serverNonce, clientNonce) {
  return crypto
    .createHmac("sha256", token)
    .update(`client|${serverNonce}|${clientNonce}`, "utf8")
    .digest("hex");
}

/**
 * Compute server HMAC-SHA256 proof for mutual challenge-response authentication.
 *
 * @param {string} token
 * @param {string} serverNonce
 * @param {string} clientNonce
 * @returns {string}
 */
export function computeServerProof(token, serverNonce, clientNonce) {
  return crypto
    .createHmac("sha256", token)
    .update(`server|${serverNonce}|${clientNonce}`, "utf8")
    .digest("hex");
}

/**
 * Validate whether a WebSocket close status code is legal on the wire per
 * RFC 6455 section 7.4 (`1000..1003`, `1007..1011`, or `3000..4999`).
 *
 * @param {number} code
 * @returns {boolean}
 */
export function isValidCloseCode(code) {
  if (!Number.isInteger(code)) {
    return false;
  }
  return (
    (code >= 1000 && code <= 1003) ||
    (code >= 1007 && code <= 1011) ||
    (code >= 3000 && code <= 4999)
  );
}

export class ExtensionNotConnectedError extends Error {
  /**
   * @param {{ port: number | null, ports: number[], tokenPreview: string, tokenPath?: string | null }} info
   */
  constructor({ port, ports, tokenPreview, tokenPath = null }) {
    const portLabel = port ? `ws://127.0.0.1:${port}` : `127.0.0.1:${ports.join(",")}`;
    const tokenPathLine = tokenPath ? `Token file: ${tokenPath}` : null;
    const message = [
      "Overleaf Bridge Chrome extension is not connected.",
      `Localhost WebSocket hub is listening on ${portLabel}.`,
      `Pairing token preview: ${tokenPreview} (raw token is never exposed to LLM tool outputs).`,
      ...(tokenPathLine ? [tokenPathLine] : []),
      "To pair your signed-in Chrome browser (one-time setup):",
      "1. Load the unpacked `extension/` folder in chrome://extensions (Developer mode).",
      "2. Run `npm run token` (or `node bin/setup.mjs --print-token`) in your own local terminal to copy the full pairing token.",
      "3. Click the Overleaf Bridge extension icon in Chrome, paste the token, and click Save / Reconnect.",
      "4. Keep at least one Overleaf project tab open, then retry your tool call.",
    ].join("\n");
    super(message);
    this.name = "ExtensionNotConnectedError";
    this.code = "EXTENSION_NOT_CONNECTED";
    this.port = port;
    this.ports = ports;
    this.tokenPreview = tokenPreview;
    this.tokenPath = tokenPath;
  }
}

export class ExtensionRpcError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, details?: unknown }} [opts]
   */
  constructor(message, opts = {}) {
    super(message);
    this.name = "ExtensionRpcError";
    this.code = opts.code || "EXTENSION_RPC_ERROR";
    this.details = opts.details;
  }
}

/**
 * Parse a port configuration from an array or environment variable string.
 * Supports arrays (`[27123, 27124]`), comma lists (`"27123,27124"`),
 * and ranges (`"27123-27127"` or `"27123..27127"`).
 *
 * @param {number[] | string | undefined} input
 * @returns {number[]}
 */
export function parsePorts(input) {
  if (Array.isArray(input) && input.length > 0) {
    const out = [];
    const seen = new Set();
    for (const raw of input) {
      const p = Number(raw);
      if (Number.isInteger(p) && p >= 1 && p <= 65535 && !seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
    if (out.length > 0) {
      return out;
    }
  }

  if (typeof input === "string" && input.trim().length > 0) {
    const out = [];
    const seen = new Set();
    const segments = input.split(",").map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      const rangeMatch = seg.match(/^(\d+)\s*(?:\.\.|-)\s*(\d+)$/);
      if (rangeMatch) {
        const start = Number(rangeMatch[1]);
        const end = Number(rangeMatch[2]);
        if (
          Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 1 &&
          end <= 65535 &&
          start <= end &&
          end - start <= 100
        ) {
          for (let p = start; p <= end; p++) {
            if (!seen.has(p)) {
              seen.add(p);
              out.push(p);
            }
          }
        }
      } else {
        const p = Number(seg);
        if (Number.isInteger(p) && p >= 1 && p <= 65535 && !seen.has(p)) {
          seen.add(p);
          out.push(p);
        }
      }
    }
    if (out.length > 0) {
      return out;
    }
  }

  return [...DEFAULT_PORTS];
}

/**
 * Compute RFC 6455 Sec-WebSocket-Accept header value.
 *
 * @param {string} secWebSocketKey
 * @returns {string}
 */
export function computeAcceptKey(secWebSocketKey) {
  return crypto
    .createHash("sha1")
    .update(`${secWebSocketKey}${WS_GUID}`, "ascii")
    .digest("base64");
}

/**
 * Encode an RFC 6455 WebSocket frame.
 * Server-to-client frames MUST be unmasked (`mask: false`).
 *
 * @param {number} opcode
 * @param {Buffer | string} payload
 * @param {{ fin?: boolean, mask?: boolean }} [opts]
 * @returns {Buffer}
 */
export function encodeWsFrame(opcode, payload = Buffer.alloc(0), opts = {}) {
  const fin = opts.fin !== false;
  const mask = opts.mask === true;
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), "utf8");
  const len = data.length;

  let headerLen = 2;
  if (len >= 126 && len <= 0xffff) {
    headerLen += 2;
  } else if (len > 0xffff) {
    headerLen += 8;
  }
  if (mask) {
    headerLen += 4;
  }

  const frame = Buffer.allocUnsafe(headerLen + len);
  frame[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);

  let offset = 2;
  if (len < 126) {
    frame[1] = (mask ? 0x80 : 0x00) | len;
  } else if (len <= 0xffff) {
    frame[1] = (mask ? 0x80 : 0x00) | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = (mask ? 0x80 : 0x00) | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  if (mask) {
    const maskKey = crypto.randomBytes(4);
    maskKey.copy(frame, offset);
    offset += 4;
    for (let i = 0; i < len; i++) {
      frame[offset + i] = data[i] ^ maskKey[i & 3];
    }
  } else {
    data.copy(frame, offset);
  }

  return frame;
}

/**
 * Encode an RFC 6455 Close control frame (payload capped at 125 bytes).
 *
 * @param {number} [code]
 * @param {string} [reason]
 * @param {{ mask?: boolean }} [opts]
 * @returns {Buffer}
 */
export function encodeCloseFrame(code = 1000, reason = "", opts = {}) {
  const reasonBuf = Buffer.from(String(reason), "utf8").subarray(0, 123);
  const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
  payload.writeUInt16BE(code & 0xffff, 0);
  reasonBuf.copy(payload, 2);
  return encodeWsFrame(WS_OPCODE.CLOSE, payload, { fin: true, mask: opts.mask === true });
}

/**
 * Send a raw HTTP error response on a raw TCP socket and close it cleanly.
 *
 * @param {import("node:net").Socket} socket
 * @param {number} statusCode
 * @param {string} statusText
 * @param {string} body
 */
function rejectUpgrade(socket, statusCode, statusText, body) {
  const bodyBuf = Buffer.from(`${body}\n`, "utf8");
  const response = [
    `HTTP/1.1 ${statusCode} ${statusText}`,
    "Connection: close",
    "Content-Type: text/plain; charset=utf-8",
    `Content-Length: ${bodyBuf.length}`,
    "",
    "",
  ].join("\r\n");

  if (!socket.destroyed && socket.writable) {
    socket.end(Buffer.concat([Buffer.from(response, "ascii"), bodyBuf]));
  } else {
    socket.destroy();
  }
}

/**
 * Normalize tabs array reported by the Chrome extension.
 *
 * @param {unknown} rawTabs
 * @returns {Array<Record<string, unknown>>}
 */
function normalizeTabs(rawTabs) {
  if (!Array.isArray(rawTabs)) {
    return [];
  }
  return rawTabs
    .filter((t) => t && typeof t === "object")
    .map((t) => ({ ...t }));
}

/**
 * RFC 6455 server-side WebSocket connection wrapping a raw upgraded TCP socket.
 */
class WsConnection {
  /**
   * @param {import("node:net").Socket} socket
   * @param {{
   *   origin: string,
   *   maxMessageBytes: number,
   *   onMessage: (conn: WsConnection, text: string) => void,
   *   onClose: (conn: WsConnection, code: number, reason: string) => void,
   *   onError?: (err: Error) => void,
   * }} opts
   */
  constructor(socket, opts) {
    this.socket = socket;
    this.origin = opts.origin;
    this.maxMessageBytes = opts.maxMessageBytes;
    this.onMessage = opts.onMessage;
    this.onClose = opts.onClose;
    this.onError = opts.onError;

    this.authenticated = false;
    /** @type {string | null} */
    this.serverNonce = null;
    this.authTimer = null;
    this.closed = false;
    this.closeFrameSent = false;
    this.closeEmitted = false;
    this.closeCode = 1006;
    this.closeReason = "";
    this.lastActivityAt = Date.now();

    /** @type {Buffer[]} */
    this._chunks = [];
    this._bufferedBytes = 0;

    /** @type {number | null} */
    this._fragOpcode = null;
    /** @type {Buffer[]} */
    this._fragChunks = [];
    this._fragBytes = 0;

    this._destroyTimer = null;

    socket.setNoDelay(true);
    socket.on("data", (chunk) => this.feed(chunk));
    socket.on("error", (err) => {
      if (this.onError) {
        this.onError(err);
      }
      this._finishClose(1006, err.message || "socket error");
    });
    socket.on("close", () => {
      this._finishClose(this.closeCode, this.closeReason);
    });
    socket.on("end", () => {
      if (!this.closed) {
        this._finishClose(this.closeCode, this.closeReason);
      }
    });
  }

  /**
   * Adjust maximum permitted incoming message size (used to upgrade from the
   * pre-auth 8 KiB DoS cap to the full 16 MiB cap after authentication).
   *
   * @param {number} bytes
   */
  setMaxMessageBytes(bytes) {
    if (Number.isFinite(bytes) && bytes > 0) {
      this.maxMessageBytes = bytes;
    }
  }

  /**
   * Feed raw TCP bytes (including `head` from the HTTP upgrade event) into the
   * RFC 6455 frame parser.
   *
   * @param {Buffer} chunk
   */
  feed(chunk) {
    if (this.closed || !chunk || chunk.length === 0) {
      return;
    }
    this.lastActivityAt = Date.now();
    this._chunks.push(chunk);
    this._bufferedBytes += chunk.length;
    this._parseLoop();
  }

  /**
   * Peek the first `n` bytes without merging the entire buffer queue.
   *
   * @param {number} n
   * @returns {Buffer}
   */
  _peek(n) {
    if (this._chunks.length === 1) {
      return this._chunks[0].subarray(0, n);
    }
    const out = Buffer.allocUnsafe(n);
    let copied = 0;
    for (const c of this._chunks) {
      const take = Math.min(c.length, n - copied);
      c.copy(out, copied, 0, take);
      copied += take;
      if (copied >= n) {
        break;
      }
    }
    return out;
  }

  /**
   * Consume `n` bytes from the buffer queue into a contiguous Buffer.
   *
   * @param {number} n
   * @returns {Buffer}
   */
  _consume(n) {
    if (this._chunks.length === 1) {
      const single = this._chunks[0];
      const out = single.subarray(0, n);
      if (n === single.length) {
        this._chunks = [];
        this._bufferedBytes = 0;
      } else {
        this._chunks[0] = single.subarray(n);
        this._bufferedBytes -= n;
      }
      return out;
    }

    const combined = Buffer.concat(this._chunks, this._bufferedBytes);
    const out = combined.subarray(0, n);
    if (n === combined.length) {
      this._chunks = [];
      this._bufferedBytes = 0;
    } else {
      this._chunks = [combined.subarray(n)];
      this._bufferedBytes = combined.length - n;
    }
    return out;
  }

  _parseLoop() {
    while (!this.closed && this._bufferedBytes >= 2) {
      const head2 = this._peek(2);
      const b0 = head2[0];
      const b1 = head2[1];

      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      const lenField = b1 & 0x7f;

      if (rsv !== 0) {
        this.close(1002, "Reserved bits must be 0");
        return;
      }

      // RFC 6455 section 5.1: client-to-server frames MUST be masked.
      if (!masked) {
        this.close(1002, "Client frames must be masked");
        return;
      }

      let headerLen = 2;
      let payloadLen = lenField;

      if (lenField === 126) {
        headerLen = 4;
        if (this._bufferedBytes < headerLen) {
          return;
        }
        const head4 = this._peek(4);
        payloadLen = head4.readUInt16BE(2);
      } else if (lenField === 127) {
        headerLen = 10;
        if (this._bufferedBytes < headerLen) {
          return;
        }
        const head10 = this._peek(10);
        // RFC 6455 section 5.2: MSB of 64-bit length MUST be 0.
        if ((head10[2] & 0x80) !== 0) {
          this.close(1002, "Invalid 64-bit payload length");
          return;
        }
        const bigLen = head10.readBigUInt64BE(2);
        if (bigLen > BigInt(this.maxMessageBytes)) {
          this.close(1009, "Message exceeds maximum allowed size");
          return;
        }
        payloadLen = Number(bigLen);
      }

      if (payloadLen > this.maxMessageBytes) {
        this.close(1009, "Message exceeds maximum allowed size");
        return;
      }

      const isControl = (opcode & 0x08) !== 0;
      if (isControl) {
        if (!fin || payloadLen > 125) {
          this.close(1002, "Invalid control frame");
          return;
        }
      }

      const totalFrameLen = headerLen + 4 + payloadLen;
      if (this._bufferedBytes < totalFrameLen) {
        return;
      }

      const frameBuf = this._consume(totalFrameLen);
      const maskKey = frameBuf.subarray(headerLen, headerLen + 4);
      const payload = Buffer.allocUnsafe(payloadLen);
      const payloadStart = headerLen + 4;
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = frameBuf[payloadStart + i] ^ maskKey[i & 3];
      }

      this._handleFrame(fin, opcode, payload);
    }
  }

  /**
   * @param {boolean} fin
   * @param {number} opcode
   * @param {Buffer} payload
   */
  _handleFrame(fin, opcode, payload) {
    if (opcode === WS_OPCODE.PING) {
      this.sendPong(payload);
      return;
    }

    if (opcode === WS_OPCODE.PONG) {
      this.lastActivityAt = Date.now();
      return;
    }

    if (opcode === WS_OPCODE.CLOSE) {
      let code = 1005;
      let reason = "";
      if (payload.length === 1) {
        this.close(1002, "Invalid close frame payload");
        return;
      }
      if (payload.length >= 2) {
        code = payload.readUInt16BE(0);
        if (!isValidCloseCode(code)) {
          this.close(1002, "Invalid close status code");
          return;
        }
        if (payload.length > 2) {
          try {
            reason = utf8Decoder.decode(payload.subarray(2));
          } catch {
            this.close(1007, "Invalid UTF-8 in close reason");
            return;
          }
        }
      }
      const replyCode = payload.length === 0 ? 1000 : code;
      this.closeCode = code;
      this.closeReason = reason;
      if (!this.closeFrameSent) {
        this.closeFrameSent = true;
        this._writeRaw(encodeCloseFrame(replyCode, reason));
      }
      this.closed = true;
      if (!this.socket.destroyed) {
        this.socket.end();
      }
      this._finishClose(code, reason);
      return;
    }

    if (opcode === WS_OPCODE.TEXT || opcode === WS_OPCODE.BINARY) {
      if (this._fragOpcode !== null) {
        this.close(1002, "Unexpected data frame during fragmentation");
        return;
      }
      if (fin) {
        this._emitCompleteMessage(opcode, payload);
      } else {
        this._fragOpcode = opcode;
        this._fragChunks = [payload];
        this._fragBytes = payload.length;
      }
      return;
    }

    if (opcode === WS_OPCODE.CONTINUATION) {
      if (this._fragOpcode === null) {
        this.close(1002, "Unexpected continuation frame");
        return;
      }
      this._fragBytes += payload.length;
      if (this._fragBytes > this.maxMessageBytes) {
        this._fragOpcode = null;
        this._fragChunks = [];
        this._fragBytes = 0;
        this.close(1009, "Fragmented message exceeds maximum allowed size");
        return;
      }
      this._fragChunks.push(payload);
      if (fin) {
        const fullPayload = Buffer.concat(this._fragChunks, this._fragBytes);
        const fullOpcode = this._fragOpcode;
        this._fragOpcode = null;
        this._fragChunks = [];
        this._fragBytes = 0;
        this._emitCompleteMessage(fullOpcode, fullPayload);
      }
      return;
    }

    this.close(1002, `Unsupported opcode 0x${opcode.toString(16)}`);
  }

  /**
   * @param {number} opcode
   * @param {Buffer} payload
   */
  _emitCompleteMessage(opcode, payload) {
    if (opcode === WS_OPCODE.BINARY) {
      this.close(1003, "Binary frames are not supported");
      return;
    }
    let text;
    try {
      text = utf8Decoder.decode(payload);
    } catch {
      this.close(1007, "Invalid UTF-8 text payload");
      return;
    }
    this.onMessage(this, text);
  }

  /**
   * @param {Buffer} buf
   */
  _writeRaw(buf) {
    if (!this.socket.destroyed && this.socket.writable) {
      try {
        this.socket.write(buf);
      } catch (err) {
        if (this.onError) {
          this.onError(err);
        }
      }
    }
  }

  /**
   * @param {unknown} obj
   */
  sendJson(obj) {
    if (this.closed) {
      return;
    }
    const text = JSON.stringify(obj);
    this._writeRaw(encodeWsFrame(WS_OPCODE.TEXT, Buffer.from(text, "utf8")));
  }

  /**
   * @param {Buffer} payload
   */
  sendPong(payload = Buffer.alloc(0)) {
    if (this.closed) {
      return;
    }
    this._writeRaw(encodeWsFrame(WS_OPCODE.PONG, payload.subarray(0, 125)));
  }

  /**
   * @param {number} [code]
   * @param {string} [reason]
   */
  close(code = 1000, reason = "") {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.closeCode = code;
    this.closeReason = reason;

    if (!this.closeFrameSent) {
      this.closeFrameSent = true;
      this._writeRaw(encodeCloseFrame(code, reason));
    }

    if (!this.socket.destroyed) {
      this.socket.end();
      this._destroyTimer = setTimeout(() => {
        if (!this.socket.destroyed) {
          this.socket.destroy();
        }
      }, 250);
      if (typeof this._destroyTimer.unref === "function") {
        this._destroyTimer.unref();
      }
    }

    this._finishClose(code, reason);
  }

  /**
   * @param {number} code
   * @param {string} reason
   */
  _finishClose(code, reason) {
    if (this.authTimer) {
      clearTimeout(this.authTimer);
      this.authTimer = null;
    }
    if (this._destroyTimer) {
      clearTimeout(this._destroyTimer);
      this._destroyTimer = null;
    }
    this.closed = true;
    if (this.closeEmitted) {
      return;
    }
    this.closeEmitted = true;
    this.onClose(this, code, reason);
  }
}

/**
 * Authenticated localhost RFC 6455 WebSocket Hub bridging the MCP server and
 * the user's Chrome extension using mutual HMAC-SHA256 challenge-response.
 */
export class OverleafWsHub {
  /**
   * @param {{
   *   token: string,
   *   tokenPath?: string | null,
   *   ports?: number[] | string,
   *   allowedExtensionId?: string,
   *   authTimeoutMs?: number,
   *   maxMessageBytes?: number,
   *   preAuthMaxMessageBytes?: number,
   *   maxUnauthConnections?: number,
   *   logger?: (level: string, message: string, meta?: Record<string, unknown>) => void,
   * }} opts
   */
  constructor(opts) {
    if (!opts || typeof opts.token !== "string" || opts.token.length === 0) {
      throw new Error("OverleafWsHub requires a non-empty pairing token.");
    }
    this.token = opts.token;
    this.tokenPath = typeof opts.tokenPath === "string" && opts.tokenPath.trim().length > 0
      ? opts.tokenPath.trim()
      : null;
    this.ports = parsePorts(opts.ports ?? process.env.OVERLEAF_BRIDGE_PORTS);
    const rawExtId = opts.allowedExtensionId ?? process.env.OVERLEAF_BRIDGE_EXTENSION_ID ?? "";
    this.allowedExtensionId = typeof rawExtId === "string" && rawExtId.trim().length > 0
      ? rawExtId.trim()
      : null;
    this.authTimeoutMs = Number.isFinite(opts.authTimeoutMs) && opts.authTimeoutMs > 0
      ? opts.authTimeoutMs
      : DEFAULT_AUTH_TIMEOUT_MS;
    this.maxMessageBytes = Number.isFinite(opts.maxMessageBytes) && opts.maxMessageBytes > 0
      ? opts.maxMessageBytes
      : MAX_MESSAGE_BYTES;
    this.preAuthMaxMessageBytes =
      Number.isFinite(opts.preAuthMaxMessageBytes) && opts.preAuthMaxMessageBytes > 0
        ? opts.preAuthMaxMessageBytes
        : PRE_AUTH_MAX_MESSAGE_BYTES;
    this.maxUnauthConnections =
      Number.isInteger(opts.maxUnauthConnections) && opts.maxUnauthConnections > 0
        ? opts.maxUnauthConnections
        : MAX_UNAUTH_CONNECTIONS;
    this.logger = typeof opts.logger === "function" ? opts.logger : () => {};

    /** @type {http.Server | null} */
    this.server = null;
    /** @type {number | null} */
    this.port = null;

    /** @type {Set<WsConnection>} */
    this.connections = new Set();
    /** @type {WsConnection | null} */
    this.activeClient = null;
    /** @type {string | null} */
    this.extensionVersion = null;
    /** @type {string | null} */
    this.extensionOrigin = null;
    /** @type {string | null} */
    this.connectedAt = null;
    /** @type {Array<Record<string, unknown>>} */
    this.tabs = [];

    /**
     * @type {Map<string, {
     *   resolve: (value: unknown) => void,
     *   reject: (err: Error) => void,
     *   timer: ReturnType<typeof setTimeout>,
     *   client: WsConnection,
     *   method: string,
     * }>}
     */
    this.pendingRpcs = new Map();
  }

  /**
   * Bind strictly to `127.0.0.1`, probing the configured port list in order.
   *
   * @returns {Promise<{ port: number, ports: number[] }>}
   */
  async start() {
    if (this.server && this.port !== null) {
      return { port: this.port, ports: [...this.ports] };
    }

    const errors = [];
    for (const candidatePort of this.ports) {
      const server = http.createServer((_req, res) => {
        res.writeHead(426, {
          "Content-Type": "text/plain; charset=utf-8",
          Connection: "close",
        });
        res.end("WebSocket upgrade required\n");
      });

      server.on("upgrade", (req, socket, head) => {
        this._handleUpgrade(req, socket, head);
      });

      try {
        await new Promise((resolve, reject) => {
          const onError = (err) => {
            server.off("listening", onListening);
            reject(err);
          };
          const onListening = () => {
            server.off("error", onError);
            resolve();
          };
          server.once("error", onError);
          server.once("listening", onListening);
          server.listen(candidatePort, "127.0.0.1");
        });

        this.server = server;
        this.port = candidatePort;
        this.logger("info", "WebSocket hub listening", {
          host: "127.0.0.1",
          port: this.port,
          ports: this.ports,
        });
        return { port: this.port, ports: [...this.ports] };
      } catch (err) {
        try {
          server.close();
        } catch {
          // Ignore close error on failed bind.
        }
        errors.push(`${candidatePort}: ${err.code || err.message}`);
        if (err && err.code === "EADDRINUSE") {
          continue;
        }
        throw err;
      }
    }

    throw new Error(
      `Failed to bind Overleaf Bridge WebSocket hub on 127.0.0.1 (tried ${errors.join(", ")}).`
    );
  }

  /**
   * Gracefully close all active WebSocket connections and shut down the server.
   *
   * @returns {Promise<void>}
   */
  async stop() {
    for (const [id, pending] of this.pendingRpcs.entries()) {
      clearTimeout(pending.timer);
      this.pendingRpcs.delete(id);
      pending.reject(
        new ExtensionRpcError("WebSocket hub shutting down.", {
          code: "HUB_SHUTDOWN",
        })
      );
    }

    for (const conn of [...this.connections]) {
      conn.close(1001, "Server shutting down");
    }
    this.connections.clear();
    this.activeClient = null;
    this.extensionVersion = null;
    this.extensionOrigin = null;
    this.connectedAt = null;
    this.tabs = [];

    const server = this.server;
    this.server = null;
    this.port = null;
    if (!server) {
      return;
    }

    await new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
    });
  }

  /**
   * @returns {boolean}
   */
  isConnected() {
    return Boolean(this.activeClient && this.activeClient.authenticated && !this.activeClient.closed);
  }

  /**
   * @returns {Array<Record<string, unknown>>}
   */
  getTabs() {
    return this.tabs.map((t) => ({ ...t }));
  }

  /**
   * Replace the cached tabs list (e.g. after a live `overleaf_list_tabs` RPC).
   *
   * @param {unknown} rawTabs
   */
  setTabs(rawTabs) {
    this.tabs = normalizeTabs(rawTabs);
  }

  /**
   * Update the active pairing token in memory.
   *
   * @param {string} newToken
   */
  setToken(newToken) {
    if (typeof newToken === "string" && newToken.length > 0) {
      this.token = newToken;
    }
  }

  /**
   * Count currently open unauthenticated sockets (for pre-auth DoS cap).
   *
   * @returns {number}
   */
  _countUnauthenticatedConnections() {
    let count = 0;
    for (const conn of this.connections) {
      if (!conn.authenticated && !conn.closed) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Build safe local pairing metadata returned by `overleaf_get_pairing_info`.
   * NEVER exposes the raw secret pairing token into LLM context.
   */
  getPairingInfo() {
    return {
      port: this.port,
      ports: [...this.ports],
      token_preview: maskToken(this.token),
      token_path: this.tokenPath,
      connected: this.isConnected(),
      extensionVersion: this.extensionVersion,
      tabs: this.getTabs(),
      instructions: [
        "1. Open chrome://extensions in Chrome and enable Developer mode.",
        "2. Click 'Load unpacked' and select the repository's `extension/` directory.",
        "3. Run `npm run token` (or `node bin/setup.mjs --print-token`) locally in your own terminal to view/copy the full 256-bit pairing token (never exposed to LLM tool output).",
        "4. Open the Overleaf Bridge extension popup, paste the pairing token, and click Save.",
        "5. Open your Overleaf project tab — the status badge will turn green once paired.",
      ].join("\n"),
    };
  }

  /**
   * Send an RPC request to the connected authenticated Chrome extension and
   * await its matching `rpc_response`.
   *
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @param {number} [timeoutMs]
   * @returns {Promise<unknown>}
   */
  callExtension(method, params = {}, timeoutMs = DEFAULT_RPC_TIMEOUT_MS) {
    if (!this.isConnected() || !this.activeClient) {
      return Promise.reject(
        new ExtensionNotConnectedError({
          port: this.port,
          ports: [...this.ports],
          tokenPreview: maskToken(this.token),
          tokenPath: this.tokenPath,
        })
      );
    }

    const client = this.activeClient;
    const id = crypto.randomUUID();
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_RPC_TIMEOUT_MS;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingRpcs.delete(id)) {
          reject(
            new ExtensionRpcError(
              `Timed out after ${effectiveTimeout}ms waiting for Chrome extension response to '${method}'.`,
              { code: "RPC_TIMEOUT" }
            )
          );
        }
      }, effectiveTimeout);

      this.pendingRpcs.set(id, { resolve, reject, timer, client, method });

      try {
        client.sendJson({
          type: "rpc_request",
          id,
          method,
          params: params ?? {},
        });
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpcs.delete(id);
        reject(
          new ExtensionRpcError(`Failed to send RPC '${method}': ${err.message}`, {
            code: "RPC_SEND_FAILED",
          })
        );
      }
    });
  }

  /**
   * Strict HTTP Upgrade gate: validates exact localhost Host & bound port,
   * `chrome-extension://` Origin (+ optional extension ID), pre-auth concurrency
   * cap, and RFC 6455 Upgrade headers before issuing a mutual HMAC challenge.
   *
   * @param {http.IncomingMessage} req
   * @param {import("node:net").Socket} socket
   * @param {Buffer} head
   */
  _handleUpgrade(req, socket, head) {
    socket.on("error", (err) => {
      this.logger("warn", "Upgrade socket error", { error: err.message });
    });

    // 1. Validate Host header strictly against localhost/127.0.0.1 + exact bound port.
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
    const hostMatch = hostHeader.match(HOST_REGEX);
    if (!hostMatch || Number(hostMatch[1]) !== this.port) {
      this.logger("warn", "Rejected upgrade due to invalid Host header", { host: hostHeader });
      rejectUpgrade(socket, 403, "Forbidden", "Forbidden: Invalid Host header");
      return;
    }

    // 2. Validate Origin header strictly against chrome-extension:// (and optional extension ID).
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    const originMatch = originHeader.match(ORIGIN_REGEX);
    if (!originMatch) {
      this.logger("warn", "Rejected upgrade due to invalid Origin header", {
        origin: originHeader || "<missing>",
      });
      rejectUpgrade(socket, 403, "Forbidden", "Forbidden: Origin must be chrome-extension://");
      return;
    }

    const extensionId = originMatch[1];
    if (
      this.allowedExtensionId &&
      extensionId.toLowerCase() !== this.allowedExtensionId.toLowerCase()
    ) {
      this.logger("warn", "Rejected upgrade due to disallowed Chrome extension ID", {
        extensionId,
      });
      rejectUpgrade(socket, 403, "Forbidden", "Forbidden: Extension ID not allowed");
      return;
    }

    // 3. Pre-auth concurrent connection cap (DoS guard).
    if (this._countUnauthenticatedConnections() >= this.maxUnauthConnections) {
      this.logger("warn", "Rejected upgrade: too many concurrent unauthenticated connections", {
        maxUnauthConnections: this.maxUnauthConnections,
      });
      rejectUpgrade(
        socket,
        429,
        "Too Many Requests",
        "Too Many Requests: Too many pending unauthenticated connections"
      );
      return;
    }

    // 4. Validate RFC 6455 Upgrade headers.
    const upgradeHeader = String(req.headers.upgrade || "").toLowerCase();
    const connectionTokens = String(req.headers.connection || "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim());
    const wsVersion = String(req.headers["sec-websocket-version"] || "").trim();
    const wsKey = String(req.headers["sec-websocket-key"] || "").trim();

    if (
      req.method !== "GET" ||
      upgradeHeader !== "websocket" ||
      !connectionTokens.includes("upgrade") ||
      wsVersion !== "13" ||
      !WS_KEY_REGEX.test(wsKey)
    ) {
      rejectUpgrade(socket, 400, "Bad Request", "Bad Request: Invalid WebSocket handshake");
      return;
    }

    const acceptKey = computeAcceptKey(wsKey);
    const responseHeaders = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      "",
      "",
    ].join("\r\n");

    socket.write(responseHeaders, "ascii");

    const serverNonce = crypto.randomBytes(16).toString("hex");
    const conn = new WsConnection(socket, {
      origin: originHeader,
      maxMessageBytes: this.preAuthMaxMessageBytes,
      onMessage: (c, text) => this._handleClientMessage(c, text),
      onClose: (c, code, reason) => this._handleClientClose(c, code, reason),
      onError: (err) => this.logger("warn", "WebSocket connection error", { error: err.message }),
    });
    conn.serverNonce = serverNonce;

    this.connections.add(conn);

    // Immediately issue mutual HMAC-SHA256 challenge; raw tokens are never sent over WS.
    conn.sendJson({
      type: "challenge",
      serverNonce,
      serverVersion: SERVER_VERSION,
    });

    conn.authTimer = setTimeout(() => {
      if (!conn.authenticated && !conn.closed) {
        this.logger("warn", "Closing unauthenticated client after auth timeout", {
          origin: conn.origin,
          authTimeoutMs: this.authTimeoutMs,
        });
        conn.sendJson({ type: "hello_ack", ok: false, error: "AUTH_TIMEOUT" });
        conn.close(4001, "AUTH_TIMEOUT");
      }
    }, this.authTimeoutMs);

    if (head && head.length > 0) {
      conn.feed(head);
    }
  }

  /**
   * @param {WsConnection} conn
   * @param {string} text
   */
  _handleClientMessage(conn, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      if (!conn.authenticated) {
        if (conn.authTimer) {
          clearTimeout(conn.authTimer);
          conn.authTimer = null;
        }
        conn.sendJson({ type: "hello_ack", ok: false, error: "INVALID_JSON" });
        conn.close(4001, "INVALID_JSON");
      } else {
        this.logger("warn", "Ignoring malformed JSON message from extension");
      }
      return;
    }

    if (!msg || typeof msg !== "object") {
      if (!conn.authenticated) {
        if (conn.authTimer) {
          clearTimeout(conn.authTimer);
          conn.authTimer = null;
        }
        conn.sendJson({ type: "hello_ack", ok: false, error: "INVALID_MESSAGE" });
        conn.close(4001, "INVALID_MESSAGE");
      }
      return;
    }

    // Per-connection mutual HMAC-SHA256 challenge-response authentication gate.
    if (!conn.authenticated) {
      if (conn.authTimer) {
        clearTimeout(conn.authTimer);
        conn.authTimer = null;
      }

      if (msg.type !== "hello") {
        conn.sendJson({ type: "hello_ack", ok: false, error: "AUTH_REQUIRED" });
        conn.close(4001, "AUTH_REQUIRED");
        return;
      }

      const clientNonce = typeof msg.clientNonce === "string" ? msg.clientNonce.trim() : "";
      const clientProof = typeof msg.clientProof === "string" ? msg.clientProof.trim().toLowerCase() : "";
      const hasRawToken = Object.prototype.hasOwnProperty.call(msg, "token");

      if (
        hasRawToken ||
        !conn.serverNonce ||
        !HEX_NONCE_REGEX.test(clientNonce) ||
        !HEX_HMAC_REGEX.test(clientProof)
      ) {
        this.logger("warn", "Rejected client failing mutual HMAC handshake format", {
          origin: conn.origin,
          hasRawToken,
        });
        conn.sendJson({ type: "hello_ack", ok: false, error: "INVALID_TOKEN" });
        conn.close(4001, "INVALID_TOKEN");
        return;
      }

      const expectedClientProof = computeClientProof(this.token, conn.serverNonce, clientNonce);
      if (!verifyToken(clientProof, expectedClientProof)) {
        this.logger("warn", "Rejected client with invalid HMAC proof", {
          origin: conn.origin,
        });
        conn.sendJson({ type: "hello_ack", ok: false, error: "INVALID_TOKEN" });
        conn.close(4001, "INVALID_TOKEN");
        return;
      }

      const serverProof = computeServerProof(this.token, conn.serverNonce, clientNonce);

      conn.authenticated = true;
      conn.setMaxMessageBytes(this.maxMessageBytes);
      const previous = this.activeClient;
      this.activeClient = conn;
      this.extensionVersion =
        typeof msg.extensionVersion === "string" && msg.extensionVersion.trim().length > 0
          ? msg.extensionVersion.trim()
          : "unknown";
      this.extensionOrigin = conn.origin;
      this.connectedAt = new Date().toISOString();
      this.tabs = normalizeTabs(msg.tabs);

      if (previous && previous !== conn) {
        this._rejectPendingForClient(
          previous,
          "EXTENSION_REPLACED",
          "Extension connection was replaced by a newer authenticated session."
        );
        previous.close(4002, "REPLACED");
      }

      this.logger("info", "Authenticated Chrome extension connected via mutual HMAC", {
        origin: conn.origin,
        extensionVersion: this.extensionVersion,
        tabCount: this.tabs.length,
      });

      conn.sendJson({
        type: "hello_ack",
        ok: true,
        serverProof,
        serverVersion: SERVER_VERSION,
        port: this.port,
      });
      return;
    }

    // Ignore messages from stale clients that have already been superseded.
    if (conn !== this.activeClient) {
      return;
    }

    switch (msg.type) {
      case "ping": {
        conn.sendJson({ type: "pong", ts: msg.ts ?? Date.now() });
        break;
      }
      case "pong": {
        conn.lastActivityAt = Date.now();
        break;
      }
      case "tabs_update": {
        this.tabs = normalizeTabs(msg.tabs);
        break;
      }
      case "rpc_response": {
        const rpcId = typeof msg.id === "string" ? msg.id : "";
        const pending = this.pendingRpcs.get(rpcId);
        if (!pending) {
          return;
        }
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(rpcId);

        if (msg.ok === true) {
          pending.resolve(msg.result);
        } else {
          const errObj = msg.error;
          const errMsg =
            typeof errObj === "string"
              ? errObj
              : errObj && typeof errObj === "object" && typeof errObj.message === "string"
                ? errObj.message
                : `Extension RPC '${pending.method}' failed.`;
          const errCode =
            errObj && typeof errObj === "object" && typeof errObj.code === "string"
              ? errObj.code
              : "EXTENSION_RPC_ERROR";
          pending.reject(new ExtensionRpcError(errMsg, { code: errCode, details: errObj }));
        }
        break;
      }
      default: {
        this.logger("debug", "Ignoring unknown message type from extension", {
          type: String(msg.type),
        });
        break;
      }
    }
  }

  /**
   * @param {WsConnection} conn
   * @param {number} code
   * @param {string} reason
   */
  _handleClientClose(conn, code, reason) {
    this.connections.delete(conn);
    if (this.activeClient === conn) {
      this.logger("info", "Active Chrome extension disconnected", { code, reason });
      this.activeClient = null;
      this.extensionVersion = null;
      this.extensionOrigin = null;
      this.connectedAt = null;
      this.tabs = [];
      this._rejectPendingForClient(
        conn,
        "EXTENSION_DISCONNECTED",
        `Chrome extension disconnected before completing RPC (close code ${code}).`
      );
    }
  }

  /**
   * @param {WsConnection} client
   * @param {string} code
   * @param {string} message
   */
  _rejectPendingForClient(client, code, message) {
    for (const [id, pending] of this.pendingRpcs.entries()) {
      if (pending.client === client) {
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(id);
        pending.reject(new ExtensionRpcError(message, { code }));
      }
    }
  }
}
