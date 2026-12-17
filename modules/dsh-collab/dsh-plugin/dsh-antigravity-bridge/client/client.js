window.__ModuleLoader__.load({
  id: "dsh-antigravity-bridge",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const h = React.createElement;
    const NS = "antigravity-bridge";
    const CHANNEL = "/dsh-antigravity-bridge";

    const zh = {
      nav: "Antigravity 共享中心",
      title: "Antigravity 共享中心",
      intro: "DeepSeek Harness 超集控制面板：一键浏览并注入来自 Google Antigravity 的单向只读干净记忆、全套共享 MCP 插件与 Skills 技能包。",
      bannerTitle: "单向记忆共享 (Antigravity → DSH) 已连通",
      bannerFirewall: "双向 CoT 思维链隔离防火墙已启用（DSH 对主人正常展示思维链，绝不反向泄漏给 Antigravity）",
      statMcps: "共享 MCP 服务",
      statSkills: "共享 Skills 技能",
      statMemories: "可读取会话记忆",
      refresh: "刷新状态",
      refreshing: "同步中…",
      supersetTitle: "超集能力矩阵（共享 MCP 插件 & Skills）",
      supersetSubtitle: "以下 Antigravity 原生 MCP 工具与专业技能包已挂载至当前 DeepSeek Harness 环境，所有模型可直接调用。",
      mounted: "已挂载",
      available: "就绪",
      skillsCardTitle: "Antigravity Skills 全量技能库",
      skillsCardDesc: "包含前端审美工艺、人话可视化教学、多平台面经检索、三模型编排、Canva 设计、Chrome 调试等全套 SKILL.md 规范。",
      skillsShowAll: "展开技能清单",
      skillsHideAll: "收起清单",
      memoriesTitle: "Antigravity 历史记忆浏览器（100% 已剥离 CoT）",
      memoriesSubtitle: "单向只读检索 Antigravity 对话上下文与方案产物（plan.md / walkthrough.md 等），一键注入当前或新建 DSH 对话。",
      searchPlaceholder: "按会话标题、对话内容或产物文档全文检索 Antigravity 记忆…",
      searchBtn: "检索",
      searching: "检索中…",
      clearBtn: "清除",
      includeSubagents: "包含子代理会话",
      readMemory: "读取记忆",
      readingMemory: "读取中…",
      selectedMemory: "当前预览",
      emptyMemories: "暂未发现可读取的 Antigravity 会话记忆。",
      emptySearch: "未检索到与“{query}”匹配的 Antigravity 记忆。",
      previewTitle: "干净记忆预览",
      cotBadge: "CoT 思维链已 100% 物理剥离",
      copyContext: "复制干净记忆上下文",
      newSessionWithMemory: "携带此记忆新建 DSH 对话",
      creatingSession: "正在准备会话…",
      tabTurns: "对话摘录 ({count})",
      tabArtifacts: "方案与产物 ({count})",
      tabMarkdown: "注入 Markdown 预览",
      roleUser: "用户",
      roleAssistant: "Antigravity",
      noTurns: "该会话暂无可展示的纯文本对话记录（可查看关联产物选项卡）。",
      noArtifacts: "该会话未生成独立的 Markdown 产物文件。",
      copiedNotice: "已复制《{title}》的干净记忆上下文到剪贴板，可直接粘贴至任意运行中的 DSH 对话！",
      sessionCreatedNotice: "已新建 DSH 对话（ID: {id}），并将《{title}》的干净记忆上下文复制到剪贴板，切回对话窗口粘贴即可开聊！",
      sessionFallbackNotice: "已将《{title}》的干净记忆上下文复制到剪贴板！请点击左侧「新建会话」并按 Ctrl+V 粘贴即可携带此记忆开始对话。",
      handoffTitle: "授权结果回传通道（DSH → Antigravity · 需主人显式授权）",
      handoffSub: "DSH 内部工作记忆与思维链默认对 Antigravity 物理隔离；仅当你在此显式授权（或在对话中指示调用 agy_export_authorized_result）时，才会将自动剥离 CoT 后的干净结论投递给 Antigravity。",
      handoffInputTitle: "结果标题（例如：DSH 多模型方案对比结论）",
      handoffInputBody: "粘贴或填写允许 Antigravity 读取的最终干净结论（所有 <think> 标签会被自动二次物理剥离）…",
      handoffSubmit: "确认授权并回传给 Antigravity",
      handoffSubmitting: "正在剥离 CoT 并投递…",
      handoffSuccess: "已授权回传《{title}》(ID: {id})，Antigravity 现可通过 dsh_read_authorized_result 读取该干净结论！",
      loadFailed: "读取 Antigravity 共享中心失败：{message}",
      actionFailed: "操作失败：{message}"
    };

    const en = {
      nav: "Antigravity Hub",
      title: "Antigravity Sharing Hub",
      intro: "DeepSeek Harness superset hub: inspect shared Antigravity MCP servers, Skills, and 1-click inject CoT-stripped Antigravity memories into DSH.",
      bannerTitle: "One-Way Memory Sharing (Antigravity → DSH) Connected",
      bannerFirewall: "Mutual CoT Isolation Firewall Active (DSH displays CoT normally to you, never leaking back to Antigravity)",
      statMcps: "Shared MCPs",
      statSkills: "Shared Skills",
      statMemories: "Clean Memories",
      refresh: "Refresh",
      refreshing: "Syncing…",
      supersetTitle: "Shared Superset Plugins & Skills",
      supersetSubtitle: "Mounted Antigravity stdio MCP servers and Skill packs available directly inside DeepSeek Harness.",
      mounted: "Mounted",
      available: "Ready",
      skillsCardTitle: "Antigravity Skills Superset Library",
      skillsCardDesc: "Full SKILL.md library mounted via @deepseek-ai/dsh-skill-filesystem.",
      skillsShowAll: "Show skills",
      skillsHideAll: "Hide skills",
      memoriesTitle: "Antigravity Memories Browser (100% CoT-Stripped)",
      memoriesSubtitle: "Search clean Antigravity conversations and markdown artifacts, then copy or start a new DSH session in one click.",
      searchPlaceholder: "Search Antigravity memories by title, turns, or markdown artifacts…",
      searchBtn: "Search",
      searching: "Searching…",
      clearBtn: "Clear",
      includeSubagents: "Include sub-agent runs",
      readMemory: "读取记忆",
      readingMemory: "Loading…",
      selectedMemory: "Viewing",
      emptyMemories: "No Antigravity conversation memories found yet.",
      emptySearch: "No Antigravity memories matched “{query}”.",
      previewTitle: "Clean Memory Preview",
      cotBadge: "100% CoT Stripped",
      copyContext: "复制干净记忆上下文",
      newSessionWithMemory: "携带此记忆新建 DSH 对话",
      creatingSession: "Preparing…",
      tabTurns: "Clean Turns ({count})",
      tabArtifacts: "Artifacts ({count})",
      tabMarkdown: "Formatted Markdown",
      roleUser: "User",
      roleAssistant: "Antigravity",
      noTurns: "No plain-text turns extracted for this conversation.",
      noArtifacts: "No standalone markdown artifacts in this conversation.",
      copiedNotice: "Copied clean memory context from “{title}” to clipboard!",
      sessionCreatedNotice: "Created new DSH session ({id}) and copied clean memory context from “{title}” to clipboard!",
      sessionFallbackNotice: "Copied clean memory context from “{title}” to clipboard! Click New Chat in the sidebar and paste (Ctrl+V) to continue.",
      handoffTitle: "User-Authorized Result Handoff (DSH → Antigravity · Zero CoT)",
      handoffSub: "DSH working memory & CoT stay isolated from Antigravity by default. Authorize clean final results here when you want Antigravity to read them.",
      handoffInputTitle: "Result title",
      handoffInputBody: "Paste or write the clean final deliverable to authorize for Antigravity (<think> tags are automatically stripped)…",
      handoffSubmit: "Authorize & Send to Antigravity",
      handoffSubmitting: "Sanitizing & sending…",
      handoffSuccess: "Authorized handoff “{title}” ({id}) published for Antigravity!",
      loadFailed: "Failed to load Antigravity Hub: {message}",
      actionFailed: "Action failed: {message}"
    };

    const css = `
.agb-root{max-width:860px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:16px;padding-bottom:24px}
.agb-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.agb-title{margin:0;font-size:18px;font-weight:600;line-height:26px;letter-spacing:-0.01em}
.agb-intro{margin:4px 0 0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px;max-width:680px}
.agb-banner{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.agb-banner-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.agb-status-line{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.agb-dot{width:8px;height:8px;border-radius:999px;background:var(--dsw-alias-state-success-primary,#10b981);flex-shrink:0}
.agb-firewall{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.agb-stats{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.agb-stat-pill{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:999px;padding:3px 10px;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;display:inline-flex;align-items:center;gap:5px}
.agb-stat-num{font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.agb-block{display:flex;flex-direction:column;gap:10px}
.agb-block-head{display:flex;flex-direction:column;gap:2px}
.agb-block-title{margin:0;font-size:15px;font-weight:600;line-height:22px}
.agb-block-sub{margin:0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.agb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(256px,1fr));gap:10px;margin:0;padding:0;list-style:none}
.agb-card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:11px;padding:12px 13px;display:flex;flex-direction:column;gap:6px}
.agb-card-highlight{background:var(--dsw-alias-bg-layer-2)}
.agb-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.agb-card-name{font-size:13.5px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agb-badge{white-space:nowrap;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:1px 7px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.agb-badge-ok{color:var(--dsw-alias-state-success-primary,#10b981);border-color:var(--dsw-alias-border-l2)}
.agb-mono{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:11px;color:var(--dsw-alias-label-tertiary)}
.agb-card-desc{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.agb-skill-tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px}
.agb-chip{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:6px;padding:1px 6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono,ui-monospace,monospace)}
.agb-search-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.agb-input{box-sizing:border-box;flex:1;min-width:220px;height:34px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;padding:0 11px}
.agb-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary))}
.agb-toggle{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
.agb-btn{box-sizing:border-box;height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:500;padding:0 13px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:5px}
.agb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}
.agb-btn:disabled{opacity:.45;cursor:default}
.agb-btn-primary{border:none;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary));color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-layer-3))}
.agb-btn-primary:hover:not(:disabled){opacity:.92;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary))}
.agb-mem-list{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style:none;max-height:360px;overflow-y:auto}
.agb-mem-item{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:10px;padding:10px 13px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.agb-mem-item-active{border-color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.agb-mem-main{min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}
.agb-mem-title-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.agb-mem-title{font-size:13.5px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis}
.agb-mem-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.agb-mem-snippet{margin:2px 0 0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.agb-preview{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);border-radius:12px;padding:15px;display:flex;flex-direction:column;gap:12px}
.agb-preview-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.agb-preview-title{margin:0;font-size:15px;font-weight:600;line-height:22px}
.agb-preview-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.agb-tabs{display:flex;align-items:center;gap:6px;border-bottom:1px solid var(--dsw-alias-border-l2);padding-bottom:8px;flex-wrap:wrap}
.agb-tab{height:28px;border:1px solid transparent;border-radius:14px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;padding:0 11px;cursor:pointer}
.agb-tab-active{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-weight:600}
.agb-turns{display:flex;flex-direction:column;gap:8px;max-height:380px;overflow-y:auto}
.agb-turn{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:9px;padding:10px 12px;display:flex;flex-direction:column;gap:5px}
.agb-turn-role{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.agb-turn-text,.agb-pre{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere}
.agb-pre{font-family:var(--dsw-font-mono,ui-monospace,monospace);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:9px;padding:11px;max-height:380px;overflow-y:auto}
.agb-notice{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-state-success-primary,#10b981)}
.agb-error{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-state-error-primary,#ef4444);white-space:pre-wrap}
.agb-muted{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-tertiary)}
@media(max-width:680px){.agb-grid{grid-template-columns:1fr}.agb-mem-item{flex-direction:column;align-items:flex-start}}
`;

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error);
    }

    function format(t, key, values) {
      let out = t(key);
      for (const [k, v] of Object.entries(values || {})) {
        out = out.replace(`{${k}}`, String(v));
      }
      return out;
    }

    function rpcValue(response) {
      if (!response || !response.ok) {
        throw new Error(response?.error?.message || "RPC 调用失败");
      }
      return response.value;
    }

    function formatTimestamp(iso) {
      if (!iso) return "";
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return String(iso);
      const pad = (n) => String(n).padStart(2, "0");
      return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
    }

    async function writeTextToClipboard(text) {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          // fall through to textarea copy fallback
        }
      }
      if (typeof document !== "undefined") {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "readonly");
        area.style.position = "fixed";
        area.style.top = "-9999px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try {
          const ok = document.execCommand("copy");
          area.remove();
          if (ok) return true;
        } catch {
          area.remove();
        }
      }
      throw new Error("当前浏览器环境不允许写入剪贴板，请手动展开 Markdown 预览进行复制。");
    }

    function AuthorizedHandoffBox({ call, t, onNotice, onError }) {
      const [hTitle, setHTitle] = React.useState("");
      const [hBody, setHBody] = React.useState("");
      const [busy, setBusy] = React.useState(false);

      const submitHandoff = async () => {
        if (!hBody.trim()) return;
        setBusy(true);
        try {
          const res = rpcValue(await call("publish-authorized-result", {
            title: hTitle.trim() || "DSH 授权回传结论",
            summary: hBody.trim(),
            userAuthorized: true
          }));
          setHTitle("");
          setHBody("");
          onNotice(format(t, "handoffSuccess", { title: res.title, id: res.id }));
        } catch (cause) {
          onError(format(t, "actionFailed", { message: messageOf(cause) }));
        } finally {
          setBusy(false);
        }
      };

      return h("div", { className: "agb-block" },
        h("div", { className: "agb-block-head" },
          h("h3", { className: "agb-block-title" }, t("handoffTitle")),
          h("p", { className: "agb-block-sub" }, t("handoffSub"))
        ),
        h("div", { className: "agb-card", style: { gap: "8px" } },
          h("input", {
            type: "text",
            className: "agb-input",
            value: hTitle,
            placeholder: t("handoffInputTitle"),
            onChange: (ev) => setHTitle(ev.target.value)
          }),
          h("textarea", {
            className: "agb-input",
            style: { height: "78px", padding: "8px 11px", resize: "vertical" },
            value: hBody,
            placeholder: t("handoffInputBody"),
            onChange: (ev) => setHBody(ev.target.value)
          }),
          h("div", { style: { display: "flex", justifyContent: "flex-end" } },
            h("button", {
              type: "button",
              className: "agb-btn agb-btn-primary",
              disabled: busy || !hBody.trim(),
              onClick: submitHandoff
            }, busy ? t("handoffSubmitting") : t("handoffSubmit"))
          )
        )
      );
    }

    function MemoryPreviewPanel({ memory, t, api, onNotice, onError }) {
      const [tab, setTab] = React.useState("turns");
      const [creating, setCreating] = React.useState(false);

      React.useEffect(() => {
        if (memory.turns.length === 0 && memory.artifacts.length > 0) {
          setTab("artifacts");
        } else {
          setTab("turns");
        }
      }, [memory.conversationId, memory.turns.length, memory.artifacts.length]);

      const handleCopy = async () => {
        try {
          await writeTextToClipboard(memory.formattedContext);
          onNotice(format(t, "copiedNotice", { title: memory.title }));
        } catch (cause) {
          onError(format(t, "actionFailed", { message: messageOf(cause) }));
        }
      };

      const handleNewSession = async () => {
        setCreating(true);
        try {
          let copiedOk = false;
          try {
            await writeTextToClipboard(memory.formattedContext);
            copiedOk = true;
          } catch {
            copiedOk = false;
          }

          let createdId = "";
          try {
            const createFn =
              typeof api?.session?.create === "function"
                ? api.session.create.bind(api.session)
                : typeof api?.sessions?.create === "function"
                  ? api.sessions.create.bind(api.sessions)
                  : null;

            if (createFn) {
              const reply = await createFn({ title: `续接: ${memory.title}`.slice(0, 60) });
              const val = reply && typeof reply === "object" && "ok" in reply
                ? (reply.ok ? reply.value : null)
                : reply;
              createdId = String(val?.id || val?.sessionId || "").trim();
            }
          } catch {
            createdId = "";
          }

          if (createdId) {
            onNotice(format(t, "sessionCreatedNotice", { id: createdId.slice(0, 12), title: memory.title }));
          } else if (copiedOk) {
            onNotice(format(t, "sessionFallbackNotice", { title: memory.title }));
          } else {
            setTab("markdown");
            onNotice(format(t, "sessionFallbackNotice", { title: memory.title }));
          }
        } catch (cause) {
          onError(format(t, "actionFailed", { message: messageOf(cause) }));
        } finally {
          setCreating(false);
        }
      };

      return h("section", { className: "agb-preview" },
        h("div", { className: "agb-preview-head" },
          h("div", { className: "agb-mem-main" },
            h("div", { className: "agb-mem-title-row" },
              h("h4", { className: "agb-preview-title" }, `${t("previewTitle")} · ${memory.title}`),
              h("span", { className: "agb-badge agb-badge-ok" }, t("cotBadge"))
            ),
            h("div", { className: "agb-mem-meta" },
              h("span", { className: "agb-mono" }, memory.conversationId),
              memory.updatedAt ? h("span", null, formatTimestamp(memory.updatedAt)) : null
            )
          ),
          h("div", { className: "agb-preview-actions" },
            h("button", { type: "button", className: "agb-btn", onClick: handleCopy }, t("copyContext")),
            h("button", { type: "button", className: "agb-btn agb-btn-primary", disabled: creating, onClick: handleNewSession },
              creating ? t("creatingSession") : t("newSessionWithMemory")
            )
          )
        ),
        h("div", { className: "agb-tabs" },
          h("button", {
            type: "button",
            className: `agb-tab${tab === "turns" ? " agb-tab-active" : ""}`,
            onClick: () => setTab("turns")
          }, format(t, "tabTurns", { count: memory.turns.length })),
          h("button", {
            type: "button",
            className: `agb-tab${tab === "artifacts" ? " agb-tab-active" : ""}`,
            onClick: () => setTab("artifacts")
          }, format(t, "tabArtifacts", { count: memory.artifacts.length })),
          h("button", {
            type: "button",
            className: `agb-tab${tab === "markdown" ? " agb-tab-active" : ""}`,
            onClick: () => setTab("markdown")
          }, t("tabMarkdown"))
        ),
        tab === "turns"
          ? (memory.turns.length === 0
              ? h("p", { className: "agb-muted" }, t("noTurns"))
              : h("div", { className: "agb-turns" }, memory.turns.map((turn, idx) =>
                  h("div", { key: `${idx}-${turn.role}`, className: "agb-turn" },
                    h("div", { className: "agb-turn-role" }, turn.role === "user" ? t("roleUser") : t("roleAssistant")),
                    h("p", { className: "agb-turn-text" }, turn.text)
                  )
                )))
          : null,
        tab === "artifacts"
          ? (memory.artifacts.length === 0
              ? h("p", { className: "agb-muted" }, t("noArtifacts"))
              : h("div", { className: "agb-turns" }, memory.artifacts.map((art) =>
                  h("div", { key: art.name, className: "agb-turn" },
                    h("div", { className: "agb-mem-title-row" },
                      h("span", { className: "agb-chip" }, art.name),
                      art.updatedAt ? h("span", { className: "agb-mono" }, formatTimestamp(art.updatedAt)) : null
                    ),
                    h("p", { className: "agb-turn-text" }, art.content)
                  )
                )))
          : null,
        tab === "markdown"
          ? h("pre", { className: "agb-pre" }, memory.formattedContext)
          : null
      );
    }

    function AntigravityBridgeSection({ api, call, t, subscribe }) {
      const [overview, setOverview] = React.useState({
        status: "loading",
        sharedMcps: [],
        skillCount: 0,
        skillNames: [],
        firewallActive: true,
        memoriesCount: 0,
        recentMemories: [],
        error: null
      });
      const [includeSubagents, setIncludeSubagents] = React.useState(false);
      const [showAllSkills, setShowAllSkills] = React.useState(false);
      const [query, setQuery] = React.useState("");
      const [searchState, setSearchState] = React.useState({ active: false, busy: false, appliedQuery: "", hits: [] });
      const [readingId, setReadingId] = React.useState(null);
      const [selectedMemory, setSelectedMemory] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const [actionError, setActionError] = React.useState(null);
      const [refreshing, setRefreshing] = React.useState(false);

      const loadOverview = React.useCallback(async (showSpinner = false) => {
        if (showSpinner) setRefreshing(true);
        try {
          const data = rpcValue(await call("overview", { includeSubagents, limit: 30 }));
          setOverview({
            status: "ready",
            sharedMcps: Array.isArray(data.sharedMcps) ? data.sharedMcps : [],
            skillCount: Number(data.skillCount) || 0,
            skillNames: Array.isArray(data.skillNames) ? data.skillNames : [],
            firewallActive: data.firewallActive !== false,
            memoriesCount: Number(data.memoriesCount) || 0,
            recentMemories: Array.isArray(data.recentMemories) ? data.recentMemories : [],
            error: null
          });
        } catch (cause) {
          setOverview((prev) => ({ ...prev, status: "error", error: messageOf(cause) }));
        } finally {
          if (showSpinner) setRefreshing(false);
        }
      }, [call, includeSubagents]);

      React.useEffect(() => {
        loadOverview(false);
        return subscribe(() => loadOverview(false));
      }, [loadOverview, subscribe]);

      const runSearch = async (overrideQuery) => {
        const trimmed = String(overrideQuery !== undefined ? overrideQuery : query).trim();
        if (!trimmed) {
          setSearchState({ active: false, busy: false, appliedQuery: "", hits: [] });
          return;
        }
        setSearchState((prev) => ({ ...prev, busy: true }));
        setActionError(null);
        try {
          const result = rpcValue(await call("search-memories", { query: trimmed, includeSubagents, limit: 20 }));
          setSearchState({
            active: true,
            busy: false,
            appliedQuery: trimmed,
            hits: Array.isArray(result.hits) ? result.hits : []
          });
        } catch (cause) {
          setSearchState((prev) => ({ ...prev, busy: false }));
          setActionError(format(t, "actionFailed", { message: messageOf(cause) }));
        }
      };

      const handleReadMemory = async (conversationId) => {
        setReadingId(conversationId);
        setActionError(null);
        setNotice(null);
        try {
          const detail = rpcValue(await call("read-memory", { conversationId, maxTurns: 24 }));
          setSelectedMemory(detail);
        } catch (cause) {
          setActionError(format(t, "actionFailed", { message: messageOf(cause) }));
        } finally {
          setReadingId(null);
        }
      };

      const displayedMemories = searchState.active ? searchState.hits : overview.recentMemories;
      const visibleSkills = showAllSkills ? overview.skillNames : overview.skillNames.slice(0, 8);

      return h("section", { className: "agb-root" },
        h("div", { className: "agb-header" },
          h("div", null,
            h("h2", { className: "agb-title" }, t("title")),
            h("p", { className: "agb-intro" }, t("intro"))
          ),
          h("button", {
            type: "button",
            className: "agb-btn",
            disabled: refreshing || overview.status === "loading",
            onClick: () => {
              setNotice(null);
              setActionError(null);
              loadOverview(true);
            }
          }, refreshing ? t("refreshing") : t("refresh"))
        ),

        h("div", { className: "agb-banner", role: "region", "aria-label": t("bannerTitle") },
          h("div", { className: "agb-banner-top" },
            h("div", { className: "agb-status-line" },
              h("span", { className: "agb-dot" }),
              h("span", null, t("bannerTitle"))
            ),
            h("div", { className: "agb-stats" },
              h("span", { className: "agb-stat-pill" },
                h("span", null, t("statMcps")),
                h("span", { className: "agb-stat-num" }, overview.sharedMcps.length)
              ),
              h("span", { className: "agb-stat-pill" },
                h("span", null, t("statSkills")),
                h("span", { className: "agb-stat-num" }, overview.skillCount)
              ),
              h("span", { className: "agb-stat-pill" },
                h("span", null, t("statMemories")),
                h("span", { className: "agb-stat-num" }, overview.memoriesCount)
              )
            )
          ),
          h("p", { className: "agb-firewall" }, t("bannerFirewall"))
        ),

        overview.status === "error"
          ? h("p", { className: "agb-error", role: "alert" }, format(t, "loadFailed", { message: overview.error }))
          : null,

        h("div", { className: "agb-block" },
          h("div", { className: "agb-block-head" },
            h("h3", { className: "agb-block-title" }, t("supersetTitle")),
            h("p", { className: "agb-block-sub" }, t("supersetSubtitle"))
          ),
          h("ul", { className: "agb-grid" },
            overview.sharedMcps.map((mcp) =>
              h("li", { key: mcp.serverName, className: "agb-card" },
                h("div", { className: "agb-card-head" },
                  h("div", { className: "agb-card-name", title: mcp.label }, mcp.label),
                  h("span", { className: "agb-badge agb-badge-ok" }, mcp.status === "mounted" ? t("mounted") : t("available"))
                ),
                h("div", { className: "agb-mono" }, mcp.serverName),
                h("p", { className: "agb-card-desc" }, mcp.description)
              )
            ),
            h("li", { key: "__antigravity_skills__", className: "agb-card agb-card-highlight" },
              h("div", { className: "agb-card-head" },
                h("div", { className: "agb-card-name" }, t("skillsCardTitle")),
                h("span", { className: "agb-badge agb-badge-ok" }, `${overview.skillCount} Skills`)
              ),
              h("div", { className: "agb-mono" }, "antigravity-skills (@deepseek-ai/dsh-skill-filesystem)"),
              h("p", { className: "agb-card-desc" }, t("skillsCardDesc")),
              visibleSkills.length > 0
                ? h("div", { className: "agb-skill-tags" },
                    visibleSkills.map((sk) => h("span", { key: sk, className: "agb-chip" }, sk)),
                    overview.skillNames.length > 8
                      ? h("button", {
                          type: "button",
                          className: "agb-btn",
                          style: { height: "22px", padding: "0 8px", fontSize: "11px" },
                          onClick: () => setShowAllSkills((v) => !v)
                        }, showAllSkills ? t("skillsHideAll") : `${t("skillsShowAll")} (+${overview.skillNames.length - 8})`)
                      : null
                  )
                : null
            )
          )
        ),

        h(AuthorizedHandoffBox, {
          call,
          t,
          onNotice: (msg) => { setActionError(null); setNotice(msg); },
          onError: (msg) => { setNotice(null); setActionError(msg); }
        }),

        h("div", { className: "agb-block" },
          h("div", { className: "agb-block-head" },
            h("h3", { className: "agb-block-title" }, t("memoriesTitle")),
            h("p", { className: "agb-block-sub" }, t("memoriesSubtitle"))
          ),
          h("div", { className: "agb-search-bar" },
            h("input", {
              type: "search",
              className: "agb-input",
              value: query,
              placeholder: t("searchPlaceholder"),
              onChange: (ev) => setQuery(ev.target.value),
              onKeyDown: (ev) => {
                if (ev.key === "Enter") {
                  ev.preventDefault();
                  runSearch();
                }
              }
            }),
            h("button", {
              type: "button",
              className: "agb-btn agb-btn-primary",
              disabled: searchState.busy,
              onClick: () => runSearch()
            }, searchState.busy ? t("searching") : t("searchBtn")),
            searchState.active || query
              ? h("button", {
                  type: "button",
                  className: "agb-btn",
                  onClick: () => {
                    setQuery("");
                    setSearchState({ active: false, busy: false, appliedQuery: "", hits: [] });
                  }
                }, t("clearBtn"))
              : null,
            h("label", { className: "agb-toggle" },
              h("input", {
                type: "checkbox",
                checked: includeSubagents,
                onChange: (ev) => setIncludeSubagents(ev.target.checked)
              }),
              h("span", null, t("includeSubagents"))
            )
          ),

          notice !== null ? h("p", { className: "agb-notice", role: "status" }, notice) : null,
          actionError !== null ? h("p", { className: "agb-error", role: "alert" }, actionError) : null,

          selectedMemory !== null
            ? h(MemoryPreviewPanel, {
                memory: selectedMemory,
                t,
                api,
                onNotice: (msg) => { setActionError(null); setNotice(msg); },
                onError: (msg) => { setNotice(null); setActionError(msg); }
              })
            : null,

          displayedMemories.length === 0 && overview.status === "ready"
            ? h("p", { className: "agb-muted" },
                searchState.active
                  ? format(t, "emptySearch", { query: searchState.appliedQuery })
                  : t("emptyMemories")
              )
            : h("ul", { className: "agb-mem-list" },
                displayedMemories.map((item) => {
                  const isSelected = selectedMemory?.conversationId === item.conversationId;
                  const isBusy = readingId === item.conversationId;
                  const firstMatch =
                    Array.isArray(item.matchedTurns) && item.matchedTurns.length > 0
                      ? item.matchedTurns[0].snippet
                      : Array.isArray(item.matchedArtifacts) && item.matchedArtifacts.length > 0
                        ? `[${item.matchedArtifacts[0].name}] ${item.matchedArtifacts[0].snippet}`
                        : "";

                  return h("li", {
                    key: item.conversationId,
                    className: `agb-mem-item${isSelected ? " agb-mem-item-active" : ""}`
                  },
                    h("div", { className: "agb-mem-main" },
                      h("div", { className: "agb-mem-title-row" },
                        h("span", { className: "agb-mem-title" }, item.title),
                        Array.isArray(item.artifacts) && item.artifacts.map((artName) =>
                          h("span", { key: artName, className: "agb-chip" }, artName)
                        )
                      ),
                      h("div", { className: "agb-mem-meta" },
                        h("span", { className: "agb-mono" }, item.conversationId.slice(0, 8)),
                        item.updatedAt ? h("span", null, formatTimestamp(item.updatedAt)) : null
                      ),
                      firstMatch ? h("p", { className: "agb-mem-snippet" }, firstMatch) : null
                    ),
                    h("button", {
                      type: "button",
                      className: `agb-btn${isSelected ? "" : " agb-btn-primary"}`,
                      disabled: isBusy,
                      onClick: () => handleReadMemory(item.conversationId)
                    }, isBusy ? t("readingMemory") : isSelected ? t("selectedMemory") : t("readMemory"))
                  );
                })
              )
        )
      );
    }

    const inject = ["slots", "locale", "connection", "remote"];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "antigravity-bridge: dictionaries");
      ctx.effect(() => {
        const tag = document.createElement("style");
        tag.dataset.plugin = "dsh-antigravity-bridge";
        tag.textContent = css;
        document.head.appendChild(tag);
        return () => tag.remove();
      }, "antigravity-bridge: styles");

      const api = ctx.remote;
      const call = (endpoint, payload) => ctx.connection.rpc.call(CHANNEL, endpoint, payload);
      const listeners = new Set();
      const notify = () => listeners.forEach((listener) => listener());
      const subscribe = (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      };

      ctx.effect(() => {
        const disposers = [ctx.on("connection/reset", notify)];
        return () => disposers.forEach((dispose) => dispose());
      }, "antigravity-bridge: refresh");

      const t = ctx.locale.bind(NS);
      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "antigravity-bridge",
        order: 18,
        label: () => t("nav"),
        inject: () => ({ api, call, t, subscribe })
      }, AntigravityBridgeSection));
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
