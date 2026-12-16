(function () {
  const expandedAgents = new Set();
  let activeTab = 'agents';
  let rootConversationId = '';
  let lastCoreHash = '';
  let lastUsageHash = '';
  let latestSnap = null;
  let latestUsage = null;
  let latestCodexSessions = [];
  let latestExtState = null;
  let lastExtHash = '';
  let extSubpage = 'workbuddy'; // 'workbuddy' | 'catalog' | 'telemetry'
  let extSelectedId = 'deepseek';
  let extCreatingCustom = false;
  let extMsg = { kind: '', text: '' };
  let scWbExpanded = false;
  let scWbShowAll = false;

  // Models tab UI drafts (survive re-renders)
  const draft = { model: null, effort: null, max5h: null, max7d: null };
  let actionMsg = { kind: '', text: '' };
  let busy = false;

  const ENGINE_ICON = { gemini: '✦', claude: '◆', codex: '◈' };
  const ENGINE_NAME = { gemini: 'Gemini', claude: 'Claude', codex: 'Codex Plus' };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getConvId() {
    const params = new URLSearchParams(window.location.search || '');
    return window.sidecar?.conversationId || params.get('conversationId') || '';
  }

  function openConversationWindow(convId) {
    if (!convId) return;
    if (window.sidecar?.ui?.toggleConversation) {
      window.sidecar.ui.toggleConversation(convId);
    }
  }

  function sfetch(url, init) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    return f(url, init);
  }

  // ===== helpers =====
  function numOrNull(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  function fmtPct(v) {
    const n = numOrNull(v);
    return n === null ? '--' : `${Math.round(n)}%`;
  }
  function levelOf(remaining) {
    const n = numOrNull(remaining);
    if (n === null) return 'na';
    if (n < 10) return 'crit';
    if (n < 25) return 'low';
    return 'ok';
  }
  function toMs(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    const t = Date.parse(String(v));
    return Number.isFinite(t) ? t : null;
  }
  function fmtCountdown(v) {
    const ms = toMs(v);
    if (ms === null) return '重置时间未知';
    const diff = ms - Date.now();
    if (diff <= 0) return '已重置';
    const totalMin = Math.floor(diff / 60000);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return `${d}天${h}小时后重置`;
    if (h > 0) return `${h}小时${m}分后重置`;
    return `${m}分钟后重置`;
  }
  function cdSpan(v) {
    const ms = toMs(v);
    return `<span class="cd" data-reset="${ms === null ? '' : ms}">${esc(fmtCountdown(v))}</span>`;
  }
  function bar(remaining, extraCls) {
    const n = numOrNull(remaining);
    const w = n === null ? 0 : Math.max(0, Math.min(100, n));
    return `<div class="q-bar ${extraCls || ''}"><div class="q-bar-fill lvl-${levelOf(remaining)}" style="width:${w}%"></div></div>`;
  }

  // ===== tab switching =====
  function setTab(tab) {
    activeTab = tab || 'agents';
    document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === activeTab));
    document.getElementById('btn-open-ext-corner')?.classList.toggle('active', activeTab === 'providers');
    for (const name of ['agents', 'models', 'feed', 'providers']) {
      document.getElementById(`view-${name}`)?.classList.toggle('active', activeTab === name);
    }
    if (activeTab === 'providers') {
      renderExternalProviders(latestExtState);
    }
  }
  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-goto-tab]').forEach((el) => {
    el.addEventListener('click', () => setTab(el.getAttribute('data-goto-tab')));
  });
  document.getElementById('btn-open-ext-corner')?.addEventListener('click', () => {
    setTab(activeTab === 'providers' ? 'models' : 'providers');
  });

  document.getElementById('btn-back-main')?.addEventListener('click', () => {
    if (rootConversationId) openConversationWindow(rootConversationId);
  });

  // ===== capsules =====
  function setCapsule(id, { valueText, remaining, level }) {
    const cap = document.getElementById(`cap-${id}`);
    const val = document.getElementById(`cap-${id}-val`);
    const barEl = document.getElementById(`cap-${id}-bar`);
    if (!cap || !val || !barEl) return;
    val.textContent = valueText;
    const n = numOrNull(remaining);
    barEl.style.width = `${n === null ? 0 : Math.max(0, Math.min(100, n))}%`;
    cap.classList.remove('lvl-ok', 'lvl-low', 'lvl-crit', 'lvl-na');
    cap.classList.add(`lvl-${level}`);
  }

  function updateCapsules(usage) {
    const ag = usage?.antigravity || {};
    const gRem = numOrNull(ag?.pools?.gemini?.remainingPercent);
    const cRem = numOrNull(ag?.pools?.claude?.remainingPercent);
    setCapsule('gemini', { valueText: fmtPct(gRem), remaining: gRem, level: levelOf(gRem) });
    setCapsule('claude', { valueText: fmtPct(cRem), remaining: cRem, level: levelOf(cRem) });

    const cx = usage?.codex;
    const r5 = numOrNull(cx?.quotas?.window5h?.remainingPercent);
    const r7 = numOrNull(cx?.quotas?.window7d?.remainingPercent);
    const lock = cx?.plusLock;
    const lockIcon = !lock ? '' : lock.circuitState === 'OPEN' ? ' ⛔' : lock.enabled ? ' 🔒' : ' ⚠';
    const minRem = r5 === null ? r7 : r7 === null ? r5 : Math.min(r5, r7);
    setCapsule('codex', {
      valueText: `5h ${fmtPct(r5)} · 7d ${fmtPct(r7)}${lockIcon}`,
      remaining: r5,
      level: levelOf(minRem),
    });
    const capEl = document.getElementById('cap-codex');
    if (capEl) capEl.classList.toggle('tripped', lock?.circuitState === 'OPEN');
  }

  // ===== Todo =====
  function renderTodo(todo) {
    const el = document.getElementById('todo-container');
    if (!el) return;
    if (!todo || !Array.isArray(todo.steps) || todo.steps.length === 0) {
      el.innerHTML = `<div class="empty-box">当前会话暂无执行中的 Todo 清单（启动多步任务时自动实时显示并逐项划掉）</div>`;
      return;
    }

    const steps = todo.steps;
    const total = steps.length;
    const done = steps.filter((s) => s.status === 'done' || s.status === 'completed').length;
    const skipped = steps.filter((s) => s.status === 'skipped').length;
    const allDone = total > 0 && done + skipped === total;
    const pct = total > 0 ? Math.round(((done + skipped) / total) * 100) : 0;

    const itemsHtml = steps
      .map((s) => {
        const st = s.status === 'completed' ? 'done' : s.status || 'pending';
        let iconHtml = '<span class="box-icon icon-pending"></span>';
        if (st === 'done') iconHtml = '<span class="box-icon icon-done">✓</span>';
        else if (st === 'in_progress') iconHtml = '<span class="box-icon icon-active">●</span>';
        else if (st === 'skipped') iconHtml = '<span class="box-icon icon-skipped">—</span>';
        else if (st === 'failed') iconHtml = '<span class="box-icon icon-failed">!</span>';

        return `<li class="todo-li st-${esc(st)}">
          ${iconHtml}
          <span class="todo-label">${esc(s.title)}</span>
        </li>`;
      })
      .join('');

    el.innerHTML = `
      <div class="todo-card ${allDone ? 'is-all-done' : ''}">
        <div class="todo-head">
          <span class="todo-head-title">☑ ${esc(todo.title || '任务执行清单')}</span>
          <span class="todo-pill ${allDone ? 'pill-done' : 'pill-running'}">
            ${allDone ? `✓ 已全部划掉 (${done}/${total})` : `实时进度 ${done} / ${total}`}
          </span>
        </div>
        <div class="todo-bar"><div class="todo-bar-fill" style="width:${pct}%"></div></div>
        <ul class="todo-ul">${itemsHtml}</ul>
      </div>`;
  }

  // ===== Agents =====
  function engineBadgeHtml(ag) {
    const eng = ENGINE_ICON[ag.engine] ? ag.engine : 'gemini';
    const label = ag.modelBadge || ENGINE_NAME[eng];
    return `<span class="eng-badge eng-${eng}" title="${esc(ENGINE_NAME[eng])} · ${esc(ag.modelSlug || label)}">${ENGINE_ICON[eng]} ${esc(label)}</span>`;
  }

  function renderAgents(agents, rootId, viewingId) {
    const countEl = document.getElementById('agents-count');
    if (countEl) countEl.textContent = String(agents.length);

    const backBtn = document.getElementById('btn-back-main');
    if (backBtn) {
      backBtn.classList.toggle('hidden', !rootId || !viewingId || rootId === viewingId);
    }

    const container = document.getElementById('view-agents');
    if (!container) return;

    if (!agents || agents.length === 0) {
      container.innerHTML = `<div class="empty-box">当前主会话尚未派生子 Agent。<br/>当主 Agent 调用子 Agent 并行工作时，所有子对话窗口会实时列在这里，点击即可直接进入对应对话窗口。</div>`;
      return;
    }

    const cardsHtml = agents
      .map((ag) => {
        const isExpanded = expandedAgents.has(ag.id);
        const isViewing = viewingId && viewingId.toLowerCase() === ag.id.toLowerCase();
        const briefText = ag.taskBrief
          ? `派发任务：${ag.taskBrief.slice(0, 140)}${ag.taskBrief.length > 140 ? '…' : ''}`
          : '子对话已连接';

        const eventsHtml = isExpanded
          ? `<div class="agent-events">
              ${
                (ag.recentEvents || []).length === 0
                  ? '<div class="ev-row">等待首个步骤输出…</div>'
                  : ag.recentEvents
                      .map(
                        (ev) =>
                          `<div class="ev-row ev-${esc(ev.kind)}">${esc(ev.kind === 'reply' ? '💬 汇报: ' : '🔧 ')}${esc(ev.text)}</div>`
                      )
                      .join('')
              }
            </div>`
          : '';

        return `
          <div class="agent-card eng-card-${esc(ag.engine || 'gemini')} ${isViewing ? 'is-viewing' : ''}" data-agent-id="${esc(ag.id)}">
            <div class="agent-top">
              <div class="agent-id-group">
                <span class="st-dot ${esc(ag.status)}"></span>
                <span class="agent-role" title="${esc(ag.role)}">${esc(ag.role)}</span>
                ${engineBadgeHtml(ag)}
                <span class="agent-type">${esc(ag.typeName)} · ${ag.stepCount || 0}步</span>
              </div>
              <button type="button" class="btn-open-conv" data-open-conv="${esc(ag.id)}">
                ${isViewing ? '当前窗口' : '点开对话 ↗'}
              </button>
            </div>
            <div class="agent-activity ${ag.status === 'done' ? 'done-act' : ''}">
              ${ag.status === 'working' ? '⚡ ' : '✓ '}${esc(ag.currentActivity || '')}
            </div>
            <div class="agent-brief">${esc(briefText)}</div>
            <button type="button" class="agent-drawer-btn" data-toggle-events="${esc(ag.id)}">
              ${isExpanded ? '▴ 收起内部实时过程' : '▾ 在侧边栏内展开实时过程'}
            </button>
            ${eventsHtml}
          </div>`;
      })
      .join('');

    const mainViewing = !viewingId || viewingId === rootId;
    const mainCard = `
      <div class="agent-card ${mainViewing ? 'is-viewing' : ''}">
        <div class="agent-top">
          <div class="agent-id-group">
            <span class="st-dot working"></span>
            <span class="agent-role">主 Agent (总控会话)</span>
            <span class="agent-type">Coordinator</span>
          </div>
          <button type="button" class="btn-open-conv" data-open-conv="${esc(rootId)}">
            ${mainViewing ? '当前窗口' : '切回主对话 ↗'}
          </button>
        </div>
      </div>`;

    container.innerHTML = mainCard + cardsHtml;

    container.querySelectorAll('[data-open-conv]').forEach((btn) => {
      btn.addEventListener('click', () => openConversationWindow(btn.getAttribute('data-open-conv')));
    });

    container.querySelectorAll('[data-toggle-events]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-toggle-events');
        if (expandedAgents.has(id)) expandedAgents.delete(id);
        else expandedAgents.add(id);
        lastCoreHash = '';
        poll();
      });
    });
  }

  // ===== Feed =====
  function renderFeed(messages) {
    const countEl = document.getElementById('feed-count');
    if (countEl) countEl.textContent = String(messages.length);

    const container = document.getElementById('view-feed');
    if (!container) return;

    if (!messages || messages.length === 0) {
      container.innerHTML = `<div class="empty-box">暂无跨 Agent 派活或交流消息。一旦主 Agent 派活或子 Agent 间互发消息，这里会实时展示完整对话演变。</div>`;
      return;
    }

    const kindLabels = {
      assign: '📋 派发任务',
      followup: '✉️ 追加指令',
      report: '✅ 进度汇报',
      peer: '🔄 同伴协作',
      board: '📢 团队看板',
    };

    container.innerHTML = messages
      .map(
        (m) => `
        <div class="msg-bubble kind-${esc(m.kind)}">
          <div class="msg-meta">
            <span class="msg-route">${esc(m.fromRole)}<span class="msg-arrow">→</span>${esc(m.toRole)}</span>
            <span class="msg-kind">${esc(kindLabels[m.kind] || m.kind)}</span>
          </div>
          <div class="msg-body">${esc(m.text)}</div>
        </div>`
      )
      .join('');
  }

  // ===== Models & Usage tab =====
  const TIERS = [
    { id: 'green_tri_full', icon: '🟢', name: '绿灯', desc: '三模型全量协同' },
    { id: 'yellow_codex_throttled', icon: '🟡', name: '黄灯', desc: 'Codex 节流' },
    { id: 'red_codex_protected', icon: '🔴', name: '红灯', desc: 'Codex 熔断' },
    { id: 'blue_gemini_protected', icon: '🔵', name: '蓝灯', desc: 'Gemini 保护' },
  ];

  const CHECK_LABELS = [
    ['authModeIsChatgpt', 'ChatGPT OAuth 会员登录'],
    ['apiKeyFileNull', 'auth.json 无 API Key'],
    ['apiKeyEnvSanitized', '子进程环境已清洗'],
    ['parentEnvClean', '父进程无 API 环境变量'],
    ['planIsSubscription', '会员计划类型有效'],
    ['configClean', 'config.toml 无异常'],
    ['serviceTierDefault', 'service_tier = default'],
    ['window5hWithinLimit', '5h 窗口未超阈值'],
    ['window7dWithinLimit', '7d 窗口未超阈值'],
    ['noRateLimitFlag', '无限流/消费控制标志'],
  ];

  const LOCK_STATUS = {
    protected: { text: '🔒 已防护', cls: 'ok' },
    protected_with_warnings: { text: '🔒 已防护（有配置警告）', cls: 'low' },
    tripped_blocked: { text: '⛔ 已熔断拦截', cls: 'crit' },
    unlocked_warning: { text: '⚠ 防扣费锁已关闭', cls: 'crit' },
  };

  function renderOrchestra(o) {
    if (!o) return '<div class="empty-box">暂无 Orchestra 路由数据</div>';
    const tiersHtml = TIERS.map(
      (t) => `<div class="tier-chip tier-${t.id} ${o.mode === t.id ? 'active' : ''}">
        <span class="tier-icon">${t.icon}</span><span class="tier-name">${t.name}</span><span class="tier-desc">${t.desc}</span>
      </div>`
    ).join('');
    const rec = o.recommended || {};
    const p = o.pools || {};
    return `
      <div class="m-card">
        <div class="m-title">🎼 Orchestra 动态路由 <span class="m-sub">4 档自动调度</span></div>
        <div class="tier-row">${tiersHtml}</div>
        <div class="orch-label">${esc(o.label)}</div>
        <div class="orch-summary">${esc(o.summary)}</div>
        <div class="rec-grid">
          <div class="rec-item"><span class="rec-k">侦察 Scout</span><span class="rec-v">${esc(rec.scout || '-')}</span></div>
          <div class="rec-item"><span class="rec-k">构建 Builder</span><span class="rec-v">${esc(rec.builder || '-')}</span></div>
          <div class="rec-item"><span class="rec-k">写作 Writer</span><span class="rec-v">${esc(rec.writer || '-')}</span></div>
          <div class="rec-item"><span class="rec-k">评审 Reviewer</span><span class="rec-v">${esc(rec.reviewer || '-')}</span></div>
        </div>
        <div class="pool-line">剩余：Gemini ${fmtPct(p.geminiRemainingPercent)} · Claude ${fmtPct(p.claudeRemainingPercent)} · Codex 5h ${fmtPct(p.codex5hRemainingPercent)} · 7d ${fmtPct(p.codex7dRemainingPercent)}</div>
      </div>`;
  }

  function renderFamilies(title, icon, cls, families, pool) {
    const rows = (families || [])
      .map((f) => {
        const variants = (f.variants || [])
          .map((v) => `<span class="var-chip ${v.isActiveDefault ? 'active' : ''}" title="${esc(v.slug || v.label)}">${esc(v.variant)}</span>`)
          .join('');
        return `
          <div class="fam-row">
            <div class="fam-head">
              <span class="fam-name">${esc(f.displayName)}${f.isActiveFamily ? ' <span class="fam-active">当前默认</span>' : ''}</span>
              <span class="fam-pct lvl-txt-${levelOf(f.remainingPercent)}">${fmtPct(f.remainingPercent)}</span>
            </div>
            ${bar(f.remainingPercent)}
            <div class="fam-foot"><span>${cdSpan(f.resetTime)}</span><span class="var-wrap">${variants}</span></div>
          </div>`;
      })
      .join('');
    const poolLine =
      pool && numOrNull(pool.remainingPercent) !== null
        ? `<span class="m-sub">池剩余 ${fmtPct(pool.remainingPercent)} · ${cdSpan(pool.resetTime)}</span>`
        : '';
    return `
      <div class="m-card m-${cls}">
        <div class="m-title">${icon} ${title} ${poolLine}</div>
        ${rows || '<div class="empty-box small">暂无配额数据（Language Server 未连接或使用缓存快照）</div>'}
      </div>`;
  }

  function renderCodex(cx) {
    if (!cx) return '<div class="m-card m-codex"><div class="m-title">◈ Codex Plus</div><div class="empty-box small">暂无 Codex 数据</div></div>';
    const q = cx.quotas || {};
    const w5 = q.window5h || {};
    const w7 = q.window7d || {};

    const models = (cx.models || []).filter((m) => m.visibility !== 'hide' || m.slug === cx.activeModel);
    if (draft.model === null || !models.some((m) => m.slug === draft.model)) draft.model = cx.activeModel;
    const selModel = models.find((m) => m.slug === draft.model) || models.find((m) => m.slug === cx.activeModel) || models[0];
    const levels =
      selModel && Array.isArray(selModel.supportedReasoningLevels) && selModel.supportedReasoningLevels.length > 0
        ? selModel.supportedReasoningLevels
        : ['low', 'medium', 'high', 'xhigh'];
    if (draft.effort === null) draft.effort = cx.reasoningEffort;
    if (!levels.includes(draft.effort)) draft.effort = levels.includes(selModel?.defaultReasoningLevel) ? selModel.defaultReasoningLevel : levels[0];

    const modelOpts = models
      .map((m) => `<option value="${esc(m.slug)}" ${m.slug === draft.model ? 'selected' : ''}>${esc(m.displayName || m.slug)}${m.slug === cx.activeModel ? ' (当前)' : ''}</option>`)
      .join('');
    const effortBtns = levels
      .map((l) => `<button type="button" class="eff-btn ${l === draft.effort ? 'active' : ''}" data-effort="${esc(l)}">${esc(l)}</button>`)
      .join('');
    const dirty = draft.model !== cx.activeModel || draft.effort !== cx.reasoningEffort;

    const sessions = (latestCodexSessions || []).slice(0, 5);
    const sessHtml = sessions.length
      ? sessions
          .map((s) => {
            const title = s.title || s.task || s.label || s.name || s.thread_id || s.id || 'Codex 会话';
            const model = s.model || s.slug || '';
            const when = s.updated_at || s.updatedAt || '';
            return `<div class="sess-row"><span class="sess-title" title="${esc(title)}">◈ ${esc(String(title).slice(0, 56))}</span><span class="sess-meta">${esc(model)} ${esc(String(when).replace('T', ' ').slice(5, 16))}</span></div>`;
          })
          .join('')
      : '<div class="empty-box small">暂无最近的 Codex 协同会话</div>';

    return `
      <div class="m-card m-codex">
        <div class="m-title">◈ Codex Plus <span class="m-sub">${esc((cx.planType || 'plus').toUpperCase())}${cx.subscriptionActiveUntil ? ' · 订阅至 ' + esc(String(cx.subscriptionActiveUntil).slice(0, 10)) : ''}</span></div>
        <div class="win-row">
          <div class="fam-head"><span class="fam-name">5 小时窗口</span><span class="fam-pct lvl-txt-${levelOf(w5.remainingPercent)}">剩余 ${fmtPct(w5.remainingPercent)}</span></div>
          ${bar(w5.remainingPercent)}
          <div class="fam-foot"><span>已用 ${fmtPct(w5.usedPercent)}</span><span>${cdSpan(w5.resetsAtIso || w5.resetsAt)}</span></div>
        </div>
        <div class="win-row">
          <div class="fam-head"><span class="fam-name">7 天窗口</span><span class="fam-pct lvl-txt-${levelOf(w7.remainingPercent)}">剩余 ${fmtPct(w7.remainingPercent)}</span></div>
          ${bar(w7.remainingPercent)}
          <div class="fam-foot"><span>已用 ${fmtPct(w7.usedPercent)}</span><span>${cdSpan(w7.resetsAtIso || w7.resetsAt)}</span></div>
        </div>
        <div class="switcher">
          <div class="sw-title">默认模型与推理档位 <span class="m-sub">当前 ${esc(cx.activeModel)} · ${esc(cx.reasoningEffort)}</span></div>
          <select id="sel-codex-model" class="sw-select">${modelOpts}</select>
          <div class="eff-row">${effortBtns}</div>
          <button type="button" id="btn-apply-model" class="btn-primary" ${dirty && !busy ? '' : 'disabled'}>一键切换</button>
        </div>
        <div class="sess-block"><div class="sw-title">最近 Codex 协同会话</div>${sessHtml}</div>
      </div>`;
  }

  function renderPlusLock(cx) {
    const lock = cx?.plusLock;
    if (!lock) return '';
    const st = LOCK_STATUS[lock.status] || { text: lock.status || '未知', cls: 'low' };
    const s = lock.settings || {};
    const checks = lock.checks || {};
    const checkHtml = CHECK_LABELS.map(([k, label]) => {
      const ok = checks[k] === true;
      return `<span class="chk ${ok ? 'pass' : 'fail'}" title="${esc(k)}">${ok ? '✓' : '✗'} ${esc(label)}</span>`;
    }).join('');
    const passCount = CHECK_LABELS.filter(([k]) => checks[k] === true).length;
    if (draft.max5h === null) draft.max5h = s.maxUsedPercent5h ?? 98;
    if (draft.max7d === null) draft.max7d = s.maxUsedPercent7d ?? 98;
    const reasons = (lock.blockReasons || []).map((r) => `<li>${esc(r)}</li>`).join('');
    const warns = (lock.warnings || []).map((r) => `<li>${esc(r)}</li>`).join('');

    return `
      <div class="m-card m-lock">
        <div class="m-title">🔒 Plus 纯会员防扣费锁 <span class="lock-state lvl-bg-${st.cls}">${esc(st.text)}</span></div>
        <div class="chk-summary">安全检查 ${passCount}/${CHECK_LABELS.length} 通过 · 熔断器 ${esc(lock.circuitState || '-')}</div>
        <div class="chk-grid">${checkHtml}</div>
        ${reasons ? `<ul class="lock-reasons">${reasons}</ul>` : ''}
        ${warns ? `<ul class="lock-warns">${warns}</ul>` : ''}
        <div class="lock-controls">
          <label class="toggle"><input type="checkbox" id="lk-enabled" ${s.enabled !== false ? 'checked' : ''} /> 启用防扣费锁</label>
          <label class="toggle"><input type="checkbox" id="lk-hud" ${s.alwaysShowHudUsage !== false ? 'checked' : ''} /> 右上角 HUD 常驻额度条</label>
          <label class="toggle danger"><input type="checkbox" id="lk-credits" ${s.allowCreditsFallback ? 'checked' : ''} /> 允许滑入 Credits 付费余额（不推荐）</label>
        </div>
        <div class="thr-row">
          <span>熔断阈值（已用 ≥）</span>
          <label>5h <input type="number" id="lk-max5h" min="10" max="100" value="${esc(draft.max5h)}" />%</label>
          <label>7d <input type="number" id="lk-max7d" min="10" max="100" value="${esc(draft.max7d)}" />%</label>
          <button type="button" id="btn-save-thr" class="btn-ghost">保存阈值</button>
        </div>
        ${warns ? '<button type="button" id="btn-repair" class="btn-ghost">🛠 一键修复 config.toml</button>' : ''}
      </div>`;
  }

  function renderWorkbuddyCard(extState) {
    const wb = extState?.workbuddy;
    if (!wb) return '';
    const catalog = Array.isArray(wb.modelCatalog) && wb.modelCatalog.length > 0 ? wb.modelCatalog : [];
    const featured = catalog.filter((m) => m.featured);
    const extra = catalog.filter((m) => !m.featured);
    const activeMeta = catalog.find((m) => m.id === wb.defaultModel) || featured[0] || { label: wb.defaultModel || 'deepseek-v4-pro', creditRate: '~0.5x', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
    const tele = wb.telemetry || {};
    const teleLine = tele.totalCalls > 0 ? `本机桥接已耗 ${tele.totalCreditsUsed} 积分 (${tele.totalCalls}次)` : '按 Token × 模型倍率扣分';
    const listModels = scWbShowAll ? catalog : featured;
    const rowsHtml = scWbExpanded
      ? `
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:5px;">
          ${listModels
            .map((m) => {
              const act = m.id === wb.defaultModel;
              const isSearch = m.id === wb.searchModel;
              return `
                <div class="sess-row" style="cursor:pointer;padding:6px 8px;border-radius:7px;background:${act ? 'rgba(6,182,212,0.12)' : 'rgba(255,255,255,0.025)'};border:1px solid ${act ? 'rgba(6,182,212,0.4)' : 'rgba(255,255,255,0.05)'};" data-sc-wb-pick="${esc(m.id)}">
                  <span style="display:flex;align-items:center;gap:6px;min-width:0;">
                    <span style="color:#22d3ee;">${act ? '✓' : '·'}</span>
                    <span style="font-weight:${act ? '600' : '500'};color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(m.label)}</span>
                    <span class="corner-mini-pill">${esc(m.creditRate)}</span>
                  </span>
                  <span class="sess-meta">${isSearch ? '搜索默认' : esc(m.creditBadge || '')}</span>
                </div>`;
            })
            .join('')}
          ${extra.length > 0 ? `<button type="button" class="btn-ghost" id="btn-sc-wb-more" style="font-size:11px;padding:4px 8px;">${scWbShowAll ? `收起其余 ${extra.length} 款 ▴` : `展开其余 ${extra.length} 款模型 ▸`}</button>` : ''}
          <div style="margin-top:4px;">
            <div class="sw-title" style="margin-bottom:4px;">思考深度 <span class="m-sub">${esc(wb.defaultEffort || 'medium')}</span></div>
            <div class="eff-row">
              ${(wb.supportedEfforts || ['low', 'medium', 'high', 'xhigh', 'max'])
                .map((lv) => `<button type="button" class="eff-btn ${wb.defaultEffort === lv ? 'active' : ''}" data-sc-wb-main-eff="${esc(lv)}">${esc(lv)}</button>`)
                .join('')}
            </div>
          </div>
        </div>`
      : '';
    return `
      <div class="m-card" style="border-color:rgba(6,182,212,0.28);">
        <div class="m-title" id="btn-sc-wb-toggle" style="cursor:pointer;justify-content:space-between;">
          <span><span class="ext-dot" style="background:#06b6d4"></span> WorkBuddy 会员积分池 <span class="m-sub">${wb.installed ? 'v' + esc(wb.version || 'CLI') : '未安装'}</span></span>
          <span class="m-sub" style="color:#22d3ee;">${scWbExpanded ? '收起 ▴' : '展开选择 ▾'}</span>
        </div>
        <div class="fam-foot" style="margin-top:2px;">
          <span>当前：${esc(activeMeta.label)} (${esc(activeMeta.creditRate)}) · ${esc(wb.defaultEffort || 'medium')}</span>
          <span>${esc(teleLine)}</span>
        </div>
        ${rowsHtml}
      </div>`;
  }

  function renderModels(usage) {
    const container = document.getElementById('view-models');
    if (!container) return;
    if (!usage || usage.available === false && !usage.antigravity) {
      container.innerHTML = `<div class="empty-box">额度数据暂不可用${usage?.error ? '：' + esc(usage.error) : ''}。Sidecar 将每 8 秒自动重试。</div>`;
      return;
    }
    const ag = usage.antigravity || {};
    const gFams = (ag.families || []).filter((f) => f.provider === 'gemini');
    const cFams = (ag.families || []).filter((f) => f.provider === 'claude');
    const metaLine = `${esc(ag.planName || '')} ${esc(ag.tierName || '')} · 数据源 ${esc(ag.source || '-')}`;

    container.innerHTML = `
      <div class="m-meta">${metaLine}</div>
      ${renderOrchestra(usage.orchestra)}
      ${renderFamilies('Gemini 4 家族配额', '✦', 'gemini', gFams, ag?.pools?.gemini)}
      ${renderFamilies('Claude Opus / Sonnet 5.5 配额', '◆', 'claude', cFams, ag?.pools?.claude)}
      ${renderCodex(usage.codex)}
      ${renderWorkbuddyCard(latestExtState)}
      ${renderPlusLock(usage.codex)}
      <div class="corner-foot-wrap">
        <button type="button" class="corner-foot-btn" id="btn-models-corner-ext">
          <span>扩展官方 API 池（DeepSeek / OpenAI / Kimi / 硅基流动 / 自定义）</span>
          <span class="corner-mini-pill">${latestExtState?.configuredCount ?? 0} API ↗</span>
        </button>
      </div>
      <div class="action-msg ${esc(actionMsg.kind)}" id="action-msg">${esc(actionMsg.text)}</div>`;
    bindModelsHandlers(usage);
    container.querySelector('#btn-models-corner-ext')?.addEventListener('click', () => { extSubpage = 'catalog'; setTab('providers'); });
    container.querySelector('#btn-sc-wb-toggle')?.addEventListener('click', () => { scWbExpanded = !scWbExpanded; renderModels(latestUsage); });
    container.querySelector('#btn-sc-wb-more')?.addEventListener('click', () => { scWbShowAll = !scWbShowAll; renderModels(latestUsage); });
    container.querySelectorAll('[data-sc-wb-pick]').forEach((row) => {
      row.addEventListener('click', async () => {
        const id = row.getAttribute('data-sc-wb-pick');
        if (!id) return;
        const r = await sfetch('/api/workbuddy/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultModel: id }) });
        const j = await r.json();
        if (j?.ok && j.externalProviders) { latestExtState = j.externalProviders; actionMsg = { kind: 'ok', text: `✓ WorkBuddy 默认模型已切为 ${id}` }; renderModels(latestUsage); }
      });
    });
    container.querySelectorAll('[data-sc-wb-main-eff]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const eff = btn.getAttribute('data-sc-wb-main-eff');
        if (!eff) return;
        const r = await sfetch('/api/workbuddy/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultEffort: eff }) });
        const j = await r.json();
        if (j?.ok && j.externalProviders) { latestExtState = j.externalProviders; actionMsg = { kind: 'ok', text: `✓ WorkBuddy 思考深度已设为 ${eff}` }; renderModels(latestUsage); }
      });
    });
  }

  function renderExternalProviders(extState) {
    const wb = extState?.workbuddy || {};
    const pill = document.getElementById('ext-corner-count');
    if (pill) pill.textContent = String((extState?.configuredCount ?? 0) + (wb.installed ? 1 : 0));
    const root = document.getElementById('view-providers');
    if (!root) return;
    const providers = Array.isArray(extState?.providers) ? extState.providers : [];
    if (!providers.length) {
      root.innerHTML = `<div class="empty-box">正在加载本机 WorkBuddy 与外部官方 API 池…</div>`;
      return;
    }
    if (!extCreatingCustom && !providers.some((p) => p.id === extSelectedId)) {
      extSelectedId = providers[0].id;
    }
    const sel = extCreatingCustom
      ? { id: '', name: '', tag: '自定义 OpenAI 兼容', color: '#a78bfa', protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: '', models: [], builtin: false, enabled: true, hasKey: false, keyMask: '', status: 'unconfigured', balanceText: '', lastError: '' }
      : providers.find((p) => p.id === extSelectedId) || providers[0];

    let innerHtml = '';
    if (extSubpage === 'workbuddy') {
      const catalog = Array.isArray(wb.modelCatalog) && wb.modelCatalog.length ? wb.modelCatalog : [];
      const efforts = Array.isArray(wb.supportedEfforts) && wb.supportedEfforts.length ? wb.supportedEfforts : ['low', 'medium', 'high', 'xhigh', 'max'];
      const defOpts = catalog.map((m) => `<option value="${esc(m.id)}" ${wb.defaultModel === m.id ? 'selected' : ''}>${m.featured ? '★ ' : ''}${esc(m.label)} [${esc(m.creditRate)}]</option>`).join('');
      const sOpts = catalog.map((m) => `<option value="${esc(m.id)}" ${wb.searchModel === m.id ? 'selected' : ''}>${m.featured ? '★ ' : ''}${esc(m.label)} [${esc(m.creditRate)}]</option>`).join('');
      const effBtns = efforts.map((lv) => `<button type="button" class="eff-btn ${wb.defaultEffort === lv ? 'active' : ''}" data-sc-wb-eff="${esc(lv)}">${esc(lv)}</button>`).join('');
      const ping = wb.lastPing;
      const stCls = !wb.installed ? 'err' : ping?.ok ? 'ok' : ping && !ping.ok ? 'err' : '';
      const stTxt = !wb.installed
        ? '✕ 未检测到官方 codebuddy CLI'
        : ping?.ok
          ? `✓ 官方会员已连通 · ${ping.latencyMs ?? '-'}ms · 跨重启持久免扫码`
          : ping && !ping.ok
            ? `✕ ${ping.error || '请执行 codebuddy → /login'}`
            : `● 官方 WorkBuddy Code CLI v${wb.version || '-'}（点击实测连通）`;
      innerHtml = `
        <div class="m-card ext-form">
          <div class="m-title"><span class="ext-dot" style="background:#06b6d4"></span> WorkBuddy 会员 CLI <span class="m-sub">${wb.installed ? 'v' + esc(wb.version || 'CLI') : '未安装'}</span></div>
          <div class="ext-status ${stCls}">${esc(stTxt)}</div>
          <div><div class="ext-label"><span>默认任务模型</span></div><select class="sw-select" id="sc-wb-def" style="width:100%;">${defOpts}</select></div>
          <div><div class="ext-label"><span>联网搜索模型 (workbuddy_search)</span></div><select class="sw-select" id="sc-wb-search" style="width:100%;">${sOpts}</select></div>
          <div><div class="ext-label"><span>思考深度</span></div><div class="eff-row">${effBtns}</div></div>
          <div class="ext-row-btns">
            <button type="button" class="btn-primary" id="btn-sc-wb-save">保存配置</button>
            <button type="button" class="btn-ghost" id="btn-sc-wb-ping">一键实测连通</button>
          </div>
        </div>`;
    } else if (extSubpage === 'catalog') {
      const chips = providers
        .map((p) => {
          const isAct = !extCreatingCustom && sel.id === p.id;
          const badge = p.hasKey ? (p.status === 'ok' ? (p.balanceText && p.balanceText !== '连通正常' ? p.balanceText : '✓') : p.status === 'error' ? '!' : '●') : '';
          return `<button type="button" class="ext-chip ${isAct ? 'active' : ''}" data-ext-sel="${esc(p.id)}"><span class="ext-dot" style="background:${esc(p.color)}"></span>${esc(p.shortName || p.name)}${badge ? ` <span class="corner-mini-pill">${esc(badge)}</span>` : ''}</button>`;
        })
        .join('') + `<button type="button" class="ext-chip ${extCreatingCustom ? 'active' : ''}" id="btn-ext-new">+ 自定义</button>`;

      const modelBtns = (sel.models || [])
        .map((m) => `<button type="button" class="eff-btn ${sel.defaultModel === m ? 'active' : ''}" data-ext-model="${esc(m)}">${esc(m)}</button>`)
        .join('');
      const stCls = sel.status === 'ok' ? 'ok' : sel.status === 'error' ? 'err' : '';
      const stTxt = sel.status === 'ok'
        ? `✓ 连通正常${sel.latencyMs !== null ? ' · ' + sel.latencyMs + 'ms' : ''}${sel.balanceText ? ' · ' + sel.balanceText : ''}`
        : sel.status === 'error'
          ? `✕ ${sel.lastError || '连接失败'}`
          : sel.hasKey
            ? `🔐 已加密存本机保险箱 (${sel.keyMask})`
            : '填写官方 API Key，仅存入本机 SID 加密保险箱（绝不入 Git）';

      innerHtml = `
        <div class="ext-chips">${chips}</div>
        <div class="m-card ext-form">
          <div class="m-title"><span class="ext-dot" style="background:${esc(sel.color)}"></span> ${esc(extCreatingCustom ? '添加自定义 OpenAI 兼容端点' : sel.name)} <span class="m-sub">${esc(sel.tag)}</span></div>
          ${extCreatingCustom ? `<div><div class="ext-label"><span>显示名称</span></div><input class="ext-input" id="sc-ext-name" placeholder="例如 Ollama / 腾讯云 TokenHub" /></div>` : ''}
          <div>
            <div class="ext-label"><span>API Key</span><span>${sel.hasKey ? esc(sel.keyMask) : '未配置'}</span></div>
            <input type="password" class="ext-input" id="sc-ext-key" autocomplete="off" placeholder="${sel.hasKey ? '留空则保留现有密钥' : '粘贴官网 API Key (sk-...)'}" />
          </div>
          <div style="display:grid;grid-template-columns:1fr 96px;gap:6px;">
            <div><div class="ext-label"><span>Base URL</span></div><input class="ext-input" id="sc-ext-url" value="${esc(sel.baseUrl)}" /></div>
            <div><div class="ext-label"><span>协议</span></div><select class="sw-select" id="sc-ext-proto" style="width:100%;"><option value="openai" ${sel.protocol !== 'anthropic' ? 'selected' : ''}>OpenAI</option><option value="anthropic" ${sel.protocol === 'anthropic' ? 'selected' : ''}>Anthropic</option></select></div>
          </div>
          <div>
            <div class="ext-label"><span>默认模型</span></div>
            <input class="ext-input" id="sc-ext-model" value="${esc(sel.defaultModel)}" placeholder="deepseek-chat / gpt-4.1" />
            ${modelBtns ? `<div class="eff-row" style="margin-top:5px;">${modelBtns}</div>` : ''}
          </div>
          <div class="ext-status ${stCls}">${esc(stTxt)}</div>
          <div class="ext-row-btns">
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn-primary" id="btn-sc-ext-save">保存至保险箱</button>
              ${!extCreatingCustom ? '<button type="button" class="btn-ghost" id="btn-sc-ext-test">测速/查余额</button>' : ''}
            </div>
            ${!extCreatingCustom && (sel.hasKey || !sel.builtin) ? `<button type="button" class="btn-corner-api" id="btn-sc-ext-del">${sel.builtin ? '清密钥' : '删除'}</button>` : ''}
          </div>
        </div>`;
    } else {
      const configured = providers.filter((p) => p.hasKey);
      const routeOpts = `<option value="" ${!extState.webTaskProviderId ? 'selected' : ''}>不启用（始终只用主力三模型）</option>` +
        (wb.installed ? `<option value="workbuddy-cli" ${extState.webTaskProviderId === 'workbuddy-cli' ? 'selected' : ''}>WorkBuddy Code 会员（官方 CLI）</option>` : '') +
        configured.map((p) => `<option value="${esc(p.id)}" ${extState.webTaskProviderId === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.defaultModel || '-')}</option>`).join('');
      const rows = configured.length
        ? configured.map((p) => `<div class="sess-row"><span><span class="ext-dot" style="background:${esc(p.color)}"></span> ${esc(p.name)}</span><span class="sess-meta">${esc(p.balanceText || p.status)}${p.latencyMs !== null ? ' · ' + p.latencyMs + 'ms' : ''}</span></div>`).join('')
        : '<div class="empty-box small">尚未配置任何外部官方 API 厂商</div>';

      innerHtml = `
        <div class="m-card ext-form">
          <div class="m-title">🧭 辅助外部 API 路由 <span class="m-sub">仅用于 external_model_ask</span></div>
          <select class="sw-select" id="sc-ext-route">${routeOpts}</select>
        </div>
        <div class="m-card ext-form">
          <div class="ext-row-btns"><span class="sw-title">已接入余额与延迟 (${configured.length})</span><button type="button" class="btn-ghost" id="btn-sc-ext-testall">全部刷余额</button></div>
          ${rows}
          <div class="m-meta" style="margin-top:2px;">🔒 本地保险箱：${esc(extState.vaultPath || '~/.agent-vault/external_providers.json')}</div>
        </div>`;
    }

    root.innerHTML = `
      <div class="ext-sub-head">
        <button type="button" class="btn-corner-api" id="btn-sc-ext-back">← 返回主力三模型</button>
        <div class="ext-seg">
          <button type="button" class="ext-seg-btn ${extSubpage === 'workbuddy' ? 'active' : ''}" data-ext-sub="workbuddy">WorkBuddy</button>
          <button type="button" class="ext-seg-btn ${extSubpage === 'catalog' ? 'active' : ''}" data-ext-sub="catalog">官网 API</button>
          <button type="button" class="ext-seg-btn ${extSubpage === 'telemetry' ? 'active' : ''}" data-ext-sub="telemetry">路由</button>
        </div>
      </div>
      ${innerHtml}
      <div class="action-msg ${esc(extMsg.kind)}">${esc(extMsg.text)}</div>`;

    root.querySelector('#btn-sc-ext-back')?.addEventListener('click', () => setTab('models'));
    root.querySelectorAll('[data-ext-sub]').forEach((b) => b.addEventListener('click', () => { extSubpage = b.getAttribute('data-ext-sub'); renderExternalProviders(latestExtState); }));
    root.querySelectorAll('[data-ext-sel]').forEach((b) => b.addEventListener('click', () => { extCreatingCustom = false; extSelectedId = b.getAttribute('data-ext-sel'); renderExternalProviders(latestExtState); }));
    root.querySelector('#btn-ext-new')?.addEventListener('click', () => { extCreatingCustom = true; renderExternalProviders(latestExtState); });
    root.querySelectorAll('[data-ext-model]').forEach((b) => b.addEventListener('click', () => { const inp = root.querySelector('#sc-ext-model'); if (inp) inp.value = b.getAttribute('data-ext-model') || ''; }));

    async function callExtApi(url, body, okMsg) {
      extMsg = { kind: 'pending', text: '处理中…' };
      renderExternalProviders(latestExtState);
      try {
        const r = await sfetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
        const json = await r.json();
        if (json?.ok && json.externalProviders) {
          latestExtState = json.externalProviders;
          if (json.savedId) extSelectedId = json.savedId;
          extCreatingCustom = false;
          extMsg = { kind: 'ok', text: okMsg };
        } else {
          extMsg = { kind: 'err', text: `失败：${json?.error || '未知错误'}` };
        }
      } catch (e) {
        extMsg = { kind: 'err', text: `请求失败：${e?.message || e}` };
      }
      lastExtHash = '';
      renderExternalProviders(latestExtState);
    }

    root.querySelector('#btn-sc-ext-save')?.addEventListener('click', () => {
      const payload = {
        id: extCreatingCustom ? '' : sel.id,
        name: extCreatingCustom ? (root.querySelector('#sc-ext-name')?.value || '').trim() : sel.name,
        baseUrl: (root.querySelector('#sc-ext-url')?.value || '').trim(),
        protocol: root.querySelector('#sc-ext-proto')?.value || 'openai',
        defaultModel: (root.querySelector('#sc-ext-model')?.value || '').trim(),
        enabled: true,
      };
      const k = (root.querySelector('#sc-ext-key')?.value || '').trim();
      if (k) payload.apiKey = k;
      callExtApi('/api/external-providers/save', payload, '✓ 已安全存入本机加密保险箱');
    });
    root.querySelector('#btn-sc-ext-test')?.addEventListener('click', () => callExtApi('/api/external-providers/test', { id: sel.id }, '✓ 连通性与余额检测完成'));
    root.querySelector('#btn-sc-ext-del')?.addEventListener('click', () => callExtApi('/api/external-providers/delete', { id: sel.id }, '✓ 已清理本地配置'));
    root.querySelector('#btn-sc-ext-testall')?.addEventListener('click', () => callExtApi('/api/external-providers/test', { id: 'all' }, '✓ 全部余额与测速已刷新'));
    root.querySelector('#sc-ext-route')?.addEventListener('change', (e) => callExtApi('/api/external-providers/route', { providerId: e.target.value || '' }, '✓ 辅助路由已更新'));
    root.querySelector('#btn-sc-wb-save')?.addEventListener('click', () =>
      callExtApi(
        '/api/workbuddy/config',
        { defaultModel: root.querySelector('#sc-wb-def')?.value, searchModel: root.querySelector('#sc-wb-search')?.value },
        '✓ WorkBuddy 模型配置已保存'
      )
    );
    root.querySelector('#btn-sc-wb-ping')?.addEventListener('click', () => callExtApi('/api/workbuddy/ping', {}, '✓ WorkBuddy 连通检测完成'));
    root.querySelectorAll('[data-sc-wb-eff]').forEach((b) =>
      b.addEventListener('click', () => callExtApi('/api/workbuddy/config', { defaultEffort: b.getAttribute('data-sc-wb-eff') }, '✓ WorkBuddy 思考深度已更新'))
    );
  }

  function setMsg(kind, text) {
    actionMsg = { kind, text };
    const el = document.getElementById('action-msg');
    if (el) {
      el.className = `action-msg ${kind}`;
      el.textContent = text;
    }
  }

  async function postJson(url, body) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== null) qs.set(k, String(v));
    const res = await sfetch(`${url}?${qs.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  function applyActionResult(r, okText) {
    if (r && r.ok) {
      if (r.usage) {
        latestUsage = r.usage;
        latestCodexSessions = r.usage?.codex?.recentSessions || latestCodexSessions;
        updateCapsules(r.usage);
      }
      draft.model = null;
      draft.effort = null;
      draft.max5h = null;
      draft.max7d = null;
      lastUsageHash = '';
      actionMsg = { kind: 'ok', text: okText };
      renderModels(latestUsage);
    } else {
      setMsg('err', `操作失败：${r?.error || '未知错误'}`);
    }
  }

  async function runAction(fn, pendingText, okText) {
    if (busy) return;
    busy = true;
    setMsg('pending', pendingText);
    try {
      applyActionResult(await fn(), okText);
    } catch (e) {
      setMsg('err', `请求失败：${e?.message || e}`);
    } finally {
      busy = false;
    }
  }

  function bindModelsHandlers(usage) {
    const root = document.getElementById('view-models');
    if (!root) return;
    const cx = usage?.codex;

    root.querySelector('#sel-codex-model')?.addEventListener('change', (e) => {
      draft.model = e.target.value;
      draft.effort = null; // re-derive from supported levels
      renderModels(latestUsage);
    });
    root.querySelectorAll('.eff-btn').forEach((b) => {
      b.addEventListener('click', () => {
        draft.effort = b.getAttribute('data-effort');
        renderModels(latestUsage);
      });
    });
    root.querySelector('#btn-apply-model')?.addEventListener('click', () => {
      const slug = draft.model;
      const effort = draft.effort;
      runAction(
        () => postJson('/api/codex/model', { slug, reasoningEffort: effort }),
        `正在切换 Codex 默认模型 → ${slug} · ${effort} …`,
        `✓ 已切换 Codex 默认模型为 ${slug} · ${effort}`
      );
    });

    const lockPost = (patch, okText) =>
      runAction(() => postJson('/api/codex/plus-lock', patch), '正在更新 Plus 防扣费锁设置…', okText);
    root.querySelector('#lk-enabled')?.addEventListener('change', (e) => lockPost({ enabled: e.target.checked }, e.target.checked ? '✓ 防扣费锁已启用' : '⚠ 防扣费锁已关闭'));
    root.querySelector('#lk-hud')?.addEventListener('change', (e) => lockPost({ alwaysShowHudUsage: e.target.checked }, e.target.checked ? '✓ 右上角 HUD 将常驻显示额度条' : '✓ 已取消 HUD 额度条常驻'));
    root.querySelector('#lk-credits')?.addEventListener('change', (e) => lockPost({ allowCreditsFallback: e.target.checked }, e.target.checked ? '⚠ 已允许滑入 Credits 付费余额' : '✓ 已禁止 Credits 付费余额'));
    root.querySelector('#lk-max5h')?.addEventListener('input', (e) => { draft.max5h = e.target.value; });
    root.querySelector('#lk-max7d')?.addEventListener('input', (e) => { draft.max7d = e.target.value; });
    root.querySelector('#btn-save-thr')?.addEventListener('click', () =>
      lockPost({ maxUsedPercent5h: draft.max5h, maxUsedPercent7d: draft.max7d }, `✓ 熔断阈值已保存：5h ${draft.max5h}% / 7d ${draft.max7d}%`)
    );
    root.querySelector('#btn-repair')?.addEventListener('click', () => lockPost({ repair: true }, '✓ 已尝试修复 ~/.codex/config.toml（已自动备份）'));
    void cx;
  }

  // Defer re-render while the user is interacting with form controls in the models tab.
  function modelsViewHasFocus() {
    const a = document.activeElement;
    if (!a || !/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return false;
    const v1 = document.getElementById('view-models');
    const v2 = document.getElementById('view-providers');
    return Boolean((v1 && v1.contains(a)) || (v2 && v2.contains(a)));
  }
  document.getElementById('view-models')?.addEventListener('focusout', () => {
    lastUsageHash = '';
  });
  document.getElementById('view-providers')?.addEventListener('focusout', () => {
    lastExtHash = '';
  });

  function ingestExternalProviders(extState) {
    if (!extState) return;
    latestExtState = extState;
    const pill = document.getElementById('ext-corner-count');
    if (pill) pill.textContent = String((extState.configuredCount ?? 0) + (extState.workbuddy?.installed ? 1 : 0));
    const h = JSON.stringify(extState);
    if (h === lastExtHash) return;
    if (modelsViewHasFocus()) return;
    lastExtHash = h;
    if (activeTab === 'providers') {
      renderExternalProviders(extState);
    }
  }

  // Live countdown ticker (no full re-render needed)
  setInterval(() => {
    document.querySelectorAll('.cd[data-reset]').forEach((el) => {
      const ms = el.getAttribute('data-reset');
      el.textContent = fmtCountdown(ms === '' ? null : Number(ms));
    });
  }, 1000);

  function usageHashOf(usage, sessions) {
    if (!usage) return '';
    const clone = JSON.parse(JSON.stringify(usage));
    delete clone.fetchedAt;
    if (clone.antigravity) delete clone.antigravity.fetchedAt;
    return JSON.stringify({ u: clone, s: sessions, b: busy });
  }

  function ingestUsage(usage, sessions) {
    if (!usage) return;
    latestUsage = usage;
    latestCodexSessions = Array.isArray(sessions) && sessions.length ? sessions : usage?.codex?.recentSessions || [];
    updateCapsules(usage);
    const h = usageHashOf(usage, latestCodexSessions);
    if (h === lastUsageHash) return;
    if (modelsViewHasFocus()) return; // retry on next poll
    lastUsageHash = h;
    renderModels(usage);
  }

  async function poll() {
    if (document.hidden || window.innerWidth === 0 || window.innerHeight === 0) return;
    const convId = getConvId();

    try {
      if (!convId) {
        const r = await sfetch('/api/usage', { method: 'GET', headers: { 'X-Sidecar-Background-Poll': '1' } });
        if (r.ok) ingestUsage(await r.json(), []);
        const er = await sfetch('/api/external-providers', { method: 'GET', headers: { 'X-Sidecar-Background-Poll': '1' } });
        if (er.ok) {
          const ej = await er.json();
          if (ej?.externalProviders) ingestExternalProviders(ej.externalProviders);
        }
        return;
      }
      const res = await sfetch(`/api/cockpit?conversationId=${encodeURIComponent(convId)}`, {
        method: 'GET',
        headers: { 'X-Sidecar-Background-Poll': '1' },
      });
      if (!res.ok) return;
      const snap = await res.json();
      latestSnap = snap;
      rootConversationId = snap.conversationId || convId;

      ingestExternalProviders(snap.externalProviders);
      ingestUsage(snap.usage, snap.codexSessions);

      const hashPayload = JSON.stringify({
        todo: snap.todo,
        agents: snap.agents,
        messages: snap.messages,
        active: snap.activeConversationId,
        exp: [...expandedAgents],
      });
      if (hashPayload === lastCoreHash) return;
      lastCoreHash = hashPayload;

      renderTodo(snap.todo);
      renderAgents(snap.agents || [], rootConversationId, snap.activeConversationId || convId);
      renderFeed(snap.messages || []);

      // Live update auxiliary pane tab title with Todo tick progress & active agents
      if (window.sidecar?.ui?.setTabTitle) {
        const steps = snap.todo?.steps || [];
        const done = steps.filter((s) => s.status === 'done' || s.status === 'completed').length;
        const agCount = (snap.agents || []).length;
        let tabTitle = '三模型看板';
        if (steps.length > 0 && agCount > 0) tabTitle = `Todo (${done}/${steps.length}) · ${agCount} 子对话`;
        else if (steps.length > 0) tabTitle = `Todo (${done}/${steps.length})`;
        else if (agCount > 0) tabTitle = `子对话 (${agCount})`;
        window.sidecar.ui.setTabTitle(tabTitle);
      }
    } catch {
      // ignore transient poll error
    }
  }
  void latestSnap;

  poll();
  setInterval(poll, 500);
})();
