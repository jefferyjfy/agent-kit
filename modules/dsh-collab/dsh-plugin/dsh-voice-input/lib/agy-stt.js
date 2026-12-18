import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EPHEMERAL_LS_FILE = path.join(os.homedir(), '.agent-vault', 'agy_ls_ephemeral.json');
const MAX_ACTIVE_SESSIONS = 8;
const SESSION_TTL_MS = 10 * 60 * 1000;
const EPHEMERAL_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Active streaming dictation sessions keyed by `clientSid` */
const activeSessions = new Map();

/**
 * Strictly validate that an LS address targets a trusted loopback host and valid TCP port.
 * Prevents accidental or tampered CSRF header forwarding to non-loopback destinations.
 */
function normalizeTrustedLoopbackLsAddress(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i);
  if (!m) return '';
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
  return `${m[1].toLowerCase()}:${port}`;
}

function lsFetch(lsAddress, endpointPath, init = {}) {
  const safeAddr = normalizeTrustedLoopbackLsAddress(lsAddress);
  if (!safeAddr) {
    return Promise.reject(new Error('invalid_loopback_ls_address'));
  }
  return fetch(`http://${safeAddr}${endpointPath}`, {
    ...init,
    redirect: 'error',
  });
}

function applyUserOnlyAclBestEffort(filePath) {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
  if (process.platform === 'win32') {
    try {
      const user = os.userInfo().username;
      if (user) {
        execFileSync('icacls.exe', [filePath, '/inheritance:r', '/grant:r', `${user}:(F)`], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 4000,
        });
      }
    } catch {}
  }
}

export function persistEphemeralLsBridgeFromEnv() {
  const lsAddress = normalizeTrustedLoopbackLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const csrfToken = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!lsAddress || !csrfToken) return false;
  try {
    if (fs.existsSync(EPHEMERAL_LS_FILE)) {
      const prev = JSON.parse(fs.readFileSync(EPHEMERAL_LS_FILE, 'utf8'));
      const prevAge = Date.now() - (Date.parse(prev?.updatedAt || '') || 0);
      if (prev?.lsAddress === lsAddress && prev?.csrfToken === csrfToken && prevAge < 30 * 60 * 1000) {
        return true; // Already up-to-date (0ms fast path!)
      }
    }
    const dir = path.dirname(EPHEMERAL_LS_FILE);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${EPHEMERAL_LS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          lsAddress,
          csrfToken,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ) + '\n',
      { encoding: 'utf8', mode: 0o600 }
    );
    applyUserOnlyAclBestEffort(tmp);
    fs.renameSync(tmp, EPHEMERAL_LS_FILE);
    applyUserOnlyAclBestEffort(EPHEMERAL_LS_FILE);
    return true;
  } catch {
    return false;
  }
}

export function resolveAntigravityLsEndpoint() {
  const envAddr = normalizeTrustedLoopbackLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const envCsrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (envAddr && envCsrf) {
    return { lsAddress: envAddr, csrfToken: envCsrf, source: 'env' };
  }
  try {
    if (fs.existsSync(EPHEMERAL_LS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(EPHEMERAL_LS_FILE, 'utf8'));
      const addr = normalizeTrustedLoopbackLsAddress(parsed?.lsAddress || '');
      const csrf = String(parsed?.csrfToken || '').trim();
      const updatedMs = Date.parse(parsed?.updatedAt || '') || 0;
      if (addr && csrf && updatedMs > 0 && Date.now() - updatedMs <= EPHEMERAL_FILE_MAX_AGE_MS) {
        return { lsAddress: addr, csrfToken: csrf, source: 'vault_ephemeral' };
      }
    }
  } catch {}
  return null;
}

export async function probeAntigravityLsAlive() {
  const ep = resolveAntigravityLsEndpoint();
  if (!ep) return { available: false, reason: 'no_ephemeral_endpoint' };
  try {
    const res = await lsFetch(ep.lsAddress, '/', {
      method: 'GET',
      signal: AbortSignal.timeout(1200),
    });
    return {
      available: res.ok || res.status === 401 || res.status === 403,
      lsAddress: ep.lsAddress,
      source: ep.source,
    };
  } catch {
    return { available: false, reason: 'connection_refused' };
  }
}

