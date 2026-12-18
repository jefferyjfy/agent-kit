import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { synthesize } from './edge-tts.js';
import { synthesizeWavLocal, transcribeWavLocal } from './win-stt.js';
import { beginStandbySignIn, getStandbyStatus, stopStandbyLs } from './agy-standby.js';
import {
  attachAntigravityVoiceWebSocket,
  closeAllAntigravitySessions,
  finalizeAntigravityStream,
  openAntigravitySseStream,
  persistEphemeralLsBridgeFromEnv,
  probeAntigravityLsAlive,
  pushAntigravityPcmChunk,
  transcribeWavViaAntigravity,
} from './agy-stt.js';

export const name = 'dsh-voice-input';
export const inject = [];

const PLUGIN_VERSION = '4.0.0';
const TTS_ROUTE = '/_dsh/voice/tts';
const STT_ROUTE = '/_dsh/voice/stt';
const WS_ROUTE = '/_dsh/voice/ws';
const AGY_OPEN_ROUTE = '/_dsh/voice/agy-stream/open';
const AGY_CHUNK_ROUTE = '/_dsh/voice/agy-stream/chunk';
const AGY_END_ROUTE = '/_dsh/voice/agy-stream/end';
const STANDBY_SIGNIN_ROUTE = '/_dsh/voice/standby/signin';
const STANDBY_STOP_ROUTE = '/_dsh/voice/standby/stop';
const CFG_ROUTE = '/_dsh/voice/config';
const HEALTH_ROUTE = '/_dsh/voice/health';

const DEFAULT_CFG = {
  shortcut: 'Alt+V',
  lang: 'zh-CN',
  mode: 'click',
  engine: 'auto',
  autoSend: false,
  voice: 'zh-CN-XiaoxiaoNeural',
};

const VALID_LANGS = new Set(['zh-CN', 'en-US']);
const VALID_MODES = new Set(['click', 'hold']);
const VALID_ENGINES = new Set(['auto', 'antigravity', 'browser', 'local']);

function getDshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

function getConfigPath() {
  return path.join(getDshHome(), 'voice-input-config.json');
}

/**
 * Resolve `WebSocketServer` from DSH's runtime dependency tree (pnpm isolated layout) or local node_modules.
 * Returns `null` rather than crashing if running inside an older host where `ws` is absent.
 */
function resolveWebSocketServerSync() {
  const dshHome = getDshHome();
  const anchors = [
    import.meta.url,
    path.join(dshHome, 'profiles', 'web', 'package.json'),
    path.join(dshHome, 'profiles', 'package.json'),
    path.join(dshHome, 'runtime', 'node_modules', '.pnpm', 'package.json'),
  ];
  if (process.argv[1]) {
    try {
      anchors.push(path.resolve(process.argv[1]));
    } catch {}
  }
  for (const anchor of anchors) {
    try {
      const reqFn = createRequire(anchor);
      const wsMod = reqFn('ws');
      const WSS = wsMod?.WebSocketServer || wsMod?.default?.WebSocketServer || wsMod?.Server;
      if (typeof WSS === 'function') return WSS;
    } catch {}
  }
  return null;
}

function sanitizeConfigPatch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean = {};
  if (typeof raw.shortcut === 'string' && raw.shortcut.trim().length > 0 && raw.shortcut.trim().length <= 48) {
    clean.shortcut = raw.shortcut.trim();
  }
  if (typeof raw.lang === 'string' && VALID_LANGS.has(raw.lang)) {
    clean.lang = raw.lang;
  }
  if (typeof raw.mode === 'string' && VALID_MODES.has(raw.mode)) {
    clean.mode = raw.mode;
  }
  if (typeof raw.engine === 'string' && VALID_ENGINES.has(raw.engine)) {
    clean.engine = raw.engine;
  }
  if (typeof raw.autoSend === 'boolean') {
    clean.autoSend = raw.autoSend;
  }
  if (typeof raw.voice === 'string' && /^[A-Za-z0-9-]{4,64}$/.test(raw.voice)) {
    clean.voice = raw.voice;
  }
  return clean;
}

function loadConfig() {
  try {
    const fp = getConfigPath();
    if (!fs.existsSync(fp)) return { ...DEFAULT_CFG };
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return { ...DEFAULT_CFG, ...sanitizeConfigPatch(parsed) };
  } catch {
    return { ...DEFAULT_CFG };
  }
}

