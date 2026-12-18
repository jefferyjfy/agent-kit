import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'dsh-workbuddy-sso';
export const inject = ['credentials', 'settings'];

const WORKBUDDY_SESSION_REF = 'WORKBUDDY_LOGIN_SESSION';
const WORKBUDDY_SESSIONS_REF = 'WORKBUDDY_LOGIN_SESSIONS';
const AUTH_FILE_NAME = 'Tencent-Cloud.coding-copilot.info';
const PROVIDER_ID = 'workbuddy-cn';
const SSO_STATUS_ROUTE = '/_dsh/workbuddy-sso/status';

function getCliAuthDir() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return path.join(localAppData, 'CodeBuddyExtension', 'Data', 'Public', 'auth');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', 'auth');
  }
  return path.join(home, '.local', 'share', 'CodeBuddyExtension', 'Data', 'Public', 'auth');
}

function getCliAuthFilePath() {
  return path.join(getCliAuthDir(), AUTH_FILE_NAME);
}

function tokenClaims(token) {
  if (typeof token !== 'string') return {};
  try {
    const part = token.split('.')[1];
    if (!part) return {};
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function pickStr(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

function normalizeAuthTimestamps(auth, fallbackNow = Date.now()) {
  if (!auth || typeof auth !== 'object') return null;
  if (typeof auth.accessToken !== 'string' || !auth.accessToken.trim()) return null;
  if (typeof auth.refreshToken !== 'string' || !auth.refreshToken.trim()) return null;
  const out = { ...auth };
  const baseTime = Number.isFinite(out.lastRefreshTime) ? out.lastRefreshTime : fallbackNow;
  if (!Number.isFinite(out.expiresAt) && Number.isFinite(out.expiresIn)) {
    out.expiresAt = baseTime + out.expiresIn * 1000;
  }
  if (!Number.isFinite(out.refreshExpiresAt) && Number.isFinite(out.refreshExpiresIn)) {
    out.refreshExpiresAt = baseTime + out.refreshExpiresIn * 1000;
  }
  return out;
}

function normalizeAccount(rawAccount, auth) {
  const sources = [
    rawAccount,
    rawAccount?.account,
    rawAccount?.user,
    rawAccount?.userInfo,
    rawAccount?.profile,
    rawAccount?.data,
  ].filter((x) => x && typeof x === 'object');
  const read = (...keys) => pickStr(...sources.flatMap((s) => keys.map((k) => s[k])));
  const claims = tokenClaims(auth?.accessToken);
  const userId = read('userId', 'uid', 'user_id', 'id') ?? pickStr(claims.userId, claims.uid, claims.user_id, claims.sub);
  const enterpriseId =
    read('enterpriseId', 'tenantId', 'enterprise_id', 'tenant_id') ??
    pickStr(claims.enterpriseId, claims.tenantId, claims.enterprise_id, claims.tenant_id);
  const email = read('email', 'mail', 'emailAddress') ?? pickStr(claims.email, claims.mail);
  const uin =
    read('uin', 'phoneNumber', 'phone', 'mobile', 'mobilePhone') ??
    pickStr(claims.uin, claims.phoneNumber, claims.phone_number, claims.mobile);
  const type = read('type', 'accountType', 'account_type');
  const displayName =
    read('displayName', 'name', 'nickname', 'username', 'accountName') ??
    uin ??
    pickStr(claims.displayName, claims.name, claims.nickname, claims.username, claims.preferred_username) ??
    email;
  return {
    ...(userId ? { userId } : {}),
    ...(enterpriseId ? { enterpriseId } : {}),
    ...(email ? { email } : {}),
    ...(uin ? { uin } : {}),
    ...(type ? { type } : {}),
    ...(displayName ? { displayName } : {}),
  };
}

function buildDshSessionId(account, auth) {
  if (account.userId) return `user:${account.userId}`;
  if (account.email) return `email:${account.email}`;
  if (account.enterpriseId) return `enterprise:${account.enterpriseId}`;
  return `token:${createHash('sha256').update(auth.refreshToken).digest('hex')}`;
}

function sessionFreshnessScore(auth, updatedAt = 0) {
  if (!auth) return -1;
  const now = Date.now();
  const refreshExp = Number.isFinite(auth.refreshExpiresAt) ? auth.refreshExpiresAt : 0;
  if (refreshExp > 0 && refreshExp <= now) {
    return -1;
  }
  const lastRefresh = Number.isFinite(auth.lastRefreshTime) ? auth.lastRefreshTime : 0;
  const accessExp = Number.isFinite(auth.expiresAt) ? auth.expiresAt : 0;
  return Math.max(lastRefresh, Number.isFinite(updatedAt) ? updatedAt : 0, accessExp - 3600_000);
}

function readCliSessionSafe() {
  const fp = getCliAuthFilePath();
  const logoutMarker = `${fp}.logged-out`;
  try {
    if (fs.existsSync(logoutMarker)) {
      return { explicitLogout: true, session: null };
    }
    if (!fs.existsSync(fp)) {
      return { explicitLogout: false, session: null };
    }
    const st = fs.statSync(fp);
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const auth = normalizeAuthTimestamps(raw?.auth, st.mtimeMs);
    if (!auth) return { explicitLogout: false, session: null };
    const account = normalizeAccount(raw?.account, auth);
    return {
      explicitLogout: false,
      session: {
        auth,
        account,
        updatedAt: Number.isFinite(auth.lastRefreshTime) ? auth.lastRefreshTime : st.mtimeMs,
      },
    };
  } catch {
    return { explicitLogout: false, readError: true, session: null };
  }
}

async function readDshActiveSessionSafe(credentials) {
  let storedList;
  try {
    storedList = await credentials.resolve(WORKBUDDY_SESSIONS_REF);
  } catch {
    return { readError: true, store: null, active: null };
  }

  if (storedList?.value) {
    let parsed;
    try {
      parsed = JSON.parse(storedList.value);
    } catch {
      return { readError: true, store: null, active: null };
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) {
      return { readError: true, store: null, active: null };
    }
    const sessions = parsed.sessions;
    const candidate = sessions.find((s) => s && s.id === parsed.activeId) ?? sessions[0] ?? null;
    const auth = candidate ? normalizeAuthTimestamps(candidate.auth, candidate.updatedAt || Date.now()) : null;
    return {
      readError: false,
      store: parsed,
      active:
        candidate && auth
          ? {
              ...candidate,
              auth,
              account: normalizeAccount(candidate.account, auth),
            }
          : null,
    };
  }

  // Fallback to single-session ref ONLY when multi-session store is genuinely absent
  try {
    const storedSingle = await credentials.resolve(WORKBUDDY_SESSION_REF);
    if (storedSingle?.value) {
      const single = JSON.parse(storedSingle.value);
      const auth = normalizeAuthTimestamps(single?.auth, single?.updatedAt || Date.now());
      if (auth) {
        const account = normalizeAccount(single?.account, auth);
        const id = single?.id || buildDshSessionId(account, auth);
        const entry = {
          id,
          label: single?.label || account.displayName || account.userId || 'WorkBuddy',
          createdAt: single?.createdAt || Date.now(),
          updatedAt: single?.updatedAt || Date.now(),
          auth,
          account,
        };
        return {
          readError: false,
          store: { version: 1, activeId: id, sessions: [entry] },
          active: entry,
        };
      }
    }
  } catch {
    return { readError: true, store: null, active: null };
  }

  return { readError: false, store: { version: 1, activeId: undefined, sessions: [] }, active: null };
}

function sameTokenPair(a, b) {
  if (!a || !b) return false;
  return (
    String(a.accessToken || '').trim() === String(b.accessToken || '').trim() &&
    String(a.refreshToken || '').trim() === String(b.refreshToken || '').trim()
  );
}

function samePrincipal(accA, accB) {
  if (!accA || !accB) return false;
  if (accA.userId && accB.userId) return accA.userId === accB.userId;
  if (accA.email && accB.email) return accA.email.toLowerCase() === accB.email.toLowerCase();
  return false;
}

async function ensureDshWorkBuddyTokenModeIfDefault(settings) {
  let hasDedicatedWorkbuddyNs = false;
  try {
    hasDedicatedWorkbuddyNs =
      typeof settings?.get === 'function' && settings.get('llm-workbuddy') !== undefined;
  } catch {
    hasDedicatedWorkbuddyNs = false;
  }

  const targetNamespaces = hasDedicatedWorkbuddyNs ? ['llm-workbuddy'] : ['llm-pi-ai'];
  for (const nsName of targetNamespaces) {
    try {
      const cur = typeof settings?.get === 'function' ? settings.get(nsName) : null;
      const providers = cur?.providers ?? {};
      const existing = providers[PROVIDER_ID];
      // Preserve custom user-configured API Key references; only initialize default `{}` when unset or default env
      if (!existing) {
        await settings.mutate(nsName, [{ op: 'set', path: ['providers', PROVIDER_ID], value: {} }]);
      } else if (existing.apiKeyEnv === 'WORKBUDDY_API_KEY') {
        const nextVal = { ...existing };
        delete nextVal.apiKeyEnv;
        await settings.mutate(nsName, [{ op: 'set', path: ['providers', PROVIDER_ID], value: nextVal }]);
      }
      break;
    } catch {}
  }
}

function writeCliSessionAtomic(session, allowClearLogoutMarker = false) {
  const fp = getCliAuthFilePath();
  const logoutMarker = `${fp}.logged-out`;
  if (!allowClearLogoutMarker && fs.existsSync(logoutMarker)) {
    return false;
  }
  const dir = path.dirname(fp);
  fs.mkdirSync(dir, { recursive: true });

  let prev = {};
  try {
    if (fs.existsSync(fp)) {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) prev = parsed;
    }
  } catch {}

  const now = Date.now();
  const keepPrevAccountExtras = samePrincipal(prev.account, session.account);
  const payload = {
    ...(keepPrevAccountExtras && Array.isArray(prev.accounts) ? { accounts: prev.accounts } : {}),
    account: keepPrevAccountExtras ? { ...prev.account, ...session.account } : { ...session.account },
    auth: {
      ...session.auth,
      tokenType: session.auth.tokenType || 'Bearer',
      lastRefreshTime: session.auth.lastRefreshTime || now,
    },
  };

  const tmp = path.join(dir, `.${path.basename(fp)}.${process.pid}.${randomUUID()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, fp);

  if (allowClearLogoutMarker && fs.existsSync(logoutMarker)) {
    try {
      fs.unlinkSync(logoutMarker);
    } catch {}
  }
  return true;
}

export function apply(ctx) {
  let syncing = false;
  let lastSyncSummary = {
    direction: 'none',
    syncedAt: null,
    accountLabel: null,
    cliPresent: false,
    dshPresent: false,
  };

  async function reconcile(trigger = 'auto') {
    if (syncing) return lastSyncSummary;
    syncing = true;
    try {
      const cliState = readCliSessionSafe();
      const dsh = await readDshActiveSessionSafe(ctx.credentials);

      if (cliState.readError || dsh.readError || !dsh.store) {
        return lastSyncSummary;
      }

      const cli = cliState.session;
      const cliScore = cli ? sessionFreshnessScore(cli.auth, cli.updatedAt) : -1;
      const dshScore = dsh.active ? sessionFreshnessScore(dsh.active.auth, dsh.active.updatedAt) : -1;

      if (cli && dsh.active && cliScore >= 0 && sameTokenPair(cli.auth, dsh.active.auth)) {
        await ensureDshWorkBuddyTokenModeIfDefault(ctx.settings);
        lastSyncSummary = {
          direction: 'in-sync',
          trigger,
          syncedAt: new Date().toISOString(),
          accountLabel: dsh.active.label || cli.account?.displayName || null,
          cliPresent: true,
          dshPresent: true,
        };
        return lastSyncSummary;
      }

      if (cliScore >= 0 && cliScore >= dshScore) {
        const now = Date.now();
        const id = buildDshSessionId(cli.account, cli.auth);
        const existingSessions = Array.isArray(dsh.store.sessions) ? dsh.store.sessions : [];
        const existingIdx = existingSessions.findIndex((s) => s && s.id === id);
        const entry = {
          id,
          label:
            cli.account.displayName ||
            cli.account.email ||
            cli.account.userId ||
            (existingIdx >= 0 ? existingSessions[existingIdx].label : 'WorkBuddy'),
          createdAt: existingIdx >= 0 ? existingSessions[existingIdx].createdAt : now,
          updatedAt: now,
          auth: cli.auth,
          account: cli.account,
        };
        const sessions =
          existingIdx >= 0
            ? existingSessions.map((s, i) => (i === existingIdx ? entry : s))
            : [...existingSessions, entry];
        const nextStore = { version: 1, activeId: id, sessions };
        await ctx.credentials.set(WORKBUDDY_SESSIONS_REF, JSON.stringify(nextStore));
        await ctx.credentials.set(WORKBUDDY_SESSION_REF, JSON.stringify(entry));
        await ensureDshWorkBuddyTokenModeIfDefault(ctx.settings);

        lastSyncSummary = {
          direction: 'antigravity-to-dsh',
          trigger,
          syncedAt: new Date().toISOString(),
          accountLabel: entry.label,
          cliPresent: true,
          dshPresent: true,
        };
        return lastSyncSummary;
      }

      if (dshScore >= 0 && dsh.active) {
        const explicitDshAuthUpdate = trigger === 'dsh-credential-updated';
        if (cliState.explicitLogout && !explicitDshAuthUpdate) {
          lastSyncSummary = {
            direction: 'cli-logged-out-respected',
            trigger,
            syncedAt: new Date().toISOString(),
            accountLabel: dsh.active.label || null,
            cliPresent: false,
            dshPresent: true,
          };
          return lastSyncSummary;
        }
        const wrote = writeCliSessionAtomic(dsh.active, explicitDshAuthUpdate);
        lastSyncSummary = {
          direction: wrote ? 'dsh-to-antigravity' : 'cli-logged-out-respected',
          trigger,
          syncedAt: new Date().toISOString(),
          accountLabel: dsh.active.label || dsh.active.account?.displayName || null,
          cliPresent: wrote,
          dshPresent: true,
        };
        return lastSyncSummary;
      }

      lastSyncSummary = {
        direction: 'none-valid',
        trigger,
        syncedAt: new Date().toISOString(),
        accountLabel: null,
        cliPresent: cliScore >= 0,
        dshPresent: dshScore >= 0,
      };
      return lastSyncSummary;
    } finally {
      syncing = false;
    }
  }

  ctx.effect(() => {
    void reconcile('startup');

    const offCred = ctx.on('credentials/reference-updated', (ref) => {
      if (ref === WORKBUDDY_SESSIONS_REF || ref === WORKBUDDY_SESSION_REF) {
        void reconcile('dsh-credential-updated');
      }
    });

    let watcher = null;
    let debounceTimer = null;
    const authDir = getCliAuthDir();
    try {
      fs.mkdirSync(authDir, { recursive: true });
      watcher = fs.watch(authDir, (_eventType, filename) => {
        if (filename && !String(filename).startsWith(AUTH_FILE_NAME)) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          void reconcile('cli-file-watch');
        }, 120);
      });
      watcher.on('error', () => {});
    } catch {}

    const periodicTimer = setInterval(() => {
      void reconcile('periodic-check');
    }, 60_000);
    periodicTimer.unref?.();

    return () => {
      offCred?.();
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(periodicTimer);
      try {
        watcher?.close();
      } catch {}
    };
  }, 'dsh-workbuddy-sso: bidirectional sync');

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const dispose = webCtx.webServer.register({
        kind: 'exact',
        path: SSO_STATUS_ROUTE,
        handler: async (req, res) => {
          const addr = req.socket?.remoteAddress || '';
          if (addr !== '127.0.0.1' && addr !== '::1' && addr !== '::ffff:127.0.0.1') {
            res.writeHead(403);
            res.end();
            return;
          }
          const summary = await reconcile('http-status');
          const bytes = Buffer.from(JSON.stringify({ ok: true, sso: summary }));
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Length': String(bytes.length),
          });
          res.end(bytes);
        },
      });
      return () => dispose();
    }, 'dsh-workbuddy-sso: status route');
  });
}
