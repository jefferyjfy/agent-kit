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
    const HIGHLIGHT_NAME = "dsh-voice-preview";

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
      lang: lsGet(LS_LANG) || DEFAULT_LANG,
      mode: lsGet(LS_MODE) || DEFAULT_MODE,
      engine: lsGet(LS_ENGINE) || DEFAULT_ENGINE,
      autoSend: lsGet(LS_AUTOSEND) === "true",
      voice: lsGet(LS_VOICE) || DEFAULT_VOICE,
    };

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
      "settings.recDesc": "默认直接复用 Antigravity 原生双语流式语音引擎（StreamAudioTranscription，中英文与技术词汇混说精准识别、毫秒级浅灰预览、点红麦转真白）；当 Antigravity 未运行时自动无感回退本机流式识别。",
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
      "settings.recTitle": "On-Device Streaming Speech Engine & Language",
      "settings.recDesc": "Prioritizes Chrome On-Device SODA streaming recognition (processLocally = true) with local Windows sliding-window fallback.",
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

    function encodeWav16kMono(chunks, inputSampleRate) {
      let totalLen = 0;
      for (const c of chunks) totalLen += c.length;
      const merged = new Float32Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.length;
      }
      const targetRate = 16000;
      const ratio = inputSampleRate / targetRate;
      const outLen = Math.max(1, Math.floor(merged.length / ratio));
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
      for (let i = 0; i < outLen; i++) {
        const srcIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
        const sample = Math.max(-1, Math.min(1, merged[srcIdx]));
        view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      }
      return new Blob([buffer], { type: "audio/wav" });
    }

    function encodePcm16kMonoBytes(floatChunks, inputSampleRate) {
      let totalLen = 0;
      for (const c of floatChunks) totalLen += c.length;
      if (totalLen === 0) return new Uint8Array(0);
      const merged = new Float32Array(totalLen);
      let off = 0;
      for (const c of floatChunks) {
        merged.set(c, off);
        off += c.length;
      }
      const targetRate = 16000;
      const ratio = inputSampleRate / targetRate;
      const outLen = Math.max(1, Math.floor(merged.length / ratio));
      const buf = new ArrayBuffer(outLen * 2);
      const view = new DataView(buf);
      for (let i = 0; i < outLen; i++) {
        const srcIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
        const s = Math.max(-1, Math.min(1, merged[srcIdx]));
        view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      }
      return new Uint8Array(buf);
    }

    function isCjkChar(ch) {
      if (!ch) return false;
      const cp = ch.codePointAt(0) || 0;
      return (
        (cp >= 0x4e00 && cp <= 0x9fff) ||
        (cp >= 0x3400 && cp <= 0x4dbf) ||
        (cp >= 0x3000 && cp <= 0x303f) ||
        (cp >= 0xff01 && cp <= 0xff60)
      );
    }

    function smartJoinVoiceSegments(prev, next) {
      const a = String(prev || "");
      const b = String(next || "");
      if (!a) return b;
      if (!b) return a;
      const lastA = Array.from(a).pop();
      const firstB = Array.from(b)[0];
      if (!lastA || !firstB || /\s/u.test(lastA) || /\s/u.test(firstB)) return a + b;
      if (/^[.,!?;:)\]\u3001\u3002\uff01\uff09\uff0c\uff1a\uff1b\uff1f]/u.test(firstB)) return a + b;
      if (isCjkChar(lastA) && isCjkChar(firstB)) return a + b;
      return `${a} ${b}`;
    }

    /**
     * Apply or clear the light-gray preview styling on the exact range [previewStartOffset .. end]
     * inside DSH's Lexical `[data-composer-input="true"]` editor without mutating Lexical's DOM tree!
     */
    function syncPreviewGrayHighlight(active, basePrefixLength) {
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
      if (basePrefixLength === 0) {
        root.dataset.dshVoiceEmptyBase = "true";
      } else {
        delete root.dataset.dshVoiceEmptyBase;
      }

      // Highlight [basePrefixLength .. end] in light-gray via CSS Custom Highlight API
      requestAnimationFrame(() => {
        if (root.dataset.dshVoiceActive !== "true") return;
        try {
          if (typeof CSS === "undefined" || !CSS.highlights || typeof Highlight === "undefined") return;
          const editor = document.querySelector('[data-composer-seat] [data-composer-input="true"]');
          if (!editor) return;
          const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
          let remaining = basePrefixLength;
          let startNode = null;
          let startOffset = 0;
          let lastNode = null;
          let lastLen = 0;
          let node;
          while ((node = walker.nextNode())) {
            const len = (node.nodeValue || "").length;
            lastNode = node;
            lastLen = len;
            if (!startNode) {
              if (remaining <= len) {
                startNode = node;
                startOffset = remaining;
              } else {
                remaining -= len;
              }
            }
          }
          if (startNode && lastNode) {
            const range = document.createRange();
            range.setStart(startNode, startOffset);
            range.setEnd(lastNode, lastLen);
            if (!range.collapsed) {
              CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
            } else {
              CSS.highlights.delete(HIGHLIGHT_NAME);
            }
          }
        } catch {}
      });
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

      function flashError(msg) {
        errorMsg = msg;
        if (errorTimer) clearTimeout(errorTimer);
        errorTimer = setTimeout(() => {
          errorMsg = "";
          emit();
        }, 4200);
        emit();
      }

      function buildCombinedDraft(voicePart) {
        if (!voicePart) return baseDraftBeforeVoice;
        return baseDraftBeforeVoice + baseSeparator + voicePart;
      }

      function pushLivePreviewToComposer(isStillPreview, allowAutoSend = false) {
        if (!sessionBridge) {
          syncPreviewGrayHighlight(false, 0);
          return;
        }
        const spoken = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment).trim();
        const combined = buildCombinedDraft(spoken);
        const prefixLen = baseDraftBeforeVoice.length + (spoken ? baseSeparator.length : 0);

        if (typeof sessionBridge.setDraft === "function") {
          sessionBridge.setDraft(combined);
        }

        if (isStillPreview) {
          syncPreviewGrayHighlight(true, prefixLen);
        } else {
          // Solidify all light-gray preview characters into pure white (#f9fafb)!
          syncPreviewGrayHighlight(false, 0);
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

      /**
       * Local Sliding-Window Streaming WAV Fallback:
       * Transcribes accumulated audio every ~1.2s while speaking so light-gray preview words
       * jump into the input box live even when Web Speech API is unavailable, then commits white on stop!
       */
      async function startLocalStreamingCapture(mySeq) {
        const preservedBrowserPrefix = committedVoiceSegments;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          if (mySeq === recSeq) {
            starting = false;
            syncPreviewGrayHighlight(false, 0);
            flashError("当前浏览器未授予麦克风权限");
          }
          return;
        }
        if (mySeq === recSeq) {
          starting = true;
          stopRequestedDuringStart = false;
        }
        let stream = null;
        let actx = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (stopRequestedDuringStart || mySeq !== recSeq) {
            stream.getTracks().forEach((t) => t.stop());
            if (mySeq === recSeq) {
              starting = false;
              syncPreviewGrayHighlight(false, 0);
            }
            return;
          }
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          actx = new AudioCtx();
          const sr = actx.sampleRate || 48000;
          const maxSamples = sr * MAX_LOCAL_RECORD_SECONDS;
          const windowSegmentSamples = sr * 18; // roll 18s segments so uploads stay < 600 KB
          let capturedSamples = 0;
          let windowSamples = 0;
          let rolledLocalPrefix = preservedBrowserPrefix;
          const source = actx.createMediaStreamSource(stream);
          const proc = actx.createScriptProcessor(4096, 1, 1);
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
          proc.connect(actx.destination);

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
              },
              body: wavBlob,
            });
            const body = await res.json().catch(() => ({}));
            if (mySeq !== recSeq) return;
            const piece = res.ok && body.ok && typeof body.text === "string" ? body.text.trim() : "";
            if (shouldRollWindow && piece) {
              rolledLocalPrefix = (rolledLocalPrefix ? `${rolledLocalPrefix} ` : "") + piece;
              committedVoiceSegments = rolledLocalPrefix;
              liveInterimSegment = "";
              pushLivePreviewToComposer(true, false);
            } else if (finalizeWhite) {
              committedVoiceSegments = ((rolledLocalPrefix ? `${rolledLocalPrefix} ` : "") + (piece || liveInterimSegment)).trim();
              liveInterimSegment = "";
              pushLivePreviewToComposer(false, allowAutoSend);
            } else if (piece && listening && !userStopped) {
              committedVoiceSegments = rolledLocalPrefix;
              liveInterimSegment = (rolledLocalPrefix ? " " : "") + piece;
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
                stream.getTracks().forEach((t) => t.stop());
                await actx.close().catch(() => {});
                await runPartialTranscribe(true, allowAutoSend);
              } catch {
                pushLivePreviewToComposer(false, false);
              } finally {
                if (mySeq === recSeq) {
                  busy = false;
                  syncPreviewGrayHighlight(false, 0);
                  localRec = null;
                  emit();
                }
              }
            },
          };

          starting = false;
          listening = true;
          busy = false;
          errorMsg = "";
          syncPreviewGrayHighlight(true, baseDraftBeforeVoice.length);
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
            syncPreviewGrayHighlight(false, 0);
            flashError(`麦克风启动失败：${err?.message || err}`);
          }
        }
      }

      /**
       * Priority #0 Engine: Exact Antigravity Bilingual Streaming Speech Engine (`StreamAudioTranscription`)
       * Streams 16kHz s16le PCM to Antigravity's local LanguageServer and receives real-time bilingual
       * Chinese + English mixed interim/final transcripts over SSE — 100% identical accuracy & behavior to Antigravity!
       */
      async function startAntigravityLiveStreaming(mySeq) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          if (cfg.engine === "auto") {
            await startOnDeviceBrowserStreaming(mySeq);
            return;
          }
          if (mySeq === recSeq) {
            starting = false;
            syncPreviewGrayHighlight(false, 0);
            flashError("当前浏览器未授予麦克风权限");
          }
          return;
        }

        let stream = null;
        let actx = null;
        const sseAbort = new AbortController();
        const openTimeout = setTimeout(() => {
          try {
            sseAbort.abort();
          } catch {}
        }, 6500);

        try {
          const [mediaStream, sseRes] = await Promise.all([
            navigator.mediaDevices.getUserMedia({
              audio: {
                channelCount: 1,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            }),
            fetch(AGY_OPEN_ROUTE, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ preCursorText: baseDraftBeforeVoice }),
              signal: sseAbort.signal,
            }).catch(() => null),
          ]);
          clearTimeout(openTimeout);

          stream = mediaStream;

          if (stopRequestedDuringStart || mySeq !== recSeq) {
            sseAbort.abort();
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          if (!sseRes || !sseRes.ok || !sseRes.body) {
            stream.getTracks().forEach((t) => t.stop());
            stream = null;
            if (cfg.engine === "auto") {
              await startOnDeviceBrowserStreaming(mySeq);
              return;
            }
            if (mySeq === recSeq) {
              starting = false;
              listening = false;
              syncPreviewGrayHighlight(false, 0);
              flashError("未检测到运行中的 Antigravity 语音服务，可切换为「自动（优先 Antigravity + 本机兜底）」");
            }
            return;
          }

          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          actx = new AudioCtx();
          const sr = actx.sampleRate || 48000;
          const source = actx.createMediaStreamSource(stream);
          const proc = actx.createScriptProcessor(4096, 1, 1);

          let agySid = "";
          let floatBuffer = [];
          let bufferedSamples = 0;
          const flushThresholdSamples = Math.max(2048, Math.floor(sr * 0.16));
          const preReadyPcmQueue = [];
          let sendChain = Promise.resolve();
          let resolveCompleteEvent;
          const completeEventPromise = new Promise((r) => {
            resolveCompleteEvent = r;
          });

          const handleUnexpectedStreamLoss = (reasonMsg) => {
            if (userStopped || mySeq !== recSeq) return;
            if (!agySid && cfg.engine === "auto") {
              if (localRec) {
                const cur = localRec;
                localRec = null;
                cur.abortNow();
              }
              resolveCompleteEvent();
              void startOnDeviceBrowserStreaming(mySeq);
              return;
            }
            if (localRec) {
              const cur = localRec;
              localRec = null;
              cur.abortNow();
            }
            listening = false;
            starting = false;
            pushLivePreviewToComposer(false, false);
            syncPreviewGrayHighlight(false, 0);
            emit();
            if (reasonMsg) flashError(reasonMsg);
          };

          const readyGuardTimer = setTimeout(() => {
            if (!agySid && !userStopped && mySeq === recSeq) {
              handleUnexpectedStreamLoss("Antigravity 语音流握手超时，已停止录音");
            }
          }, 7000);

          const enqueuePcmBytes = (pcmBytes) => {
            if (!pcmBytes || pcmBytes.byteLength === 0) return;
            if (!agySid) {
              if (preReadyPcmQueue.length < 64) preReadyPcmQueue.push(pcmBytes);
              return;
            }
            const sidNow = agySid;
            sendChain = sendChain
              .then(() =>
                fetch(AGY_CHUNK_ROUTE, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/octet-stream",
                    "X-Agy-Voice-Sid": sidNow,
                  },
                  body: pcmBytes,
                }).catch(() => {})
              )
              .catch(() => {});
          };

          const flushBufferedAudio = () => {
            if (floatBuffer.length === 0) return;
            const chunks = floatBuffer;
            floatBuffer = [];
            bufferedSamples = 0;
            const pcmBytes = encodePcm16kMonoBytes(chunks, sr);
            enqueuePcmBytes(pcmBytes);
          };

          proc.onaudioprocess = (e) => {
            if (!listening || mySeq !== recSeq) return;
            const ch = new Float32Array(e.inputBuffer.getChannelData(0));
            floatBuffer.push(ch);
            bufferedSamples += ch.length;
            if (bufferedSamples >= flushThresholdSamples) {
              flushBufferedAudio();
            }
          };

          source.connect(proc);
          proc.connect(actx.destination);

          (async () => {
            const reader = sseRes.body.getReader();
            const decoder = new TextDecoder();
            let sseTextBuf = "";
            try {
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                sseTextBuf += decoder.decode(value, { stream: true });
                let boundary;
                while ((boundary = sseTextBuf.indexOf("\n\n")) !== -1) {
                  const rawEvent = sseTextBuf.slice(0, boundary);
                  sseTextBuf = sseTextBuf.slice(boundary + 2);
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
                    if (mySeq !== recSeq) return;

                    if (evt.type === "ready" && evt.sid) {
                      clearTimeout(readyGuardTimer);
                      agySid = evt.sid;
                      while (preReadyPcmQueue.length > 0) {
                        enqueuePcmBytes(preReadyPcmQueue.shift());
                      }
                    } else if (evt.type === "transcription") {
                      const seg = String(evt.text || "");
                      if (evt.isFinal) {
                        if (seg.trim()) {
                          committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, seg.trim());
                        }
                        liveInterimSegment = "";
                      } else {
                        liveInterimSegment = seg;
                      }
                      if (listening && !userStopped) {
                        pushLivePreviewToComposer(true, false);
                        emit();
                      }
                    } else if (evt.type === "error") {
                      clearTimeout(readyGuardTimer);
                      handleUnexpectedStreamLoss(`语音服务提示：${evt.message || "流已关闭"}`);
                      resolveCompleteEvent();
                      return;
                    } else if (evt.type === "complete" || evt.type === "stream_end") {
                      clearTimeout(readyGuardTimer);
                      if (!userStopped) {
                        handleUnexpectedStreamLoss("");
                      }
                      resolveCompleteEvent();
                      return;
                    }
                  }
                }
              }
              clearTimeout(readyGuardTimer);
              if (!userStopped && listening && mySeq === recSeq) {
                handleUnexpectedStreamLoss("语音流连接已断开");
              }
            } catch {
              clearTimeout(readyGuardTimer);
              if (!userStopped && listening && mySeq === recSeq) {
                handleUnexpectedStreamLoss("语音流连接异常中断");
              }
            } finally {
              clearTimeout(readyGuardTimer);
              resolveCompleteEvent();
            }
          })();

          localRec = {
            abortNow: () => {
              clearTimeout(readyGuardTimer);
              sseAbort.abort();
              try {
                proc.disconnect();
                source.disconnect();
                stream.getTracks().forEach((t) => t.stop());
                void actx.close().catch(() => {});
              } catch {}
            },
            stopAndFinalize: async (allowAutoSend = false) => {
              listening = false;
              busy = true;
              emit();
              try {
                flushBufferedAudio();
                proc.disconnect();
                source.disconnect();
                stream.getTracks().forEach((t) => t.stop());
                await actx.close().catch(() => {});
                await sendChain;
                if (agySid) {
                  await fetch(AGY_END_ROUTE, {
                    method: "POST",
                    headers: { "X-Agy-Voice-Sid": agySid },
                  }).catch(() => {});
                  await Promise.race([completeEventPromise, new Promise((r) => setTimeout(r, 950))]);
                }
              } catch {
                // ignore tail errors
              } finally {
                sseAbort.abort();
                if (mySeq === recSeq) {
                  committedVoiceSegments = smartJoinVoiceSegments(committedVoiceSegments, liveInterimSegment).trim();
                  liveInterimSegment = "";
                  busy = false;
                  localRec = null;
                  pushLivePreviewToComposer(false, allowAutoSend);
                  emit();
                }
              }
            },
          };

          starting = false;
          listening = true;
          busy = false;
          errorMsg = "";
          syncPreviewGrayHighlight(true, baseDraftBeforeVoice.length);
          emit();
        } catch (err) {
          sseAbort.abort();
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
            if (cfg.engine === "auto" && !userStopped) {
              await startOnDeviceBrowserStreaming(mySeq);
              return;
            }
            starting = false;
            listening = false;
            busy = false;
            syncPreviewGrayHighlight(false, 0);
            flashError(`语音启动失败：${err?.message || err}`);
          }
        }
      }
      async function startOnDeviceBrowserStreaming(mySeq) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          await startLocalStreamingCapture(mySeq);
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
          if (cfg.engine === "auto") {
            await startLocalStreamingCapture(mySeq);
            return;
          }
          if (mySeq === recSeq) {
            starting = false;
            listening = false;
            syncPreviewGrayHighlight(false, 0);
            flashError("本机浏览器离线语音包尚未就绪，建议切换为「自动本机流式引擎」");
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

          let switchedToFallback = false;
          let gotAnyEvent = false;

          // 3.2s network-hang watchdog ONLY when remote recognition is used (`useProcessLocally === false`)
          const remoteWatchdog = !useProcessLocally && cfg.engine === "auto"
            ? setTimeout(() => {
                if (!gotAnyEvent && listening && !userStopped && recognizer === rec && mySeq === recSeq) {
                  // Remote Google speech socket is hanging silently — switch seamlessly to local streaming!
                  switchedToFallback = true;
                  recognizer = null;
                  try {
                    rec.abort();
                  } catch {}
                  void startLocalStreamingCapture(mySeq);
                }
              }, 3200)
            : null;

          rec.onaudiostart = () => {
            // Audio capture confirmed; if remote still produces neither soundstart nor result on network block,
            // onerror('network') or user speech will trigger.
          };

          rec.onspeechstart = () => {
            gotAnyEvent = true;
            if (remoteWatchdog) clearTimeout(remoteWatchdog);
          };

          rec.onresult = (event) => {
            gotAnyEvent = true;
            if (remoteWatchdog) clearTimeout(remoteWatchdog);
            if (mySeq !== recSeq || userStopped) return;

            let newlyFinal = "";
            let currentInterim = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const r = event.results[i];
              const seg = (r[0] && r[0].transcript) || "";
              if (r.isFinal) newlyFinal += seg;
              else currentInterim += seg;
            }
            if (newlyFinal) {
              committedVoiceSegments += newlyFinal;
            }
            liveInterimSegment = currentInterim;
            // Stream directly into the DSH input box in light-gray preview!
            pushLivePreviewToComposer(true);
            emit();
          };

          rec.onerror = (ev) => {
            if (remoteWatchdog) clearTimeout(remoteWatchdog);
            if (mySeq !== recSeq) return;
            const code = ev && ev.error ? String(ev.error) : "unknown";
            if (recognizer === rec) recognizer = null;

            if (!userStopped && (code === "network" || code === "service-not-allowed" || code === "language-not-supported") && cfg.engine === "auto") {
              switchedToFallback = true;
              void startLocalStreamingCapture(mySeq);
              return;
            }
            if (!userStopped && code === "no-speech") {
              // Keep voice mode alive while red mic button is active (just like Antigravity!)
              return;
            }
            if (!userStopped && code !== "aborted") {
              listening = false;
              syncPreviewGrayHighlight(false, 0);
              flashError(`语音识别异常 (${code})`);
            }
          };

          rec.onend = () => {
            if (remoteWatchdog) clearTimeout(remoteWatchdog);
            if (mySeq !== recSeq || switchedToFallback) return;
            if (!userStopped && listening) {
              // User paused briefly between sentences while red mic is still active:
              // lock any pending interim segment into committed preview and seamlessly continue listening!
              if (liveInterimSegment) {
                committedVoiceSegments += liveInterimSegment;
                liveInterimSegment = "";
                pushLivePreviewToComposer(true);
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
            syncPreviewGrayHighlight(false, 0);
            emit();
          };

          try {
            rec.start();
            starting = false;
            listening = true;
            busy = false;
            errorMsg = "";
            syncPreviewGrayHighlight(true, baseDraftBeforeVoice.length);
            emit();
          } catch (err) {
            if (remoteWatchdog) clearTimeout(remoteWatchdog);
            recognizer = null;
            if (!userStopped && cfg.engine === "auto") {
              void startLocalStreamingCapture(mySeq);
            } else {
              starting = false;
              listening = false;
              syncPreviewGrayHighlight(false, 0);
              flashError(`启动语音识别失败：${err?.message || err}`);
            }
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
        // Immediately turn ALL light-gray preview words inside the dialog box into pure white (#f9fafb)!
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
        syncPreviewGrayHighlight(false, 0);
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
        }),
        subscribe: (fn) => {
          subs.add(fn);
          return () => subs.delete(fn);
        },
        bindComposerBridge: (bridge) => {
          if (bridge === null && sessionBridge === activeBridge) {
            // Active conversation switched — stop capture & cancel any in-flight write to prevent cross-session leak!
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
      const isRecording = snap.listening || snap.starting;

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
      const [ttsSnap, setTtsSnap] = react.useState(() => ({
        state: ttsController.state,
        owner: ttsController.activeOwner,
      }));

      react.useEffect(
        () => ttsController.subscribe(() => setTtsSnap({ state: ttsController.state, owner: ttsController.activeOwner })),
        []
      );

      const updateField = (key, value, lsKey) => {
        cfg = { ...cfg, [key]: value };
        setLocalCfg({ ...cfg });
        if (lsKey) lsSet(lsKey, value);
        fetch("/_dsh/voice/config", {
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
                  jsx("select", {
                    className: "dshvi-select",
                    value: localCfg.engine,
                    onChange: (e) => updateField("engine", e.target.value, LS_ENGINE),
                    children: [
                      jsx("option", { value: "auto", children: "自动（优先复用 Antigravity 原生中英混说引擎 + 本机流式兜底）" }, "auto"),
                      jsx("option", { value: "antigravity", children: "仅 Antigravity 同源双语流式引擎（中英混说最强）" }, "antigravity"),
                      jsx("option", { value: "browser", children: "仅浏览器本机离线流式识别 (SODA)" }, "browser"),
                      jsx("option", { value: "local", children: "仅 Windows 离线流式识别" }, "local"),
                    ],
                  }),
                  jsx("select", {
                    className: "dshvi-select",
                    value: localCfg.lang,
                    onChange: (e) => updateField("lang", e.target.value, LS_LANG),
                    children: [
                      jsx("option", { value: "zh-CN", children: "中文 / 中英混说 (zh-CN)" }, "zh-CN"),
                      jsx("option", { value: "en-US", children: "English (en-US)" }, "en-US"),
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
                      updateField("shortcut", DEFAULT_SHORTCUT, LS_SHORTCUT);
                      updateField("lang", DEFAULT_LANG, LS_LANG);
                      updateField("mode", DEFAULT_MODE, LS_MODE);
                      updateField("engine", DEFAULT_ENGINE, LS_ENGINE);
                      updateField("autoSend", false, LS_AUTOSEND);
                      updateField("voice", DEFAULT_VOICE, LS_VOICE);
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
        fetch("/_dsh/voice/config", { headers: { accept: "application/json" } })
          .then((r) => r.json())
          .then((body) => {
            const v = body && body.config;
            if (v && typeof v === "object") {
              if (!lsGet(LS_SHORTCUT) && v.shortcut) cfg.shortcut = v.shortcut;
              if (!lsGet(LS_LANG) && v.lang) cfg.lang = v.lang;
              if (!lsGet(LS_MODE) && v.mode) cfg.mode = v.mode;
              if (!lsGet(LS_ENGINE) && v.engine) cfg.engine = v.engine;
              if (lsGet(LS_AUTOSEND) === null && typeof v.autoSend === "boolean") cfg.autoSend = v.autoSend;
              if (!lsGet(LS_VOICE) && v.voice) cfg.voice = v.voice;
            }
          })
          .catch(() => {});

        // Proactively warm Chrome On-Device Speech Pack (`zh-CN` & `en-US`) if downloadable
        try {
          const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
          if (SR && typeof SR.available === "function" && typeof SR.install === "function") {
            SR.available({ langs: ["zh-CN"], processLocally: true })
              .then((st) => {
                if (st === "downloadable") void SR.install({ langs: ["zh-CN"], processLocally: true }).catch(() => {});
              })
              .catch(() => {});
          }
        } catch {}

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