function saveConfig(patch) {
  const next = { ...loadConfig(), ...sanitizeConfigPatch(patch) };
  const fp = getConfigPath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, fp);
  return next;
}

function isLoopbackRequest(req) {
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

const TRUSTED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isTrustedHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
  try {
    const parsed = new URL(`http://${hostHeader.trim()}`);
    return TRUSTED_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function sameOriginLoopback(req, requireOriginForPost = false) {
  if (!isLoopbackRequest(req)) return false;
  const host = req.headers.host;
  if (!isTrustedHostHeader(host)) return false;
  const origin = req.headers.origin;
  if (origin === undefined) {
    if (!requireOriginForPost) return true;
    return req.headers['sec-fetch-site'] === 'same-origin';
  }
  try {
    const parsedOrigin = new URL(origin);
    return (
      TRUSTED_LOOPBACK_HOSTS.has(parsedOrigin.hostname.toLowerCase()) &&
      parsedOrigin.host.toLowerCase() === host.trim().toLowerCase()
    );
  } catch {
    return false;
  }
}

function sendJson(res, status, body) {
  if (res.writableEnded || res.destroyed) return;
  const bytes = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': String(bytes.length),
  });
  res.end(bytes);
}

function rejectUpgrade(socket, status = 403, reason = 'Forbidden') {
  try {
    const body = reason.toLowerCase();
    socket.end(
      `HTTP/1.1 ${status} ${reason}\r\n` +
        'Connection: close\r\n' +
        'Cache-Control: no-store\r\n' +
        'Content-Type: text/plain; charset=utf-8\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n` +
        body
    );
  } catch {
    try {
      socket.destroy();
    } catch {}
  }
}

async function readBodyBuffer(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error('payload_too_large');
      err.code = 'PAYLOAD_TOO_LARGE';
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function handleConfig(req, res) {
  if (req.method === 'GET') {
    if (!sameOriginLoopback(req, false)) {
      sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
      return;
    }
    sendJson(res, 200, { ok: true, config: loadConfig() });
    return;
  }
  if (req.method === 'POST') {
    if (!sameOriginLoopback(req, true)) {
      sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
      return;
    }
    let buf;
    try {
      buf = await readBodyBuffer(req, 16384);
    } catch {
      sendJson(res, 413, { ok: false, error: { code: 'too-large', message: 'config payload too large' } });
      return;
    }
    try {
      const patch = JSON.parse(buf.toString('utf8') || '{}');
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        sendJson(res, 400, { ok: false, error: { code: 'invalid-config', message: 'JSON object required' } });
        return;
      }
      sendJson(res, 200, { ok: true, config: saveConfig(patch) });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: { code: 'invalid-config', message: String(error?.message || error) } });
    }
    return;
  }
  res.writeHead(405, { Allow: 'GET, POST' });
  res.end();
}

async function handleTts(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  let buf;
  try {
    buf = await readBodyBuffer(req, 65536);
  } catch {
    sendJson(res, 413, { ok: false, error: { code: 'too-large', message: 'text too large' } });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(buf.toString('utf8') || '{}');
  } catch {
    sendJson(res, 400, { ok: false, error: { code: 'invalid-json', message: 'invalid JSON body' } });
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    sendJson(res, 400, { ok: false, error: { code: 'invalid-json', message: 'JSON object required' } });
    return;
  }
  const text = typeof payload.text === 'string' ? payload.text : '';
  const rawVoice = typeof payload.voice === 'string' ? payload.voice.trim() : '';
  const voice = /^[A-Za-z0-9-]{4,64}$/.test(rawVoice) ? rawVoice : loadConfig().voice;
  if (!text.trim()) {
    sendJson(res, 400, { ok: false, error: { code: 'empty-text', message: 'text is empty' } });
    return;
  }
  try {
    const audio = await synthesize(text, voice);
    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'no-store',
      'Content-Length': String(audio.length),
      'X-TTS-Engine': 'edge-neural',
    });
    res.end(audio);
  } catch (edgeErr) {
    try {
      const wavAudio = await synthesizeWavLocal(text, voice);
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
        'Content-Length': String(wavAudio.length),
        'X-TTS-Engine': 'windows-local-sapi',
      });
      res.end(wavAudio);
    } catch (localErr) {
      sendJson(res, 502, {
        ok: false,
        error: {
          code: 'tts-failed',
          message: `${String(edgeErr?.message || edgeErr)} | fallback: ${String(localErr?.message || localErr)}`,
        },
      });
    }
  }
}

