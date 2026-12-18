window.__ModuleLoader__.load({
  id: "dsh-voice-input",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const react = require("react");
    const reactJsx = require("react/jsx-runtime");
    const primitives = require("@deepseek-ai/dsh-client-ui-primitives");
    const jsx = reactJsx.jsx;
    const jsxs = reactJsx.jsxs;

    const NS = "voiceInput";
    const TTS_ROUTE = "/_dsh/voice/tts";
    const STT_ROUTE = "/_dsh/voice/stt";
    const AGY_OPEN_ROUTE = "/_dsh/voice/agy-stream/open";
    const AGY_CHUNK_ROUTE = "/_dsh/voice/agy-stream/chunk";
    const AGY_END_ROUTE = "/_dsh/voice/agy-stream/end";
    const WS_ROUTE = "/_dsh/voice/ws";
    const HEALTH_ROUTE = "/_dsh/voice/health";
    const CONFIG_ROUTE = "/_dsh/voice/config";
    const STANDBY_SIGNIN_ROUTE = "/_dsh/voice/standby/signin";
    const STANDBY_STOP_ROUTE = "/_dsh/voice/standby/stop";
    const HIGHLIGHT_NAME = "dsh-voice-preview";

    // ---- Method 1: 1:1 Antigravity native capture / streaming parameters ----
    const PCM_TARGET_RATE = 16000;
    const PCM_FRAME_SAMPLES = 640; // 40ms @ 16kHz = 1,280 bytes PCM16
    const SPEECH_RMS_THRESHOLD = 0.008;
    const STOP_TAIL_PAD_MS = 500;
    const WORKLET_FLUSH_WAIT_MS = 180;
    const COMPLETE_WAIT_MS = 4500;
    const RING_MAX_FRAMES = Math.ceil(1500 / 40); // rolling 1.5s of recent PCM
    const PRE_READY_MAX_FRAMES = 1500; // up to 60s buffered while the transport connects
    const WS_UPGRADE_TIMEOUT_MS = 3500;
    const TRANSPORT_READY_TIMEOUT_MS = 15000; // covers headless standby LS cold boot
    const SSE_COALESCE_BYTES = PCM_FRAME_SAMPLES * 2 * 4; // 160ms per ordered HTTP POST
    const SSE_COALESCE_MS = 120;
    const MAX_LOSS_RECONNECTS = 2;
    const AGY_UNAVAILABLE_MSG = "同源双语语音暂不可用，请确认已登录 Antigravity 且网络畅通";
    const AGY_STANDBY_AUTH_MSG = "Antigravity 编辑器未运行，请前往「设置 → 语音输入与朗读」点击一次登录后台无头守护（关掉编辑器也能用）";
    const VALID_ENGINES = ["auto", "antigravity", "browser", "local"];
    const VALID_LANGS = ["zh-CN", "en-US"];
    const VALID_MODES = ["click", "hold"];

    const LS_SHORTCUT = "dsh-voice-input.shortcut";
    const LS_LANG = "dsh-voice-input.lang";
    const LS_MODE = "dsh-voice-input.mode";
    const LS_ENGINE = "dsh-voice-input.engine";
    const LS_AUTOSEND = "dsh-voice-input.autoSend";
    const LS_VOICE = "dsh-voice-input.voice";

    const DEFAULT_SHORTCUT = "Alt+V";
    const DEFAULT_LANG = "zh-CN";
    const DEFAULT_MODE = "click";
    const DEFAULT_ENGINE = "auto";
    const DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural";

    function lsGet(key) {
      try {
        return typeof localStorage !== "undefined" && localStorage ? localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    }
    function lsSet(key, val) {
      try {
        if (typeof localStorage !== "undefined" && localStorage) localStorage.setItem(key, String(val));
      } catch {}
    }
    function lsRemove(key) {
      try {
        if (typeof localStorage !== "undefined" && localStorage) localStorage.removeItem(key);
      } catch {}
    }
    function pickValid(value, allowed, fallback) {
      return typeof value === "string" && allowed.includes(value) ? value : fallback;
    }

    const VOICES = [
      { id: "zh-CN-XiaoxiaoNeural", label: "晓晓（女 · 自然亲切）" },
      { id: "zh-CN-XiaoyiNeural", label: "晓伊（女 · 清亮活泼）" },
      { id: "zh-CN-YunxiNeural", label: "云希（男 · 年轻阳光）" },
      { id: "zh-CN-YunjianNeural", label: "云健（男 · 沉稳有力）" },
      { id: "zh-CN-YunyangNeural", label: "云扬（男 · 播音质感）" },
      { id: "en-US-JennyNeural", label: "Jenny（女 · English）" },
      { id: "en-US-GuyNeural", label: "Guy（男 · English）" },
    ];

    let cfg = {
      shortcut: lsGet(LS_SHORTCUT) || DEFAULT_SHORTCUT,
      lang: pickValid(lsGet(LS_LANG), VALID_LANGS, DEFAULT_LANG),
      mode: pickValid(lsGet(LS_MODE), VALID_MODES, DEFAULT_MODE),
      engine: pickValid(lsGet(LS_ENGINE), VALID_ENGINES, DEFAULT_ENGINE),
      autoSend: lsGet(LS_AUTOSEND) === "true",
      voice: lsGet(LS_VOICE) || DEFAULT_VOICE,
    };

    // Settings UI re-renders when server `/_dsh/voice/config` arrives after first paint.
    const cfgSubs = new Set();
    function notifyCfgChanged() {
      for (const fn of [...cfgSubs]) {
        try {
          fn();
        } catch {}
      }
    }

    /**
     * Server config only fills fields the user has NOT explicitly overridden in localStorage.
     */
    function applyServerConfig(v) {
      if (!v || typeof v !== "object") return;
      const next = { ...cfg };
      if (lsGet(LS_SHORTCUT) === null && typeof v.shortcut === "string" && v.shortcut.trim()) next.shortcut = v.shortcut.trim();
      if (lsGet(LS_LANG) === null) next.lang = pickValid(v.lang, VALID_LANGS, next.lang);
      if (lsGet(LS_MODE) === null) next.mode = pickValid(v.mode, VALID_MODES, next.mode);
      if (lsGet(LS_ENGINE) === null) next.engine = pickValid(v.engine, VALID_ENGINES, next.engine);
      if (lsGet(LS_AUTOSEND) === null && typeof v.autoSend === "boolean") next.autoSend = v.autoSend;
      if (lsGet(LS_VOICE) === null && typeof v.voice === "string" && v.voice) next.voice = v.voice;
      cfg = next;
      notifyCfgChanged();
    }

    // Antigravity-identical styling:
    // 1. Circular mic button in bottom-right input toolbar -> turns solid glowing RED (#ef4444) when active.
    // 2. Live streaming preview text inside Lexical [data-composer-input="true"] renders in light-gray (#9ca3af)
    //    via ::highlight(dsh-voice-preview) (and empty-base fallback), then turns pure white (#f9fafb) on click-stop!
    const css = `
.dshvi-mic-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#9ca3af);cursor:pointer;user-select:none;flex:none;transition:background .15s cubic-bezier(.16,1,.3,1),color .15s cubic-bezier(.16,1,.3,1),transform .12s ease,box-shadow .15s ease}
.dshvi-mic-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#f9fafb)}
html body [data-composer-seat] button.dshvi-mic-btn[data-listening="true"]{background:#ef4444 !important;background-color:#ef4444 !important;color:#ffffff !important;box-shadow:0 0 0 3px rgba(239,68,68,.28) !important;animation:dshviRedPulse 1.35s ease-in-out infinite}
html body [data-composer-seat] button.dshvi-mic-btn[data-listening="true"]:hover{background:#dc2626 !important;background-color:#dc2626 !important;color:#ffffff !important}
.dshvi-mic-btn[data-busy]{background:rgba(239,68,68,.22);color:#fca5a5}
.dshvi-mic-btn[data-starting]{background:rgba(239,68,68,.16);color:#fca5a5}
.dshvi-mic-btn[data-busy]:disabled{cursor:progress;opacity:1;animation:dshviFinalize 1s ease-in-out infinite}
@keyframes dshviFinalize{0%,100%{opacity:1}50%{opacity:.62}}
.dshvi-mode{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#9ca3af)}
.dshvi-mode-dot{width:7px;height:7px;border-radius:999px;background:#6b7280}
.dshvi-mode-dot[data-ok]{background:#22c55e}
.dshvi-mode-dot[data-warn]{background:#f59e0b}
@keyframes dshviRedPulse{0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,.42)}50%{box-shadow:0 0 0 6px rgba(239,68,68,0)}}
::highlight(dsh-voice-preview){color:rgba(161,168,184,.72);background-color:transparent}
html[data-dsh-voice-empty-base="true"] [data-composer-seat] [data-composer-input="true"]{color:rgba(161,168,184,.72) !important;caret-color:#ef4444 !important}
html[data-dsh-voice-active="true"] [data-composer-seat] [data-composer-input="true"]{caret-color:#ef4444 !important}
.dshvi-err-wrap{display:flex;justify-content:center;width:100%;padding:2px 0}
.dshvi-err-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 11px;border-radius:999px;border:1px solid rgba(248,113,113,.45);background:rgba(20,14,16,.9);color:#fca5a5;font-size:12px;line-height:18px}
.dshvi-tts-btn{width:28px;height:28px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:transparent;border:none;border-radius:28px;justify-content:center;align-items:center;padding:6px;display:inline-flex}
.dshvi-tts-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dshvi-tts-btn[data-active]{color:var(--dsw-alias-label-primary)}
.dshvi-tts-btn:disabled{cursor:default;opacity:.4}
.dshvi-settings{display:grid;gap:14px;max-width:740px;color:var(--dsw-alias-label-primary)}
.dshvi-card{border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.08));border-radius:12px;padding:14px 16px;display:grid;gap:10px;background:var(--dsw-alias-bg-module-platform,rgba(255,255,255,.02))}
.dshvi-settings h3{font-size:14px;font-weight:600;margin:0}
.dshvi-muted{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary);margin:0}
.dshvi-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dshvi-btn{height:34px;padding:0 14px;font:inherit;font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary);cursor:pointer;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12));border-radius:9px;background:transparent}
.dshvi-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dshvi-btn[data-recording]{border-color:#ef4444;color:#f87171}
.dshvi-select{height:34px;padding:0 10px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1,#14161d);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12));border-radius:9px}
.dshvi-saved{font-size:12px;color:#22c55e}
`;

    function installStyles() {
      const tagId = "dsh-voice-input/style-v2";
      if (typeof document === "undefined") return () => {};
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) !== null) return () => {};
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-voice-input";
      tag.dataset.pluginCss = tagId;
      tag.textContent = css;
      document.head.appendChild(tag);
      return () => tag.remove();
    }

    const zh = {
      "nav.title": "语音输入与朗读",
      "mic.tooltipStart": "语音输入（{shortcut}）",
      "mic.tooltipHold": "按住说话（{shortcut}）",
      "mic.tooltipStop": "点击红色麦克风完成语音输入并转为正文（{shortcut}）",
      "tts.start": "朗读回复",
      "tts.stop": "停止朗读",
      "tts.failed": "朗读失败",
      "settings.shortcutTitle": "全局语音快捷键",
      "settings.shortcutDesc": "点击麦克风或按快捷键即进入实时语音模式：边说边在输入框内实时跳出浅灰色预览文字，再次点击红色麦克风立即转为真白正文。",
      "settings.recordPrompt": "请按下快捷键（Esc 取消）…",
      "settings.saved": "已保存并即时生效",
      "settings.recTitle": "实时流式语音引擎（同源复用 Antigravity 中英混说识别）",
      "settings.recDesc": "自动模式只使用 Antigravity 原生双语流式语音引擎（StreamAudioTranscription · 16kHz AudioWorklet 抗混叠采集 · WebSocket 有序流 · 上下文词汇偏置 · 二次重打分）：IDE 运行时直连，IDE 关闭时自动唤醒后台伴生守护，绝不静默降级为纯中文引擎。浏览器 / Windows 离线引擎仅手动备用（纯中文识别，不支持中英混说）。",
      "settings.modeLabel": "当前连接：",
      "settings.modeChecking": "检测中…",
      "settings.modeIde": "同源双语 · IDE直连",
      "settings.modeStandby": "同源双语 · 后台伴生守护",
      "settings.modeStandbyOnDemand": "同源双语 · 后台伴生守护（按需唤醒）",
      "settings.modeUnavailable": "同源双语暂不可用（请确认已登录 Antigravity 且网络畅通）",
      "settings.manualOnly": "仅手动备用（纯中文识别，不支持中英混说）",
      "settings.ttsTitle": "AI 回复朗读（神经网络音色）",
      "settings.ttsDesc": "消息下方提供一键语音朗读。",
      "settings.preview": "试听音色",
      "settings.previewStop": "停止试听",
      "settings.reset": "恢复默认设置",
    };

    const en = {
      "nav.title": "Voice Input & TTS",
      "mic.tooltipStart": "Voice input ({shortcut})",
      "mic.tooltipHold": "Hold to talk ({shortcut})",
      "mic.tooltipStop": "Click red mic to finalize preview text ({shortcut})",
      "tts.start": "Read aloud",
      "tts.stop": "Stop reading",
      "tts.failed": "Read aloud failed",
      "settings.shortcutTitle": "Voice Input Shortcut",
      "settings.shortcutDesc": "Stream live light-gray preview words directly inside the input box; click the red mic button to solidify into white text.",
      "settings.recordPrompt": "Press shortcut keys (Esc to cancel)…",
      "settings.saved": "Saved",
      "settings.recTitle": "Streaming Speech Engine (Antigravity bilingual, same engine)",
      "settings.recDesc": "Auto mode uses ONLY Antigravity's native bilingual StreamAudioTranscription engine (16kHz anti-aliased AudioWorklet capture, ordered WebSocket stream, context biasing, second-pass rescoring): direct IDE link while Antigravity runs, auto-woken headless companion daemon when it is closed — never a silent downgrade to Chinese-only engines. Browser / Windows offline engines are manual backup only (Chinese-only, no mixed Chinese-English).",
      "settings.modeLabel": "Connection: ",
      "settings.modeChecking": "Checking…",
      "settings.modeIde": "Bilingual · Direct IDE link",
      "settings.modeStandby": "Bilingual · Headless companion daemon",
      "settings.modeStandbyOnDemand": "Bilingual · Headless companion daemon (on demand)",
      "settings.modeUnavailable": "Bilingual engine unavailable (sign in to Antigravity and check network)",
      "settings.manualOnly": "Manual backup only (Chinese-only, no mixed Chinese-English)",
      "settings.ttsTitle": "Assistant Read-Aloud",
      "settings.ttsDesc": "One-click voice playback under every assistant message.",
      "settings.preview": "Preview Voice",
      "settings.previewStop": "Stop Preview",
      "settings.reset": "Restore Defaults",
    };

    function MicIcon({ size = 16 }) {
      return jsx("svg", {
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        fill: "none",
        "aria-hidden": true,
        children: jsx("path", {
          fill: "currentColor",
          d: "M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z",
        }),
      });
    }

    function isReactComponent(c) {
      return typeof c === "function" || (typeof c === "object" && c !== null && "$$typeof" in c);
    }

    function StopTtsIcon({ size = 16 }) {
      const Prim = primitives && (primitives.IconStopFillRegular || primitives.IconStopFill16);
      if (isReactComponent(Prim)) return jsx(Prim, { size });
      return jsx("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        "aria-hidden": true,
        children: jsx("rect", {
          x: "3.5",
          y: "3.5",
          width: "9",
          height: "9",
          rx: "2",
          fill: "currentColor",
        }),
      });
    }

    function PlayTtsIcon({ size = 16 }) {
      const Prim = primitives && (primitives.IconPlayOutlineRegular || primitives.IconPlayOutline16);
      if (isReactComponent(Prim)) return jsx(Prim, { size });
      return jsx("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        "aria-hidden": true,
        children: jsx("path", {
          d: "M5 3.6L12.2 8L5 12.4V3.6Z",
          stroke: "currentColor",
          strokeWidth: "1.35",
          strokeLinejoin: "round",
        }),
      });
    }

    function normalizeEventKey(event) {
      const k = event.key;
      if (k === " ") return "Space";
      if (k && k.length === 1) return k.toUpperCase();
      return k || "";
    }

    function parseCombo(combo) {
      const parts = String(combo || "")
        .split("+")
        .map((s) => s.trim())
        .filter(Boolean);
      const mods = { ctrl: false, alt: false, shift: false, meta: false };
      let key = "";
      for (const part of parts) {
        const p = part.toLowerCase();
        if (p === "ctrl" || p === "control") mods.ctrl = true;
        else if (p === "alt" || p === "option") mods.alt = true;
        else if (p === "shift") mods.shift = true;
        else if (p === "meta" || p === "cmd" || p === "command") mods.meta = true;
        else if (p === "space" || p === "空格") key = "Space";
        else key = part.length === 1 ? part.toUpperCase() : part;
      }
      return { mods, key };
    }

    function comboMatches(event, combo) {
      const parsed = parseCombo(combo);
      if (!parsed.key) return false;
      if (!!event.ctrlKey !== parsed.mods.ctrl) return false;
      if (!!event.altKey !== parsed.mods.alt) return false;
      if (!!event.shiftKey !== parsed.mods.shift) return false;
      if (!!event.metaKey !== parsed.mods.meta) return false;
      return normalizeEventKey(event).toLowerCase() === parsed.key.toLowerCase();
    }

    function isModifierOnly(event) {
      return ["Control", "Shift", "Alt", "Meta"].includes(event.key);
    }

    function formatRecordedCombo(event) {
      if (isModifierOnly(event)) return null;
      const parts = [];
      if (event.ctrlKey) parts.push("Ctrl");
      if (event.altKey) parts.push("Alt");
      if (event.shiftKey) parts.push("Shift");
      if (event.metaKey) parts.push("Meta");
      const k = normalizeEventKey(event);
      if (!k) return null;
      parts.push(k);
      return parts.join("+");
    }

    /**
     * Continuous phase-accumulated boxcar (integrate-and-dump) PCM16 framer — 1:1 port of Antigravity's
     * `audio_processor.js` kernel. The SAME class source is injected verbatim into the AudioWorklet blob
     * (via `Function.prototype.toString`) and reused by the ScriptProcessor fallback + manual WAV encoder,
     * so every path shares one anti-aliased 48k/44.1k -> 16kHz kernel with no inter-chunk phase breaks.
     * MUST stay self-contained (no outer-scope references): it runs inside AudioWorkletGlobalScope.
     */
    class Pcm16BoxcarFramer {
      constructor(inputRate, onFrame, frameSamples) {
        this.sr = Number(inputRate) || 16000;
        this.target = 16000;
        this.frameSamples = frameSamples || 640;
        this.onFrame = onFrame;
        this.acc = 0;
        this.n = 0;
        this.phase = 0;
        this.hasLast = false;
        this.last = 0;
        this.pos = 0;
        this.step = this.sr / this.target;
        this.buf = new Int16Array(this.frameSamples);
        this.len = 0;
        this.sumSq = 0;
      }
      emit(v) {
        const c = v > 1 ? 1 : v < -1 ? -1 : v;
        this.buf[this.len++] = Math.round(c < 0 ? c * 0x8000 : c * 0x7fff);
        this.sumSq += c * c;
        if (this.len >= this.frameSamples) this.flushFrame();
      }
      pushSample(s) {
        const sr = this.sr;
        if (sr > this.target) {
          this.acc += s;
          this.n++;
          this.phase += this.target;
          if (this.phase >= sr) {
            this.phase -= sr;
            this.emit(this.acc / this.n);
            this.acc = 0;
            this.n = 0;
          }
        } else if (sr < this.target) {
          if (!this.hasLast) {
            this.hasLast = true;
            this.last = s;
            this.pos = 0;
            return;
          }
          while (this.pos < 1) {
            this.emit(this.last + (s - this.last) * this.pos);
            this.pos += this.step;
          }
          this.pos -= 1;
          this.last = s;
        } else {
          this.emit(s);
        }
      }
      pushBlock(channels) {
        const chs = channels ? channels.length : 0;
        if (!chs || !channels[0]) return;
        const n = channels[0].length;
        if (chs === 1) {
          const d = channels[0];
          for (let i = 0; i < n; i++) this.pushSample(d[i]);
          return;
        }
        for (let i = 0; i < n; i++) {
          let s = 0;
          for (let c = 0; c < chs; c++) s += channels[c][i] || 0;
          this.pushSample(s / chs);
        }
      }
      flushFrame() {
        if (this.len === 0) return;
        const out = this.len === this.frameSamples ? this.buf : this.buf.slice(0, this.len);
        const rms = Math.sqrt(this.sumSq / this.len);
        this.buf = new Int16Array(this.frameSamples);
        this.len = 0;
        this.sumSq = 0;
        this.onFrame(out, rms);
      }
      flush() {
        if (this.sr > this.target && this.n > 0) {
          this.emit(this.acc / this.n);
          this.acc = 0;
          this.n = 0;
        }
        this.flushFrame();
      }
    }

    const AUDIO_WORKLET_SOURCE = `${Pcm16BoxcarFramer.toString()}
class AudioStreamingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.closed = false;
    this.framer = new Pcm16BoxcarFramer(sampleRate, (pcm, rms) => {
      this.port.postMessage({ type: "pcm", buffer: pcm.buffer, rms }, [pcm.buffer]);
    }, ${PCM_FRAME_SAMPLES});
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === "flush") {
        this.framer.flush();
        this.port.postMessage({ type: "flushed" });
      } else if (d.type === "close") {
        this.framer.flush();
        this.closed = true;
      }
    };
  }
  process(inputs) {
    if (this.closed) return false;
    const input = inputs[0];
    if (input && input.length > 0 && input[0] && input[0].length > 0) this.framer.pushBlock(input);
    return true;
  }
}
registerProcessor("audio-streaming-processor", AudioStreamingProcessor);
`;

    /** Exact Antigravity mic constraints; drops only `voiceIsolation` when the UA rejects it. */
    async function acquireAntigravityMicStream() {
      const base = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: { ...base, voiceIsolation: true } });
      } catch (err) {
        const name = err && err.name;
        if (name === "OverconstrainedError" || name === "TypeError" || err instanceof TypeError) {
          return await navigator.mediaDevices.getUserMedia({ audio: base });
        }
        throw err;
      }
    }

    /** AudioContext at the mic track's native rate with a silent sink (avoids Bluetooth A2DP -> HFP flip). */
    function createCaptureAudioContext(trackRate) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const attempts = [];
      if (trackRate) attempts.push({ sampleRate: trackRate, sinkId: { type: "none" } });
      attempts.push({ sinkId: { type: "none" } });
      if (trackRate) attempts.push({ sampleRate: trackRate });
      attempts.push(null);
      let lastErr = null;
      for (const opts of attempts) {
        try {
          return opts ? new AudioCtx(opts) : new AudioCtx();
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error("AudioContext unavailable");
    }

    /**
     * Opens mic -> AudioWorklet (`audio-streaming-processor`) emitting 40ms PCM16 frames + RMS.
     * Falls back to ScriptProcessorNode(4096,1,1) running the identical boxcar kernel.
     */
    async function openPcm16Capture(onFrame, onTrackEnded) {
      const stream = await acquireAntigravityMicStream();
      let actx = null;
      let source = null;
      let node = null;
      let sink = null;
      let framer = null;
      let mode = "audio-worklet";
      let closed = false;
      let flushWaiter = null;
      const deliver = (pcm, rms) => {
        if (!closed) onFrame(pcm, rms);
      };
      try {
        const track = stream.getAudioTracks()[0];
        let trackRate = 0;
        try {
          trackRate = Number(track && track.getSettings ? track.getSettings().sampleRate : 0) || 0;
        } catch {}
        if (track && typeof onTrackEnded === "function") {
          track.addEventListener("ended", () => {
            if (!closed) onTrackEnded();
          });
        }
        actx = createCaptureAudioContext(trackRate);
        if (actx.state === "suspended") await actx.resume().catch(() => {});
        source = actx.createMediaStreamSource(stream);
        sink = actx.createGain();
        sink.gain.value = 0;
        sink.connect(actx.destination);
        try {
          if (!actx.audioWorklet || typeof AudioWorkletNode === "undefined") throw new Error("AudioWorklet unsupported");
          const url = URL.createObjectURL(new Blob([AUDIO_WORKLET_SOURCE], { type: "text/javascript" }));
          try {
            await actx.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          const wNode = new AudioWorkletNode(actx, "audio-streaming-processor", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          wNode.port.onmessage = (e) => {
            const d = e.data;
            if (!d) return;
            if (d.type === "pcm" && d.buffer) {
              deliver(new Int16Array(d.buffer), Number(d.rms) || 0);
            } else if (d.type === "flushed" && flushWaiter) {
              const w = flushWaiter;
              flushWaiter = null;
              w();
            }
          };
          source.connect(wNode);
          wNode.connect(sink);
          node = wNode;
        } catch {
          mode = "script-processor";
          framer = new Pcm16BoxcarFramer(actx.sampleRate, deliver, PCM_FRAME_SAMPLES);
          const proc = actx.createScriptProcessor(4096, 1, 1);
          proc.onaudioprocess = (e) => {
            if (closed) return;
            const ib = e.inputBuffer;
            const chs = [];
            for (let c = 0; c < ib.numberOfChannels; c++) chs.push(ib.getChannelData(c));
            framer.pushBlock(chs);
          };
          source.connect(proc);
          proc.connect(sink);
          node = proc;
        }
      } catch (err) {
        try {
          stream.getTracks().forEach((t) => t.stop());
        } catch {}
        if (actx) await actx.close().catch(() => {});
        throw err;
      }
      return {
        mode,
        sampleRate: actx.sampleRate,
        flush: () =>
          new Promise((resolve) => {
            if (closed) return resolve();
            if (framer) {
              framer.flush();
              return resolve();
            }
            const timer = setTimeout(() => {
              flushWaiter = null;
              resolve();
            }, WORKLET_FLUSH_WAIT_MS);
            flushWaiter = () => {
              clearTimeout(timer);
              resolve();
            };
            try {
              node.port.postMessage({ type: "flush" });
            } catch {
              clearTimeout(timer);
              flushWaiter = null;
              resolve();
            }
          }),
        close: async () => {
          if (closed) return;
          closed = true;
          try {
            if (node && node.port) node.port.postMessage({ type: "close" });
          } catch {}
          try {
            if (node) node.disconnect();
            if (source) source.disconnect();
            if (sink) sink.disconnect();
          } catch {}
          try {
            stream.getTracks().forEach((t) => t.stop());
          } catch {}
          await actx.close().catch(() => {});
        },
      };
    }

    function encodeWav16kMono(chunks, inputSampleRate) {
      // Same continuous boxcar kernel as the live stream (no `Math.floor(i * ratio)` aliasing).
      const frames = [];
      let outLen = 0;
      const framer = new Pcm16BoxcarFramer(
        inputSampleRate,
        (pcm) => {
          frames.push(pcm);
          outLen += pcm.length;
        },
        16000
      );
      for (const c of chunks) framer.pushBlock([c]);
      framer.flush();
      if (outLen === 0) {
        frames.push(new Int16Array(1));
        outLen = 1;
      }
      const targetRate = PCM_TARGET_RATE;
      const buffer = new ArrayBuffer(44 + outLen * 2);
      const view = new DataView(buffer);
      const writeStr = (pos, s) => {
        for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i));
      };
      writeStr(0, "RIFF");
      view.setUint32(4, 36 + outLen * 2, true);
      writeStr(8, "WAVE");
      writeStr(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, targetRate, true);
      view.setUint32(28, targetRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, "data");
      view.setUint32(40, outLen * 2, true);
      let pos = 44;
      for (const f of frames) {
        for (let i = 0; i < f.length; i++) {
          view.setInt16(pos, f[i], true);
          pos += 2;
        }
      }
      return new Blob([buffer], { type: "audio/wav" });
    }

    function isCjkChar(ch) {
      if (!ch) return false;
      const cp = ch.codePointAt(0) || 0;
      return (
        (cp >= 0x4e00 && cp <= 0x9fff) ||
        (cp >= 0x3400 && cp <= 0x4dbf) ||
        (cp >= 0x3000 && cp <= 0x303f) ||
        (cp >= 0x3040 && cp <= 0x30ff) ||
        (cp >= 0xac00 && cp <= 0xd7af) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xff01 && cp <= 0xff60) ||
        (cp >= 0x20000 && cp <= 0x2fa1f)
      );
    }

    /**
     * Antigravity `fL(a, b)` joiner: no space between CJK chars, before punctuation / code joiners
     * (`-` `/` `_` `.` `:` `)` `]` ...) or after opening joiners; single space at CJK<->Latin and Latin<->Latin.
     */
    function smartJoinVoiceSegments(prev, next) {
      const a = String(prev || "");
      const b = String(next || "");
      if (!a) return b;
      if (!b) return a;
      const lastA = Array.from(a).pop();
      const firstB = Array.from(b)[0];
      if (!lastA || !firstB || /\s/u.test(lastA) || /\s/u.test(firstB)) return a + b;
      if (isCjkChar(lastA) && isCjkChar(firstB)) return a + b;
      if (/^[-/_.:,!?;%)\]}'"…\u3001\u3002\uff01\uff09\uff0c\uff1a\uff1b\uff1f\u300d\u300f\u3011\u300b]/u.test(firstB)) return a + b;
      if (/[-/_(\[{@#\u3001\u3002\uff01\uff08\uff0c\uff1a\uff1b\uff1f\u300c\u300e\u3010\u300a]$/u.test(lastA)) return a + b;
      return `${a} ${b}`;
    }

    /**
     * Apply or clear the light-gray preview styling on the LAST `grayTailChars` characters of DSH's Lexical
     * `[data-composer-input="true"]` editor without mutating Lexical's DOM tree. Counting from the end
     * (voice text is always the draft suffix) removes the `+1`-per-paragraph newline drift that offset
     * counting from the start had across multi-paragraph Lexical `<p>` blocks.
     */
    function syncPreviewGrayHighlight(active, grayTailChars = 0, emptyBase = false) {
      if (typeof document === "undefined") return;
      const root = document.documentElement;
      if (!active) {
        delete root.dataset.dshVoiceActive;
        delete root.dataset.dshVoiceEmptyBase;
        try {
          if (typeof CSS !== "undefined" && CSS.highlights) {
            CSS.highlights.delete(HIGHLIGHT_NAME);
          }
        } catch {}
        return;
      }

      root.dataset.dshVoiceActive = "true";
      if (emptyBase) {
        root.dataset.dshVoiceEmptyBase = "true";
      } else {
        delete root.dataset.dshVoiceEmptyBase;
      }

      requestAnimationFrame(() => {
        if (root.dataset.dshVoiceActive !== "true") return;
        try {
          if (typeof CSS === "undefined" || !CSS.highlights || typeof Highlight === "undefined") return;
          if (!(grayTailChars > 0)) {
            CSS.highlights.delete(HIGHLIGHT_NAME);
            return;
          }
          const editor = document.querySelector('[data-composer-seat] [data-composer-input="true"]');
          if (!editor) return;
          const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
          const textNodes = [];
          let node;
          while ((node = walker.nextNode())) {
            if ((node.nodeValue || "").length > 0) textNodes.push(node);
          }
          if (textNodes.length === 0) {
            CSS.highlights.delete(HIGHLIGHT_NAME);
            return;
          }
          const lastNode = textNodes[textNodes.length - 1];
          const lastLen = (lastNode.nodeValue || "").length;
          let remaining = grayTailChars;
          let startNode = textNodes[0];
          let startOffset = 0;
          for (let i = textNodes.length - 1; i >= 0; i--) {
            const len = (textNodes[i].nodeValue || "").length;
            if (remaining <= len) {
              startNode = textNodes[i];
              startOffset = len - remaining;
              break;
            }
            remaining -= len;
          }
          const range = document.createRange();
          range.setStart(startNode, startOffset);
          range.setEnd(lastNode, lastLen);
          if (!range.collapsed) {
            CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
          } else {
            CSS.highlights.delete(HIGHLIGHT_NAME);
          }
        } catch {}
      });
    }

    // ---- Context biasing: strictly from in-page composer + rendered chat DOM (never disk) ----
    const recentAssistantTexts = new Map();
    function rememberAssistantText(messageId, text) {
      if (!messageId || typeof text !== "string" || !text.trim()) return;
      recentAssistantTexts.delete(messageId);
      recentAssistantTexts.set(messageId, text);
      while (recentAssistantTexts.size > 6) {
        const oldest = recentAssistantTexts.keys().next().value;
        recentAssistantTexts.delete(oldest);
      }
    }

    function normalizeContextSnippet(raw, maxChars) {
      const s = String(raw || "")
        .replace(/[\u200b\u00a0]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return s.length > maxChars ? s.slice(-maxChars) : s;
    }

    function readRecentDialogueSnippets(limit) {
      const out = [];
      try {
        if (typeof document !== "undefined") {
          const nodes = Array.from(document.querySelectorAll("[data-chat-flow-kind]"));
          for (let i = nodes.length - 1; i >= 0 && out.length < limit; i--) {
            const el = nodes[i];
            if (el.closest("[data-composer-seat]") || el.closest("[hidden]")) continue;
            const kind = String(el.getAttribute("data-chat-flow-kind") || "").toLowerCase();
            let target = "";
            if (kind === "user" || kind.startsWith("user")) target = "dialogue_history/user_query";
            else if (kind.includes("assistant") || kind.includes("response") || kind === "text" || kind === "message")
              target = "dialogue_history/agent_response";
            else continue;
            const text = normalizeContextSnippet(el.innerText || el.textContent || "", 500);
            if (!text) continue;
            out.unshift({ target, text });
          }
        }
        if (out.length === 0) {
          const cached = Array.from(recentAssistantTexts.values()).slice(-limit);
          for (const txt of cached) {
            const text = normalizeContextSnippet(txt, 500);
            if (text) out.push({ target: "dialogue_history/agent_response", text });
          }
        }
      } catch {}
      return out;
    }

    function collectVoiceBiasContext(draftText) {
      const items = [];
      const draft = String(draftText || "");
      if (draft.trim()) items.push({ target: "current_text_box", text: draft.slice(-2000) });
      for (const m of readRecentDialogueSnippets(6)) items.push(m);
      return items;
    }

    function buildAgyOpenPayload(preCursorText, draftText) {
      const explicitEn = cfg.lang === "en-US";
      return {
        type: "open",
        preCursorText: String(preCursorText || "").slice(-2000),
        postCursorText: "",
        context: collectVoiceBiasContext(draftText),
        silenceDurationMs: 0,
        languageCodes: explicitEn ? ["en-US"] : [],
        languageCodesExplicit: explicitEn,
      };
    }

    function sleepMs(ms) {
      return new Promise((r) => setTimeout(r, ms));
    }

    async function waitUntil(predicate, timeoutMs, intervalMs = 40) {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (Date.now() >= deadline) return false;
        await sleepMs(intervalMs);
      }
      return true;
    }

    /**
     * Primary transport: single ordered WebSocket `/_dsh/voice/ws` (binary 40ms PCM16 frames + JSON control).
     * Emits server JSON events plus synthetic `transport_failed` (before ready) / `closed` (after ready).
     */
    function createWsVoiceTransport(payload, on) {
      const t = { kind: "ws", ready: false, finished: false, ended: false, sid: "", source: "" };
      let ws = null;
      let opened = false;
      let upgradeTimer = null;
      let readyTimer = null;
      const clearTimers = () => {
        clearTimeout(upgradeTimer);
        clearTimeout(readyTimer);
      };
      const fail = (stage, explicit, error) => {
        if (t.finished) return;
        t.finished = true;
        clearTimers();
        try {
          if (ws) ws.close();
        } catch {}
        on({ type: "transport_failed", stage, explicit: !!explicit, error: error || null });
      };
      t.send = (bytes) => {
        if (!t.ready || t.finished || t.ended || !ws || ws.readyState !== 1) return false;
        try {
          ws.send(bytes);
          return true;
        } catch {
          return false;
        }
      };
      t.end = () => {
        if (t.ended || t.finished) return;
        t.ended = true;
        try {
          if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "end" }));
        } catch {}
      };
      t.abort = () => {
        t.finished = true;
        clearTimers();
        try {
          if (ws) ws.close();
        } catch {}
      };
      try {
        const scheme = location.protocol === "https:" ? "wss:" : "ws:";
        ws = new WebSocket(`${scheme}//${location.host}${WS_ROUTE}`);
        ws.binaryType = "arraybuffer";
      } catch {
        setTimeout(() => fail("connect", false), 0);
        return t;
      }
      upgradeTimer = setTimeout(() => {
        if (!opened) fail("connect", false);
      }, WS_UPGRADE_TIMEOUT_MS);
      readyTimer = setTimeout(() => {
        if (!t.ready) fail(opened ? "ready" : "connect", false);
      }, TRANSPORT_READY_TIMEOUT_MS);
      ws.onopen = () => {
        opened = true;
        clearTimeout(upgradeTimer);
        try {
          ws.send(JSON.stringify(payload));
        } catch {
          fail("connect", false);
        }
      };
      ws.onmessage = (ev) => {
        if (t.finished || typeof ev.data !== "string") return;
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== "string") return;
        if (msg.type === "ready") {
          if (t.ready) return;
          t.ready = true;
          clearTimers();
          t.sid = String(msg.sid || "");
          t.source = String(msg.source || "");
          on(msg);
        } else if (msg.type === "error" && !t.ready) {
          fail("ready", true, msg);
        } else if (msg.type === "complete") {
          t.finished = true;
          clearTimers();
          on(msg);
          try {
            ws.close(1000);
          } catch {}
        } else {
          on(msg);
        }
      };
      ws.onerror = () => {};
      ws.onclose = () => {
        clearTimers();
        if (t.finished) return;
        if (!t.ready) {
          fail(opened ? "ready" : "connect", false);
          return;
        }
        t.finished = true;
        on({ type: "closed" });
      };
      return t;
    }

    /**
     * Fallback transport: HTTP SSE `/_dsh/voice/agy-stream/{open,chunk,end}` fed by the SAME 40ms boxcar
     * PCM16 frames, coalesced into strictly serialized (one-in-flight) ordered POSTs.
     */
    function createSseVoiceTransport(payload, on) {
      const t = { kind: "sse", ready: false, finished: false, ended: false, sid: "", source: "" };
      const ac = new AbortController();
      let pending = [];
      let pendingBytes = 0;
      let posting = false;
      let coalesceTimer = null;
      let drainWaiters = [];
      const readyTimer = setTimeout(() => {
        if (!t.ready) fail("ready", false);
      }, TRANSPORT_READY_TIMEOUT_MS);
      function fail(stage, explicit, error) {
        if (t.finished) return;
        t.finished = true;
        clearTimeout(readyTimer);
        clearTimeout(coalesceTimer);
        try {
          ac.abort();
        } catch {}
        on({ type: "transport_failed", stage, explicit: !!explicit, error: error || null });
      }
      const settleDrain = () => {
        if (posting || pending.length > 0) return;
        const ws = drainWaiters;
        drainWaiters = [];
        ws.forEach((f) => f());
      };
      const pump = async () => {
        clearTimeout(coalesceTimer);
        coalesceTimer = null;
        if (posting) return;
        posting = true;
        try {
          while (pending.length > 0 && !ac.signal.aborted) {
            const batch = pending;
            pending = [];
            const body = new Uint8Array(pendingBytes);
            pendingBytes = 0;
            let off = 0;
            for (const f of batch) {
              body.set(f, off);
              off += f.byteLength;
            }
            await fetch(AGY_CHUNK_ROUTE, {
              method: "POST",
              headers: { "Content-Type": "application/octet-stream", "X-Agy-Voice-Sid": t.sid },
              body,
            }).catch(() => {});
          }
        } finally {
          posting = false;
          if (ac.signal.aborted) pending = [];
          settleDrain();
        }
      };
      t.send = (bytes) => {
        if (!t.ready || t.finished || t.ended) return false;
        pending.push(bytes);
        pendingBytes += bytes.byteLength;
        if (pendingBytes >= SSE_COALESCE_BYTES) void pump();
        else if (!coalesceTimer && !posting) coalesceTimer = setTimeout(() => void pump(), SSE_COALESCE_MS);
        return true;
      };
      t.end = () => {
        if (t.ended || t.finished) return;
        t.ended = true;
        void (async () => {
          if (pending.length > 0 || posting) {
            await new Promise((r) => {
              drainWaiters.push(r);
              void pump();
            });
          }
          if (ac.signal.aborted) return;
          await fetch(AGY_END_ROUTE, { method: "POST", headers: { "X-Agy-Voice-Sid": t.sid } }).catch(() => {});
        })();
      };
      t.abort = () => {
        t.finished = true;
        clearTimeout(readyTimer);
        clearTimeout(coalesceTimer);
        try {
          ac.abort();
        } catch {}
      };
      void (async () => {
        const { type: _omit, ...openBody } = payload;
        let res;
        try {
          res = await fetch(AGY_OPEN_ROUTE, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(openBody),
            signal: ac.signal,
          });
        } catch {
          fail("connect", false);
          return;
        }
        if (!res.ok || !res.body) {
          let errEvt = null;
          try {
            const b = await res.json();
            if (b && b.error) errEvt = { type: "error", code: String(b.error.code || ""), message: String(b.error.message || "") };
          } catch {}
          fail("ready", !!errEvt, errEvt);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let textBuf = "";
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            textBuf += decoder.decode(value, { stream: true });
            let boundary;
            while ((boundary = textBuf.indexOf("\n\n")) !== -1) {
              const rawEvent = textBuf.slice(0, boundary);
              textBuf = textBuf.slice(boundary + 2);
              for (const line of rawEvent.split("\n")) {
                if (!line.startsWith("data:")) continue;
                const jsonStr = line.slice(5).trim();
                if (!jsonStr) continue;
                let evt;
                try {
                  evt = JSON.parse(jsonStr);
                } catch {
                  continue;
                }
                if (!evt || typeof evt.type !== "string" || t.finished) continue;
                if (evt.type === "ready") {
                  if (t.ready || !evt.sid) continue;
                  t.ready = true;
                  clearTimeout(readyTimer);
                  t.sid = String(evt.sid);
                  t.source = String(evt.source || "");
                  on(evt);
                } else if (evt.type === "error" && !t.ready) {
                  fail("ready", true, evt);
                  return;
                } else if (evt.type === "complete" || evt.type === "stream_end") {
                  t.finished = true;
                  clearTimeout(readyTimer);
                  on({ type: "complete", via: evt.type });
                  return;
                } else {
                  on(evt);
                }
              }
            }
          }
        } catch {}
        if (t.finished) return;
        if (!t.ready) {
          fail("ready", false);
          return;
        }
        t.finished = true;
        on({ type: "closed" });
      })();
      return t;
    }

    function readLiveLexicalOrTextareaDraft() {
      if (typeof document === "undefined") return "";
      const editor = document.querySelector('[data-composer-seat] [data-composer-input="true"]');
      if (editor && editor.isContentEditable) {
        const raw = editor.innerText || "";
        return raw === "\n" ? "" : raw.replace(/\n$/, "");
      }
      const ta = document.querySelector('[data-composer-seat] textarea') || document.querySelector("textarea");
      return ta ? ta.value || "" : "";
    }

    /**
     * Fallback writer for Lexical contenteditable or textarea if `inputActions.setDraft` is unavailable.
     */
    function fallbackWriteLexicalOrTextarea(fullText) {
      if (typeof document === "undefined") return false;
      const editor = document.querySelector('[data-composer-seat] [data-composer-input="true"]');
      if (editor && editor.isContentEditable) {
        editor.focus({ preventScroll: true });
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(editor);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        editor.dispatchEvent(
          new InputEvent("beforeinput", {
            inputType: "deleteContentBackward",
            bubbles: true,
            cancelable: true,
          })
        );
        if (fullText) {
          editor.dispatchEvent(
            new InputEvent("beforeinput", {
              inputType: "insertText",
              data: fullText,
              bubbles: true,
              cancelable: true,
            })
          );
        }
        return true;
      }
      const ta = document.querySelector('[data-composer-seat] textarea') || document.querySelector("textarea");
      if (ta) {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
        if (nativeSetter) nativeSetter.call(ta, fullText);
        else ta.value = fullText;
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      return false;
    }

    // ---- Antigravity-Identical Live Preview -> Solidify White Voice Controller ----
    const MAX_LOCAL_RECORD_SECONDS = 300;

    const voiceController = (() => {
      let listening = false;
      let starting = false;
      let stopRequestedDuringStart = false;
      let userStopped = false;
      let recSeq = 0;
      let busy = false;
      let errorMsg = "";
      let activeSource = "";
      let recognizer = null;
      let localRec = null;

      // Active composer bridge `{ getDraft, setDraft, submit }`
      let activeBridge = null;
      let sessionBridge = null;
      let baseDraftBeforeVoice = "";
      let baseSeparator = "";
      let committedVoiceSegments = "";
      let liveInterimSegment = "";
      let errorTimer = null;
      const subs = new Set();

      function emit() {
        for (const fn of [...subs]) {
          try {
            fn();
          } catch {}
        }
      }

      function flashError(msg, durationMs = 5200) {
        errorMsg = msg;
        if (errorTimer) clearTimeout(errorTimer);
        errorTimer = setTimeout(() => {
          errorMsg = "";
          emit();
        }, durationMs);
        emit();
      }

      function buildCombinedDraft(voicePart) {
        if (!voicePart) return baseDraftBeforeVoice;
        return baseDraftBeforeVoice + baseSeparator + voicePart;
      }

      /**
       * Bug 3C fix:
       * - Empty `isFinal: true` NEVER wipes a non-empty `liveInterimSegment` — commit it first!
       * - Empty `isFinal: false` NEVER blanks an existing non-empty `liveInterimSegment`.
       */
      function applyTranscriptionEvent(rawText, isFinal) {
        const trimmed = String(rawText || "").trim();
        if (isFinal) {
          if (trimmed) {
            committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, trimmed);
          } else if (liveInterimSegment.trim()) {
            committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment.trim());
          }
          liveInterimSegment = "";
        } else if (trimmed) {
          liveInterimSegment = trimmed;
        }
      }

      function pushLivePreviewToComposer(isStillPreview, allowAutoSend = false) {
        if (!sessionBridge) {
          syncPreviewGrayHighlight(false, 0, false);
          return;
        }
        const spoken = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment).trim();
        const combined = buildCombinedDraft(spoken);

        if (typeof sessionBridge.setDraft === "function") {
          sessionBridge.setDraft(combined);
        }

        if (isStillPreview) {
          syncPreviewGrayHighlight(true, spoken.length, baseDraftBeforeVoice.length === 0);
        } else {
          // Solidify all light-gray preview characters into pure white (#f9fafb)!
          syncPreviewGrayHighlight(false, 0, false);
          if (typeof document !== "undefined") {
            const editor = document.querySelector('[data-composer-seat] [data-composer-input="true"]');
            if (editor) editor.focus({ preventScroll: true });
          }
          if (allowAutoSend && cfg.autoSend && spoken && typeof sessionBridge.submit === "function") {
            const targetBridge = sessionBridge;
            setTimeout(() => {
              if (activeBridge === targetBridge) {
                try {
                  targetBridge.submit();
                } catch {}
              }
            }, 60);
          }
        }
      }

      function formatAgyErrorNotice(errEvt) {
        const code = String((errEvt && errEvt.code) || "").toLowerCase();
        if (code === "standby_auth_required") return AGY_STANDBY_AUTH_MSG;
        const detail = errEvt && typeof errEvt.message === "string" ? errEvt.message.trim() : "";
        if (detail && detail.includes("Antigravity")) return detail;
        return detail ? `${AGY_UNAVAILABLE_MSG}（${detail}）` : AGY_UNAVAILABLE_MSG;
      }

      /**
       * Manual-only Windows Offline WAV Streaming (`cfg.engine === "local"` ONLY; never invoked in `auto` mode).
       * Uses the same anti-aliased boxcar `encodeWav16kMono` kernel and silent GainNode sink.
       */
      async function startLocalStreamingCapture(mySeq) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          if (mySeq === recSeq) {
            starting = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError("当前浏览器未授予麦克风权限");
          }
          return;
        }
        if (mySeq === recSeq) {
          starting = true;
          stopRequestedDuringStart = false;
          emit();
        }
        let stream = null;
        let actx = null;
        try {
          stream = await acquireAntigravityMicStream();
          if (stopRequestedDuringStart || mySeq !== recSeq) {
            stream.getTracks().forEach((t) => t.stop());
            if (mySeq === recSeq) {
              starting = false;
              syncPreviewGrayHighlight(false, 0, false);
              emit();
            }
            return;
          }
          const track = stream.getAudioTracks()[0];
          let trackRate = 0;
          try {
            trackRate = Number(track && track.getSettings ? track.getSettings().sampleRate : 0) || 0;
          } catch {}
          actx = createCaptureAudioContext(trackRate);
          if (actx.state === "suspended") await actx.resume().catch(() => {});
          const sr = actx.sampleRate || 48000;
          const maxSamples = sr * MAX_LOCAL_RECORD_SECONDS;
          const windowSegmentSamples = sr * 18;
          let capturedSamples = 0;
          let windowSamples = 0;
          let rolledLocalPrefix = committedVoiceSegments;
          const source = actx.createMediaStreamSource(stream);
          const proc = actx.createScriptProcessor(4096, 1, 1);
          const silentSink = actx.createGain();
          silentSink.gain.value = 0;
          let pcmChunks = [];
          let partialInFlight = false;

          proc.onaudioprocess = (e) => {
            if (!listening || mySeq !== recSeq) return;
            const ch = new Float32Array(e.inputBuffer.getChannelData(0));
            pcmChunks.push(ch);
            capturedSamples += ch.length;
            windowSamples += ch.length;
            if (capturedSamples >= maxSamples && localRec) {
              const cur = localRec;
              localRec = null;
              void cur.stopAndFinalize(false);
            }
          };
          source.connect(proc);
          proc.connect(silentSink);
          silentSink.connect(actx.destination);

          const runPartialTranscribe = async (finalizeWhite, allowAutoSend) => {
            if (mySeq !== recSeq) return;
            if (pcmChunks.length === 0) {
              if (finalizeWhite) pushLivePreviewToComposer(false, allowAutoSend);
              return;
            }
            const shouldRollWindow = !finalizeWhite && windowSamples >= windowSegmentSamples;
            const snapshotChunks = pcmChunks;
            if (shouldRollWindow) {
              pcmChunks = [];
              windowSamples = 0;
            } else {
              pcmChunks = pcmChunks.slice();
            }
            const wavBlob = encodeWav16kMono(snapshotChunks, sr);
            const res = await fetch(STT_ROUTE, {
              method: "POST",
              headers: {
                "Content-Type": "audio/wav",
                "X-Voice-Lang": cfg.lang || "zh-CN",
                "X-Voice-Engine": "local",
              },
              body: wavBlob,
            });
            const body = await res.json().catch(() => ({}));
            if (mySeq !== recSeq) return;
            const piece = res.ok && body.ok && typeof body.text === "string" ? body.text.trim() : "";
            if (shouldRollWindow && piece) {
              rolledLocalPrefix = smartJoinVoiceSegments(rolledLocalPrefix, piece);
              committedVoiceSegments = rolledLocalPrefix;
              liveInterimSegment = "";
              pushLivePreviewToComposer(true, false);
            } else if (finalizeWhite) {
              committedVoiceSegments = smartJoinVoiceSegments(rolledLocalPrefix, piece || liveInterimSegment).trim();
              liveInterimSegment = "";
              pushLivePreviewToComposer(false, allowAutoSend);
            } else if (piece && listening && !userStopped) {
              committedVoiceSegments = rolledLocalPrefix;
              liveInterimSegment = piece;
              pushLivePreviewToComposer(true, false);
            }
          };

          const partialTimer = setInterval(() => {
            if (!listening || userStopped || partialInFlight || pcmChunks.length < 6) return;
            partialInFlight = true;
            void runPartialTranscribe(false, false).finally(() => {
              partialInFlight = false;
            });
          }, 1250);

          localRec = {
            abortNow: () => {
              clearInterval(partialTimer);
              try {
                proc.disconnect();
                source.disconnect();
                silentSink.disconnect();
                stream.getTracks().forEach((t) => t.stop());
                void actx.close().catch(() => {});
              } catch {}
            },
            stopAndFinalize: async (allowAutoSend = false) => {
              clearInterval(partialTimer);
              listening = false;
              busy = true;
              emit();
              try {
                proc.disconnect();
                source.disconnect();
                silentSink.disconnect();
                stream.getTracks().forEach((t) => t.stop());
                await actx.close().catch(() => {});
                await runPartialTranscribe(true, allowAutoSend);
              } catch {
                pushLivePreviewToComposer(false, false);
              } finally {
                if (mySeq === recSeq) {
                  busy = false;
                  syncPreviewGrayHighlight(false, 0, false);
                  localRec = null;
                  emit();
                }
              }
            },
          };

          activeSource = "windows_local";
          starting = false;
          listening = true;
          busy = false;
          errorMsg = "";
          syncPreviewGrayHighlight(true, 0, baseDraftBeforeVoice.length === 0);
          emit();
        } catch (err) {
          if (stream) {
            try {
              stream.getTracks().forEach((t) => t.stop());
            } catch {}
          }
          if (actx) {
            try {
              await actx.close();
            } catch {}
          }
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            busy = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError(`麦克风启动失败：${err?.message || err}`);
          }
        }
      }

      /**
       * Method 1 Engine (ONLY engine used in `auto` and `antigravity` modes):
       * 1. Starts Mic + 1:1 Antigravity AudioWorklet boxcar 40ms PCM16 capture FIRST -> buffers opening words in `preReadyFrames`!
       * 2. Connects single ordered WebSocket `/_dsh/voice/ws` (falls back to HTTP SSE `/_dsh/voice/agy-stream/*` ONLY if WS upgrade fails).
       * 3. Rolls over seamlessly on `go_away` using a rolling 1.5s ring buffer.
       * 4. On stop: 500ms stop-tail padding when recent RMS >= 0.008 -> flush worklet (<=180ms) -> send `{ type: 'end' }` ->
       *    keep processing incoming `transcription` (`isFinal: false` + `isFinal: true` second-pass rescoring) up to 4500ms until `complete`.
       * 5. ZERO silent fallback to monolingual Chinese SODA / Windows System.Speech!
       */
      async function startAntigravityLiveStreaming(mySeq) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError("当前浏览器未授予麦克风权限");
          }
          return;
        }

        let capture = null;
        let captureClosed = false;
        let transport = null;
        let transportMode = "ws";
        let preReadyFrames = [];
        const ringFrames = [];
        let lastSpeechAt = 0;
        let rollingOver = false;
        let finalizing = false;
        let acceptingTranscripts = true;
        let finalizedDone = false;
        let unexpectedReconnects = 0;
        let completeWaiter = null;

        const notifyComplete = () => {
          if (completeWaiter) {
            const fn = completeWaiter;
            completeWaiter = null;
            fn();
          }
        };

        const pushRingFrame = (bytes) => {
          ringFrames.push(bytes);
          if (ringFrames.length > RING_MAX_FRAMES) ringFrames.shift();
        };

        const pushPreReadyFrame = (bytes) => {
          if (preReadyFrames.length >= PRE_READY_MAX_FRAMES) preReadyFrames.shift();
          preReadyFrames.push(bytes);
        };

        const flushPreReadyToTransport = () => {
          if (!transport || !transport.ready || transport.finished || transport.ended) return;
          while (preReadyFrames.length > 0) {
            const next = preReadyFrames.shift();
            if (!transport.send(next)) {
              preReadyFrames.unshift(next);
              break;
            }
          }
        };

        const abortAllResources = () => {
          acceptingTranscripts = false;
          finalizedDone = true;
          captureClosed = true;
          notifyComplete();
          if (transport) {
            const curT = transport;
            transport = null;
            curT.abort();
          }
          if (capture) {
            const curC = capture;
            capture = null;
            void curC.close().catch(() => {});
          }
        };

        const failAndStop = (noticeMsg) => {
          if (mySeq !== recSeq || finalizedDone) return;
          if (localRec) localRec = null;
          abortAllResources();
          starting = false;
          listening = false;
          busy = false;
          if (liveInterimSegment.trim()) {
            committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment.trim());
            liveInterimSegment = "";
          }
          pushLivePreviewToComposer(false, false);
          syncPreviewGrayHighlight(false, 0, false);
          if (noticeMsg) flashError(noticeMsg, 7000);
          else emit();
        };

        const onPcmFrame = (int16Pcm, rms) => {
          if (captureClosed || mySeq !== recSeq) return;
          if (!listening && !finalizing) return;
          const bytes = new Uint8Array(int16Pcm.buffer, int16Pcm.byteOffset, int16Pcm.byteLength);
          if (rms >= SPEECH_RMS_THRESHOLD) lastSpeechAt = Date.now();
          pushRingFrame(bytes);
          if (transport && transport.ready && !transport.finished && !transport.ended && preReadyFrames.length === 0) {
            if (!transport.send(bytes)) pushPreReadyFrame(bytes);
          } else {
            pushPreReadyFrame(bytes);
          }
        };

        const buildCurrentOpenPayload = () => {
          const curSpoken = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment).trim();
          const curDraft = buildCombinedDraft(curSpoken);
          return buildAgyOpenPayload(curDraft, curDraft);
        };

        const rolloverSession = (modeToUse) => {
          if (finalizing || userStopped || mySeq !== recSeq) return;
          rollingOver = true;
          if (liveInterimSegment.trim()) {
            committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment.trim());
            liveInterimSegment = "";
            pushLivePreviewToComposer(true, false);
          }
          if (transport) {
            const oldT = transport;
            transport = null;
            oldT.abort();
          }
          const carry = ringFrames.slice();
          preReadyFrames = carry.concat(preReadyFrames).slice(-PRE_READY_MAX_FRAMES);
          rollingOver = false;
          connectTransport(modeToUse);
        };

        function connectTransport(mode) {
          if (mySeq !== recSeq || finalizedDone) return;
          transportMode = mode;
          const payload = buildCurrentOpenPayload();
          const createFn = mode === "ws" ? createWsVoiceTransport : createSseVoiceTransport;
          const inst = createFn(payload, (evt) => {
            if (mySeq !== recSeq || inst !== transport) return;

            if (evt.type === "ready") {
              activeSource = String(evt.source || inst.source || activeSource || "ide_live");
              unexpectedReconnects = 0;
              flushPreReadyToTransport();
              emit();
              return;
            }

            if (evt.type === "transcription") {
              if (!acceptingTranscripts) return;
              applyTranscriptionEvent(evt.text, Boolean(evt.isFinal));
              if (!finalizedDone) {
                pushLivePreviewToComposer(true, false);
                emit();
              }
              return;
            }

            if (evt.type === "go_away") {
              if (!finalizing && !userStopped && listening) {
                rolloverSession(transportMode);
              }
              return;
            }

            if (evt.type === "complete") {
              if (finalizing) {
                notifyComplete();
              } else if (!userStopped && listening) {
                // Unexpected early upstream completion -> solidify gracefully without losing words.
                failAndStop("");
              }
              return;
            }

            if (evt.type === "transport_failed") {
              // If WS upgrade/connect failed without an explicit server error, cleanly fall back to HTTP SSE!
              if (mode === "ws" && !evt.explicit && !finalizedDone) {
                transport = null;
                connectTransport("sse");
                return;
              }
              if (finalizing) {
                notifyComplete();
                return;
              }
              failAndStop(formatAgyErrorNotice(evt.error));
              return;
            }

            if (evt.type === "error") {
              if (finalizing) {
                notifyComplete();
                return;
              }
              failAndStop(formatAgyErrorNotice(evt));
              return;
            }

            if (evt.type === "closed") {
              if (rollingOver) return;
              if (finalizing) {
                notifyComplete();
                return;
              }
              if (!userStopped && listening) {
                if (unexpectedReconnects < MAX_LOSS_RECONNECTS) {
                  unexpectedReconnects += 1;
                  rolloverSession(transportMode);
                } else {
                  failAndStop(AGY_UNAVAILABLE_MSG);
                }
              }
            }
          });
          transport = inst;
        }

        try {
          // STEP 1: Open Mic + AudioWorklet FIRST (never times out network on mic permission prompt!).
          capture = await openPcm16Capture(onPcmFrame, () => {
            if (mySeq === recSeq && listening && !userStopped) {
              failAndStop("麦克风输入意外断开");
            }
          });
        } catch (err) {
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            busy = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError(`麦克风启动失败：${err?.message || err}`);
          }
          return;
        }

        if (stopRequestedDuringStart || userStopped || mySeq !== recSeq) {
          abortAllResources();
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            busy = false;
            syncPreviewGrayHighlight(false, 0, false);
            emit();
          }
          return;
        }

        localRec = {
          abortNow: () => {
            abortAllResources();
          },
          stopAndFinalize: async (allowAutoSend = true) => {
            if (finalizing) return;
            finalizing = true;
            listening = false;
            busy = true;
            emit();

            try {
              // 500ms stop-tail padding if speech energy (rms >= 0.008) was detected within the last 500ms
              const sinceSpeech = lastSpeechAt > 0 ? Date.now() - lastSpeechAt : Infinity;
              if (sinceSpeech < STOP_TAIL_PAD_MS && capture && !captureClosed) {
                await sleepMs(STOP_TAIL_PAD_MS);
              }
              if (mySeq !== recSeq) return;

              // Flush remaining <640-sample tail from AudioWorklet (<=180ms), then close mic capture.
              if (capture && !captureClosed) {
                await capture.flush();
                captureClosed = true;
                const curC = capture;
                capture = null;
                await curC.close().catch(() => {});
              }
              if (mySeq !== recSeq) return;

              // If user clicked stop during WS/SSE handshake, wait briefly so opening words still deliver.
              if (transport && !transport.ready && !transport.finished) {
                await waitUntil(() => mySeq !== recSeq || !transport || transport.ready || transport.finished, 3500, 35);
              }
              if (mySeq !== recSeq) return;

              if (transport && transport.ready && !transport.finished) {
                flushPreReadyToTransport();
                const completePromise = new Promise((resolve) => {
                  completeWaiter = resolve;
                });
                transport.end();
                // Keep receiving `transcription` frames (`isFinal: false` and `isFinal: true` second-pass rescoring!)
                // for up to 4,500ms until `{ type: 'complete' }` arrives.
                await Promise.race([completePromise, sleepMs(COMPLETE_WAIT_MS)]);
              }
            } catch {
              // preserve any transcript already received
            } finally {
              acceptingTranscripts = false;
              finalizedDone = true;
              notifyComplete();
              if (transport) {
                const curT = transport;
                transport = null;
                curT.abort();
              }
              if (capture) {
                const curC = capture;
                capture = null;
                await curC.close().catch(() => {});
              }
              if (mySeq === recSeq) {
                if (liveInterimSegment.trim()) {
                  committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment.trim());
                  liveInterimSegment = "";
                }
                busy = false;
                localRec = null;
                pushLivePreviewToComposer(false, allowAutoSend);
                emit();
              }
            }
          },
        };

        // Mic stream is live -> turn mic button solid pulsing red immediately & begin buffering PCM!
        starting = false;
        listening = true;
        busy = false;
        errorMsg = "";
        syncPreviewGrayHighlight(true, 0, baseDraftBeforeVoice.length === 0);
        emit();

        // STEP 2: Open WebSocket `/_dsh/voice/ws` (falls back to HTTP SSE ONLY on WS upgrade failure).
        connectTransport("ws");
      }

      /**
       * Manual-only Chrome On-Device SODA (`cfg.engine === "browser"` ONLY; never invoked in `auto` mode).
       */
      async function startOnDeviceBrowserStreaming(mySeq) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError("当前浏览器不支持本机离线语音识别 (SODA)，建议使用「自动 · 同源双语」引擎");
          }
          return;
        }

        const targetLang = cfg.lang || "zh-CN";
        let useProcessLocally = false;

        if (typeof SR.available === "function") {
          try {
            const avail = await SR.available({ langs: [targetLang], processLocally: true });
            if (mySeq !== recSeq || userStopped || stopRequestedDuringStart) return;
            if (avail === "available") {
              useProcessLocally = true;
            } else if (avail === "downloadable" && typeof SR.install === "function") {
              void SR.install({ langs: [targetLang], processLocally: true }).catch(() => {});
            }
          } catch {}
        }

        const probeRec = new SR();
        if (!useProcessLocally || !("processLocally" in probeRec)) {
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError("本机浏览器离线语音包尚未就绪，建议使用「自动 · 同源双语」引擎");
          }
          return;
        }

        const launchInstance = () => {
          if (mySeq !== recSeq || userStopped) return;
          const rec = new SR();
          rec.lang = targetLang;
          rec.continuous = true;
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          if (useProcessLocally && "processLocally" in rec) {
            rec.processLocally = true;
          }
          recognizer = rec;

          rec.onresult = (event) => {
            if (mySeq !== recSeq || userStopped) return;
            let newlyFinal = "";
            let currentInterim = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const r = event.results[i];
              const seg = (r[0] && r[0].transcript) || "";
              if (r.isFinal) newlyFinal += seg;
              else currentInterim += seg;
            }
            if (newlyFinal.trim()) {
              committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, newlyFinal.trim());
            }
            if (currentInterim.trim() || !newlyFinal.trim()) {
              liveInterimSegment = currentInterim.trim();
            }
            pushLivePreviewToComposer(true, false);
            emit();
          };

          rec.onerror = (ev) => {
            if (mySeq !== recSeq) return;
            const code = ev && ev.error ? String(ev.error) : "unknown";
            if (recognizer === rec) recognizer = null;
            if (!userStopped && code === "no-speech") return;
            if (!userStopped && code !== "aborted") {
              listening = false;
              syncPreviewGrayHighlight(false, 0, false);
              flashError(`浏览器离线语音识别异常 (${code})`);
            }
          };

          rec.onend = () => {
            if (mySeq !== recSeq) return;
            if (!userStopped && listening) {
              if (liveInterimSegment.trim()) {
                committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment.trim());
                liveInterimSegment = "";
                pushLivePreviewToComposer(true, false);
              }
              setTimeout(() => {
                if (!userStopped && listening && mySeq === recSeq) {
                  launchInstance();
                }
              }, 40);
              return;
            }
            if (recognizer === rec) recognizer = null;
            listening = false;
            syncPreviewGrayHighlight(false, 0, false);
            emit();
          };

          try {
            rec.start();
            activeSource = "browser_soda";
            starting = false;
            listening = true;
            busy = false;
            errorMsg = "";
            syncPreviewGrayHighlight(true, 0, baseDraftBeforeVoice.length === 0);
            emit();
          } catch (err) {
            recognizer = null;
            starting = false;
            listening = false;
            syncPreviewGrayHighlight(false, 0, false);
            flashError(`启动浏览器语音识别失败：${err?.message || err}`);
          }
        };

        launchInstance();
      }

      function start() {
        if (listening || busy || starting) return;
        userStopped = false;
        stopRequestedDuringStart = false;
        const mySeq = ++recSeq;
        sessionBridge = activeBridge;

        const curDraft =
          sessionBridge && typeof sessionBridge.getDraft === "function"
            ? String(sessionBridge.getDraft() || "")
            : "";
        baseDraftBeforeVoice = curDraft;
        baseSeparator = curDraft && !/[\s，。！？、；：,.!?;:]$/.test(curDraft) ? " " : "";
        committedVoiceSegments = "";
        liveInterimSegment = "";

        if (cfg.engine === "local") {
          void startLocalStreamingCapture(mySeq);
        } else if (cfg.engine === "browser") {
          starting = true;
          emit();
          void startOnDeviceBrowserStreaming(mySeq);
        } else {
          // Both `auto` and `antigravity` strictly use Antigravity's native bilingual engine (IDE LS or headless standby).
          starting = true;
          emit();
          void startAntigravityLiveStreaming(mySeq);
        }
      }

      function stop() {
        userStopped = true;
        if (starting) {
          recSeq += 1;
          stopRequestedDuringStart = true;
          starting = false;
        }
        if (localRec) {
          const cur = localRec;
          localRec = null;
          void cur.stopAndFinalize(true);
          return;
        }
        if (recognizer) {
          const r = recognizer;
          recognizer = null;
          try {
            r.stop();
          } catch {}
        }
        listening = false;
        committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment).trim();
        liveInterimSegment = "";
        pushLivePreviewToComposer(false, true);
        emit();
      }

      function dispose() {
        userStopped = true;
        recSeq += 1;
        stopRequestedDuringStart = true;
        starting = false;
        if (localRec) {
          const cur = localRec;
          localRec = null;
          cur.abortNow();
        }
        if (recognizer) {
          const r = recognizer;
          recognizer = null;
          try {
            r.abort();
          } catch {}
        }
        listening = false;
        busy = false;
        syncPreviewGrayHighlight(false, 0, false);
        sessionBridge = null;
        if (errorTimer) clearTimeout(errorTimer);
        emit();
      }

      function toggle() {
        if (listening || starting) stop();
        else start();
      }

      return {
        getSnapshot: () => ({
          listening,
          starting,
          busy,
          errorMsg,
          activeSource,
        }),
        subscribe: (fn) => {
          subs.add(fn);
          return () => subs.delete(fn);
        },
        bindComposerBridge: (bridge) => {
          if (bridge === null && sessionBridge === activeBridge) {
            dispose();
          }
          activeBridge = bridge;
        },
        start,
        stop,
        toggle,
        dispose,
      };
    })();

    // ---- Edge Neural / Local TTS Controller ----
    const ttsController = (() => {
      let audio = null;
      let objectUrl = null;
      let abortCtrl = null;
      let playSeq = 0;
      let activeOwner = null;
      let state = "idle";
      const subs = new Set();
      function emit() {
        for (const fn of [...subs]) {
          try {
            fn();
          } catch {}
        }
      }
      function setState(next, owner = activeOwner) {
        state = next;
        activeOwner = next === "idle" ? null : owner;
        emit();
      }
      function cleanupResources() {
        if (abortCtrl) {
          try {
            abortCtrl.abort();
          } catch {}
          abortCtrl = null;
        }
        if (audio) {
          try {
            audio.pause();
          } catch {}
          audio = null;
        }
        if (objectUrl) {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch {}
          objectUrl = null;
        }
      }
      function stop() {
        playSeq += 1;
        cleanupResources();
        setState("idle", null);
      }
      async function play(text, voiceOverride, ownerId = "default") {
        stop();
        const mySeq = ++playSeq;
        const v = voiceOverride || cfg.voice || DEFAULT_VOICE;
        if (!text || !String(text).trim()) return;
        const ctrl = new AbortController();
        abortCtrl = ctrl;
        setState("loading", ownerId);
        let nextUrl = null;
        try {
          const res = await fetch(TTS_ROUTE, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: String(text), voice: v }),
            signal: ctrl.signal,
          });
          if (mySeq !== playSeq) return;
          if (!res.ok) {
            cleanupResources();
            setState("error", ownerId);
            return;
          }
          const blob = await res.blob();
          if (mySeq !== playSeq) return;
          nextUrl = URL.createObjectURL(blob);
          objectUrl = nextUrl;
          const nextAudio = new Audio(nextUrl);
          audio = nextAudio;
          nextAudio.onended = () => {
            if (mySeq === playSeq) stop();
          };
          nextAudio.onerror = () => {
            if (mySeq === playSeq) {
              cleanupResources();
              setState("error", ownerId);
            }
          };
          await nextAudio.play();
          if (mySeq !== playSeq) {
            try {
              nextAudio.pause();
              URL.revokeObjectURL(nextUrl);
            } catch {}
            return;
          }
          setState("playing", ownerId);
        } catch (err) {
          if (nextUrl && objectUrl !== nextUrl) {
            try {
              URL.revokeObjectURL(nextUrl);
            } catch {}
          }
          if (mySeq === playSeq) {
            cleanupResources();
            if (err && err.name === "AbortError") setState("idle", null);
            else setState("error", ownerId);
          }
        }
      }
      function toggle(text, voiceOverride, ownerId = "default") {
        if ((state === "playing" || state === "loading") && activeOwner === ownerId) stop();
        else void play(text, voiceOverride, ownerId);
      }
      return {
        get state() {
          return state;
        },
        get activeOwner() {
          return activeOwner;
        },
        subscribe: (fn) => {
          subs.add(fn);
          return () => subs.delete(fn);
        },
        play,
        stop,
        toggle,
      };
    })();

    // ---- 1. Antigravity-Style Bottom-Right Circular Red/Idle Mic Button (`conversation.input.right`) ----
    function VoiceMicButton(props) {
      const subscribedInput = typeof props.useInput === "function" ? props.useInput((v) => v) : undefined;
      const input = subscribedInput ?? props.input;
      const inputActions = props.inputActions;
      const t = props.t;

      const [snap, setSnap] = react.useState(() => voiceController.getSnapshot());
      const hasReactiveDraft = !!(input && typeof input.draft === "string");
      const draftRef = react.useRef(hasReactiveDraft ? input.draft : "");
      if (hasReactiveDraft) {
        draftRef.current = input.draft;
      }

      react.useEffect(() => voiceController.subscribe(() => setSnap(voiceController.getSnapshot())), []);

      const btnRef = react.useRef(null);
      // Only show solid pulsing red once the mic stream is actually live (`listening === true`).
      const isRecording = snap.listening;

      react.useLayoutEffect(() => {
        const el = btnRef.current;
        if (!el) return;
        if (isRecording) {
          el.style.setProperty("background", "#ef4444", "important");
          el.style.setProperty("background-color", "#ef4444", "important");
          el.style.setProperty("color", "#ffffff", "important");
          el.style.setProperty("box-shadow", "0 0 0 3px rgba(239, 68, 68, 0.28)", "important");
        } else {
          el.style.removeProperty("background");
          el.style.removeProperty("background-color");
          el.style.removeProperty("color");
          el.style.removeProperty("box-shadow");
        }
      }, [isRecording]);

      react.useLayoutEffect(() => {
        const bridge = {
          getDraft: () => (hasReactiveDraft ? draftRef.current || "" : readLiveLexicalOrTextareaDraft()),
          setDraft: (nextText) => {
            draftRef.current = nextText;
            if (inputActions && typeof inputActions.setDraft === "function") {
              inputActions.setDraft(nextText);
            } else {
              fallbackWriteLexicalOrTextarea(nextText);
            }
          },
          submit: () => {
            if (inputActions && typeof inputActions.submit === "function") {
              inputActions.submit();
            }
          },
        };
        voiceController.bindComposerBridge(bridge);
        return () => voiceController.bindComposerBridge(null);
      }, [inputActions, hasReactiveDraft]);

      const onMouseDown = react.useCallback((e) => {
        // Keep focus inside Lexical editor so preview selection & caret never jump
        e.preventDefault();
      }, []);

      const onPointerDown = react.useCallback((e) => {
        if (cfg.mode !== "hold") return;
        e.preventDefault();
        voiceController.start();
      }, []);

      const onPointerUp = react.useCallback(() => {
        if (cfg.mode !== "hold") return;
        const cur = voiceController.getSnapshot();
        if (cur.listening || cur.starting) voiceController.stop();
      }, []);

      const onClick = react.useCallback(() => {
        if (cfg.mode === "hold") return;
        voiceController.toggle();
      }, []);

      const shortcut = cfg.shortcut || DEFAULT_SHORTCUT;
      const tooltipText = isRecording
        ? t("mic.tooltipStop").replace("{shortcut}", shortcut)
        : (cfg.mode === "hold" ? t("mic.tooltipHold") : t("mic.tooltipStart")).replace("{shortcut}", shortcut);

      return jsx(primitives.Tooltip, {
        label: tooltipText,
        side: "top",
        children: jsx("button", {
          ref: btnRef,
          type: "button",
          className: "dshvi-mic-btn",
          "data-voice-mic-button": "true",
          "data-listening": isRecording ? "true" : undefined,
          "data-starting": snap.starting && !isRecording ? "true" : undefined,
          "data-busy": snap.busy ? "true" : undefined,
          "aria-label": tooltipText,
          "aria-pressed": isRecording,
          disabled: snap.busy,
          onMouseDown,
          onPointerDown,
          onPointerUp,
          onPointerLeave: onPointerUp,
          onPointerCancel: onPointerUp,
          onClick,
          children: jsx(MicIcon, { size: 16 }),
        }),
      });
    }

    // ---- 2. Minimal Error-Only Notice (`conversation.input.dock` — completely invisible during normal dictation!) ----
    function VoiceErrorNoticeDock() {
      const [snap, setSnap] = react.useState(() => voiceController.getSnapshot());
      react.useEffect(() => voiceController.subscribe(() => setSnap(voiceController.getSnapshot())), []);
      if (!snap.errorMsg) return null;
      return jsx("div", {
        className: "dshvi-err-wrap",
        children: jsxs("div", {
          className: "dshvi-err-pill",
          children: [jsx("span", { children: "⚠" }), jsx("span", { children: snap.errorMsg })],
        }),
      });
    }

    // ---- 3. Assistant Message Read-Aloud Button (`conversation.chat.assistant-actions`) ----
    function ReadAloudButton(props) {
      const messageId = props.messageId;
      const useSession = props.useSession;
      const t = props.t;
      const ownerId = `msg:${messageId || "unknown"}`;

      const text = useSession((snapshot) => {
        if (!snapshot || !Array.isArray(snapshot.nodes)) return "";
        const node = snapshot.nodes.find((n) => n && n.kind === "assistant" && n.messageId === messageId);
        if (!node || !Array.isArray(node.blocks)) return "";
        return node.blocks
          .filter((b) => b && b.kind === "text")
          .map((b) => b.text)
          .join("\n");
      });

      react.useEffect(() => {
        if (messageId && text) rememberAssistantText(messageId, text);
      }, [messageId, text]);

      const [ttsSnap, setTtsSnap] = react.useState(() => ({
        state: ttsController.state,
        owner: ttsController.activeOwner,
      }));
      react.useEffect(
        () => ttsController.subscribe(() => setTtsSnap({ state: ttsController.state, owner: ttsController.activeOwner })),
        []
      );

      const isMine = ttsSnap.owner === ownerId;
      const speaking = isMine && (ttsSnap.state === "playing" || ttsSnap.state === "loading");
      const failed = isMine && ttsSnap.state === "error";
      const label = speaking ? t("tts.stop") : failed ? t("tts.failed") : t("tts.start");

      return jsx(primitives.Tooltip, {
        label,
        side: "bottom",
        children: jsx("button", {
          type: "button",
          className: "dshvi-tts-btn",
          "aria-label": label,
          "aria-pressed": speaking,
          "data-active": speaking || undefined,
          disabled: !text,
          onClick: () => ttsController.toggle(text, undefined, ownerId),
          children: speaking
            ? jsx(StopTtsIcon, { size: 16 })
            : jsx(PlayTtsIcon, { size: 16 }),
        }),
      });
    }

    // ---- 4. Settings Panel (`settings.section`) ----
    function VoiceSettingsSection(props) {
      const { t, setRecordingShortcut } = props;
      const [localCfg, setLocalCfg] = react.useState(() => ({ ...cfg }));
      const [recording, setRecording] = react.useState(false);
      const [saved, setSaved] = react.useState(false);
      const [health, setHealth] = react.useState(null);
      const [standbyBusy, setStandbyBusy] = react.useState(false);
      const [standbyNotice, setStandbyNotice] = react.useState("");
      const [ttsSnap, setTtsSnap] = react.useState(() => ({
        state: ttsController.state,
        owner: ttsController.activeOwner,
      }));

      react.useEffect(() => {
        const fn = () => setLocalCfg({ ...cfg });
        cfgSubs.add(fn);
        return () => cfgSubs.delete(fn);
      }, []);

      react.useEffect(
        () => ttsController.subscribe(() => setTtsSnap({ state: ttsController.state, owner: ttsController.activeOwner })),
        []
      );

      const refreshHealth = react.useCallback(() => {
        fetch(HEALTH_ROUTE, { headers: { accept: "application/json" } })
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => {
            if (body && typeof body === "object") setHealth(body);
          })
          .catch(() => {});
      }, []);

      react.useEffect(() => {
        refreshHealth();
      }, [refreshHealth]);

      const updateField = (key, value, lsKey) => {
        cfg = { ...cfg, [key]: value };
        setLocalCfg({ ...cfg });
        notifyCfgChanged();
        if (lsKey) lsSet(lsKey, value);
        fetch(CONFIG_ROUTE, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [key]: value }),
        })
          .then((r) => {
            if (r.ok) {
              setSaved(true);
              setTimeout(() => setSaved(false), 1800);
            }
          })
          .catch(() => {});
      };

      const startStandbySignIn = async () => {
        if (standbyBusy) return;
        setStandbyBusy(true);
        setStandbyNotice("");
        try {
          const res = await fetch(STANDBY_SIGNIN_ROUTE, { method: "POST" });
          const body = await res.json().catch(() => ({}));
          if (res.ok && body && body.ok && body.authUrl) {
            window.open(body.authUrl, "_blank", "noopener");
            setStandbyNotice("已在新标签页打开 Google 登录页，完成授权后关闭编辑器也能继续使用同源双语语音");
          } else {
            const msg = (body && body.error && body.error.message) || "无法启动后台守护登录，请确认已安装 Antigravity";
            setStandbyNotice(msg);
          }
        } catch {
          setStandbyNotice("启动后台守护登录失败，请检查本地服务状态");
        } finally {
          setStandbyBusy(false);
          refreshHealth();
        }
      };

      const stopStandbyDaemon = async () => {
        if (standbyBusy) return;
        setStandbyBusy(true);
        try {
          await fetch(STANDBY_STOP_ROUTE, { method: "POST" }).catch(() => {});
          setStandbyNotice("已停止后台伴生守护进程");
        } finally {
          setStandbyBusy(false);
          refreshHealth();
        }
      };

      react.useEffect(() => {
        if (!recording) return;
        setRecordingShortcut(true);
        const onKey = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.key === "Escape") {
            setRecording(false);
            setRecordingShortcut(false);
            return;
          }
          const combo = formatRecordedCombo(ev);
          if (!combo) return;
          updateField("shortcut", combo, LS_SHORTCUT);
          setRecording(false);
          setRecordingShortcut(false);
        };
        window.addEventListener("keydown", onKey, true);
        return () => {
          window.removeEventListener("keydown", onKey, true);
          setRecordingShortcut(false);
        };
      }, [recording]);

      const previewing =
        ttsSnap.owner === "settings-preview" && (ttsSnap.state === "playing" || ttsSnap.state === "loading");

      const bridge = health && health.antigravitySpeechBridge;
      const standby = bridge && bridge.standby;
      let modeText = t("settings.modeChecking");
      let modeOk = false;
      let modeWarn = false;
      if (bridge) {
        if (bridge.available && bridge.source === "standby_headless") {
          modeText = t("settings.modeStandby");
          modeOk = true;
        } else if (bridge.available) {
          modeText = t("settings.modeIde");
          modeOk = true;
        } else if (standby && standby.running) {
          modeText = t("settings.modeStandby");
          modeOk = true;
        } else if (standby && standby.binaryFound && !standby.authRequired) {
          modeText = t("settings.modeStandbyOnDemand");
          modeWarn = true;
        } else {
          modeText = t("settings.modeUnavailable");
          modeWarn = true;
        }
      }

      const standbyStatusLabel = !standby
        ? "待检测"
        : standby.running
        ? `后台守护运行中 (PID ${standby.pid || "-"})`
        : standby.authRequired
        ? "后台守护未登录（需一次性 Google 授权，关闭编辑器时自动接管）"
        : standby.binaryFound
        ? "后台守护待命（关闭编辑器时自动按需唤醒）"
        : "未检测到 Antigravity 可执行文件";

      return jsxs("div", {
        className: "dshvi-settings",
        children: [
          jsxs("div", {
            className: "dshvi-card",
            children: [
              jsx("h3", { children: t("settings.shortcutTitle") }),
              jsx("p", { className: "dshvi-muted", children: t("settings.shortcutDesc") }),
              jsxs("div", {
                className: "dshvi-row",
                children: [
                  jsx("button", {
                    type: "button",
                    className: "dshvi-btn",
                    "data-recording": recording || undefined,
                    onClick: () => setRecording((r) => !r),
                    children: recording ? t("settings.recordPrompt") : `快捷键：${localCfg.shortcut}`,
                  }),
                  jsx("select", {
                    className: "dshvi-select",
                    value: localCfg.mode,
                    onChange: (e) => updateField("mode", e.target.value, LS_MODE),
                    children: [
                      jsx("option", { value: "click", children: "点击切换（边说边浅灰预览，点红色麦克风转真白）" }, "click"),
                      jsx("option", { value: "hold", children: "按住说话（松开立即转真白）" }, "hold"),
                    ],
                  }),
                  saved ? jsx("span", { className: "dshvi-saved", children: t("settings.saved") }) : null,
                ],
              }),
            ],
          }),
          jsxs("div", {
            className: "dshvi-card",
            children: [
              jsx("h3", { children: t("settings.recTitle") }),
              jsx("p", { className: "dshvi-muted", children: t("settings.recDesc") }),
              jsxs("div", {
                className: "dshvi-row",
                children: [
                  jsxs("span", {
                    className: "dshvi-mode",
                    children: [
                      jsx("span", {
                        className: "dshvi-mode-dot",
                        "data-ok": modeOk ? "true" : undefined,
                        "data-warn": modeWarn ? "true" : undefined,
                      }),
                      jsx("span", { children: `${t("settings.modeLabel")}${modeText}` }),
                    ],
                  }),
                  jsx("button", {
                    type: "button",
                    className: "dshvi-btn",
                    onClick: refreshHealth,
                    children: "刷新状态",
                  }),
                ],
              }),
              jsxs("div", {
                className: "dshvi-row",
                children: [
                  jsx("select", {
                    className: "dshvi-select",
                    value: localCfg.engine,
                    onChange: (e) => updateField("engine", e.target.value, LS_ENGINE),
                    children: [
                      jsx("option", { value: "auto", children: "自动 · 同源双语（IDE直连 / 后台伴生守护，不降级纯中文）" }, "auto"),
                      jsx("option", { value: "antigravity", children: "仅 Antigravity 同源双语流式引擎（中英混说）" }, "antigravity"),
                      jsx("option", { value: "browser", children: "浏览器离线识别 (SODA) — 仅手动备用（纯中文识别，不支持中英混说）" }, "browser"),
                      jsx("option", { value: "local", children: "Windows 离线识别 — 仅手动备用（纯中文识别，不支持中英混说）" }, "local"),
                    ],
                  }),
                  jsx("select", {
                    className: "dshvi-select",
                    value: localCfg.lang,
                    onChange: (e) => updateField("lang", e.target.value, LS_LANG),
                    children: [
                      jsx("option", { value: "zh-CN", children: "中英混说 / 自动双语 (默认)" }, "zh-CN"),
                      jsx("option", { value: "en-US", children: "仅 English (en-US)" }, "en-US"),
                    ],
                  }),
                  jsxs("label", {
                    style: { display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px", cursor: "pointer" },
                    children: [
                      jsx("input", {
                        type: "checkbox",
                        checked: !!localCfg.autoSend,
                        onChange: (e) => updateField("autoSend", e.target.checked, LS_AUTOSEND),
                      }),
                      jsx("span", { children: "点红色麦克风确认后自动发送" }),
                    ],
                  }),
                ],
              }),
              jsxs("div", {
                className: "dshvi-row",
                children: [
                  jsx("span", { className: "dshvi-muted", children: standbyStatusLabel }),
                  jsx("button", {
                    type: "button",
                    className: "dshvi-btn",
                    disabled: standbyBusy,
                    onClick: () => void startStandbySignIn(),
                    children: "登录后台无头守护（关掉编辑器也能用）",
                  }),
                  standby && standby.running
                    ? jsx("button", {
                        type: "button",
                        className: "dshvi-btn",
                        disabled: standbyBusy,
                        onClick: () => void stopStandbyDaemon(),
                        children: "停止后台守护",
                      })
                    : null,
                ],
              }),
              standbyNotice ? jsx("p", { className: "dshvi-muted", children: standbyNotice }) : null,
            ],
          }),
          jsxs("div", {
            className: "dshvi-card",
            children: [
              jsx("h3", { children: t("settings.ttsTitle") }),
              jsx("p", { className: "dshvi-muted", children: t("settings.ttsDesc") }),
              jsxs("div", {
                className: "dshvi-row",
                children: [
                  jsx("select", {
                    className: "dshvi-select",
                    value: localCfg.voice,
                    onChange: (e) => updateField("voice", e.target.value, LS_VOICE),
                    children: VOICES.map((v) => jsx("option", { value: v.id, children: v.label }, v.id)),
                  }),
                  jsx("button", {
                    type: "button",
                    className: "dshvi-btn",
                    onClick: () =>
                      ttsController.toggle(
                        localCfg.voice.startsWith("en-")
                          ? "Hello! Real-time inline voice preview is ready."
                          : "你好，实时浅灰预览与红麦确认语音模式已就绪。",
                        localCfg.voice,
                        "settings-preview"
                      ),
                    children: previewing ? t("settings.previewStop") : t("settings.preview"),
                  }),
                  jsx("button", {
                    type: "button",
                    className: "dshvi-btn",
                    onClick: () => {
                      lsRemove(LS_SHORTCUT);
                      lsRemove(LS_LANG);
                      lsRemove(LS_MODE);
                      lsRemove(LS_ENGINE);
                      lsRemove(LS_AUTOSEND);
                      lsRemove(LS_VOICE);
                      cfg = {
                        shortcut: DEFAULT_SHORTCUT,
                        lang: DEFAULT_LANG,
                        mode: DEFAULT_MODE,
                        engine: DEFAULT_ENGINE,
                        autoSend: false,
                        voice: DEFAULT_VOICE,
                      };
                      setLocalCfg({ ...cfg });
                      notifyCfgChanged();
                      fetch(CONFIG_ROUTE, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(cfg),
                      })
                        .then((r) => {
                          if (r.ok) {
                            setSaved(true);
                            setTimeout(() => setSaved(false), 1800);
                          }
                        })
                        .catch(() => {});
                    },
                    children: t("settings.reset"),
                  }),
                ],
              }),
            ],
          }),
        ],
      });
    }

    const inject = ["slots", "locale"];

    function apply(ctx) {
      ctx.effect(installStyles, "dsh-voice-input: styles");
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-voice-input: locale");
      const t = ctx.locale.bind(NS);
      let recordingShortcut = false;

      ctx.effect(() => {
        fetch(CONFIG_ROUTE, { headers: { accept: "application/json" } })
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => {
            if (body && body.config) applyServerConfig(body.config);
          })
          .catch(() => {});

        let activeHoldPrimaryKey = "";

        const onKeyDown = (event) => {
          if (recordingShortcut) return;
          const combo = cfg.shortcut || DEFAULT_SHORTCUT;
          const altCombo = combo !== "Ctrl+Shift+Space" ? "Ctrl+Shift+Space" : "";
          let matched = "";
          if (comboMatches(event, combo)) matched = combo;
          else if (altCombo && comboMatches(event, altCombo)) matched = altCombo;
          if (!matched) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          if (cfg.mode === "hold") {
            activeHoldPrimaryKey = parseCombo(matched).key.toLowerCase();
            voiceController.start();
          } else {
            voiceController.toggle();
          }
        };

        const onKeyUp = (event) => {
          if (cfg.mode !== "hold") return;
          const cur = voiceController.getSnapshot();
          if (!cur.listening && !cur.starting) return;
          const releasedKey = normalizeEventKey(event).toLowerCase();
          if ((activeHoldPrimaryKey && releasedKey === activeHoldPrimaryKey) || isModifierOnly(event)) {
            activeHoldPrimaryKey = "";
            event.preventDefault();
            voiceController.stop();
          }
        };

        const onWindowBlur = () => {
          if (cfg.mode !== "hold") return;
          const cur = voiceController.getSnapshot();
          if (cur.listening || cur.starting) {
            activeHoldPrimaryKey = "";
            voiceController.stop();
          }
        };

        document.addEventListener("keydown", onKeyDown, true);
        document.addEventListener("keyup", onKeyUp, true);
        window.addEventListener("blur", onWindowBlur);
        return () => {
          document.removeEventListener("keydown", onKeyDown, true);
          document.removeEventListener("keyup", onKeyUp, true);
          window.removeEventListener("blur", onWindowBlur);
          voiceController.dispose();
          ttsController.stop();
        };
      }, "dsh-voice-input: lifecycle");

      // 1. Antigravity-position Circular Mic Button in bottom-right composer bar (`conversation.input.right`)
      ctx.slots.inject("conversation.input.right", () => {
        const dispose = ctx.slots.register(
          {
            name: "conversation.input.right",
            id: "dsh-voice-mic",
            order: 6,
            inject: () => ({ t }),
          },
          VoiceMicButton
        );
        return () => dispose();
      });

      // 2. Error-only notice dock (completely hidden during normal dictation)
      ctx.slots.inject("conversation.input.dock", () => {
        const dispose = ctx.slots.register(
          {
            name: "conversation.input.dock",
            id: "dsh-voice-error-dock",
            order: 15,
          },
          VoiceErrorNoticeDock
        );
        return () => dispose();
      });

      // 3. Assistant message action bar Read-Aloud button
      ctx.slots.inject("conversation.chat.assistant-actions", () => {
        const dispose = ctx.slots.register(
          {
            name: "conversation.chat.assistant-actions",
            id: "dsh-voice-tts",
            order: 6,
            inject: () => ({ t }),
          },
          ReadAloudButton
        );
        return () => dispose();
      });

      // 4. Settings section
      ctx.slots.inject("settings.section", () => {
        const dispose = ctx.slots.register(
          {
            name: "settings.section",
            id: "dsh-voice-settings",
            order: 42,
            label: () => t("nav.title"),
            inject: () => ({
              t,
              setRecordingShortcut: (flag) => {
                recordingShortcut = !!flag;
              },
            }),
          },
          VoiceSettingsSection
        );
        return () => dispose();
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
