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

    const css = `
.dshvi-mic-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;min-width:28px;padding:0 8px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#a3a8b8);font:inherit;font-size:12px;line-height:1;cursor:pointer;user-select:none;transition:all .15s cubic-bezier(.16,1,.3,1)}
.dshvi-mic-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.07));color:var(--dsw-alias-label-primary,#f4f4f6);border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.09))}
.dshvi-mic-btn[data-listening]{color:#f87171;background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.42);animation:dshviPulse 1.25s ease-in-out infinite}
.dshvi-mic-btn[data-busy]{color:#38bdf8;background:rgba(56,189,248,.12);border-color:rgba(56,189,248,.35)}
.dshvi-mic-label{font-size:12px;font-weight:500;letter-spacing:-.01em;white-space:nowrap}
@keyframes dshviPulse{0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,.32);opacity:1}50%{box-shadow:0 0 0 5px rgba(239,68,68,0);opacity:.78}}
.dshvi-dock-wrap{display:flex;justify-content:center;width:100%;padding:2px 0}
.dshvi-dock-pill{display:inline-flex;align-items:center;gap:8px;max-width:92%;padding:4px 12px;border-radius:999px;border:1px solid rgba(56,189,248,.35);background:rgba(15,18,26,.88);backdrop-filter:blur(8px);color:var(--dsw-alias-label-primary,#f4f4f6);font-size:12px;line-height:18px;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.dshvi-dock-pill[data-error]{border-color:rgba(248,113,113,.45);color:#fca5a5}
.dshvi-dock-dot{width:7px;height:7px;border-radius:50%;background:#ef4444;flex:none;animation:dshviPulse 1.1s infinite}
.dshvi-dock-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:480px}
.dshvi-dock-tag{font-size:10px;padding:1px 6px;border-radius:999px;background:rgba(255,255,255,.08);color:var(--dsw-alias-label-tertiary,#9ea1ae);flex:none}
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
      const tagId = "dsh-voice-input/style";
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
      "mic.start": "语音",
      "mic.stop": "完成",
      "mic.busy": "转写中",
      "mic.tooltipStart": "点击开始语音输入（快捷键 {shortcut}）",
      "mic.tooltipHold": "按住说话，松开上屏（快捷键 {shortcut}）",
      "mic.tooltipStop": "正在聆听…再次点击或按 {shortcut} 结束",
      "tts.start": "朗读回复",
      "tts.stop": "停止朗读",
      "tts.failed": "朗读失败",
      "settings.shortcutTitle": "全局语音快捷键",
      "settings.shortcutDesc": "在任意会话窗口直接唤起或结束语音输入（默认 Alt+V，也支持 Ctrl+Shift+Space 等组合键）。",
      "settings.recordPrompt": "请按下快捷键（Esc 取消）…",
      "settings.saved": "已保存并即时生效",
      "settings.recTitle": "语音识别引擎与语言",
      "settings.recDesc": "「自动双引擎」优先走 Chrome 毫秒级流式识别（带实时动态字幕），若遇网络受限自动无缝切换至 Windows 本机离线语音转写，零 API Key。",
      "settings.ttsTitle": "AI 回复朗读（微软 Edge 神经网络音色）",
      "settings.ttsDesc": "消息下方提供一键神经网络自然语音朗读，无需配置密钥。",
      "settings.preview": "试听音色",
      "settings.previewStop": "停止试听",
      "settings.reset": "恢复默认设置",
    };

    const en = {
      "nav.title": "Voice Input & TTS",
      "mic.start": "Voice",
      "mic.stop": "Stop",
      "mic.busy": "Transcribing",
      "mic.tooltipStart": "Start voice input ({shortcut})",
      "mic.tooltipHold": "Hold to talk ({shortcut})",
      "mic.tooltipStop": "Listening… click or press {shortcut} to finish",
      "tts.start": "Read aloud",
      "tts.stop": "Stop reading",
      "tts.failed": "Read aloud failed",
      "settings.shortcutTitle": "Voice Input Shortcut",
      "settings.shortcutDesc": "Trigger or stop voice dictation anywhere in DSH (default Alt+V).",
      "settings.recordPrompt": "Press shortcut keys (Esc to cancel)…",
      "settings.saved": "Saved",
      "settings.recTitle": "Speech Engine & Language",
      "settings.recDesc": "Auto Dual-Engine streams live captions via Chrome SpeechRecognition and falls back to local Windows offline ASR on network errors.",
      "settings.ttsTitle": "Assistant Read-Aloud (Edge Neural TTS)",
      "settings.ttsDesc": "Natural neural voice playback under every assistant message.",
      "settings.preview": "Preview Voice",
      "settings.previewStop": "Stop Preview",
      "settings.reset": "Restore Defaults",
    };

    function MicIcon({ size = 15 }) {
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
     * Encode Float32 PCM samples into a 16kHz 16-bit mono WAV Blob for local `/_dsh/voice/stt`.
     */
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

    /**
     * Fallback DOM composer writer in case a slot mount lacks `inputActions.setDraft`.
     */
    function fallbackWriteToDomComposer(text, autoSend) {
      if (typeof document === "undefined") return false;
      const ta =
        document.querySelector('[data-composer-seat] textarea') ||
        document.querySelector('textarea');
      if (!ta) return false;
      const cur = ta.value || "";
      const sep = cur && !/[\s，。！？、；：,.!?;:]$/.test(cur) ? " " : "";
      const next = cur + sep + text;
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
      if (nativeSetter) nativeSetter.call(ta, next);
      else ta.value = next;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      ta.focus();
      if (autoSend) {
        setTimeout(() => {
          const sendBtn =
            document.querySelector('[data-composer-seat] button[aria-label*="发送"], [data-composer-seat] button[aria-label*="Send"]');
          if (sendBtn && !sendBtn.disabled) sendBtn.click();
        }, 60);
      }
      return true;
    }

    // ---- Dual-Engine Voice Input Controller ----
    const MAX_LOCAL_RECORD_SECONDS = 300; // 5 min (~9.6 MB @ 16kHz 16-bit mono, well under 12 MiB cap)

    const voiceController = (() => {
      let listening = false;
      let starting = false;
      let stopRequestedDuringStart = false;
      let userStopped = false;
      let recSeq = 0;
      let busy = false;
      let interim = "";
      let activeEngine = "";
      let errorMsg = "";
      let recognizer = null;
      let localRec = null;
      let commitHandler = null;
      let boundCommitHandler = null;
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

      function deliverTranscript(text, targetCommit) {
        const cleaned = String(text || "").trim();
        if (!cleaned) return;
        const fn = targetCommit || boundCommitHandler;
        if (typeof fn === "function") {
          fn(cleaned, cfg.autoSend);
        } else if (!boundCommitHandler && typeof commitHandler === "function") {
          commitHandler(cleaned, cfg.autoSend);
        } else if (!boundCommitHandler) {
          fallbackWriteToDomComposer(cleaned, cfg.autoSend);
        }
      }

      async function startLocalWavCapture(reasonTag, mySeq, targetCommit) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          starting = false;
          flashError("当前浏览器未授予麦克风权限（getUserMedia 不可用）");
          return;
        }
        starting = true;
        stopRequestedDuringStart = false;
        let stream = null;
        let actx = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (stopRequestedDuringStart || mySeq !== recSeq) {
            stream.getTracks().forEach((t) => t.stop());
            starting = false;
            return;
          }
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          actx = new AudioCtx();
          const sr = actx.sampleRate || 48000;
          const maxSamples = sr * MAX_LOCAL_RECORD_SECONDS;
          let capturedSamples = 0;
          const source = actx.createMediaStreamSource(stream);
          const proc = actx.createScriptProcessor(4096, 1, 1);
          const pcmChunks = [];
          proc.onaudioprocess = (e) => {
            if (!listening || mySeq !== recSeq) return;
            const ch = new Float32Array(e.inputBuffer.getChannelData(0));
            pcmChunks.push(ch);
            capturedSamples += ch.length;
            if (capturedSamples >= maxSamples && localRec) {
              const cur = localRec;
              localRec = null;
              void cur.stopAndTranscribe();
            }
          };
          source.connect(proc);
          proc.connect(actx.destination);

          localRec = {
            abortNow: () => {
              try {
                proc.disconnect();
                source.disconnect();
                stream.getTracks().forEach((t) => t.stop());
                void actx.close().catch(() => {});
              } catch {}
            },
            stopAndTranscribe: async () => {
              listening = false;
              busy = true;
              interim = "正在通过本机引擎转写语音…";
              emit();
              try {
                proc.disconnect();
                source.disconnect();
                stream.getTracks().forEach((t) => t.stop());
                await actx.close().catch(() => {});
                if (pcmChunks.length === 0) {
                  busy = false;
                  interim = "";
                  emit();
                  return;
                }
                const wavBlob = encodeWav16kMono(pcmChunks, sr);
                const res = await fetch(STT_ROUTE, {
                  method: "POST",
                  headers: {
                    "Content-Type": "audio/wav",
                    "X-Voice-Lang": cfg.lang || "zh-CN",
                  },
                  body: wavBlob,
                });
                const body = await res.json().catch(() => ({}));
                if (!res.ok || !body.ok) {
                  flashError(body?.error?.message || `本机语音转写失败 (HTTP ${res.status})`);
                } else if (body.text) {
                  deliverTranscript(body.text, targetCommit);
                } else {
                  flashError("未识别到清晰语音，请靠近麦克风重试");
                }
              } catch (err) {
                flashError(`语音转写异常：${err?.message || err}`);
              } finally {
                busy = false;
                interim = "";
                localRec = null;
                emit();
              }
            },
          };

          starting = false;
          listening = true;
          busy = false;
          activeEngine = reasonTag || "本机离线语音";
          errorMsg = "";
          interim = "正在录音（说完点击「完成」上屏）…";
          emit();
        } catch (err) {
          starting = false;
          listening = false;
          busy = false;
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
          flashError(`麦克风启动失败：${err?.message || err}`);
        }
      }

      function startBrowserStreaming(mySeq, targetCommit) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          if (cfg.engine === "auto") {
            void startLocalWavCapture("本机离线语音", mySeq, targetCommit);
            return;
          }
          flashError("当前浏览器不支持 Web Speech API，请在语音设置切换为「本机离线语音」");
          return;
        }

        const rec = new SR();
        rec.lang = cfg.lang || "zh-CN";
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        recognizer = rec;

        let switchedToLocal = false;

        rec.onresult = (event) => {
          if (mySeq !== recSeq || userStopped) return;
          let liveInterim = "";
          let newlyFinal = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const r = event.results[i];
            const seg = (r[0] && r[0].transcript) || "";
            if (r.isFinal) newlyFinal += seg;
            else liveInterim += seg;
          }
          if (newlyFinal.trim()) {
            deliverTranscript(newlyFinal, targetCommit);
          }
          interim = liveInterim.trim();
          emit();
        };

        rec.onerror = (ev) => {
          if (mySeq !== recSeq) return;
          const code = ev && ev.error ? String(ev.error) : "unknown";
          if (recognizer === rec) recognizer = null;
          listening = false;
          interim = "";
          if (!userStopped && (code === "network" || code === "service-not-allowed") && cfg.engine === "auto") {
            switchedToLocal = true;
            void startLocalWavCapture("本机离线兜底", mySeq, targetCommit);
            return;
          }
          if (!userStopped && code !== "aborted" && code !== "no-speech") {
            flashError(`语音识别中断 (${code})`);
          } else {
            emit();
          }
        };

        rec.onend = () => {
          if (mySeq !== recSeq || switchedToLocal) return;
          if (recognizer === rec) recognizer = null;
          listening = false;
          interim = "";
          emit();
        };

        try {
          rec.start();
          listening = true;
          busy = false;
          activeEngine = `流式 · ${rec.lang}`;
          errorMsg = "";
          interim = "";
          emit();
        } catch (err) {
          recognizer = null;
          if (!userStopped && cfg.engine === "auto") {
            void startLocalWavCapture("本机离线兜底", mySeq, targetCommit);
          } else {
            flashError(`启动语音识别失败：${err?.message || err}`);
          }
        }
      }

      function start() {
        if (listening || busy || starting) return;
        userStopped = false;
        const mySeq = ++recSeq;
        boundCommitHandler = commitHandler;
        if (cfg.engine === "local") {
          void startLocalWavCapture("本机离线语音", mySeq, boundCommitHandler);
        } else {
          startBrowserStreaming(mySeq, boundCommitHandler);
        }
      }

      function stop() {
        userStopped = true;
        if (starting) {
          stopRequestedDuringStart = true;
          starting = false;
        }
        if (localRec) {
          const cur = localRec;
          localRec = null;
          void cur.stopAndTranscribe();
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
        interim = "";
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
        interim = "";
        boundCommitHandler = null;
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
          interim,
          activeEngine,
          errorMsg,
        }),
        subscribe: (fn) => {
          subs.add(fn);
          return () => subs.delete(fn);
        },
        setCommitHandler: (fn) => {
          if (fn === null && boundCommitHandler === commitHandler) {
            // Active composer unmounted (conversation switched) — cancel in-flight delivery to prevent cross-session leak!
            boundCommitHandler = () => {};
          }
          commitHandler = fn;
        },
        start,
        stop,
        toggle,
        dispose,
      };
    })();

    // ---- Edge Neural TTS Controller ----
    const ttsController = (() => {
      let audio = null;
      let objectUrl = null;
      let abortCtrl = null;
      let playSeq = 0;
      let state = "idle";
      const subs = new Set();
      function emit() {
        for (const fn of [...subs]) {
          try {
            fn();
          } catch {}
        }
      }
      function setState(next) {
        state = next;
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
        setState("idle");
      }
      async function play(text, voiceOverride) {
        stop();
        const mySeq = ++playSeq;
        const v = voiceOverride || cfg.voice || DEFAULT_VOICE;
        if (!text || !String(text).trim()) return;
        const ctrl = new AbortController();
        abortCtrl = ctrl;
        setState("loading");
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
            setState("error");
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
              setState("error");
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
          setState("playing");
        } catch (err) {
          if (nextUrl && objectUrl !== nextUrl) {
            try {
              URL.revokeObjectURL(nextUrl);
            } catch {}
          }
          if (mySeq === playSeq) {
            cleanupResources();
            if (err && err.name === "AbortError") setState("idle");
            else setState("error");
          }
        }
      }
      function toggle(text, voiceOverride) {
        if (state === "playing" || state === "loading") stop();
        else void play(text, voiceOverride);
      }
      return {
        get state() {
          return state;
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

    // ---- 1. Composer Toolbar Microphone Button (`conversation.input.left`) ----
    function VoiceMicButton(props) {
      const input = props.input;
      const inputActions = props.inputActions;
      const t = props.t;

      const [snap, setSnap] = react.useState(() => voiceController.getSnapshot());
      const draftRef = react.useRef(input && typeof input.draft === "string" ? input.draft : "");
      draftRef.current = input && typeof input.draft === "string" ? input.draft : "";

      react.useEffect(() => voiceController.subscribe(() => setSnap(voiceController.getSnapshot())), []);

      react.useEffect(() => {
        const handler = (spokenText, autoSend) => {
          const cur = draftRef.current || "";
          const sep = cur && !/[\s，。！？、；：,.!?;:]$/.test(cur) ? " " : "";
          const next = cur + sep + spokenText;
          if (inputActions && typeof inputActions.setDraft === "function") {
            draftRef.current = next;
            inputActions.setDraft(next);
            if (autoSend && typeof inputActions.submit === "function") {
              setTimeout(() => {
                try {
                  inputActions.submit();
                } catch {}
              }, 60);
            }
          } else {
            fallbackWriteToDomComposer(spokenText, autoSend);
          }
        };
        voiceController.setCommitHandler(handler);
        return () => voiceController.setCommitHandler(null);
      }, [inputActions]);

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
      const tooltipText = snap.listening
        ? t("mic.tooltipStop").replace("{shortcut}", shortcut)
        : (cfg.mode === "hold" ? t("mic.tooltipHold") : t("mic.tooltipStart")).replace("{shortcut}", shortcut);
      const btnText = snap.busy ? t("mic.busy") : snap.listening ? t("mic.stop") : t("mic.start");

      return jsx(primitives.Tooltip, {
        label: tooltipText,
        side: "top",
        children: jsxs("button", {
          type: "button",
          className: "dshvi-mic-btn",
          "data-voice-mic-button": "true",
          "data-listening": snap.listening || undefined,
          "data-busy": snap.busy || undefined,
          "aria-label": tooltipText,
          "aria-pressed": snap.listening,
          disabled: snap.busy,
          onPointerDown,
          onPointerUp,
          onPointerLeave: onPointerUp,
          onPointerCancel: onPointerUp,
          onClick,
          children: [
            jsx(MicIcon, { size: 15 }),
            jsx("span", { className: "dshvi-mic-label", children: btnText }),
          ],
        }),
      });
    }

    // ---- 2. Live Interim Caption Banner (`conversation.input.dock`) ----
    function VoiceLiveCaptionDock() {
      const [snap, setSnap] = react.useState(() => voiceController.getSnapshot());
      react.useEffect(() => voiceController.subscribe(() => setSnap(voiceController.getSnapshot())), []);

      if (!snap.listening && !snap.busy && !snap.errorMsg) return null;

      if (snap.errorMsg) {
        return jsx("div", {
          className: "dshvi-dock-wrap",
          children: jsxs("div", {
            className: "dshvi-dock-pill",
            "data-error": "true",
            children: [
              jsx("span", { children: "⚠" }),
              jsx("span", { className: "dshvi-dock-text", children: snap.errorMsg }),
            ],
          }),
        });
      }

      return jsx("div", {
        className: "dshvi-dock-wrap",
        children: jsxs("div", {
          className: "dshvi-dock-pill",
          children: [
            jsx("span", { className: "dshvi-dock-dot" }),
            jsx("span", {
              className: "dshvi-dock-text",
              children: snap.interim || (snap.busy ? "正在转写语音…" : "正在聆听，请直接说话…"),
            }),
            snap.activeEngine
              ? jsx("span", { className: "dshvi-dock-tag", children: snap.activeEngine })
              : null,
          ],
        }),
      });
    }

    // ---- 3. Assistant Message Read-Aloud Button (`conversation.chat.assistant-actions`) ----
    function ReadAloudButton(props) {
      const messageId = props.messageId;
      const useSession = props.useSession;
      const t = props.t;

      const text = useSession((snapshot) => {
        if (!snapshot || !Array.isArray(snapshot.nodes)) return "";
        const node = snapshot.nodes.find((n) => n && n.kind === "assistant" && n.messageId === messageId);
        if (!node || !Array.isArray(node.blocks)) return "";
        return node.blocks
          .filter((b) => b && b.kind === "text")
          .map((b) => b.text)
          .join("\n");
      });

      const [ttsState, setTtsState] = react.useState(ttsController.state);
      react.useEffect(() => ttsController.subscribe(() => setTtsState(ttsController.state)), []);

      const speaking = ttsState === "playing" || ttsState === "loading";
      const label = speaking ? t("tts.stop") : ttsState === "error" ? t("tts.failed") : t("tts.start");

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
          onClick: () => ttsController.toggle(text),
          children: speaking
            ? jsx(primitives.IconStopFill16, { size: 16 })
            : jsx(primitives.IconPlayOutline16, { size: 16 }),
        }),
      });
    }

      // 4. Settings Panel (`settings.section`)
    function VoiceSettingsSection(props) {
      const { t, setRecordingShortcut } = props;
      const [localCfg, setLocalCfg] = react.useState(() => ({ ...cfg }));
      const [recording, setRecording] = react.useState(false);
      const [saved, setSaved] = react.useState(false);
      const [ttsState, setTtsState] = react.useState(ttsController.state);

      react.useEffect(() => ttsController.subscribe(() => setTtsState(ttsController.state)), []);

      const flashSaved = () => {
        setSaved(true);
        setTimeout(() => setSaved(false), 1800);
      };

      const updateField = (key, value, lsKey) => {
        cfg = { ...cfg, [key]: value };
        setLocalCfg({ ...cfg });
        if (lsKey) lsSet(lsKey, value);
        fetch("/_dsh/voice/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [key]: value }),
        }).catch(() => {});
        flashSaved();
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

      const previewing = ttsState === "playing" || ttsState === "loading";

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
                      jsx("option", { value: "click", children: "点击切换（点一下说，再点结束）" }, "click"),
                      jsx("option", { value: "hold", children: "按住说话（松开自动上屏）" }, "hold"),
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
                      jsx("option", { value: "auto", children: "自动双引擎（流式优先 + 本机离线兜底）" }, "auto"),
                      jsx("option", { value: "browser", children: "仅浏览器流式识别（Web Speech API）" }, "browser"),
                      jsx("option", { value: "local", children: "仅 Windows 本机离线语音识别" }, "local"),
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
                      jsx("span", { children: "识别上屏后自动发送" }),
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
                          ? "Hello! DeepSeek Harness voice input and neural TTS are ready."
                          : "你好，DeepSeek Harness 实时语音输入与神经网络朗读已就绪。",
                        localCfg.voice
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
      }, "dsh-voice-input: shortcut");

      // 1. Composer toolbar mic button (left of model selector / beside access mode)
      ctx.slots.inject("conversation.input.left", () => {
        const dispose = ctx.slots.register(
          {
            name: "conversation.input.left",
            id: "dsh-voice-mic",
            order: 95,
            inject: () => ({ t }),
          },
          VoiceMicButton
        );
        return () => dispose();
      });

      // 2. Live interim speech caption dock above input bar while actively speaking
      ctx.slots.inject("conversation.input.dock", () => {
        const dispose = ctx.slots.register(
          {
            name: "conversation.input.dock",
            id: "dsh-voice-caption",
            order: 15,
          },
          VoiceLiveCaptionDock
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