async function handleStt(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  let wavBuf;
  try {
    wavBuf = await readBodyBuffer(req, 12 * 1024 * 1024);
  } catch {
    sendJson(res, 413, { ok: false, error: { code: 'too-large', message: 'audio exceeds 12 MB' } });
    return;
  }
  const langHeader = String(req.headers['x-voice-lang'] || loadConfig().lang || 'zh-CN').trim();
  const lang = langHeader === 'en-US' ? 'en-US' : 'zh-CN';
  const preferLocalOnly = String(req.headers['x-voice-engine'] || '').trim() === 'local';
  if (!preferLocalOnly) {
    try {
      const agyOut = await transcribeWavViaAntigravity(wavBuf);
      sendJson(res, 200, {
        ok: true,
        text: String(agyOut?.text || '').trim(),
        culture: 'bilingual-zh-en',
        engine: agyOut?.engine || 'antigravity-bilingual-ls',
        source: agyOut?.source || null,
      });
      return;
    } catch (err) {
      // Never silently degrade to monolingual Windows System.Speech unless x-voice-engine: local was requested.
      const code = err?.code === 'standby_auth_required' ? 'standby_auth_required' : 'agy_bilingual_unavailable';
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 503;
      sendJson(res, status, {
        ok: false,
        error: {
          code,
          message: String(err?.message || 'Antigravity 双语语音识别暂不可用'),
        },
      });
      return;
    }
  }
  try {
    const out = await transcribeWavLocal(wavBuf, lang);
    sendJson(res, 200, {
      ok: true,
      text: String(out?.text || '').trim(),
      culture: out?.culture || lang,
      engine: 'windows-system-speech',
    });
  } catch (error) {
    sendJson(res, 502, {
      ok: false,
      error: { code: 'stt-failed', message: String(error?.message || error) },
    });
  }
}

async function handleAgyStreamOpen(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  let opts = {};
  try {
    const buf = await readBodyBuffer(req, 65536);
    if (buf.length > 0) opts = JSON.parse(buf.toString('utf8'));
  } catch {}
  const opened = await openAntigravitySseStream(req, res, opts || {});
  if (!opened.ok && !opened.handledSse) {
    sendJson(res, opened.status || 503, { ok: false, error: opened.error });
  }
}

async function handleAgyStreamChunk(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  const sid = String(req.headers['x-agy-voice-sid'] || '').trim();
  if (!sid) {
    sendJson(res, 400, { ok: false, error: { code: 'missing-sid', message: 'x-agy-voice-sid required' } });
    return;
  }
  let pcmBuf;
  try {
    pcmBuf = await readBodyBuffer(req, 512 * 1024);
  } catch {
    sendJson(res, 413, { ok: false, error: { code: 'too-large', message: 'pcm chunk too large' } });
    return;
  }
  const seqHeader = req.headers['x-agy-voice-seq'];
  const result = await pushAntigravityPcmChunk(sid, pcmBuf, seqHeader);
  sendJson(res, result.ok ? 200 : result.status || 502, result);
}

async function handleAgyStreamEnd(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  const sid = String(req.headers['x-agy-voice-sid'] || '').trim();
  if (!sid) {
    sendJson(res, 400, { ok: false, error: { code: 'missing-sid', message: 'x-agy-voice-sid required' } });
    return;
  }
  const result = await finalizeAntigravityStream(sid);
  sendJson(res, result.ok ? 200 : result.status || 502, result);
}

async function handleStandbySignIn(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  try {
    const out = await beginStandbySignIn();
    if (out?.authUrl) {
      sendJson(res, 200, {
        ok: true,
        authUrl: out.authUrl,
        authPending: Boolean(out.authPending ?? true),
        pid: out.pid ?? null,
        standby: getStandbyStatus(),
      });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      authUrl: null,
      authPending: false,
      alreadySignedIn: Boolean(out?.ready),
      standby: getStandbyStatus(),
    });
  } catch (err) {
    sendJson(res, 503, {
      ok: false,
      error: {
        code: err?.code || 'standby_signin_failed',
        message: String(err?.message || '无法启动 Antigravity 后台无头语音守护登录'),
      },
    });
  }
}