function encodeConnectEnvelope(obj) {
  const jsonBuf = Buffer.from(JSON.stringify(obj), 'utf8');
  const frame = Buffer.alloc(5 + jsonBuf.length);
  frame[0] = 0;
  frame.writeUInt32BE(jsonBuf.length, 1);
  jsonBuf.copy(frame, 5);
  return frame;
}

function makeLsHeaders(csrfToken, contentType) {
  return {
    'Content-Type': contentType,
    'Connect-Protocol-Version': '1',
    'x-codeium-csrf-token': csrfToken,
    'x-antigravity-csrf-token': csrfToken,
  };
}

function pruneStaleSessions() {
  const now = Date.now();
  for (const [sid, sess] of activeSessions.entries()) {
    if (now - sess.createdAt > SESSION_TTL_MS) {
      sess.cleanup();
      activeSessions.delete(sid);
    }
  }
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldestKey = activeSessions.keys().next().value;
    if (!oldestKey) break;
    activeSessions.get(oldestKey)?.cleanup();
    activeSessions.delete(oldestKey);
  }
}

/**
 * Open a real-time Server-Sent Events (SSE) bridge connected directly to
 * Antigravity LanguageServer's `StreamAudioTranscription` RPC (identical bilingual ASR engine!).
 */
export async function openAntigravitySseStream(req, res, options = {}) {
  const ep = resolveAntigravityLsEndpoint();
  if (!ep) {
    return {
      ok: false,
      status: 503,
      error: { code: 'agy_ls_unavailable', message: 'Antigravity LanguageServer 未在线，自动回退本机语音识别' },
    };
  }

  pruneStaleSessions();

  const clientSid = crypto.randomUUID();
  const ac = new AbortController();
  const preCursorText = typeof options.preCursorText === 'string' ? options.preCursorText.slice(-400) : '';
  const postCursorText = typeof options.postCursorText === 'string' ? options.postCursorText.slice(0, 400) : '';

  const streamReqBody = encodeConnectEnvelope({
    mimeType: 'audio/pcm;rate=16000',
    cascadeId: '',
    continuous: true,
    silenceDurationMs: 10000,
    languageCodes: [],
    languageCodesExplicit: false,
    preCursorText,
    postCursorText,
  });

  let clientDisconnectedEarly = false;
  const onEarlyClose = () => {
    clientDisconnectedEarly = true;
    try {
      ac.abort();
    } catch {}
  };
  res.once('close', onEarlyClose);

  const connectUpstream = () =>
    lsFetch(ep.lsAddress, '/exa.language_server_pb.LanguageServerService/StreamAudioTranscription', {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/connect+json'),
      body: streamReqBody,
      signal: ac.signal,
    });

  // Proactively close any stale orphaned audio session (`EndAudioSession({})`, identical to Antigravity's `hb` recovery)
  // if no local DSH streaming session is currently active!
  if (activeSessions.size === 0) {
    await lsFetch(ep.lsAddress, '/exa.language_server_pb.LanguageServerService/EndAudioSession', {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/json'),
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(1200),
    }).catch(() => {});
  }

  let upstreamRes;
  try {
    upstreamRes = await connectUpstream();
  } catch {
    res.removeListener('close', onEarlyClose);
    return {
      ok: false,
      status: 503,
      error: { code: 'agy_ls_unreachable', message: 'Antigravity 语音服务暂不可达' },
    };
  }

  if (clientDisconnectedEarly) {
    return { ok: false, status: 499, error: { code: 'client_closed', message: '客户端连接已关闭' } };
  }

  if (!upstreamRes.ok || !upstreamRes.body) {
    res.removeListener('close', onEarlyClose);
    return {
      ok: false,
      status: 502,
      error: {
        code: `agy_ls_http_${upstreamRes.status}`,
        message: `Antigravity 语音服务响应异常 (HTTP ${upstreamRes.status})`,
      },
    };
  }

  // Establish SSE response back to DSH client
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  let closed = false;
  const sendSse = (payloadObj) => {
    if (closed) return;
    try {
      res.write(`data: ${JSON.stringify(payloadObj)}\n\n`);
    } catch {}
  };

  let readyResolve;
  const readyPromise = new Promise((r) => {
    readyResolve = r;
  });
  let completeResolve;
  const completePromise = new Promise((r) => {
    completeResolve = r;
  });

  let ttlTimer = null;
  const sendEndOnceBestEffort = () => {
    if (sessionRecord.endSent || !sessionRecord.agySessionId) return;
    sessionRecord.endSent = true;
    void lsFetch(ep.lsAddress, '/exa.language_server_pb.LanguageServerService/EndAudioSession', {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/json'),
      body: JSON.stringify({
        sessionId: sessionRecord.agySessionId,
        ...(sessionRecord.nextSeq > 0 ? { lastSequenceNumber: sessionRecord.nextSeq - 1 } : {}),
      }),
      signal: AbortSignal.timeout(2500),
    }).catch(() => {});
  };

  const sessionRecord = {
    clientSid,
    agySessionId: null,
    lsAddress: ep.lsAddress,
    csrfToken: ep.csrfToken,
    createdAt: Date.now(),
    nextSeq: 0,
    endSent: false,
    pendingChunks: [],
    readyPromise,
    completePromise,
    cleanup: () => {
      if (closed) return;
      closed = true;
      if (ttlTimer) {
        clearTimeout(ttlTimer);
        ttlTimer = null;
      }
      res.removeListener('close', onEarlyClose);
      activeSessions.delete(clientSid);
      sendEndOnceBestEffort();
      try {
        ac.abort();
      } catch {}
      try {
        res.end();
      } catch {}
      readyResolve(null);
      completeResolve();
    },
  };

  ttlTimer = setTimeout(() => {
    sessionRecord.cleanup();
  }, SESSION_TTL_MS);
  if (ttlTimer && typeof ttlTimer.unref === 'function') ttlTimer.unref();

  activeSessions.set(clientSid, sessionRecord);

  res.once('close', () => {
    sessionRecord.cleanup();
  });

  // Pump ConnectRPC server-streaming frames -> SSE events
  (async () => {
    let recvBuf = Buffer.alloc(0);
    try {
      for await (const rawChunk of upstreamRes.body) {
        if (closed) break;
        recvBuf = Buffer.concat([recvBuf, Buffer.from(rawChunk)]);
        while (recvBuf.length >= 5) {
          const flags = recvBuf[0];
          const len = recvBuf.readUInt32BE(1);
          if (recvBuf.length < 5 + len) break;
          const payloadStr = recvBuf.subarray(5, 5 + len).toString('utf8');
          recvBuf = recvBuf.subarray(5 + len);

          if (flags === 2) {
            // Connect end-of-stream trailer envelope
            let trailerErr = null;
            try {
              const tr = JSON.parse(payloadStr);
              if (tr?.error) trailerErr = tr.error;
            } catch {}
            if (trailerErr) {
              const rawCode = String(trailerErr.code || '').toLowerCase();
              const safeMsg = rawCode.includes('exhausted')
                ? '语音通道正忙，已自动尝试释放重试'
                : 'Antigravity 语音流已结束';
              sendSse({ type: 'error', code: rawCode || 'stream_error', message: safeMsg });
            }
            sendSse({ type: 'stream_end' });
            completeResolve();
            sessionRecord.cleanup();
            return;
          }

          let msg;
          try {
            msg = JSON.parse(payloadStr);
          } catch {
            continue;
          }

          if (msg?.ready?.sessionId) {
            sessionRecord.agySessionId = msg.ready.sessionId;
            readyResolve(sessionRecord.agySessionId);
            sendSse({
              type: 'ready',
              sid: clientSid,
              engine: 'antigravity-bilingual-ls',
            });
            // Flush any audio chunks queued before `ready` arrived
            if (sessionRecord.pendingChunks.length > 0) {
              const queued = sessionRecord.pendingChunks.splice(0);
              for (const pcmBuf of queued) {
                await forwardPcmChunk(sessionRecord, pcmBuf).catch(() => {});
              }
            }
          } else if (msg?.transcription) {
            sendSse({
              type: 'transcription',
              text: String(msg.transcription.text ?? ''),
              isFinal: Boolean(msg.transcription.isFinal),
            });
          } else if (msg?.goAway !== undefined) {
            sendSse({ type: 'go_away' });
          } else if (msg?.complete !== undefined) {
            sendSse({ type: 'complete' });
            completeResolve();
            sessionRecord.cleanup();
            return;
          }
        }
      }
    } catch (err) {
      if (!closed && err?.name !== 'AbortError') {
        sendSse({ type: 'error', code: 'upstream_disconnected', message: 'Antigravity 语音流连接中断' });
      }
    } finally {
      completeResolve();
      sessionRecord.cleanup();
    }
  })();

  return { ok: true, handledSse: true };
}

