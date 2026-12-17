import { createHash, randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const HOST = 'speech.platform.bing.com';
const PATH_PREFIX = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;
const SEC_MS_GEC_VERSION = '1-143.0.3650.75';
const WIN_EPOCH = 11644473600;
const MAX_CHUNK_BYTES = 3800;
const MAX_WS_BUFFER_BYTES = 16 * 1024 * 1024;
const CRLF = '\r\n';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad(n) {
  return String(n).padStart(2, '0');
}

function dateToStr(d = new Date()) {
  return (
    DAYS[d.getUTCDay()] +
    ' ' +
    MONTHS[d.getUTCMonth()] +
    ' ' +
    pad(d.getUTCDate()) +
    ' ' +
    d.getUTCFullYear() +
    ' ' +
    pad(d.getUTCHours()) +
    ':' +
    pad(d.getUTCMinutes()) +
    ':' +
    pad(d.getUTCSeconds()) +
    ' GMT+0000 (Coordinated Universal Time)'
  );
}

function connectId() {
  return randomUUID().replace(/-/g, '');
}

function muid() {
  return randomUUID().replace(/-/g, '').toUpperCase();
}

function secMsGec() {
  let ticks = Math.floor(Date.now() / 1000) + WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e9 / 100;
  const str = Math.round(ticks).toString() + TRUSTED_CLIENT_TOKEN;
  return createHash('sha256').update(str, 'ascii').digest('hex').toUpperCase();
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cleanText(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if ((code >= 0 && code <= 8) || (code >= 11 && code <= 12) || (code >= 14 && code <= 31)) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

function buildSsml(text, voice) {
  const lang = /^[a-z]{2}-[A-Z]{2}/.exec(voice)?.[0] || 'zh-CN';
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'><voice name='${escapeXml(voice)}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
}

function splitText(text, maxBytes = MAX_CHUNK_BYTES) {
  const chunks = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of String(text)) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (curBytes + b > maxBytes && cur !== '') {
      chunks.push(cur);
      cur = '';
      curBytes = 0;
    }
    cur += ch;
    curBytes += b;
  }
  if (cur !== '') chunks.push(cur);
  return chunks.length ? chunks : [''];
}

function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const mask = Buffer.from([
    (Math.random() * 256) | 0,
    (Math.random() * 256) | 0,
    (Math.random() * 256) | 0,
    (Math.random() * 256) | 0,
  ]);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, mask, masked]);
}

/**
 * Pure built-in Node TLS WebSocket client for Edge Neural TTS (zero external `ws` dependency!).
 */
function synthesizeChunk(voice, text) {
  return new Promise((resolve, reject) => {
    const ssml = buildSsml(text, voice);
    const reqPath = `${PATH_PREFIX}&ConnectionId=${connectId()}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
    const wsKey = randomBytes(16).toString('base64');

    const sock = tls.connect({ host: HOST, port: 443, servername: HOST });
    const audioChunks = [];
    let receivedAudio = false;
    let turnEnded = false;
    let settled = false;
    let upgraded = false;
    let recvBuf = Buffer.alloc(0);

    const timer = setTimeout(() => finish(new Error('Edge TTS timeout')), 25000);

    function finish(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {}
      if (err) reject(err);
      else if (!turnEnded || !receivedAudio || audioChunks.length === 0)
        reject(new Error('Edge TTS incomplete or empty audio stream'));
      else resolve(Buffer.concat(audioChunks));
    }

    sock.on('secureConnect', () => {
      const handshake = [
        `GET ${reqPath} HTTP/1.1`,
        `Host: ${HOST}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${wsKey}`,
        'Sec-WebSocket-Version: 13',
        'Pragma: no-cache',
        'Cache-Control: no-cache',
        'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
        'Accept-Encoding: gzip, deflate, br, zstd',
        'Accept-Language: en-US,en;q=0.9',
        `Cookie: muid=${muid()};`,
        '',
        '',
      ].join(CRLF);
      sock.write(handshake);
    });

    function parseFrames() {
      while (recvBuf.length >= 2) {
        const b0 = recvBuf[0];
        const b1 = recvBuf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (recvBuf.length < 4) return;
          payloadLen = recvBuf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (recvBuf.length < 10) return;
          const bigLen = recvBuf.readBigUInt64BE(2);
          if (bigLen > BigInt(MAX_WS_BUFFER_BYTES)) {
            finish(new Error('Edge TTS frame exceeds 16 MiB limit'));
            return;
          }
          payloadLen = Number(bigLen);
          offset = 10;
        }
        if (masked) offset += 4;
        if (recvBuf.length < offset + payloadLen) return;
        const frameData = recvBuf.subarray(offset, offset + payloadLen);
        recvBuf = recvBuf.subarray(offset + payloadLen);

        if (opcode === 0x02) {
          // Binary frame
          if (frameData.length >= 2) {
            const headerLen = frameData.readUInt16BE(0);
            if (headerLen <= frameData.length - 2) {
              const headerStr = frameData.subarray(2, 2 + headerLen).toString('latin1');
              if (headerStr.includes('Path:audio')) {
                receivedAudio = true;
                audioChunks.push(Buffer.from(frameData.subarray(2 + headerLen)));
              }
            }
          }
        } else if (opcode === 0x01) {
          // Text frame
          const txt = frameData.toString('utf8');
          if (txt.includes('Path:turn.end')) {
            turnEnded = true;
            finish(null);
            return;
          }
        } else if (opcode === 0x08) {
          // Close
          finish(turnEnded && receivedAudio ? null : new Error('Edge TTS closed before turn.end'));
          return;
        }
      }
    }

    sock.on('data', (chunk) => {
      if (recvBuf.length + chunk.length > MAX_WS_BUFFER_BYTES) {
        finish(new Error('Edge TTS stream exceeded 16 MiB buffer limit'));
        return;
      }
      recvBuf = Buffer.concat([recvBuf, chunk]);
      if (!upgraded) {
        const idx = recvBuf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = recvBuf.subarray(0, idx).toString('latin1');
        recvBuf = recvBuf.subarray(idx + 4);
        if (!/^HTTP\/1\.1 101\b/.test(head)) {
          finish(new Error(`Edge TTS handshake failed: ${head.split('\r\n')[0]}`));
          return;
        }
        upgraded = true;
        const cfgMsg =
          `X-Timestamp:${dateToStr()}${CRLF}` +
          `Content-Type:application/json; charset=utf-8${CRLF}` +
          `Path:speech.config${CRLF}${CRLF}` +
          `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}${CRLF}`;
        const ssmlMsg =
          `X-RequestId:${connectId()}${CRLF}` +
          `Content-Type:application/ssml+xml${CRLF}` +
          `X-Timestamp:${dateToStr()}Z${CRLF}` +
          `Path:ssml${CRLF}${CRLF}` +
          ssml;
        sock.write(encodeWsTextFrame(cfgMsg));
        sock.write(encodeWsTextFrame(ssmlMsg));
      }
      parseFrames();
    });

    sock.on('error', (err) => finish(err));
    sock.on('close', () => finish(turnEnded && receivedAudio ? null : new Error('Edge TTS socket closed before turn.end')));
  });
}

export async function synthesize(text, voice = 'zh-CN-XiaoxiaoNeural') {
  const chunks = splitText(cleanText(text));
  const buffers = [];
  for (const chunk of chunks) {
    if (!chunk.trim()) continue;
    buffers.push(await synthesizeChunk(voice, chunk));
  }
  return Buffer.concat(buffers);
}