async function handleStandbyStop(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  if (!sameOriginLoopback(req, true)) {
    sendJson(res, 403, { ok: false, error: { code: 'origin-rejected', message: 'loopback same-origin required' } });
    return;
  }
  try {
    const stopped = await stopStandbyLs();
    sendJson(res, 200, { ok: true, stopped: Boolean(stopped), standby: getStandbyStatus() });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: {
        code: err?.code || 'standby_stop_failed',
        message: String(err?.message || '停止后台无头语音守护失败'),
      },
    });
  }
}

export function apply(ctx) {
  persistEphemeralLsBridgeFromEnv();
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const WebSocketServer = resolveWebSocketServerSync();
      const wss = WebSocketServer ? new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 }) : null;
      let dWs = null;
      if (wss && typeof webCtx.webServer.registerUpgrade === 'function') {
        dWs = webCtx.webServer.registerUpgrade({
          path: WS_ROUTE,
          handler: (req, socket, head) => {
            if (!sameOriginLoopback(req, true)) {
              rejectUpgrade(socket, 403, 'Forbidden');
              return;
            }
            wss.handleUpgrade(req, socket, head, (ws) => {
              attachAntigravityVoiceWebSocket(ws, req);
            });
          },
        });
      }

      const d1 = webCtx.webServer.register({
        kind: 'exact',
        path: TTS_ROUTE,
        handler: (req, res) => void handleTts(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d2 = webCtx.webServer.register({
        kind: 'exact',
        path: STT_ROUTE,
        handler: (req, res) => void handleStt(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d3 = webCtx.webServer.register({
        kind: 'exact',
        path: CFG_ROUTE,
        handler: (req, res) => void handleConfig(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d4 = webCtx.webServer.register({
        kind: 'exact',
        path: AGY_OPEN_ROUTE,
        handler: (req, res) => void handleAgyStreamOpen(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d5 = webCtx.webServer.register({
        kind: 'exact',
        path: AGY_CHUNK_ROUTE,
        handler: (req, res) => void handleAgyStreamChunk(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d6 = webCtx.webServer.register({
        kind: 'exact',
        path: AGY_END_ROUTE,
        handler: (req, res) => void handleAgyStreamEnd(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d7 = webCtx.webServer.register({
        kind: 'exact',
        path: STANDBY_SIGNIN_ROUTE,
        handler: (req, res) => void handleStandbySignIn(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d8 = webCtx.webServer.register({
        kind: 'exact',
        path: STANDBY_STOP_ROUTE,
        handler: (req, res) => void handleStandbyStop(req, res).catch(() => sendJson(res, 500, { ok: false })),
      });
      const d9 = webCtx.webServer.register({
        kind: 'exact',
        path: HEALTH_ROUTE,
        handler: async (req, res) => {
          if (!sameOriginLoopback(req, false)) {
            sendJson(res, 403, { ok: false });
            return;
          }
          const agyBridge = await probeAntigravityLsAlive();
          sendJson(res, 200, {
            ok: true,
            plugin: 'dsh-voice-input',
            version: PLUGIN_VERSION,
            wsRoute: WS_ROUTE,
            wsAvailable: Boolean(wss && dWs),
            routes: [
              TTS_ROUTE,
              STT_ROUTE,
              WS_ROUTE,
              AGY_OPEN_ROUTE,
              AGY_CHUNK_ROUTE,
              AGY_END_ROUTE,
              STANDBY_SIGNIN_ROUTE,
              STANDBY_STOP_ROUTE,
              CFG_ROUTE,
              HEALTH_ROUTE,
            ],
            antigravitySpeechBridge: agyBridge,
            standby: agyBridge.standby || getStandbyStatus(),
            platform: process.platform,
          });
        },
      });
      return () => {
        try {
          dWs?.();
        } catch {}
        if (wss) {
          for (const client of wss.clients) {
            try {
              client.close(1001, 'shutdown');
            } catch {}
          }
          try {
            wss.close();
          } catch {}
        }
        d1();
        d2();
        d3();
        d4();
        d5();
        d6();
        d7();
        d8();
        d9();
        void closeAllAntigravitySessions('plugin_unload');
        void stopStandbyLs();
      };
    }, 'dsh-voice-input: web routes');
  });
}
