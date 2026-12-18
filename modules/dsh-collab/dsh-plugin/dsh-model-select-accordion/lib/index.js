/**
 * dsh-model-select-accordion — node half (v2.0 for DSH 0.3.0-rc.3).
 *
 * Exposes loopback-only Connection RPC channel `/dsh-bai-free` behind the
 * optional "免费" badge when a `b-ai` provider group is configured:
 *   - endpoint `free` -> { free: string[], fetchedAt } — model ids that
 *     chat.b.ai currently settles at 0 Credits.
 *
 * Injects BOTH `connection` and `webServer` so DSH 0.3.0-rc.3 guarantees the
 * WebServer is mounted before `ctx.connection.rpc.handle(...)` runs (avoiding
 * `RPC channels require a WebServer`).
 */
export const name = 'model-select-accordion';

export const inject = ['connection', 'webServer'];

/** Loopback-only Connection RPC channel this plugin owns. */
export const FREE_CHANNEL = '/dsh-bai-free';

/** B.AI chat page that server-renders the model/pricing config. */
const CHAT_URL = 'https://chat.b.ai/chat';

/** Whole-operation upstream timeout (ms). */
const UPSTREAM_TIMEOUT_MS = 20000;

/** Upper bound on one upstream response body kept in memory (bytes). */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** Short host-side cache TTL (ms) so rapid menu toggles never hammer upstream. */
const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedFree = null;
let cachedAt = 0;

/**
 * Read the B.AI chat page and return the model ids currently settled at 0
 * Credits. The model config is embedded as a Next.js RSC flight payload
 * (`self.__next_f.push([1,"..."])`). Inside it each model object carries a
 * `pointPricing.units[]` array whose `cost` entries are 0 for free models.
 * @returns {Promise<string[]>} deduped free model ids.
 */
async function fetchFreeModelIds() {
  const now = Date.now();
  if (Array.isArray(cachedFree) && now - cachedAt < CACHE_TTL_MS) {
    return cachedFree;
  }
  const res = await fetch(CHAT_URL, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: { 'user-agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`chat.b.ai responded HTTP ${res.status}`);
  const html = await res.text();
  if (html.length > MAX_BODY_BYTES) throw new Error('chat.b.ai body too large');

  // Collect every pushed flight string (handles escaped quotes inside).
  const flight = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/gs;
  let src = '';
  let m;
  while ((m = flight.exec(html)) !== null) src += m[1];
  // Decode JS string-literal escapes so the JSON is readable.
  src = src.replace(/\\"/g, '"');

  // Each model object reads `"id":"<id>" ... "pointPricing":{"units":[...]}`.
  const modelRe = /"id":"([A-Za-z0-9_.-]+)"[^{]*?"pointPricing":\{"units":\[(.*?)\]\}/g;
  const free = [];
  const seen = new Set();
  let om;
  while ((om = modelRe.exec(src)) !== null) {
    const id = om[1];
    const costs = [...om[2].matchAll(/"cost":([0-9.]+)/g)].map((x) => Number(x[1]));
    if (costs.length > 0 && costs.every((cost) => cost === 0) && !seen.has(id)) {
      seen.add(id);
      free.push(id);
    }
  }
  cachedFree = free;
  cachedAt = Date.now();
  return free;
}

/** Host plugin body: own the loopback RPC channel (disposed with the fiber). */
export function apply(ctx) {
  ctx.connection.rpc.handle(
    FREE_CHANNEL,
    async (endpoint, _payload, _signal) => {
      try {
        if (endpoint === 'free') {
          const free = await fetchFreeModelIds();
          return { ok: true, value: { free, fetchedAt: cachedAt || Date.now() } };
        }
        return {
          ok: false,
          error: {
            code: 'internal',
            message: `unknown endpoint: ${String(endpoint)}`,
            details: {},
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'internal',
            message: String((error && error.message) || error),
            details: {},
          },
        };
      }
    },
    { authority: 'loopback' }
  );
}
