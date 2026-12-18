window.__ModuleLoader__.load({
  id: "dsh-ui-compat",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    let Cordis = null;
    try {
      Cordis = require("@deepseek-ai/cordis");
    } catch {}

    const name = "ui-compat-rc3";
    const inject = ["configForms"];

    const LS_PREFIX = "dsh.compat.settingsScope.";

    const NAMESPACE_DEFAULTS = {
      "skin-background": {
        enabled: true,
        backgroundOpacity: 50,
        backgroundBlurEmpty: 0,
        backgroundBlurContent: 3,
        inputCardBlur: 10,
        bubbleOpacity: 70,
      },
      "skin-custom-theme": {
        version: 1,
        applied: false,
        light: {
          accent: "#4d6bfe",
          background: "#f7f8fa",
          foreground: "#262626",
          contrast: 50,
        },
        dark: {
          accent: "#7c91ff",
          background: "#171719",
          foreground: "#f3f3f3",
          contrast: 50,
        },
      },
      "skin-wallpaper": {
        enabled: true,
        selection: "",
        mode: "live",
        fit: "cover",
        pauseOnHidden: true,
        sound: false,
        volume: 100,
        wallpaperBlur: 0,
        weLibraryDirs: [],
      },
    };

    const RC3_GLASS_CSS = `
/* DSH 0.3.0-rc.3 backdrop skin glassmorphism compatibility polish
   Scoped strictly to active skin + backdrop art; 100% inert on stock theme. */
html[data-dsh-skin] body[data-dsh-backdrop-active] [data-slot="root"] > [class*="_frame"] {
  background: transparent !important;
}
html[data-dsh-skin] body[data-dsh-backdrop-active] [class*="_mainPanel"][data-global-panel] {
  background: var(--dsw-alias-bg-base);
}
html[data-dsh-skin] body[data-dsh-backdrop-active] div:has(> [data-slot="sidebar"]) {
  background: transparent !important;
}
html[data-dsh-skin] body[data-dsh-backdrop-active] [data-slot="sidebar"] [class*="_scrollFade"] {
  display: none !important;
  background: none !important;
}
html[data-dsh-skin] body[data-dsh-backdrop-active] [class*="_composerSeat"],
html[data-dsh-skin] body[data-dsh-backdrop-active] [data-slot="conversation.composer"][data-dsh-surface="composer"] {
  background: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
html[data-dsh-skin] body[data-dsh-backdrop-active] [data-slot="conversation.composer.bar"] [class*="_card"] {
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-specific-input-major) 78%, transparent) !important;
  border-radius: var(--dsw-radius-panel, 16px) !important;
  backdrop-filter: blur(var(--dsh-input-card-blur, 12px)) saturate(125%) !important;
  -webkit-backdrop-filter: blur(var(--dsh-input-card-blur, 12px)) saturate(125%) !important;
}
`;

    const RC3_SURFACE_RULES = [
      ['[data-slot="main.conversation"]', "data-dsh-surface", "conversation"],
      ['[data-slot="rightbar"]', "data-dsh-surface", "details"],
    ];

    function isPlainObject(val) {
      return typeof val === "object" && val !== null && !Array.isArray(val);
    }

    function cloneJson(val) {
      if (val === null || val === undefined || typeof val !== "object") return val;
      if (typeof structuredClone === "function") {
        try {
          return structuredClone(val);
        } catch {}
      }
      try {
        return JSON.parse(JSON.stringify(val));
      } catch {
        return Array.isArray(val) ? [...val] : { ...val };
      }
    }

    function setAtPath(root, path, value) {
      const segs = Array.isArray(path) ? path : [String(path)];
      if (segs.length === 0) return isPlainObject(value) ? cloneJson(value) : root;
      const out = isPlainObject(root) ? { ...root } : {};
      let cur = out;
      for (let i = 0; i < segs.length - 1; i += 1) {
        const key = String(segs[i]);
        const nextKey = String(segs[i + 1]);
        const existing = cur[key];
        const nextContainer = Array.isArray(existing)
          ? [...existing]
          : isPlainObject(existing)
            ? { ...existing }
            : /^\d+$/.test(nextKey)
              ? []
              : {};
        cur[key] = nextContainer;
        cur = nextContainer;
      }
      const leaf = String(segs[segs.length - 1]);
      if (Array.isArray(cur) && /^\d+$/.test(leaf)) {
        cur[Number(leaf)] = cloneJson(value);
      } else {
        cur[leaf] = cloneJson(value);
      }
      return out;
    }

    function unsetAtPath(root, path) {
      const segs = Array.isArray(path) ? path : [String(path)];
      if (segs.length === 0 || !isPlainObject(root)) return {};
      const out = { ...root };
      let cur = out;
      for (let i = 0; i < segs.length - 1; i += 1) {
        const key = String(segs[i]);
        const existing = cur[key];
        if (!isPlainObject(existing) && !Array.isArray(existing)) return out;
        const cloned = Array.isArray(existing) ? [...existing] : { ...existing };
        cur[key] = cloned;
        cur = cloned;
      }
      const leaf = String(segs[segs.length - 1]);
      if (Array.isArray(cur) && /^\d+$/.test(leaf)) {
        cur.splice(Number(leaf), 1);
      } else {
        delete cur[leaf];
      }
      return out;
    }

    function readLocalUserLayer(namespace) {
      try {
        if (typeof localStorage === "undefined" || !localStorage) return {};
        const raw = localStorage.getItem(LS_PREFIX + namespace);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return isPlainObject(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }

    function writeLocalUserLayer(namespace, userLayer) {
      try {
        if (typeof localStorage === "undefined" || !localStorage) return;
        localStorage.setItem(LS_PREFIX + namespace, JSON.stringify(userLayer));
      } catch {}
    }

    function mergeLayers(base, user) {
      const merged = { ...cloneJson(base) };
      if (isPlainObject(user)) {
        for (const [k, v] of Object.entries(user)) {
          if (isPlainObject(v) && isPlainObject(merged[k])) {
            merged[k] = { ...merged[k], ...cloneJson(v) };
          } else {
            merged[k] = cloneJson(v);
          }
        }
      }
      return merged;
    }

    function createNamespaceScope(ctx, rawSpec) {
      const spec = typeof rawSpec === "string" ? { namespace: rawSpec } : rawSpec || {};
      const namespace = String(spec.namespace || "");
      const decode = typeof spec.decode === "function" ? spec.decode : null;

      let remoteForm = null;
      try {
        if (namespace && ctx.configForms && typeof ctx.configForms.get === "function") {
          remoteForm = ctx.configForms.get(namespace);
        }
      } catch {}

      const baseDefaults = cloneJson(
        isPlainObject(spec.defaults)
          ? spec.defaults
          : NAMESPACE_DEFAULTS[namespace] || {}
      );
      let localUser = readLocalUserLayer(namespace);
      let localRevision = 1;

      const buildLocalSnapshot = () => {
        const merged = mergeLayers(baseDefaults, localUser);
        const decoded = decode ? decode(merged) : merged;
        return Object.freeze({
          status: "ready",
          value: decoded !== undefined ? decoded : merged,
          base: cloneJson(baseDefaults),
          user: cloneJson(localUser),
          revision: localRevision,
          writable: true,
        });
      };

      let localSnapshot = buildLocalSnapshot();
      let cachedRemoteRaw = null;
      let cachedRemoteDecoded = null;

      const isRemoteReady = () => {
        try {
          return Boolean(remoteForm && remoteForm.getSnapshot()?.status === "ready");
        } catch {
          return false;
        }
      };

      const getEffectiveSnapshot = () => {
        if (isRemoteReady()) {
          const snap = remoteForm.getSnapshot();
          if (!decode) return snap;
          if (snap === cachedRemoteRaw && cachedRemoteDecoded !== null) {
            return cachedRemoteDecoded;
          }
          cachedRemoteRaw = snap;
          let decodedVal = snap.value;
          try {
            const candidate = decode(snap.value);
            if (candidate !== undefined) decodedVal = candidate;
          } catch {}
          cachedRemoteDecoded = Object.freeze({
            ...snap,
            value: decodedVal,
          });
          return cachedRemoteDecoded;
        }
        return localSnapshot;
      };

      const listeners = new Set();
      let lastPublished = getEffectiveSnapshot();
      let remoteUnsub = null;
      let storageBound = false;

      const notifyIfChanged = () => {
        const current = getEffectiveSnapshot();
        if (current === lastPublished) return;
        lastPublished = current;
        for (const fn of [...listeners]) {
          try {
            fn();
          } catch {}
        }
      };

      const onStorage = (event) => {
        if (!event || event.key !== LS_PREFIX + namespace) return;
        localUser = readLocalUserLayer(namespace);
        localRevision += 1;
        localSnapshot = buildLocalSnapshot();
        notifyIfChanged();
      };

      const ensureWatchers = () => {
        if (remoteForm && remoteUnsub === null && typeof remoteForm.subscribe === "function") {
          try {
            remoteUnsub = remoteForm.subscribe(() => {
              notifyIfChanged();
            });
          } catch {
            remoteUnsub = null;
          }
        }
        if (!storageBound && typeof window !== "undefined" && typeof window.addEventListener === "function") {
          window.addEventListener("storage", onStorage);
          storageBound = true;
        }
      };

      const teardownWatchersIfIdle = () => {
        if (listeners.size > 0) return;
        if (remoteUnsub !== null) {
          try {
            remoteUnsub();
          } catch {}
          remoteUnsub = null;
        }
        if (storageBound && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
          window.removeEventListener("storage", onStorage);
          storageBound = false;
        }
      };

      const commitLocalUser = (nextUser) => {
        localUser = isPlainObject(nextUser) ? nextUser : {};
        localRevision += 1;
        writeLocalUserLayer(namespace, localUser);
        localSnapshot = buildLocalSnapshot();
        notifyIfChanged();
      };

      const applyOpsLocally = (ops) => {
        if (!Array.isArray(ops)) return;
        let draft = cloneJson(localUser);
        for (const item of ops) {
          if (!item || typeof item !== "object") continue;
          if (item.op === "set") {
            draft = setAtPath(draft, item.path ?? [], item.value);
          } else if (item.op === "unset" || item.op === "delete") {
            draft = unsetAtPath(draft, item.path ?? []);
          } else if (item.op === "replace" && isPlainObject(item.value)) {
            draft = cloneJson(item.value);
          }
        }
        commitLocalUser(draft);
      };

      return {
        namespace,
        getSnapshot() {
          return getEffectiveSnapshot();
        },
        get() {
          return getEffectiveSnapshot().value;
        },
        subscribe(listener) {
          if (typeof listener !== "function") return () => {};
          listeners.add(listener);
          lastPublished = getEffectiveSnapshot();
          ensureWatchers();
          return () => {
            listeners.delete(listener);
            teardownWatchersIfIdle();
          };
        },
        async set(field, value) {
          const path = Array.isArray(field) ? field : [String(field)];
          commitLocalUser(setAtPath(localUser, path, value));
          if (isRemoteReady()) {
            try {
              if (!Array.isArray(field) && typeof remoteForm.set === "function") {
                return await remoteForm.set(field, value);
              }
              if (typeof remoteForm.mutate === "function") {
                return await remoteForm.mutate([{ op: "set", path, value }]);
              }
            } catch {
              return true;
            }
          }
          return true;
        },
        async unset(field) {
          const path = Array.isArray(field) ? field : [String(field)];
          commitLocalUser(unsetAtPath(localUser, path));
          if (isRemoteReady()) {
            try {
              if (!Array.isArray(field) && typeof remoteForm.unset === "function") {
                return await remoteForm.unset(field);
              }
              if (typeof remoteForm.mutate === "function") {
                return await remoteForm.mutate([{ op: "unset", path }]);
              }
            } catch {
              return true;
            }
          }
          return true;
        },
        async mutate(ops, expectedRevision) {
          applyOpsLocally(ops);
          if (isRemoteReady() && typeof remoteForm.mutate === "function") {
            try {
              return await remoteForm.mutate(ops, expectedRevision);
            } catch {
              return true;
            }
          }
          return true;
        },
        async replace(nextValue) {
          const clean = isPlainObject(nextValue) ? cloneJson(nextValue) : {};
          commitLocalUser(clean);
          if (isRemoteReady()) {
            try {
              if (typeof remoteForm.replace === "function") {
                return await remoteForm.replace(clean);
              }
              if (typeof remoteForm.mutate === "function") {
                const currentVal = remoteForm.getSnapshot()?.value;
                const ops = [];
                if (isPlainObject(currentVal)) {
                  for (const key of Object.keys(currentVal)) {
                    if (!(key in clean)) ops.push({ op: "unset", path: [key] });
                  }
                }
                for (const [key, val] of Object.entries(clean)) {
                  ops.push({ op: "set", path: [key], value: val });
                }
                if (ops.length > 0) return await remoteForm.mutate(ops);
              }
            } catch {
              return true;
            }
          }
          return true;
        },
        dispose() {
          listeners.clear();
          teardownWatchersIfIdle();
        },
      };
    }

    function installSettingsScopeCompat(ctx) {
      if (ctx.get("settingsScope", false) !== undefined) return;
      const cache = new Map();
      const bind = (specOrNs) => {
        const isSimple =
          typeof specOrNs === "string" ||
          (isPlainObject(specOrNs) &&
            typeof specOrNs.decode !== "function" &&
            specOrNs.defaults === undefined);
        const ns =
          typeof specOrNs === "string"
            ? specOrNs
            : String(specOrNs?.namespace || "");
        if (isSimple && ns && cache.has(ns)) {
          return cache.get(ns);
        }
        const scope = createNamespaceScope(ctx, specOrNs);
        if (isSimple && ns) cache.set(ns, scope);
        return scope;
      };
      const service = {
        bind,
        get: bind,
        describe: () => ctx.configForms?.describe?.(),
      };
      ctx.provide("settingsScope", service);
      ctx.effect(
        () => () => {
          for (const scope of cache.values()) scope.dispose();
          cache.clear();
        },
        "ui-compat-rc3: settingsScope cache"
      );
    }

    function createTimerImpl(ownerCtx) {
      const makeSchedule = (ctxRef, label, trigger) => {
        let timer;
        let disposed = false;
        const dispose = ctxRef.effect(
          () => () => {
            disposed = true;
            clearTimeout(timer);
            timer = undefined;
          },
          label
        );
        const wrapper = (...args) => {
          if (disposed) return;
          clearTimeout(timer);
          timer = trigger(args);
        };
        wrapper.dispose = dispose;
        return wrapper;
      };

      const methods = {
        setTimeout(callback, delay) {
          return this.timeout(callback, delay);
        },
        setInterval(callback, delay) {
          return this.interval(callback, delay);
        },
        timeout(...args) {
          const ctxRef = this?.ctx || ownerCtx;
          const callback = typeof args[0] === "function" ? args.shift() : undefined;
          const delay = args[0];
          if (callback) {
            const dispose = ctxRef.effect(() => {
              const id = setTimeout(() => {
                dispose();
                callback();
              }, delay);
              return () => clearTimeout(id);
            }, "ctx.timeout()");
            return dispose;
          }
          let resolve;
          let reject;
          const promise = new Promise((res, rej) => {
            resolve = res;
            reject = rej;
          });
          const dispose = ctxRef.effect(() => {
            const id = setTimeout(resolve, delay);
            return () => {
              clearTimeout(id);
              reject(new Error("Context has been disposed"));
            };
          }, "ctx.timeout()");
          return promise.finally(dispose);
        },
        interval(...args) {
          const ctxRef = this?.ctx || ownerCtx;
          const callback = typeof args[0] === "function" ? args.shift() : undefined;
          const delay = args[0];
          if (callback) {
            return ctxRef.effect(() => {
              const id = setInterval(callback, delay);
              return () => clearInterval(id);
            }, "ctx.interval()");
          }
          let done;
          const nextTasks = [];
          const dispose = ctxRef.effect(() => {
            const id = setInterval(() => {
              const waiter = nextTasks.shift();
              if (waiter) waiter.resolve({ done: false, value: undefined });
            }, delay);
            return () => {
              clearInterval(id);
              if (done) return;
              done = { kind: "throw", reason: new Error("Context has been disposed") };
              for (const task of nextTasks.splice(0)) task.reject(done.reason);
            };
          }, "ctx.interval()");
          return {
            next() {
              if (!done) {
                return new Promise((resolve, reject) => {
                  nextTasks.push({ resolve, reject });
                });
              }
              if (done.kind === "return") {
                return Promise.resolve({ done: true, value: done.value });
              }
              return Promise.reject(done.reason);
            },
            return(value) {
              if (!done) done = { kind: "return", value };
              for (const task of nextTasks.splice(0)) {
                task.resolve({ done: true, value });
              }
              dispose();
              return Promise.resolve({ done: true, value });
            },
            throw(reason) {
              if (!done) done = { kind: "throw", reason };
              for (const task of nextTasks.splice(0)) task.reject(reason);
              dispose();
              return Promise.resolve({ done: true, value: undefined });
            },
            [Symbol.asyncIterator]() {
              return this;
            },
          };
        },
        throttle(callback, delay, noTrailing) {
          const ctxRef = this?.ctx || ownerCtx;
          let lastCall = -Infinity;
          const execute = (...args) => {
            lastCall = Date.now();
            callback(...args);
          };
          return makeSchedule(ctxRef, "ctx.throttle()", (args) => {
            const remaining = delay - Date.now() + lastCall;
            if (remaining <= 0) execute(...args);
            else if (!noTrailing) return setTimeout(execute, remaining, ...args);
          });
        },
        debounce(callback, delay) {
          const ctxRef = this?.ctx || ownerCtx;
          return makeSchedule(ctxRef, "ctx.debounce()", (args) =>
            setTimeout(callback, delay, ...args)
          );
        },
      };

      return methods;
    }

    function provideTimerNow(ctx) {
      if (ctx.get("timer", false) !== undefined) return;
      const methods = createTimerImpl(ctx);
      if (Cordis && typeof Cordis.Service === "function") {
        class TimerCompatService extends Cordis.Service {
          constructor(c) {
            super(c, "timer");
            c.mixin("timer", [
              "timeout",
              "interval",
              "throttle",
              "debounce",
              "setTimeout",
              "setInterval",
            ]);
          }
        }
        Object.assign(TimerCompatService.prototype, methods);
        new TimerCompatService(ctx);
      } else {
        ctx.provide("timer", methods);
        if (typeof ctx.mixin === "function") {
          ctx.mixin("timer", [
            "timeout",
            "interval",
            "throttle",
            "debounce",
            "setTimeout",
            "setInterval",
          ]);
        }
      }
    }

    function installTimerCompat(ctx) {
      if (ctx.get("timer", false) !== undefined) return;
      const bootEntries = Array.isArray(globalThis.__DSH_BOOT__?.entries)
        ? globalThis.__DSH_BOOT__.entries
        : [];
      const hostProvidesTimer = bootEntries.some(
        (row) =>
          row &&
          (row.id === "@deepseek-ai/dsh-cordis-client-runner" ||
            row.id === "@deepseek-ai/dsh-client-runtime")
      );
      if (!hostProvidesTimer) {
        provideTimerNow(ctx);
        return;
      }
      const loader = ctx.get("loader", false);
      if (loader && typeof loader.await === "function") {
        let cancelled = false;
        ctx.effect(
          () => () => {
            cancelled = true;
          },
          "ui-compat-rc3: deferred timer check"
        );
        Promise.resolve(loader.await())
          .then(() => {
            if (!cancelled && ctx.get("timer", false) === undefined) {
              try {
                provideTimerNow(ctx);
              } catch {}
            }
          })
          .catch(() => {});
      }
    }

    function stampRc3Surfaces(root) {
      if (!root || root.nodeType !== 1) return;
      for (const [selector, attr, val] of RC3_SURFACE_RULES) {
        try {
          if (root.matches(selector) && root.getAttribute(attr) !== val) {
            root.setAttribute(attr, val);
          }
          const nodes = root.querySelectorAll(selector);
          for (let i = 0; i < nodes.length; i += 1) {
            const el = nodes[i];
            if (el.getAttribute(attr) !== val) {
              el.setAttribute(attr, val);
            }
          }
        } catch {}
      }
    }

    function installRc3DomPolish(ctx) {
      if (typeof document === "undefined") return;

      ctx.effect(() => {
        let styleEl = document.head?.querySelector(
          'style[data-plugin="dsh-rc3-skin-compat"]'
        );
        const created = !styleEl;
        if (!styleEl && document.head) {
          styleEl = document.createElement("style");
          styleEl.dataset.plugin = "dsh-rc3-skin-compat";
          styleEl.textContent = RC3_GLASS_CSS;
          document.head.appendChild(styleEl);
        } else if (styleEl) {
          styleEl.textContent = RC3_GLASS_CSS;
        }
        return () => {
          if (created && styleEl) styleEl.remove();
        };
      }, "ui-compat-rc3: glassmorphism styles");

      ctx.effect(() => {
        if (document.documentElement) {
          stampRc3Surfaces(document.documentElement);
        }
        const Observer =
          document.defaultView?.MutationObserver ||
          (typeof MutationObserver === "function" ? MutationObserver : null);
        if (!Observer) return () => {};
        const target = document.body || document.documentElement;
        if (!target) return () => {};
        const observer = new Observer((records) => {
          for (let i = 0; i < records.length; i += 1) {
            const added = records[i].addedNodes;
            for (let j = 0; j < added.length; j += 1) {
              const node = added[j];
              if (node && node.nodeType === 1) {
                stampRc3Surfaces(node);
              }
            }
          }
        });
        observer.observe(target, { childList: true, subtree: true });
        return () => {
          observer.disconnect();
        };
      }, "ui-compat-rc3: rc3 surface adapter");
    }

    function apply(ctx) {
      installSettingsScopeCompat(ctx);
      installTimerCompat(ctx);
      installRc3DomPolish(ctx);
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