async function forwardPcmChunk(sess, pcmBuf) {
  if (!sess || !sess.agySessionId || sess.endSent || pcmBuf.length === 0) return;
  const seq = sess.nextSeq++;
  const r = await lsFetch(
    sess.lsAddress,
    '/exa.language_server_pb.LanguageServerService/SendAudioChunk',
    {
      method: 'POST',
      headers: makeLsHeaders(sess.csrfToken, 'application/json'),
      body: JSON.stringify({
        sessionId: sess.agySessionId,
        data: pcmBuf.toString('base64'),
        sequenceNumber: seq,
      }),
      signal: AbortSignal.timeout(6000),
    }
  );
  if (!r.ok) {
    throw new Error(`send_chunk_http_${r.status}`);
  }
}

export async function pushAntigravityPcmChunk(clientSid, pcmBuf) {
  const sess = activeSessions.get(clientSid);
  if (!sess) {
    return { ok: false, status: 404, error: { code: 'session_not_found', message: 'streaming session expired' } };
  }
  if (!pcmBuf || pcmBuf.length === 0) {
    return { ok: true, queued: false };
  }
  if (!sess.agySessionId) {
    if (sess.pendingChunks.length < 64) {
      sess.pendingChunks.push(pcmBuf);
    }
    return { ok: true, queued: true };
  }
  try {
    await forwardPcmChunk(sess, pcmBuf);
    return { ok: true, seq: sess.nextSeq - 1 };
  } catch {
    return { ok: false, status: 502, error: { code: 'chunk_failed', message: '音频分片上传失败' } };
  }
}

