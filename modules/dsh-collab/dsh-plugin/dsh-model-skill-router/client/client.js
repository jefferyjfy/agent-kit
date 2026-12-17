window.__ModuleLoader__.load({
  id: "dsh-model-skill-router",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const h = React.createElement;
    const NS = "model-skill-router";
    const CHANNEL = "/dsh-model-skill-router";

    const zh = {
      nav: "模型专属插件 & Skill 库",
      title: "模型专属插件 & Skill 路由管理库",
      intro: "为不同模型绑定专属的底层增强插件（如 DeepSeek V4.1-Flash 强制走「无限N代」）、专属 SKILL.md 技能包、输出 Token 下限与附加系统提示词。切换模型即刻热生效，模型间严格隔离零串味。",
      gennReady: "无限N代 (dsh-infinite-gen-n v{ver}) 已就绪",
      gennMissing: "未检测到 dsh-infinite-gen-n",
      attribution: "无限N代引擎原作者：Minglink · github.com/Minglink/dsh-infinite-gen-n · openorigin.link",
      newRule: "+ 新增模型专属绑定规则",
      refresh: "刷新",
      testTitle: "模型路由命中实时沙盒测试",
      testProvider: "Provider（如 deepseek-official 或 workbuddy-cn）",
      testModel: "Model ID（如 deepseek-v4-flash 或 kimi-k3-2）",
      testBtn: "测试命中效果",
      rulesTitle: "已生效的模型专属规则列表",
      editBtn: "编辑",
      deleteBtn: "删除",
      enableRule: "已启用",
      disableRule: "已停用",
      formTitle: "编辑 / 新增模型专属规则",
      fieldName: "规则名称",
      fieldProvider: "厂商匹配 (支持通配符 *，如 * 或 deepseek-official,workbuddy-cn)",
      fieldModel: "模型 ID 匹配 (支持 * 与逗号分隔，如 deepseek-v4-flash*,*1214*)",
      fieldForceGenn: "强制走「无限N代 (dsh-infinite-gen-n)」全量交付引擎（N2 提示词 + genn-exec + 输入归一化 + 流式拒绝重采样 + 伪证/知识库/25专家工具）",
      fieldMaxTokens: "输出预算下限 maxTokens（0 为不限制；1214 Flash 推荐 32768 防思考截断正文）",
      fieldEffort: "强制思考深度 (auto 为尊重界面选择)",
      fieldPrompt: "模型专属附加系统提示词（可选，仅在该模型激活时注入）",
      fieldSkills: "绑定该模型自动挂载的专属 SKILL.md 技能包（多选）",
      saveBtn: "保存并立即热生效",
      cancelBtn: "取消"
    };

    const en = {
      nav: "Model Plugin & Skill Library",
      title: "Per-Model Plugin & Skill Routing Library",
      intro: "Bind specific models to dedicated plugins (e.g. force DeepSeek V4.1-Flash through dsh-infinite-gen-n), SKILL.md packs, maxTokens floors, and custom prompts with zero cross-model leakage.",
      gennReady: "dsh-infinite-gen-n v{ver} Mounted",
      gennMissing: "dsh-infinite-gen-n Not Found",
      attribution: "dsh-infinite-gen-n by Minglink · github.com/Minglink/dsh-infinite-gen-n · openorigin.link",
      newRule: "+ Add Model Rule",
      refresh: "Refresh",
      testTitle: "Live Model Route Matcher Test",
      testProvider: "Provider (e.g. deepseek-official)",
      testModel: "Model ID (e.g. deepseek-v4-flash)",
      testBtn: "Test Match",
      rulesTitle: "Configured Per-Model Rules",
      editBtn: "Edit",
      deleteBtn: "Delete",
      enableRule: "Enabled",
      disableRule: "Paused",
      formTitle: "Edit / Create Model Rule",
      fieldName: "Rule Name",
      fieldProvider: "Provider Pattern (* wildcard, comma-separated)",
      fieldModel: "Model ID Pattern (* wildcard, comma-separated, e.g. deepseek-v4-flash*)",
      fieldForceGenn: "Force dsh-infinite-gen-n Engine (N2 prompt + genn-exec + input normalization + stream retry + nv_* tools)",
      fieldMaxTokens: "maxTokens Floor (32768 recommended for 1214 Flash)",
      fieldEffort: "Force Reasoning Effort (auto preserves UI choice)",
      fieldPrompt: "Model-Specific Custom System Prompt (optional)",
      fieldSkills: "Bound SKILL.md Packs for This Model",
      saveBtn: "Save & Apply Live",
      cancelBtn: "Cancel"
    };

    const css = `
.msr-root{max-width:880px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:16px;padding-bottom:28px}
.msr-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.msr-title{margin:0;font-size:18px;font-weight:600;line-height:26px;letter-spacing:-0.01em}
.msr-sub{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary);max-width:680px}
.msr-card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.msr-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.msr-pill{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:999px;padding:2px 10px;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.msr-pill-ok{color:var(--dsw-alias-state-success-primary,#10b981);border-color:rgba(16,185,129,.35)}
.msr-pill-genn{color:#a78bfa;border-color:rgba(167,139,250,.4);background:rgba(139,92,246,.08)}
.msr-btn{height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:500;padding:0 13px;cursor:pointer;display:inline-flex;align-items:center;gap:5px}
.msr-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-3)}
.msr-btn-primary{border:none;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary));color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-layer-3))}
.msr-input,.msr-select,.msr-textarea{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;padding:7px 10px}
.msr-textarea{min-height:74px;resize:vertical}
.msr-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);display:flex;flex-direction:column;gap:5px}
.msr-skills-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px;max-height:220px;overflow-y:auto;padding:4px}
.msr-skill-item{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:8px;padding:6px 9px;display:flex;align-items:flex-start;gap:7px;font-size:12px;cursor:pointer}
.msr-mono{font-family:var(--dsw-font-mono,ui-monospace,Consolas,monospace);font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.msr-note{margin:0;font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:18px}
.msr-ok{margin:0;font-size:12.5px;color:var(--dsw-alias-state-success-primary,#10b981)}
.msr-err{margin:0;font-size:12.5px;color:var(--dsw-alias-state-error-primary,#ef4444)}
`;

    const QUICK_MODELS = [
      "deepseek-v4-flash*,deepseek-v4.1-flash*,*1214*",
      "deepseek-v4-pro*",
      "kimi-k3*,kimi-k2*",
      "glm-5*",
      "minimax-m*",
      "hy*"
    ];

    function emptyDraft() {
      return {
        id: "",
        name: "",
        enabled: true,
        priority: 30,
        providerPattern: "*",
        modelPattern: "",
        forceInfiniteGenN: false,
        boundSkills: [],
        maxTokensFloor: 0,
        reasoningEffort: "auto",
        customSystemPrompt: "",
        description: ""
      };
    }

    function ModelSkillRouterSection({ call, t }) {
      const [data, setData] = React.useState(null);
      const [editing, setEditing] = React.useState(null);
      const [testProv, setTestProv] = React.useState("deepseek-official");
      const [testModel, setTestModel] = React.useState("deepseek-v4-flash");
      const [testResult, setTestResult] = React.useState(null);
      const [msg, setMsg] = React.useState("");
      const [err, setErr] = React.useState("");

      const reload = React.useCallback(async () => {
        try {
          const res = await call("overview", {});
          if (res?.ok) setData(res.value);
          else setErr(res?.error?.message || "Load failed");
        } catch (e) {
          setErr(String(e?.message || e));
        }
      }, [call]);

      React.useEffect(() => { reload(); }, [reload]);

      const runTest = async () => {
        setErr("");
        const res = await call("test-match", { provider: testProv, model: testModel });
        if (res?.ok) setTestResult(res.value);
        else setErr(res?.error?.message || "Test failed");
      };

      const saveDraft = async () => {
        setErr(""); setMsg("");
        const res = await call("upsert-rule", { rule: editing });
        if (res?.ok) {
          setEditing(null);
          setMsg("规则已保存并即时热生效！");
          await reload();
        } else {
          setErr(res?.error?.message || "保存失败");
        }
      };

      const toggleRule = async (rule) => {
        const res = await call("upsert-rule", { rule: { ...rule, enabled: !rule.enabled } });
        if (res?.ok) reload();
      };

      const removeRule = async (id) => {
        const res = await call("delete-rule", { id });
        if (res?.ok) reload();
      };

      const rules = data?.registry?.rules || [];
      const skills = data?.skills || [];
      const genn = data?.genn || {};

      return h("div", { className: "msr-root" },
        h("div", { className: "msr-head" },
          h("div", null,
            h("h2", { className: "msr-title" }, t("title")),
            h("p", { className: "msr-sub" }, t("intro"))
          ),
          h("div", { style: { display: "flex", gap: "8px" } },
            h("button", { type: "button", className: "msr-btn", onClick: reload }, t("refresh")),
            h("button", { type: "button", className: "msr-btn msr-btn-primary", onClick: () => setEditing(emptyDraft()) }, t("newRule"))
          )
        ),

        h("div", { className: "msr-card" },
          h("div", { className: "msr-row" },
            h("span", { className: `msr-pill ${genn.installed ? "msr-pill-ok" : ""}` },
              genn.installed ? t("gennReady").replace("{ver}", genn.version || "2.9.0") : t("gennMissing")
            ),
            genn.installed
              ? h("span", { className: "msr-mono" }, `${genn.knowledgeCount} 主题知识库 · ${genn.specialistCount} 专家编队 · N2 Hash ${genn.promptHash}`)
              : null
          ),
          h("p", { className: "msr-note" }, t("attribution"))
        ),

        msg ? h("p", { className: "msr-ok" }, msg) : null,
        err ? h("p", { className: "msr-err" }, err) : null,

        editing
          ? h("div", { className: "msr-card" },
              h("h3", { style: { margin: 0, fontSize: "15px" } }, t("formTitle")),
              h("label", { className: "msr-label" }, t("fieldName"),
                h("input", {
                  className: "msr-input",
                  value: editing.name,
                  placeholder: "例如：Kimi K3 长上下文专属 Skill 组",
                  onChange: (e) => setEditing({ ...editing, name: e.target.value })
                })
              ),
              h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1.5fr", gap: "10px" } },
                h("label", { className: "msr-label" }, t("fieldProvider"),
                  h("input", {
                    className: "msr-input",
                    value: editing.providerPattern,
                    onChange: (e) => setEditing({ ...editing, providerPattern: e.target.value })
                  })
                ),
                h("label", { className: "msr-label" }, t("fieldModel"),
                  h("input", {
                    className: "msr-input",
                    value: editing.modelPattern,
                    placeholder: "deepseek-v4-flash*,*1214*",
                    onChange: (e) => setEditing({ ...editing, modelPattern: e.target.value })
                  })
                )
              ),
              h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
                QUICK_MODELS.map((qm) =>
                  h("button", {
                    key: qm,
                    type: "button",
                    className: "msr-btn",
                    style: { height: "24px", fontSize: "11px", padding: "0 9px" },
                    onClick: () => setEditing({ ...editing, modelPattern: qm })
                  }, qm)
                )
              ),
              h("label", { style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "12.5px", cursor: "pointer" } },
                h("input", {
                  type: "checkbox",
                  checked: Boolean(editing.forceInfiniteGenN),
                  onChange: (e) => setEditing({
                    ...editing,
                    forceInfiniteGenN: e.target.checked,
                    maxTokensFloor: e.target.checked && !editing.maxTokensFloor ? 32768 : editing.maxTokensFloor,
                    boundSkills: e.target.checked && !editing.boundSkills.includes("genn-exec")
                      ? ["genn-exec", ...editing.boundSkills]
                      : editing.boundSkills
                  })
                }),
                h("span", { style: { fontWeight: 600 } }, t("fieldForceGenn"))
              ),
              h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } },
                h("label", { className: "msr-label" }, t("fieldMaxTokens"),
                  h("input", {
                    type: "number",
                    className: "msr-input",
                    value: editing.maxTokensFloor,
                    onChange: (e) => setEditing({ ...editing, maxTokensFloor: Number(e.target.value) || 0 })
                  })
                ),
                h("label", { className: "msr-label" }, t("fieldEffort"),
                  h("select", {
                    className: "msr-select",
                    value: editing.reasoningEffort,
                    onChange: (e) => setEditing({ ...editing, reasoningEffort: e.target.value })
                  },
                    ["auto", "off", "low", "medium", "high", "max"].map((ef) => h("option", { key: ef, value: ef }, ef))
                  )
                )
              ),
              h("div", { className: "msr-label" }, t("fieldSkills"),
                h("div", { className: "msr-skills-grid" },
                  skills.map((sk) => {
                    const checked = editing.boundSkills.includes(sk.id);
                    return h("label", { key: sk.id, className: "msr-skill-item", title: sk.description },
                      h("input", {
                        type: "checkbox",
                        checked,
                        onChange: (e) => {
                          const next = e.target.checked
                            ? [...editing.boundSkills, sk.id]
                            : editing.boundSkills.filter((x) => x !== sk.id);
                          setEditing({ ...editing, boundSkills: next });
                        }
                      }),
                      h("div", { style: { minWidth: 0 } },
                        h("div", { className: "msr-mono", style: { fontWeight: 600 } }, sk.id),
                        h("div", { className: "msr-note", style: { fontSize: "11px" } }, sk.source)
                      )
                    );
                  })
                )
              ),
              h("label", { className: "msr-label" }, t("fieldPrompt"),
                h("textarea", {
                  className: "msr-textarea",
                  value: editing.customSystemPrompt,
                  placeholder: "为该模型单独补充的专属指令（切到其他模型时不会注入）…",
                  onChange: (e) => setEditing({ ...editing, customSystemPrompt: e.target.value })
                })
              ),
              h("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" } },
                h("button", { type: "button", className: "msr-btn", onClick: () => setEditing(null) }, t("cancelBtn")),
                h("button", { type: "button", className: "msr-btn msr-btn-primary", onClick: saveDraft }, t("saveBtn"))
              )
            )
          : null,

        h("div", { className: "msr-card" },
          h("h3", { style: { margin: 0, fontSize: "14.5px" } }, t("rulesTitle")),
          rules.map((r) =>
            h("div", { key: r.id, className: "msr-card", style: { background: "var(--dsw-alias-bg-layer-3)", padding: "11px 13px" } },
              h("div", { className: "msr-row" },
                h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
                  h("strong", { style: { fontSize: "13.5px" } }, r.name),
                  h("span", { className: `msr-pill ${r.enabled ? "msr-pill-ok" : ""}` }, r.enabled ? t("enableRule") : t("disableRule")),
                  r.forceInfiniteGenN ? h("span", { className: "msr-pill msr-pill-genn" }, "强制走 无限N代") : null,
                  r.maxTokensFloor > 0 ? h("span", { className: "msr-pill" }, `maxTokens ≥ ${r.maxTokensFloor}`) : null,
                  r.reasoningEffort && r.reasoningEffort !== "auto" ? h("span", { className: "msr-pill" }, `effort=${r.reasoningEffort}`) : null
                ),
                h("div", { style: { display: "flex", gap: "6px" } },
                  h("button", { type: "button", className: "msr-btn", onClick: () => toggleRule(r) }, r.enabled ? "暂停" : "启用"),
                  h("button", { type: "button", className: "msr-btn", onClick: () => setEditing({ ...r }) }, t("editBtn")),
                  h("button", { type: "button", className: "msr-btn", onClick: () => removeRule(r.id) }, t("deleteBtn"))
                )
              ),
              h("div", { className: "msr-mono" }, `Provider: ${r.providerPattern || "*"}  |  Model: ${r.modelPattern}`),
              Array.isArray(r.boundSkills) && r.boundSkills.length > 0
                ? h("div", { style: { display: "flex", gap: "5px", flexWrap: "wrap" } },
                    r.boundSkills.map((sk) => h("span", { key: sk, className: "msr-pill" }, `Skill: ${sk}`))
                  )
                : null,
              r.description ? h("p", { className: "msr-note" }, r.description) : null
            )
          )
        ),

        h("div", { className: "msr-card" },
          h("h3", { style: { margin: 0, fontSize: "14.5px" } }, t("testTitle")),
          h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "8px", alignItems: "end" } },
            h("label", { className: "msr-label" }, t("testProvider"),
              h("input", { className: "msr-input", value: testProv, onChange: (e) => setTestProv(e.target.value) })
            ),
            h("label", { className: "msr-label" }, t("testModel"),
              h("input", { className: "msr-input", value: testModel, onChange: (e) => setTestModel(e.target.value) })
            ),
            h("button", { type: "button", className: "msr-btn msr-btn-primary", onClick: runTest }, t("testBtn"))
          ),
          testResult
            ? h("div", { className: "msr-mono", style: { paddingTop: "4px" } },
                `命中规则数: ${testResult.matchedCount}  |  强制走无限N代: ${testResult.forceInfiniteGenN ? "YES (已激活)" : "NO (纯净隔离)"}  |  绑定 Skills: ${(testResult.boundSkills || []).join(", ") || "(无)"}  |  maxTokens 下限: ${testResult.maxTokensFloor || "默认"}`
              )
            : null
        )
      );
    }

    const inject = ["slots", "locale", "connection"];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "model-skill-router: i18n");
      ctx.effect(() => {
        const tag = document.createElement("style");
        tag.dataset.plugin = "dsh-model-skill-router";
        tag.textContent = css;
        document.head.appendChild(tag);
        return () => tag.remove();
      }, "model-skill-router: css");

      const call = (endpoint, payload) => ctx.connection.rpc.call(CHANNEL, endpoint, payload);
      const t = ctx.locale.bind(NS);
      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "model-skill-router",
        order: 19,
        label: () => t("nav"),
        inject: () => ({ call, t })
      }, ModelSkillRouterSection));
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