export async function finalizeAntigravityStream(clientSid) {
  const sess = activeSessions.get(clientSid);
  if (!sess) {
    return { ok: true, alreadyClosed: true };
  }
  if (!sess.agySessionId) {
    await Promise.race([sess.readyPromise, new Promise((r) => setTimeout(r, 1500))]);
  }
  if (!sess.agySessionId) {
    sess.cleanup();
    return { ok: false, status: 504, error: { code: 'ready_timeout', message: 'session closed before ready' } };
  }
  if (!sess.endSent) {
    sess.endSent = true;
    const bodyObj = {
      sessionId: sess.agySessionId,
      ...(sess.nextSeq > 0 ? { lastSequenceNumber: sess.nextSeq - 1 } : {}),
    };
    await lsFetch(sess.lsAddress, '/exa.language_server_pb.LanguageServerService/EndAudioSession', {
      method: 'POST',
      headers: makeLsHeaders(sess.csrfToken, 'application/json'),
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  // Wait briefly for Antigravity LS to emit the final `isFinal: true` + `complete` SSE event, then guarantee cleanup
  let timedOut = false;
  await Promise.race([
    sess.completePromise,
    new Promise((r) =>
      setTimeout(() => {
        timedOut = true;
        r();
      }, 2200)
    ),
  ]);
  if (timedOut) {
    sess.cleanup();
  }
  return { ok: true };
}

/**
 * Single-shot 16kHz mono WAV transcription through Antigravity's `StreamAudioTranscription`
 * (used when `/_dsh/voice/stt` is called directly).
 */
export async function transcribeWavViaAntigravity(wavBuf) {
  const ep = resolveAntigravityLsEndpoint();
  if (!ep) throw new Error('Antigravity LS unavailable');

  let dataStart = 44;
  for (let i = 12; i < Math.min(wavBuf.length - 8, 256); i++) {
    if (wavBuf.toString('ascii', i, i + 4) === 'data') {
      dataStart = i + 8;
      break;
    }
  }
  const pcm = wavBuf.subarray(dataStart);
  if (pcm.length === 0) return { text: '', engine: 'antigravity-bilingual-ls' };

  const ac = new AbortController();
  const res = await lsFetch(
    ep.lsAddress,
    '/exa.language_server_pb.LanguageServerService/StreamAudioTranscription',
    {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/connect+json'),
      body: encodeConnectEnvelope({
        mimeType: 'audio/pcm;rate=16000',
        cascadeId: '',
        continuous: true,
        silenceDurationMs: 10000,
        languageCodes: [],
        languageCodesExplicit: false,
        preCursorText: '',
        postCursorText: '',
      }),
      signal: ac.signal,
    }
  );
  if (!res.ok || !res.body) throw new Error(`StreamAudioTranscription HTTP ${res.status}`);

  let sessionId = null;
  let finalParts = [];
  let latestInterim = '';
  let resolveReady;
  let resolveComplete;
  const readyP = new Promise((r) => {
    resolveReady = r;
  });
  const completeP = new Promise((r) => {
    resolveComplete = r;
  });

  (async () => {
    let recvBuf = Buffer.alloc(0);
    try {
      for await (const chunk of res.body) {
        recvBuf = Buffer.concat([recvBuf, Buffer.from(chunk)]);
        while (recvBuf.length >= 5) {
          const flags = recvBuf[0];
          const len = recvBuf.readUInt32BE(1);
          if (recvBuf.length < 5 + len) break;
          const str = recvBuf.subarray(5, 5 + len).toString('utf8');
          recvBuf = recvBuf.subarray(5 + len);
          if (flags === 2) {
            resolveComplete();
            return;
          }
          const msg = JSON.parse(str);
          if (msg?.ready?.sessionId) {
            sessionId = msg.ready.sessionId;
            resolveReady(sessionId);
          } else if (msg?.transcription) {
            const t = String(msg.transcription.text ?? '').trim();
            if (msg.transcription.isFinal) {
              if (t) finalParts.push(t);
              latestInterim = '';
            } else {
              latestInterim = t;
            }
          } else if (msg?.complete !== undefined) {
            resolveComplete();
            return;
          }
        }
      }
    } catch {}
    resolveComplete();
  })();

  const sid = await Promise.race([
    readyP,
    new Promise((_, rej) => setTimeout(() => rej(new Error('ready timeout')), 4500)),
  ]);

  let seq = 0;
  const CHUNK = 6400;
  for (let off = 0; off < pcm.length; off += CHUNK) {
    const slice = pcm.subarray(off, Math.min(off + CHUNK, pcm.length));
    await lsFetch(ep.lsAddress, '/exa.language_server_pb.LanguageServerService/SendAudioChunk', {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/json'),
      body: JSON.stringify({
        sessionId: sid,
        data: slice.toString('base64'),
        sequenceNumber: seq++,
      }),
      signal: AbortSignal.timeout(4000),
    });
  }

  await lsFetch(ep.lsAddress, '/exa.language_server_pb.LanguageServerService/EndAudioSession', {
    method: 'POST',
    headers: makeLsHeaders(ep.csrfToken, 'application/json'),
    body: JSON.stringify({
      sessionId: sid,
      ...(seq > 0 ? { lastSequenceNumber: seq - 1 } : {}),
    }),
    signal: AbortSignal.timeout(4000),
  });

  await Promise.race([completeP, new Promise((r) => setTimeout(r, 3500))]);
  try {
    ac.abort();
  } catch {}
  const combined = [...finalParts, ...(latestInterim ? [latestInterim] : [])].join(' ').trim();
  return { text: combined, engine: 'antigravity-bilingual-ls' };
}
