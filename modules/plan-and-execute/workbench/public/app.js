/* ==========================================================================
   Parallel Workbench — Frontend Application (Zero-Build Vanilla ES)
   Linear DESIGN.md × DSH-Grade Parallel Multi-Model UX · Zero XSS
   ========================================================================== */

(() => {
  'use strict';

  // --------------------------------------------------------------------------
  // 1. Constants & SVG Icon Library (Zero Emojis)
  // --------------------------------------------------------------------------
  const SANDBOX_META = {
    pure_llm: { label: '纯问答', tag: 'QA', cls: 'qa' },
    read_only: { label: '只读沙箱', tag: 'RO', cls: 'ro' },
    workspace_write: { label: '工作区读写', tag: 'RW', cls: 'rw' },
    git_worktree: { label: 'Git Worktree 隔离', tag: 'WT', cls: 'wt' },
  };

  const ICONS = {
    folder: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.3 1.5h5.4A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
    popout: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V10M9.5 2.5h4v4M13.5 2.5L7.5 8.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    split: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 2.5v11" stroke="currentColor" stroke-width="1.3"/></svg>',
    trash: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.2 4.5V3.2h3.6v1.3M4.5 4.5l.6 8.3a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    shield: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l4.8 1.8v3.7c0 3-2 5.2-4.8 6.2-2.8-1-4.8-3.2-4.8-6.2V4L8 2.2z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" fill="none"/><path d="M6 8l1.4 1.4L10.3 6.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    diff: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9M5 3.5l2.2 2.2M5 3.5L2.8 5.7M11 12.5v-9M11 12.5l2.2-2.2M11 12.5L8.8 10.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    chevron: '<svg class="ic-xs tp-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    copy: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.3" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
    fork: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="3.8" r="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="11" cy="3.8" r="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="8" cy="12.2" r="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5 5.2v1.6c0 1.2 1.2 2 3 2s3-.8 3-2V5.2M8 8.8v2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" fill="none"/></svg>',
    mic: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.6" y="2.2" width="4.8" height="7.6" rx="2.4" stroke="currentColor" stroke-width="1.35" fill="none"/><path d="M3.5 7.8a4.5 4.5 0 0 0 9 0M8 12.3V14M5.8 14h4.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" fill="none"/></svg>',
    send: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8h10.8M9 3.8L13.3 8 9 12.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    stop: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor"/></svg>',
    attach: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.6 7.4L6.8 12.2a2.6 2.6 0 0 1-3.7-3.7l5.4-5.4a1.7 1.7 0 0 1 2.4 2.4l-5.1 5.1a.85.85 0 0 1-1.2-1.2l4.4-4.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" fill="none"/></svg>',
    spark: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l1.4 3.8 3.8 1.4-3.8 1.4L8 12.6 6.6 8.8 2.8 7.4l3.8-1.4L8 2.2z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" fill="none"/></svg>',
    branch: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="4.5" cy="12.5" r="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="11.5" cy="6" r="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M4.5 4.9v6.2M4.5 11.1c0-2.5 7-1.6 7-3.7" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
    swap: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.5h10M10.5 3L13 5.5 10.5 8M13 10.5H3M5.5 8L3 10.5 5.5 13" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    file: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5.2L12.5 5.8v7.7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M9 2.5v3.5h3.5" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
    refresh: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 8a5.2 5.2 0 1 1-1.4-3.5M13.2 2.8v2.6h-2.6" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    undo: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4L2.5 7l3 3M3 7h6.5a3.5 3.5 0 0 1 0 7H7" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    edit: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M11 2.8l2.2 2.2-7.6 7.6H3.4v-2.2L11 2.8z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" fill="none"/></svg>',
    plus: '<svg class="ic-xs" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };

  // --------------------------------------------------------------------------
  // 2. Application State
  // --------------------------------------------------------------------------
  const state = {
    sessions: [],
    personas: [],
    models: { workbuddy: [], codex: [], external: [], meta: {} },
    quotaSnapshot: null,
    externalProviders: null,
    sharedPlugins: null,
    defaultCwd: '',

    layout: 'single', // 'single' | 'split' | 'pure'
    prevNonPureLayout: 'single',
    sidebarCollapsed: false,
    drawerCollapsed: false,
    drawerTab: 'diff', // 'diff' | 'trajectory' | 'settings'
    drawerWidth: 340,

    paneSessionIds: [null, null],
    focusedPane: 0,
    searchQuery: '',

    // Live per-session streaming buffers (keyed by sessionId)
    streams: new Map(), // sid -> { runId, statusText, thinking, text, toolCalls: [], startedAt }
    diffs: new Map(),   // sid -> diff object
    selectedDiffFile: null,

    // Per-pane ephemeral composer drafts & attachments
    drafts: [
      { text: '', attachments: [] },
      { text: '', attachments: [] },
    ],

    // Popover contexts
    modelPopover: { open: false, paneIndex: 0, expandedProvider: null, showMoreWb: false },
    mention: { open: false, paneIndex: 0, query: '', startOffset: 0, files: [], activeIdx: 0 },

    // Web Speech API voice state
    voice: { active: false, paneIndex: 0, recognition: null, interim: '' },

    // Track rAF throttling for smooth streaming updates
    streamRafs: new Map(),
    eventSource: null,
  };

  // --------------------------------------------------------------------------
  // 3. Security, Formatting & Safe Markdown Utilities
  // --------------------------------------------------------------------------
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      const u = new URL(s, window.location.origin);
      if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') {
        return u.href;
      }
      return '';
    } catch {
      return '';
    }
  }

  function baseName(dirPath) {
    const s = String(dirPath || '').replace(/[\\/]+$/, '');
    if (!s) return '默认工作区';
    const parts = s.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || s;
  }

  function fmtLatency(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
  }

  function fmtTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    } catch {
      return '';
    }
  }

  function formatInlineMd(rawText) {
    // 1. Protect inline code spans first
    const codeTokens = [];
    let s = String(rawText || '').replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeTokens.push(`<code>${esc(code)}</code>`) - 1;
      return `\u0001INL${idx}\u0001`;
    });

    // 2. Escape ALL remaining text (Zero XSS invariant)
    s = esc(s);

    // 3. Links [label](url)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const clean = safeUrl(href.replace(/&amp;/g, '&'));
      if (!clean) return label;
      return `<a href="${esc(clean)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // 4. Bold, Italic, Strikethrough
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    // 5. Restore inline code tokens
    s = s.replace(/\u0001INL(\d+)\u0001/g, (_, idx) => codeTokens[Number(idx)] || '');
    return s;
  }

  function renderMarkdown(raw) {
    const src = String(raw || '').replace(/\r\n/g, '\n');
    if (!src.trim()) return '';

    // Extract fenced code blocks into placeholders
    const codeBlocks = [];
    const withPlaceholders = src.replace(/```([A-Za-z0-9_+#.-]*)[ \t]*\n([\s\S]*?)```/g, (_, lang, code) => {
      const cleanLang = String(lang || 'text').trim() || 'text';
      const trimmedCode = code.replace(/\n$/, '');
      const html =
        `<div class="md-code-block">` +
          `<div class="md-code-head">` +
            `<span class="md-code-lang">${esc(cleanLang)}</span>` +
            `<button type="button" class="btn-ghost-xs" data-copy-code="1">${ICONS.copy}<span>复制</span></button>` +
          `</div>` +
          `<pre><code>${esc(trimmedCode)}</code></pre>` +
        `</div>`;
      const idx = codeBlocks.push(html) - 1;
      return `\n\u0002CODEBLK${idx}\u0002\n`;
    });

    const lines = withPlaceholders.split('\n');
    const out = [];
    let i = 0;

    const isTableSep = (line) => /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line || '');
    const splitTableRow = (line) =>
      line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => formatInlineMd(c.trim()));

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      const codeMatch = line.trim().match(/^\u0002CODEBLK(\d+)\u0002$/);
      if (codeMatch) {
        out.push(codeBlocks[Number(codeMatch[1])] || '');
        i += 1;
        continue;
      }

      // Headings
      const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        out.push(`<h${level}>${formatInlineMd(hMatch[2])}</h${level}>`);
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
        out.push('<hr />');
        i += 1;
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        const bqLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          bqLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        out.push(`<blockquote>${bqLines.map((l) => formatInlineMd(l)).join('<br />')}</blockquote>`);
        continue;
      }

      // Markdown table
      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          bodyRows.push(splitTableRow(lines[i]));
          i += 1;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${bodyRows
          .map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`)
          .join('')}</tbody>`;
        out.push(`<table>${thead}${tbody}</table>`);
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(`<li>${formatInlineMd(lines[i].replace(/^\s*[-*+]\s+/, ''))}</li>`);
          i += 1;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${formatInlineMd(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
          i += 1;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\u0002CODEBLK\d+\u0002$/.test(lines[i].trim()) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*(?:---|\*\*\*|___)\s*$/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        if (lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
        pLines.push(formatInlineMd(lines[i]));
        i += 1;
      }
      if (pLines.length > 0) {
        out.push(`<p>${pLines.join('<br />')}</p>`);
      }
    }

    return out.join('');
  }

  // --------------------------------------------------------------------------
  // 4. API Helper & Toast Notifications
  // --------------------------------------------------------------------------
  async function api(url, options = {}) {
    const opts = {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function showToast(message, type = 'info', duration = 3200) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = String(message || '');
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 160ms ease, transform 160ms ease';
      setTimeout(() => el.remove(), 180);
    }, duration);
  }

  async function copyText(text, okMsg = '已复制到剪贴板') {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      showToast(okMsg, 'ok', 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = String(text || '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(okMsg, 'ok', 1800);
    }
  }

  // --------------------------------------------------------------------------
  // 5. Data Lookups & Normalization
  // --------------------------------------------------------------------------
  function getSession(id) {
    return state.sessions.find((s) => s.id === id) || null;
  }

  function getFocusedSession() {
    const sid = state.paneSessionIds[state.focusedPane] || state.paneSessionIds[0];
    return getSession(sid);
  }

  function normalizeSandboxKey(raw) {
    const s = String(raw || 'read_only').toLowerCase();
    if (s === 'worktree' || s === 'git_worktree') return 'git_worktree';
    if (s === 'pure_llm' || s === 'chat' || s === 'qa') return 'pure_llm';
    if (s === 'workspace_write' || s === 'rw') return 'workspace_write';
    return 'read_only';
  }

  function getAllModelsFlat() {
    return [
      ...(state.models.workbuddy || []),
      ...(state.models.codex || []),
      ...(state.models.external || []),
    ];
  }

  function getModelMeta(modelRef) {
    const ref = String(modelRef || '');
    const found = getAllModelsFlat().find((m) => m.ref === ref);
    if (found) return found;
    if (ref.startsWith('workbuddy:')) {
      const id = ref.slice('workbuddy:'.length);
      return { ref, engine: 'workbuddy', id, label: id, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
    }
    if (ref.startsWith('codex:')) {
      const id = ref.slice('codex:'.length);
      return { ref, engine: 'codex', id, label: id, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
    }
    if (ref.startsWith('ext:')) {
      const parts = ref.split(':');
      return { ref, engine: 'ext', id: parts.slice(2).join(':'), label: parts.slice(1).join(' · '), efforts: [] };
    }
    return { ref, engine: 'workbuddy', id: ref || 'model', label: ref || '未选择模型', efforts: ['low', 'medium', 'high'] };
  }

  function providerOfModelRef(modelRef) {
    const s = String(modelRef || '');
    if (s.startsWith('codex:')) return 'codex';
    if (s.startsWith('ext:')) return 'external';
    return 'workbuddy';
  }

  function providerDotClass(modelRef) {
    const p = providerOfModelRef(modelRef);
    if (p === 'codex') return 'q-codex';
    if (p === 'external') return 'q-gemini';
    return 'q-wb';
  }

  function getWorkbuddyQuotaView() {
    return (
      state.externalProviders?.workbuddy?.quota ||
      state.models?.meta?.workbuddyQuota ||
      state.quotaSnapshot?.workbuddy?.quota ||
      state.quotaSnapshot?.workbuddy ||
      null
    );
  }

  function isSessionRunning(session) {
    if (!session) return false;
    return Boolean(session.running || state.streams.has(session.id));
  }

  function syncUrlParams() {
    try {
      const url = new URL(window.location.href);
      if (state.paneSessionIds[0]) url.searchParams.set('session', state.paneSessionIds[0]);
      else url.searchParams.delete('session');

      if (state.layout === 'split' && state.paneSessionIds[1]) {
        url.searchParams.set('split', state.paneSessionIds[1]);
      } else {
        url.searchParams.delete('split');
      }

      if (state.layout === 'pure') url.searchParams.set('pure', '1');
      else url.searchParams.delete('pure');

      window.history.replaceState(null, '', url.toString());
    } catch {
      // ignore history errors
    }
  }

  // --------------------------------------------------------------------------
  // 6. Top Bar 4-Pool Quota Capsule Renderer (Honest WorkBuddy Quota!)
  // --------------------------------------------------------------------------
  function renderQuotaCapsule() {
    const q = state.quotaSnapshot || {};
    const agPools = q.antigravity?.pools || {};
    const orchPools = q.orchestra?.pools || {};

    const gemPct = agPools.gemini?.remainingPercent ?? orchPools.geminiRemainingPercent;
    const claudePct = agPools.claude?.remainingPercent ?? orchPools.claudeRemainingPercent;

    const gemEl = document.getElementById('qGeminiVal');
    if (gemEl) {
      if (typeof gemPct === 'number' && Number.isFinite(gemPct)) {
        gemEl.textContent = `${Math.round(gemPct)}%`;
        gemEl.className = `q-val tabular ${gemPct < 15 ? 'danger' : gemPct < 30 ? 'warn' : ''}`;
      } else {
        gemEl.textContent = '--%';
        gemEl.className = 'q-val tabular muted';
      }
    }

    const clEl = document.getElementById('qClaudeVal');
    if (clEl) {
      if (typeof claudePct === 'number' && Number.isFinite(claudePct)) {
        clEl.textContent = `${Math.round(claudePct)}%`;
        clEl.className = `q-val tabular ${claudePct < 15 ? 'danger' : claudePct < 30 ? 'warn' : ''}`;
      } else {
        clEl.textContent = '--%';
        clEl.className = 'q-val tabular muted';
      }
    }

    // Codex Plus 5h / 7d + Triple-Lock status
    const codex5h = q.codex?.quotas?.window5h?.remainingPercent ?? orchPools.codex5hRemainingPercent;
    const codex7d = q.codex?.quotas?.window7d?.remainingPercent ?? orchPools.codex7dRemainingPercent;
    const plusLock = q.codex?.plusLock || state.models?.meta?.codexGuard || {};
    const lockOpen = plusLock.circuitState === 'OPEN' || plusLock.allowedToRun === false;

    const cxEl = document.getElementById('qCodexVal');
    if (cxEl) {
      if (typeof codex5h === 'number' && typeof codex7d === 'number') {
        cxEl.textContent = `5h ${Math.round(codex5h)}% · 7d ${Math.round(codex7d)}%`;
        cxEl.className = `q-val tabular ${lockOpen || codex5h < 15 ? 'danger' : codex5h < 35 ? 'warn' : ''}`;
      } else {
        cxEl.textContent = '-- / --';
        cxEl.className = 'q-val tabular muted';
      }
    }
    const lockEl = document.getElementById('qCodexLock');
    if (lockEl) {
      lockEl.className = `q-lock ${lockOpen ? 'tripped' : ''}`;
      lockEl.title = lockOpen
        ? `Codex Triple-Lock 已熔断: ${(plusLock.blockReasons || []).join(' / ') || '配额保护中'}`
        : 'Codex Triple-Lock 保护正常（纯 Plus 订阅 · 零 API 扣费）';
    }

    // WorkBuddy Honest Quota (NEVER fabricate 10000!)
    const wbQuota = getWorkbuddyQuotaView();
    const wbEl = document.getElementById('qWorkbuddyVal');
    if (wbEl) {
      if (wbQuota && wbQuota.calibrated && typeof wbQuota.monthlyTotal === 'number' && wbQuota.monthlyTotal > 0) {
        const rem = typeof wbQuota.remaining === 'number' ? Math.round(wbQuota.remaining) : 0;
        const tot = Math.round(wbQuota.monthlyTotal);
        wbEl.textContent = `剩 ${rem} / 总 ${tot}`;
        const pct = tot > 0 ? (rem / tot) * 100 : 0;
        wbEl.className = `q-val tabular ${pct < 12 ? 'danger' : pct < 25 ? 'warn' : ''}`;
      } else {
        wbEl.textContent = '待校准';
        wbEl.className = 'q-val tabular warn';
      }
    }
  }

  // --------------------------------------------------------------------------
  // 7. Layout Mode (Single / Split / Pure) & Sidebar / Drawer Controls
  // --------------------------------------------------------------------------
  function applyLayout(nextLayout) {
    if (nextLayout === 'pure') {
      if (state.layout !== 'pure') state.prevNonPureLayout = state.layout;
      state.layout = 'pure';
    } else {
      state.layout = nextLayout === 'split' ? 'split' : 'single';
      state.prevNonPureLayout = state.layout;
    }

    document.body.classList.toggle('pure-mode', state.layout === 'pure');
    const pureBar = document.getElementById('pureModeBar');
    if (pureBar) pureBar.hidden = state.layout !== 'pure';

    const stage = document.getElementById('stage');
    const pane1 = document.getElementById('pane-1');
    const splitDiv = document.getElementById('splitDivider');
    const isSplit = state.layout === 'split';

    if (stage) stage.classList.toggle('is-split', isSplit);
    if (pane1) pane1.hidden = !isSplit;
    if (splitDiv) splitDiv.hidden = !isSplit;

    // Ensure pane 1 has a session when entering split mode
    if (isSplit && !state.paneSessionIds[1]) {
      const other = state.sessions.find((s) => s.id !== state.paneSessionIds[0]) || state.sessions[0] || null;
      state.paneSessionIds[1] = other ? other.id : null;
    }
    if (!isSplit && state.focusedPane === 1) {
      state.focusedPane = 0;
    }

    document.querySelectorAll('#layoutSwitch .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.layout === state.layout);
    });

    updatePureModeBar();
    renderAllPanes();
    renderSidebar();
    renderDrawer();
    syncUrlParams();
  }

  function updatePureModeBar() {
    const s = getFocusedSession();
    const titleEl = document.getElementById('pureModeTitle');
    const modelEl = document.getElementById('pureModeModel');
    if (titleEl) titleEl.textContent = s ? s.title : 'Parallel Workbench';
    if (modelEl) modelEl.textContent = s ? `${getModelMeta(s.modelRef).label} · ${s.effort || 'medium'}` : '';
  }

  function applySidebarCollapsed() {
    const el = document.getElementById('sidebar');
    const btn = document.getElementById('btnToggleSidebar');
    if (el) el.classList.toggle('collapsed', state.sidebarCollapsed);
    if (btn) btn.classList.toggle('active', !state.sidebarCollapsed);
  }

  function applyDrawerCollapsed() {
    const el = document.getElementById('detailsDrawer');
    const resizer = document.getElementById('drawerResizer');
    const btn = document.getElementById('btnToggleDrawer');
    if (el) {
      el.classList.toggle('collapsed', state.drawerCollapsed);
      el.style.width = `${state.drawerWidth}px`;
    }
    if (resizer) resizer.classList.toggle('hidden', state.drawerCollapsed);
    if (btn) btn.classList.toggle('active', !state.drawerCollapsed);
  }

  function setFocusedPane(paneIdx) {
    const idx = paneIdx === 1 && state.layout === 'split' ? 1 : 0;
    if (state.focusedPane === idx) return;
    state.focusedPane = idx;
    document.getElementById('pane-0')?.classList.toggle('active-pane', idx === 0);
    document.getElementById('pane-1')?.classList.toggle('active-pane', idx === 1);
    updatePureModeBar();
    renderSidebar();
    renderDrawer();
    const s = getFocusedSession();
    if (s) void fetchDiffForSession(s.id, { silent: true });
  }

  // --------------------------------------------------------------------------
  // 8. Left Rail: Workspace-Grouped Session List
  // --------------------------------------------------------------------------
  function renderSidebar() {
    const listEl = document.getElementById('sessionList');
    const statsEl = document.getElementById('sidebarStats');
    if (!listEl) return;

    const q = state.searchQuery.trim().toLowerCase();
    const sorted = [...state.sessions]
      .filter((s) => {
        if (!q) return true;
        return (
          String(s.title || '').toLowerCase().includes(q) ||
          String(s.cwd || '').toLowerCase().includes(q) ||
          String(s.modelRef || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

    if (statsEl) {
      const runningCount = state.sessions.filter(isSessionRunning).length;
      statsEl.textContent = runningCount > 0
        ? `${state.sessions.length} 个会话 · ${runningCount} 运行中`
        : `${state.sessions.length} 个会话`;
    }

    if (sorted.length === 0) {
      listEl.innerHTML = `<div class="empty-panel">${q ? '未匹配到会话' : '暂无会话，点击上方「新建会话」开始'}</div>`;
      return;
    }

    // Group by workspace basename (prefer repoRoot when in worktree so related sessions stay together)
    const groups = new Map();
    for (const s of sorted) {
      const wsKey = baseName(s.repoRoot || s.cwd);
      if (!groups.has(wsKey)) groups.set(wsKey, []);
      groups.get(wsKey).push(s);
    }

    const activeFocusedId = state.paneSessionIds[state.focusedPane];
    const splitSecondaryId = state.layout === 'split' ? state.paneSessionIds[state.focusedPane === 0 ? 1 : 0] : null;

    let html = '';
    for (const [wsName, items] of groups.entries()) {
      html += `<div class="ws-group">`;
      html +=
        `<div class="ws-group-header" title="${esc(items[0]?.repoRoot || items[0]?.cwd || '')}">` +
          `${ICONS.folder}` +
          `<span class="ws-group-name">${esc(wsName)}</span>` +
          `<span class="ws-group-count tabular">${items.length}</span>` +
        `</div>`;

      for (const s of items) {
        const running = isSessionRunning(s);
        const sb = SANDBOX_META[normalizeSandboxKey(s.sandboxMode)] || SANDBOX_META.read_only;
        const mLabel = getModelMeta(s.modelRef).label;
        const isActive = s.id === activeFocusedId;
        const isInSplit = s.id === splitSecondaryId && !isActive;

        html +=
          `<div class="session-item ${isActive ? 'active' : ''} ${isInSplit ? 'in-split' : ''}" data-sid="${esc(s.id)}">` +
            `<div class="session-row-top">` +
              `<span class="session-status-dot ${running ? 'running' : ''}"></span>` +
              `<span class="session-title">${esc(s.title || '新工作区对话')}</span>` +
            `</div>` +
            `<div class="session-row-meta">` +
              `<span class="sandbox-tag ${sb.cls}">${esc(sb.tag)}</span>` +
              `<span class="model-chip-mini">${esc(mLabel)}</span>` +
            `</div>` +
            `<div class="session-actions">` +
              `<button type="button" class="sess-act-btn" data-sess-act="popout" data-sid="${esc(s.id)}" title="在新窗口弹出">${ICONS.popout}</button>` +
              `<button type="button" class="sess-act-btn" data-sess-act="split" data-sid="${esc(s.id)}" title="在右侧分屏对比">${ICONS.split}</button>` +
              `<button type="button" class="sess-act-btn danger" data-sess-act="delete" data-sid="${esc(s.id)}" title="删除会话">${ICONS.trash}</button>` +
            `</div>` +
          `</div>`;
      }
      html += `</div>`;
    }

    listEl.innerHTML = html;
  }

  // --------------------------------------------------------------------------
  // 9. Center Stage Panes (Toolbar + Message Stream + Queue + Composer)
  // --------------------------------------------------------------------------
  function renderAllPanes() {
    renderPane(0);
    if (state.layout === 'split') {
      renderPane(1);
    }
  }

  function renderPane(paneIdx) {
    const root = document.getElementById(`pane-${paneIdx}`);
    if (!root) return;

    root.classList.toggle('active-pane', state.focusedPane === paneIdx);
    const sid = state.paneSessionIds[paneIdx];
    const session = getSession(sid);

    if (!session) {
      root.innerHTML =
        `<div class="empty-stage">` +
          `<div class="empty-stage-mark">${ICONS.spark}</div>` +
          `<h3>Parallel Workbench</h3>` +
          `<p>多模型并行对话、Git Worktree 沙箱隔离与实时 Diff 审查。新建一个会话开始工作。</p>` +
          `<button type="button" class="btn-primary" data-open-new-session="1">${ICONS.plus}<span>新建并行会话</span></button>` +
        `</div>`;
      return;
    }

    // Preserve textarea value & scroll position if re-rendering same session
    const prevTextarea = root.querySelector('.composer-textarea');
    if (prevTextarea && root.dataset.renderedSid === session.id) {
      state.drafts[paneIdx].text = prevTextarea.value;
    }
    const prevScroller = root.querySelector('.pane-messages');
    const wasNearBottom = prevScroller
      ? prevScroller.scrollHeight - prevScroller.scrollTop - prevScroller.clientHeight < 90
      : true;
    const prevScrollTop = prevScroller ? prevScroller.scrollTop : 0;

    root.dataset.renderedSid = session.id;

    const sbKey = normalizeSandboxKey(session.sandboxMode);
    const diffObj = state.diffs.get(session.id);
    const filesChanged = diffObj?.stats?.filesChanged || 0;
    const diffAdded = diffObj?.stats?.added || 0;
    const diffDeleted = diffObj?.stats?.deleted || 0;

    const personaOptions = (state.personas || [])
      .map((p) => `<option value="${esc(p.id)}" ${p.id === session.personaId ? 'selected' : ''}>${esc(p.name)}</option>`)
      .join('');

    const running = isSessionRunning(session);
    const modelMeta = getModelMeta(session.modelRef);
    const draft = state.drafts[paneIdx];
    const queue = Array.isArray(session.queue) ? session.queue : [];

    // Toolbar HTML
    const toolbarHtml =
      `<div class="pane-toolbar">` +
        `<div class="pane-tb-left">` +
          `<input type="text" class="pane-title-input" data-pane-title="${paneIdx}" value="${esc(session.title)}" title="点击重命名会话" maxlength="80" />` +
          `<button type="button" class="pill-btn" data-open-cwd="${esc(session.cwd)}" title="点击在资源管理器打开：${esc(session.cwd)}">` +
            `${ICONS.folder}<span class="trunc mono">${esc(baseName(session.cwd))}</span>` +
          `</button>` +
          (session.worktreePath && session.branch
            ? `<span class="wt-branch-chip" title="Git Worktree 隔离分支：${esc(session.worktreePath)}">${ICONS.branch} ${esc(session.branch)}</span>`
            : '') +
        `</div>` +
        `<div class="pane-tb-right">` +
          `<select class="tb-select" data-pane-sandbox="${paneIdx}" title="沙箱隔离模式">` +
            `<option value="pure_llm" ${sbKey === 'pure_llm' ? 'selected' : ''}>纯问答 (QA)</option>` +
            `<option value="read_only" ${sbKey === 'read_only' ? 'selected' : ''}>只读沙箱 (RO)</option>` +
            `<option value="workspace_write" ${sbKey === 'workspace_write' ? 'selected' : ''}>工作区读写 (RW)</option>` +
            `<option value="git_worktree" ${sbKey === 'git_worktree' ? 'selected' : ''}>Git Worktree 隔离 (WT)</option>` +
          `</select>` +
          `<select class="tb-select" data-pane-persona="${paneIdx}" title="人设模式 (Persona)">${personaOptions}</select>` +
          `<span class="cot-badge" title="严格防思维链污染：跨模型切换与历史回传均自动剥离内部 CoT">${ICONS.shield}<span>CoT 已隔离</span></span>` +
          `<button type="button" class="diff-pill ${filesChanged > 0 ? 'has-changes' : ''}" data-open-diff="${paneIdx}" title="查看右侧文件 Diff 面板">` +
            `${ICONS.diff}` +
            `<span class="tabular">Diff · ${filesChanged} 文件</span>` +
            (filesChanged > 0 ? `<span class="diff-add tabular">+${diffAdded}</span><span class="diff-del tabular">-${diffDeleted}</span>` : '') +
          `</button>` +
        `</div>` +
      `</div>`;

    // Messages HTML
    const messagesHtml = renderMessagesListHtml(session, paneIdx);

    // Queue Dock HTML
    let queueHtml = '';
    if (queue.length > 0) {
      queueHtml =
        `<div class="queue-dock">` +
          `<div class="queue-dock-title"><span>待发送队列 (${queue.length})</span><span>可随时立即插队 (Steer)</span></div>` +
          queue
            .map(
              (qItem) =>
                `<div class="queue-item">` +
                  `<span class="queue-item-text">${esc(qItem.prompt || '(附带文件)')}</span>` +
                  `<button type="button" class="btn-ghost-xs" data-queue-steer="${esc(qItem.id)}" data-pane="${paneIdx}" title="立即中止当前生成并执行此指令">立即插队</button>` +
                  `<button type="button" class="btn-ghost-xs" data-queue-del="${esc(qItem.id)}" data-pane="${paneIdx}" title="移出队列">&times;</button>` +
                `</div>`
            )
            .join('') +
        `</div>`;
    }

    // Attachments chips HTML
    const chipsHtml = draft.attachments.length > 0
      ? `<div class="composer-chips">${draft.attachments
          .map((att, idx) => {
            if (att.type === 'image' && att.dataUrl) {
              return (
                `<span class="att-chip">` +
                  `<img src="${esc(att.dataUrl)}" alt="${esc(att.name || 'image')}" />` +
                  `<span>${esc(att.name || '截图')}</span>` +
                  `<button type="button" class="att-chip-rm" data-att-rm="${idx}" data-pane="${paneIdx}" aria-label="移除">&times;</button>` +
                `</span>`
              );
            }
            return (
              `<span class="att-chip file">` +
                `${ICONS.file}` +
                `<span>@${esc(att.path || att.name || 'file')}</span>` +
                `<button type="button" class="att-chip-rm" data-att-rm="${idx}" data-pane="${paneIdx}" aria-label="移除">&times;</button>` +
              `</span>`
            );
          })
          .join('')}</div>`
      : '';

    const isRecordingHere = state.voice.active && state.voice.paneIndex === paneIdx;
    const voiceBarHtml = isRecordingHere
      ? `<div class="voice-interim-bar">` +
          `<span class="voice-wave-dot"></span>` +
          `<span>${esc(state.voice.interim ? `语音识别中：${state.voice.interim}` : '正在聆听中文语音… 再次点击麦克风或按 Alt+V 停止')}</span>` +
        `</div>`
      : '';

    // Submit actions HTML
    const submitActionsHtml = running
      ? `<button type="button" class="btn-secondary-sm" data-send-delivery="queue" data-pane="${paneIdx}" title="Enter 加入队列">加入队列</button>` +
        `<button type="button" class="btn-secondary-sm" data-send-delivery="steer" data-pane="${paneIdx}" title="Ctrl+Enter 立即中止并插队">插队 Steer</button>` +
        `<button type="button" class="btn-danger-sm" data-abort-pane="${paneIdx}" title="立即中止当前生成">${ICONS.stop}<span>停止</span></button>`
      : `<button type="button" class="send-btn" data-send-delivery="send" data-pane="${paneIdx}" title="Enter 发送 · Shift+Enter 换行">${ICONS.send}<span>发送</span></button>`;

    const composerHtml =
      `<div class="composer-wrap">` +
        queueHtml +
        `<div class="composer-box" data-composer-box="${paneIdx}">` +
          chipsHtml +
          voiceBarHtml +
          `<textarea class="composer-textarea" data-composer-input="${paneIdx}" rows="2" placeholder="${
            running
              ? '模型正在生成：Enter 加入队列，Ctrl+Enter 立即插队 Steer，@ 引用文件，Alt+V 语音输入…'
              : '输入指令… (@ 引用工作区文件 · Ctrl+V 粘贴截图 · Alt+V 语音输入 · Enter 发送)'
          }">${esc(draft.text)}</textarea>` +
          `<div class="composer-bar">` +
            `<div class="composer-bar-left">` +
              `<button type="button" class="model-trigger-btn" data-open-model-picker="${paneIdx}" title="点击切换模型与推理深度">` +
                `<span class="q-dot ${providerDotClass(session.modelRef)}"></span>` +
                `<span class="model-trigger-name">${esc(modelMeta.label)}</span>` +
                (session.effort ? `<span class="model-trigger-effort">${esc(session.effort)}</span>` : '') +
              `</button>` +
              `<button type="button" class="mic-btn ${isRecordingHere ? 'recording' : ''}" data-toggle-voice="${paneIdx}" title="中文语音输入 (Alt+V · 也支持系统 Win+H)">${ICONS.mic}</button>` +
              `<button type="button" class="icon-btn" data-trigger-mention="${paneIdx}" title="引用工作区文件 (@)">${ICONS.attach}</button>` +
            `</div>` +
            `<div class="composer-bar-right">${submitActionsHtml}</div>` +
          `</div>` +
        `</div>` +
      `</div>`;

    root.innerHTML = `${toolbarHtml}<div class="pane-messages" data-messages-box="${paneIdx}">${messagesHtml}</div>${composerHtml}`;

    // Restore textarea height & scroll
    const ta = root.querySelector('.composer-textarea');
    if (ta) autoResizeTextarea(ta);
    const scroller = root.querySelector('.pane-messages');
    if (scroller) {
      scroller.scrollTop = wasNearBottom ? scroller.scrollHeight : prevScrollTop;
    }
  }

  function renderTurnProcessHtml({ thinking, toolCalls, running, statusText, openDefault }) {
    const tools = Array.isArray(toolCalls) ? toolCalls : [];
    const hasThinking = Boolean(thinking && thinking.trim());
    if (!running && !hasThinking && tools.length === 0) return '';

    const toolCount = tools.length;
    let summaryText = '';
    if (running) {
      summaryText = statusText || (toolCount > 0 ? `正在执行工具 (${toolCount})…` : '深度思考与推理中…');
    } else if (hasThinking && toolCount > 0) {
      summaryText = `思考过程与 ${toolCount} 次工具调用`;
    } else if (toolCount > 0) {
      summaryText = `${toolCount} 次工具调用`;
    } else {
      summaryText = '思考过程 (已自动隔离，不污染后续上下文)';
    }

    const toolCardsHtml = tools.length > 0
      ? `<div class="tp-tool-list">${tools
          .map((t) => {
            const st = String(t.status || 'done').toLowerCase();
            const stCls = st === 'running' ? 'running' : st === 'error' || st === 'failed' ? 'error' : 'done';
            const stLabel = stCls === 'running' ? '运行中' : stCls === 'error' ? '失败' : '完成';
            const argsPreview = t.summary || (t.input ? (typeof t.input === 'string' ? t.input : JSON.stringify(t.input)).slice(0, 140) : '');
            const hasOut = t.output !== undefined && t.output !== null && String(t.output).trim() !== '';
            return (
              `<div class="tp-tool-card">` +
                `<button type="button" class="tp-tool-head" data-toggle-tool-out="1">` +
                  `<span class="tp-tool-name">${esc(t.name || 'tool')}</span>` +
                  `<span class="tp-tool-args">${esc(argsPreview)}</span>` +
                  `<span class="tp-tool-status ${stCls}">${stLabel}</span>` +
                `</button>` +
                (hasOut ? `<pre class="tp-tool-out" hidden>${esc(String(t.output))}</pre>` : '') +
              `</div>`
            );
          })
          .join('')}</div>`
      : '';

    return (
      `<div class="turn-process ${running ? 'is-running' : ''} ${openDefault ? 'open' : ''}">` +
        `<button type="button" class="turn-process-summary" data-toggle-tp="1">` +
          `<span class="tp-left">` +
            (running ? `<span class="tp-spinner"></span>` : ICONS.chevron) +
            `<span>${esc(summaryText)}</span>` +
          `</span>` +
          `<span class="tabular" style="font-size:11px;color:var(--ink-3)">${running ? '实时追踪' : '点击展开'}</span>` +
        `</button>` +
        `<div class="turn-process-body">` +
          (hasThinking ? `<div class="tp-thinking">${esc(thinking)}</div>` : '') +
          toolCardsHtml +
        `</div>` +
      `</div>`
    );
  }

  function renderMessagesListHtml(session, paneIdx) {
    const msgs = Array.isArray(session.messages) ? session.messages : [];
    const stream = state.streams.get(session.id) || (session.activeRun
      ? {
          runId: session.activeRun.runId,
          statusText: session.activeRun.statusText || '正在生成…',
          thinking: session.activeRun.partialThinking || '',
          text: session.activeRun.partialText || '',
          toolCalls: session.activeRun.toolCalls || [],
          modelRef: session.activeRun.modelRef || session.modelRef,
        }
      : null);

    if (msgs.length === 0 && !stream) {
      return (
        `<div class="empty-stage">` +
          `<div class="empty-stage-mark">${ICONS.spark}</div>` +
          `<h3>${esc(session.title)}</h3>` +
          `<p>当前工作区 <span class="mono">${esc(baseName(session.cwd))}</span> · 沙箱：${esc((SANDBOX_META[normalizeSandboxKey(session.sandboxMode)] || SANDBOX_META.read_only).label)}</p>` +
          `<div class="empty-hints">` +
            `<button type="button" class="hint-chip" data-quick-prompt="请先概览当前工作区目录结构并总结核心模块职责。" data-pane="${paneIdx}">概览工作区结构</button>` +
            `<button type="button" class="hint-chip" data-quick-prompt="检查当前代码潜在的并发、边界或安全风险，并给出修复建议。" data-pane="${paneIdx}">代码风险审查</button>` +
            `<button type="button" class="hint-chip" data-quick-prompt="帮我对比两个实现方案的优缺点与复杂度权衡。" data-pane="${paneIdx}">架构方案对比</button>` +
          `</div>` +
        `</div>`
      );
    }

    const parts = [];
    msgs.forEach((m, idx) => {
      if (m.role === 'system' && m.kind === 'model_switch') {
        parts.push(
          `<div class="model-switch-divider">` +
            `<span class="model-switch-pill">${ICONS.swap}<span>${esc(m.text || '已切换模型')}</span></span>` +
          `</div>`
        );
        return;
      }

      if (m.role === 'user') {
        const atts = Array.isArray(m.attachments) ? m.attachments : [];
        const attHtml = atts.length > 0
          ? `<div class="msg-attachments">${atts
              .map((a) => {
                if (a?.type === 'image' && a.dataUrl) {
                  return `<img class="msg-att-img" src="${esc(a.dataUrl)}" alt="${esc(a.name || 'image')}" />`;
                }
                const label = typeof a === 'string' ? a : (a?.path || a?.name || 'file');
                return `<span class="msg-att-chip">${ICONS.file}@${esc(label)}</span>`;
              })
              .join('')}</div>`
          : '';
        parts.push(
          `<article class="msg msg-user">` +
            `<div class="msg-user-bubble">${attHtml}${esc(m.text || '')}</div>` +
          `</article>`
        );
        return;
      }

      // Assistant message
      const modelLabel = m.modelLabel || getModelMeta(m.modelRef || session.modelRef).label;
      const lat = fmtLatency(m.latencyMs);
      const creditBadge = typeof m.creditUsed === 'number' && Number.isFinite(m.creditUsed)
        ? `<span class="msg-meta-tag tabular">${m.creditUsed === 0 ? '0 积分' : `${m.creditUsed.toFixed(2)} 积分`}</span>`
        : '';
      const tpHtml = renderTurnProcessHtml({
        thinking: m.thinking || '',
        toolCalls: m.toolCalls || [],
        running: false,
        statusText: '',
        openDefault: false,
      });

      const bodyHtml = m.error
        ? `<div class="msg-error-banner">${esc(typeof m.error === 'string' ? m.error : (m.text || '执行出错'))}</div>`
        : `<div class="msg-md">${renderMarkdown(m.text || '')}</div>` +
          (m.aborted ? `<div class="msg-aborted-tag">（本轮生成已被用户中止）</div>` : '');

      parts.push(
        `<article class="msg msg-assistant" data-msg-idx="${idx}">` +
          `<div class="msg-header">` +
            `<div class="msg-header-left">` +
              `<span class="q-dot ${providerDotClass(m.modelRef || session.modelRef)}"></span>` +
              `<span class="msg-model-badge">${esc(modelLabel)}</span>` +
              (m.effort ? `<span class="msg-meta-tag">${esc(m.effort)}</span>` : '') +
              (lat ? `<span class="msg-meta-tag tabular">${esc(lat)}</span>` : '') +
              creditBadge +
            `</div>` +
            `<div class="msg-hover-actions">` +
              `<button type="button" class="btn-ghost-xs" data-copy-msg="${idx}" data-pane="${paneIdx}" title="复制回答原文">${ICONS.copy}<span>复制</span></button>` +
              `<button type="button" class="btn-ghost-xs" data-fork-msg="${idx}" data-pane="${paneIdx}" title="从此处分叉出独立新会话">${ICONS.fork}<span>分叉 Fork</span></button>` +
            `</div>` +
          `</div>` +
          tpHtml +
          bodyHtml +
        `</article>`
      );
    });

    // Live Streaming Turn Placeholder
    if (stream) {
      const mLabel = getModelMeta(stream.modelRef || session.modelRef).label;
      const liveTpHtml = renderTurnProcessHtml({
        thinking: stream.thinking || '',
        toolCalls: stream.toolCalls || [],
        running: true,
        statusText: stream.statusText || '正在思考与生成…',
        openDefault: true,
      });
      parts.push(
        `<article class="msg msg-assistant" data-live-stream="${esc(session.id)}">` +
          `<div class="msg-header">` +
            `<div class="msg-header-left">` +
              `<span class="q-dot ${providerDotClass(stream.modelRef || session.modelRef)}"></span>` +
              `<span class="msg-model-badge">${esc(mLabel)}</span>` +
              `<span class="msg-meta-tag" style="color:var(--c-wb)">实时流式输出</span>` +
            `</div>` +
          `</div>` +
          `<div data-live-tp="${esc(session.id)}">${liveTpHtml}</div>` +
          `<div class="msg-md" data-live-md="${esc(session.id)}">${renderMarkdown(stream.text || '')}<span class="stream-caret"></span></div>` +
        `</article>`
      );
    }

    return parts.join('');
  }

  // Incremental rAF-throttled streaming DOM patch (zero flicker!)
  function scheduleLiveStreamPatch(sessionId) {
    if (state.streamRafs.has(sessionId)) return;
    const rafId = requestAnimationFrame(() => {
      state.streamRafs.delete(sessionId);
      const stream = state.streams.get(sessionId);
      if (!stream) return;

      [0, 1].forEach((paneIdx) => {
        if (state.paneSessionIds[paneIdx] !== sessionId) return;
        const paneEl = document.getElementById(`pane-${paneIdx}`);
        if (!paneEl) return;
        const liveArticle = paneEl.querySelector(`[data-live-stream="${CSS.escape(sessionId)}"]`);
        if (!liveArticle) {
          renderPane(paneIdx);
          return;
        }
        const scroller = paneEl.querySelector('.pane-messages');
        const stick = scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 100 : false;

        const tpSlot = liveArticle.querySelector(`[data-live-tp="${CSS.escape(sessionId)}"]`);
        if (tpSlot) {
          const prevOpen = tpSlot.querySelector('.turn-process')?.classList.contains('open') ?? true;
          tpSlot.innerHTML = renderTurnProcessHtml({
            thinking: stream.thinking || '',
            toolCalls: stream.toolCalls || [],
            running: true,
            statusText: stream.statusText || '正在生成…',
            openDefault: prevOpen,
          });
        }
        const mdSlot = liveArticle.querySelector(`[data-live-md="${CSS.escape(sessionId)}"]`);
        if (mdSlot) {
          mdSlot.innerHTML = `${renderMarkdown(stream.text || '')}<span class="stream-caret"></span>`;
        }
        if (scroller && stick) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      });

      // If trajectory tab is open for this focused session, keep it fresh
      if (state.drawerTab === 'trajectory' && getFocusedSession()?.id === sessionId) {
        renderDrawer();
      }
    });
    state.streamRafs.set(sessionId, rafId);
  }

  // --------------------------------------------------------------------------
  // 10. DSH Accordion Model Picker Popover
  // --------------------------------------------------------------------------
  function openModelPicker(paneIdx, anchorBtn) {
    const sid = state.paneSessionIds[paneIdx];
    const session = getSession(sid);
    if (!session) return;

    const pop = document.getElementById('modelPopover');
    if (!pop) return;

    if (state.modelPopover.open && state.modelPopover.paneIndex === paneIdx) {
      closeModelPicker();
      return;
    }

    state.modelPopover.open = true;
    state.modelPopover.paneIndex = paneIdx;
    state.modelPopover.expandedProvider = providerOfModelRef(session.modelRef);
    state.modelPopover.showMoreWb = false;

    renderModelPicker();
    pop.hidden = false;

    // Position cleanly above the trigger button
    const rect = anchorBtn.getBoundingClientRect();
    const popW = 360;
    const popH = Math.min(480, pop.scrollHeight || 420);
    const left = Math.max(10, Math.min(window.innerWidth - popW - 10, rect.left));
    const top = Math.max(10, rect.top - popH - 8);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function closeModelPicker() {
    state.modelPopover.open = false;
    const pop = document.getElementById('modelPopover');
    if (pop) pop.hidden = true;
  }

  function renderModelPicker() {
    const pop = document.getElementById('modelPopover');
    if (!pop) return;
    const sid = state.paneSessionIds[state.modelPopover.paneIndex];
    const session = getSession(sid);
    if (!session) return;

    const currentRef = session.modelRef;
    const currentEffort = session.effort || 'medium';
    const currentMeta = getModelMeta(currentRef);

    const wbModels = state.models.workbuddy || [];
    const wbFeatured = wbModels.filter((m) => m.featured !== false);
    const wbExtra = wbModels.filter((m) => m.featured === false);

    const codexModels = state.models.codex || [];
    const extModels = state.models.external || [];

    const renderEffortBar = (efforts) => {
      if (!Array.isArray(efforts) || efforts.length === 0) return '';
      return (
        `<div class="mp-effort-bar">` +
          `<span class="mp-effort-label">推理深度</span>` +
          `<div class="mp-effort-chips">${efforts
            .map(
              (ef) =>
                `<button type="button" class="effort-chip ${ef === currentEffort ? 'active' : ''}" data-pick-effort="${esc(ef)}">${esc(ef)}</button>`
            )
            .join('')}</div>` +
        `</div>`
      );
    };

    const renderModelRow = (m) => {
      const selected = m.ref === currentRef;
      const isFree = m.free || m.creditRate === '0x';
      const badge = isFree ? '0x 限免' : (m.creditRate || m.creditBadge || '');
      return (
        `<button type="button" class="mp-model-item ${selected ? 'selected' : ''}" data-pick-model="${esc(m.ref)}" ${m.available === false ? 'style="opacity:0.55"' : ''}>` +
          `<div class="mp-model-info">` +
            `<div class="mp-model-name"><span>${esc(m.label)}</span></div>` +
            `<div class="mp-model-desc">${esc(m.desc || m.vendor || '')}</div>` +
          `</div>` +
          (badge ? `<span class="mp-rate-badge ${isFree ? 'free' : ''}">${esc(badge)}</span>` : '') +
        `</button>`
      );
    };

    const providers = [
      {
        key: 'workbuddy',
        name: 'WorkBuddy 会员',
        dot: 'q-wb',
        sub: `${wbModels.length} 模型 · 官方 CLI`,
        efforts: currentMeta.engine === 'workbuddy' ? (currentMeta.efforts || ['low', 'medium', 'high', 'xhigh', 'max']) : ['low', 'medium', 'high', 'xhigh', 'max'],
        bodyHtml:
          wbFeatured.map(renderModelRow).join('') +
          (wbExtra.length > 0
            ? `<button type="button" class="mp-more-toggle" data-toggle-more-wb="1">${
                state.modelPopover.showMoreWb ? `收起扩展模型 (${wbExtra.length})` : `展开更多扩展模型 (${wbExtra.length}) ▾`
              }</button>` +
              (state.modelPopover.showMoreWb ? wbExtra.map(renderModelRow).join('') : '')
            : ''),
      },
      {
        key: 'codex',
        name: 'Codex Plus',
        dot: 'q-codex',
        sub: state.models.meta?.codexGuard?.allowedToRun === false ? '三重锁已熔断' : `${codexModels.length} 模型 · 三重锁`,
        efforts: currentMeta.engine === 'codex' ? (currentMeta.efforts || ['low', 'medium', 'high', 'xhigh', 'max']) : ['low', 'medium', 'high', 'xhigh', 'max'],
        bodyHtml:
          codexModels.length > 0
            ? codexModels.map(renderModelRow).join('')
            : `<div class="mention-empty">未检测到 Codex Plus 模型</div>`,
      },
      {
        key: 'external',
        name: '官网 API',
        dot: 'q-gemini',
        sub: `${state.models.meta?.externalConfiguredCount || 0} 家已配 Key`,
        efforts: [],
        bodyHtml:
          extModels.length > 0
            ? extModels.map(renderModelRow).join('')
            : `<div class="mention-empty">尚未配置外部官网 API Key</div>`,
      },
    ];

    pop.innerHTML =
      `<div class="mp-header">` +
        `<span>选择模型与推理深度</span>` +
        `<span style="font-size:11px;color:var(--ink-3);font-weight:400">支持对话中途无缝切换</span>` +
      `</div>` +
      `<div class="mp-body">${providers
        .map((p) => {
          const isExp = state.modelPopover.expandedProvider === p.key;
          const isActiveProv = providerOfModelRef(currentRef) === p.key;
          return (
            `<div class="mp-provider ${isExp ? 'expanded' : ''}">` +
              `<button type="button" class="mp-provider-head" data-toggle-provider="${p.key}">` +
                `<span class="mp-prov-left">` +
                  `<svg class="mp-arrow" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>` +
                  `<span class="q-dot ${p.dot}"></span>` +
                  `<span>${esc(p.name)}</span>` +
                `</span>` +
                `<span class="mp-prov-sub">${esc(p.sub)}</span>` +
              `</button>` +
              `<div class="mp-provider-body">` +
                (isActiveProv ? renderEffortBar(p.efforts) : '') +
                p.bodyHtml +
              `</div>` +
            `</div>`
          );
        })
        .join('')}</div>`;
  }

  // --------------------------------------------------------------------------
  // 11. @file Workspace Mention Autocomplete
  // --------------------------------------------------------------------------
  let mentionFetchTimer = null;

  function detectMentionTrigger(paneIdx, textarea) {
    const pos = textarea.selectionStart;
    const before = textarea.value.slice(0, pos);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) {
      closeMentionPopover();
      return;
    }
    const query = match[1] || '';
    const startOffset = pos - query.length - 1;
    state.mention.paneIndex = paneIdx;
    state.mention.query = query;
    state.mention.startOffset = startOffset;

    clearTimeout(mentionFetchTimer);
    mentionFetchTimer = setTimeout(async () => {
      const session = getSession(state.paneSessionIds[paneIdx]);
      if (!session) return;
      try {
        const res = await api(
          `/api/files?cwd=${encodeURIComponent(session.cwd)}&q=${encodeURIComponent(query)}&limit=24`
        );
        state.mention.files = Array.isArray(res.files) ? res.files : [];
        state.mention.activeIdx = 0;
        state.mention.open = true;
        renderMentionPopover(textarea);
      } catch {
        closeMentionPopover();
      }
    }, 90);
  }

  function renderMentionPopover(anchorTextarea) {
    const pop = document.getElementById('mentionPopover');
    if (!pop) return;
    if (!state.mention.open) {
      pop.hidden = true;
      return;
    }

    const files = state.mention.files;
    pop.innerHTML =
      files.length === 0
        ? `<div class="mention-empty">未找到匹配文件</div>`
        : files
            .map(
              (f, idx) =>
                `<button type="button" class="mention-item ${idx === state.mention.activeIdx ? 'active' : ''}" data-pick-mention="${idx}">` +
                  `${ICONS.file}<span>${esc(f)}</span>` +
                `</button>`
            )
            .join('');

    pop.hidden = false;
    if (anchorTextarea) {
      const rect = anchorTextarea.getBoundingClientRect();
      const popH = Math.min(240, pop.scrollHeight || 180);
      pop.style.left = `${Math.max(10, Math.min(window.innerWidth - 350, rect.left))}px`;
      pop.style.top = `${Math.max(10, rect.top - popH - 8)}px`;
    }
  }

  function closeMentionPopover() {
    state.mention.open = false;
    const pop = document.getElementById('mentionPopover');
    if (pop) pop.hidden = true;
  }

  function applyMentionSelection(idx) {
    const filePath = state.mention.files[idx];
    if (!filePath) return;
    const paneIdx = state.mention.paneIndex;
    const ta = document.querySelector(`[data-composer-input="${paneIdx}"]`);
    if (ta) {
      const start = state.mention.startOffset;
      const end = ta.selectionStart;
      const nextVal = ta.value.slice(0, start) + ta.value.slice(end);
      ta.value = nextVal;
      state.drafts[paneIdx].text = nextVal;
      ta.selectionStart = ta.selectionEnd = start;
      ta.focus();
    }
    const atts = state.drafts[paneIdx].attachments;
    if (!atts.some((a) => a.type === 'file' && a.path === filePath)) {
      atts.push({ type: 'file', path: filePath, name: filePath });
    }
    closeMentionPopover();
    renderPane(paneIdx);
    const refreshedTa = document.querySelector(`[data-composer-input="${paneIdx}"]`);
    if (refreshedTa) refreshedTa.focus();
  }

  // --------------------------------------------------------------------------
  // 12. REAL Web Speech API Voice Input (zh-CN + Alt+V + Graceful Fallback)
  // --------------------------------------------------------------------------
  function stopVoiceDictation() {
    if (state.voice.recognition) {
      try {
        state.voice.recognition.stop();
      } catch {
        // ignore
      }
    }
    const prevPane = state.voice.paneIndex;
    state.voice.active = false;
    state.voice.recognition = null;
    state.voice.interim = '';
    renderPane(prevPane);
  }

  function toggleVoiceDictation(paneIdx) {
    if (state.voice.active) {
      stopVoiceDictation();
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('当前浏览器不支持 Web Speech API；你也可以直接按 Win + H 使用 Windows 原生语音听写。', 'warn', 4500);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'zh-CN';
      rec.continuous = true;
      rec.interimResults = true;

      state.voice.active = true;
      state.voice.paneIndex = paneIdx;
      state.voice.recognition = rec;
      state.voice.interim = '';
      renderPane(paneIdx);

      rec.onresult = (event) => {
        let finalSeg = '';
        let interimSeg = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalSeg += transcript;
          } else {
            interimSeg += transcript;
          }
        }
        state.voice.interim = interimSeg;

        if (finalSeg) {
          const ta = document.querySelector(`[data-composer-input="${paneIdx}"]`);
          const cur = ta ? ta.value : state.drafts[paneIdx].text;
          const nextText = cur ? `${cur}${finalSeg}` : finalSeg;
          state.drafts[paneIdx].text = nextText;
          if (ta) {
            ta.value = nextText;
            autoResizeTextarea(ta);
          }
        }

        // Update interim bar cleanly without losing textarea focus
        const bar = document.querySelector(`#pane-${paneIdx} .voice-interim-bar span:last-child`);
        if (bar) {
          bar.textContent = interimSeg
            ? `语音识别中：${interimSeg}`
            : '正在聆听中文语音… 再次点击麦克风或按 Alt+V 停止';
        }
      };

      rec.onerror = (ev) => {
        const code = ev?.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showToast('麦克风权限被拒绝，请在浏览器地址栏允许麦克风权限（或直接使用系统 Win + H 听写）。', 'err', 4500);
        } else if (code !== 'aborted' && code !== 'no-speech') {
          showToast(`语音识别中断 (${code})，可重试或使用 Win + H 语音听写。`, 'warn', 3600);
        }
        stopVoiceDictation();
      };

      rec.onend = () => {
        if (state.voice.active) {
          stopVoiceDictation();
        }
      };

      rec.start();
    } catch (err) {
      showToast(`无法启动语音输入：${err.message || err}（可使用 Win + H）`, 'err', 4000);
      stopVoiceDictation();
    }
  }

  // --------------------------------------------------------------------------
  // 13. Right Details Drawer (Diff / Trajectory / Sandbox & Settings)
  // --------------------------------------------------------------------------
  function renderDrawer() {
    const body = document.getElementById('drawerBody');
    const ind = document.getElementById('drawerPaneIndicator');
    const diffCountBadge = document.getElementById('drawerDiffCount');
    if (!body) return;

    const session = getFocusedSession();

    document.querySelectorAll('.drawer-tab').forEach((btn) => {
      const act = btn.dataset.tab === state.drawerTab;
      btn.classList.toggle('active', act);
      btn.setAttribute('aria-selected', act ? 'true' : 'false');
    });

    if (ind) {
      ind.textContent = session
        ? `当前聚焦：${session.title} (${baseName(session.cwd)})`
        : '未选中会话';
    }

    const activeDiff = session ? state.diffs.get(session.id) : null;
    const fCount = activeDiff?.stats?.filesChanged || 0;
    if (diffCountBadge) {
      diffCountBadge.hidden = fCount === 0;
      diffCountBadge.textContent = String(fCount);
    }

    if (state.drawerTab === 'diff') {
      renderDrawerDiff(body, session, activeDiff);
    } else if (state.drawerTab === 'trajectory') {
      renderDrawerTrajectory(body, session);
    } else {
      renderDrawerSettings(body, session);
    }
  }

  function renderUnifiedDiffLines(diffText, filterPath) {
    if (!diffText || !diffText.trim()) {
      return `<div class="empty-panel">工作区暂无未提交的文本变更</div>`;
    }
    const lines = diffText.split(/\r?\n/);
    let out = [];
    let include = !filterPath;

    for (const line of lines) {
      if (line.startsWith('diff --git ')) {
        if (filterPath) {
          include = line.includes(`b/${filterPath}`) || line.includes(`a/${filterPath}`);
        } else {
          include = true;
        }
        if (include) out.push(`<div class="diff-line meta">${esc(line)}</div>`);
        continue;
      }
      if (!include) continue;
      if (line.startsWith('@@')) {
        out.push(`<div class="diff-line hunk">${esc(line)}</div>`);
      } else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('index ') || line.startsWith('new file')) {
        out.push(`<div class="diff-line meta">${esc(line)}</div>`);
      } else if (line.startsWith('+')) {
        out.push(`<div class="diff-line add">${esc(line)}</div>`);
      } else if (line.startsWith('-')) {
        out.push(`<div class="diff-line del">${esc(line)}</div>`);
      } else {
        out.push(`<div class="diff-line ctx">${esc(line)}</div>`);
      }
    }

    if (out.length === 0) {
      return `<div class="empty-panel">该文件暂无可预览的文本 Diff（可能为二进制文件或尚未保存）</div>`;
    }
    return `<div class="diff-viewer">${out.join('')}</div>`;
  }

  function renderDrawerDiff(container, session, diff) {
    if (!session) {
      container.innerHTML = `<div class="empty-panel">选择或新建会话以查看文件变更</div>`;
      return;
    }

    const files = Array.isArray(diff?.files) ? diff.files : [];
    const stats = diff?.stats || { filesChanged: 0, added: 0, deleted: 0 };

    const toolbar =
      `<div class="diff-toolbar">` +
        `<div class="diff-summary tabular">` +
          `<span>${diff?.isGitRepo === false ? '非 Git 目录' : `${stats.filesChanged} 文件`}</span>` +
          (stats.filesChanged > 0 ? `<span class="diff-add">+${stats.added}</span><span class="diff-del">-${stats.deleted}</span>` : '') +
        `</div>` +
        `<div style="display:flex;gap:4px">` +
          `<button type="button" class="btn-secondary-sm" data-refresh-diff="1">${ICONS.refresh}<span>刷新</span></button>` +
          `<button type="button" class="btn-secondary-sm" data-open-cwd="${esc(session.cwd)}">${ICONS.folder}<span>打开目录</span></button>` +
        `</div>` +
      `</div>`;

    if (diff?.isGitRepo === false) {
      container.innerHTML = `${toolbar}<div class="empty-panel">当前目录不是 Git 仓库，无法计算 Diff。可在「沙箱与设置」切换至 Git 仓库目录。</div>`;
      return;
    }

    const fileListHtml = files.length > 0
      ? `<div class="diff-file-list">` +
          (state.selectedDiffFile
            ? `<button type="button" class="btn-ghost-xs" data-select-diff-file="">显示全部文件 Diff</button>`
            : '') +
          files
            .map((f) => {
              const stCls = f.untracked ? 'untracked' : (f.status?.[0] || 'M');
              const isSel = state.selectedDiffFile === f.path;
              return (
                `<div class="diff-file-row ${isSel ? 'selected' : ''}">` +
                  `<span class="diff-st ${esc(stCls)}">${esc(f.untracked ? '??' : f.status)}</span>` +
                  `<span class="diff-file-path" data-select-diff-file="${esc(f.path)}" title="${esc(f.path)}">${esc(f.path)}</span>` +
                  `<button type="button" class="btn-ghost-xs" data-revert-file="${esc(f.path)}" title="撤销此文件修改">${ICONS.undo}<span>撤销</span></button>` +
                `</div>`
              );
            })
            .join('') +
        `</div>`
      : '';

    container.innerHTML = `${toolbar}${fileListHtml}${renderUnifiedDiffLines(diff?.diffText || '', state.selectedDiffFile)}`;
  }

  function renderDrawerTrajectory(container, session) {
    if (!session) {
      container.innerHTML = `<div class="empty-panel">选择会话以查看完整执行轨迹</div>`;
      return;
    }

    const entries = [];
    for (const m of session.messages || []) {
      if (m.role === 'system' && m.kind === 'model_switch') {
        entries.push({
          kind: 'switch',
          title: m.text || '切换模型',
          time: m.createdAt,
          detail: m.prevModelRef ? `${m.prevModelRef} → ${m.modelRef}` : m.modelRef,
        });
      }
      if (Array.isArray(m.toolCalls)) {
        for (const t of m.toolCalls) {
          entries.push({
            kind: 'tool',
            name: t.name || 'tool',
            status: t.status || 'done',
            summary: t.summary || '',
            input: t.input,
            output: t.output,
            time: t.updatedAt || m.createdAt,
          });
        }
      }
    }

    const live = state.streams.get(session.id);
    if (live && Array.isArray(live.toolCalls)) {
      for (const t of live.toolCalls) {
        entries.push({
          kind: 'tool',
          name: t.name || 'tool',
          status: t.status || 'running',
          summary: t.summary || '',
          input: t.input,
          output: t.output,
          time: t.updatedAt,
          live: true,
        });
      }
    }

    if (entries.length === 0) {
      container.innerHTML = `<div class="empty-panel">当前会话尚无工具调用或模型切换记录</div>`;
      return;
    }

    container.innerHTML =
      `<div class="traj-list">${entries
        .map((e) => {
          if (e.kind === 'switch') {
            return (
              `<div class="traj-item">` +
                `<div class="traj-head">` +
                  `<span style="display:inline-flex;align-items:center;gap:5px;color:var(--ink-1);font-weight:500">${ICONS.swap}${esc(e.title)}</span>` +
                  `<span class="traj-time tabular">${esc(fmtTime(e.time))}</span>` +
                `</div>` +
                (e.detail ? `<div class="card-sub mono">${esc(e.detail)}</div>` : '') +
              `</div>`
            );
          }
          const stCls = e.status === 'running' ? 'running' : e.status === 'error' ? 'error' : 'done';
          const inJson = e.input !== undefined ? (typeof e.input === 'string' ? e.input : JSON.stringify(e.input, null, 2)) : '';
          const outText = e.output !== undefined && e.output !== null ? String(e.output) : '';
          return (
            `<div class="traj-item">` +
              `<div class="traj-head">` +
                `<span class="tp-tool-name">${esc(e.name)}</span>` +
                `<span class="tp-tool-status ${stCls}">${e.live && stCls === 'running' ? '运行中' : stCls === 'error' ? '失败' : '完成'}</span>` +
                `<span class="traj-time tabular">${esc(fmtTime(e.time))}</span>` +
              `</div>` +
              (e.summary ? `<div class="card-sub mono">${esc(e.summary)}</div>` : '') +
              (inJson || outText
                ? `<details><summary style="font-size:11px;color:var(--ink-3);cursor:pointer">查看参数与输出</summary>` +
                    (inJson ? `<pre class="traj-pre">${esc(inJson)}</pre>` : '') +
                    (outText ? `<pre class="traj-pre" style="margin-top:4px">${esc(outText)}</pre>` : '') +
                  `</details>`
                : '') +
            `</div>`
          );
        })
        .join('')}</div>`;
  }

  function renderDrawerSettings(container, session) {
    // Card 1: Workspace & Sandbox
    const sbKey = session ? normalizeSandboxKey(session.sandboxMode) : 'read_only';
    const isWt = Boolean(session?.worktreePath);
    const wsCard = session
      ? `<div class="card">` +
          `<div class="card-head">` +
            `<span class="card-title">工作区与 Git Worktree 沙箱</span>` +
            `<span class="sandbox-tag ${(SANDBOX_META[sbKey] || SANDBOX_META.read_only).cls}">${(SANDBOX_META[sbKey] || SANDBOX_META.read_only).tag}</span>` +
          `</div>` +
          `<div class="field">` +
            `<label for="setCwdInput">当前目录 (cwd)</label>` +
            `<div class="input-row">` +
              `<input type="text" id="setCwdInput" class="input mono" value="${esc(session.cwd)}" />` +
              `<button type="button" class="btn-secondary-sm" data-set-apply-cwd="1">应用</button>` +
            `</div>` +
            `<div id="setCwdInspectHint" class="field-hint">${
              session.repoRoot
                ? `Git 仓库：${esc(baseName(session.repoRoot))} · 分支 ${esc(session.branch || 'HEAD')}`
                : '提示：切换目录或点击「检测 Git」查看仓库状态'
            }</div>` +
          `</div>` +
          `<div style="display:flex;gap:6px;flex-wrap:wrap">` +
            `<button type="button" class="btn-secondary-sm" data-set-inspect-cwd="1">检测 Git</button>` +
            (!isWt
              ? `<button type="button" class="btn-secondary-sm" data-enable-worktree="1">${ICONS.branch}<span>一键创建 Worktree 沙箱</span></button>`
              : `<button type="button" class="btn-secondary-sm" data-open-cwd="${esc(session.worktreePath)}">${ICONS.folder}<span>打开 Worktree</span></button>`) +
          `</div>` +
        `</div>`
      : '';

    // Card 2: WorkBuddy Honest Monthly Quota Calibration
    const wbQ = getWorkbuddyQuotaView() || {};
    const calibrated = Boolean(wbQ.calibrated && typeof wbQ.monthlyTotal === 'number' && wbQ.monthlyTotal > 0);
    const remPct = calibrated && wbQ.monthlyTotal > 0
      ? Math.max(0, Math.min(100, Math.round(((wbQ.remaining || 0) / wbQ.monthlyTotal) * 100)))
      : 0;

    const wbCard =
      `<div class="card">` +
        `<div class="card-head">` +
          `<span class="card-title">WorkBuddy 真实月度积分校准</span>` +
          `<span class="sandbox-tag ${calibrated ? 'ro' : 'rw'}">${calibrated ? '已校准' : '待校准'}</span>` +
        `</div>` +
        (calibrated
          ? `<div>` +
              `<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px" class="tabular">` +
                `<span>剩余 <strong>${Math.round(wbQ.remaining || 0)}</strong> / 总 ${Math.round(wbQ.monthlyTotal)}</span>` +
                `<span style="color:var(--ink-3)">本月已记 ${(wbQ.trackedUsed || 0).toFixed(1)} · 签到 +${wbQ.checkinBonus || 0}</span>` +
              `</div>` +
              `<div class="progress-track"><div class="progress-fill" style="width:${remPct}%"></div></div>` +
            `</div>`
          : `<div class="card-sub">尚未录入你的真实会员套餐额度（绝不伪造 10000 假数据）。请按下方档位或官网实际剩余填写一次：</div>`) +
        `<div class="preset-row">` +
          `<span style="font-size:11px;color:var(--ink-3);align-self:center">快速填基础：</span>` +
          [1000, 4000, 10000, 30000]
            .map((v) => `<button type="button" class="preset-btn tabular" data-wb-preset="${v}">${v}</button>`)
            .join('') +
        `</div>` +
        `<div class="field-cols">` +
          `<div class="field">` +
            `<label for="wbBaseInput">月度基础积分</label>` +
            `<input type="number" id="wbBaseInput" class="input tabular" min="1" step="1" placeholder="如 4000" value="${calibrated && wbQ.monthlyBase ? esc(wbQ.monthlyBase) : ''}" />` +
          `</div>` +
          `<div class="field">` +
            `<label for="wbRemInput">当前真实剩余</label>` +
            `<input type="number" id="wbRemInput" class="input tabular" min="0" step="1" placeholder="如 3650" value="${calibrated && typeof wbQ.remaining === 'number' ? esc(Math.round(wbQ.remaining)) : ''}" />` +
          `</div>` +
        `</div>` +
        `<div style="display:flex;gap:6px">` +
          `<button type="button" class="btn-primary" style="flex:1;height:28px;font-size:12px" data-wb-save-quota="1">保存校准</button>` +
          `<button type="button" class="btn-secondary-sm" data-wb-checkin-bonus="1">补记签到 +100</button>` +
        `</div>` +
      `</div>`;

    // Card 3: Persona Modes Manager (DSH dsh-prompt-modes)
    const personas = Array.isArray(state.personas) ? state.personas : [];
    const activePid = session?.personaId || 'default';
    const personaCard =
      `<div class="card">` +
        `<div class="card-head">` +
          `<span class="card-title">人设模式 (Persona Modes)</span>` +
          `<button type="button" class="btn-secondary-sm" data-new-persona="1">${ICONS.plus}<span>新建模式</span></button>` +
        `</div>` +
        `<div class="card-sub">点击卡片即可为当前会话切换系统提示词，支持 <code>{{cwd}}</code> 动态变量。</div>` +
        `<div class="persona-grid">${personas
          .map((p) => {
            const isAct = p.id === activePid;
            return (
              `<div class="persona-card ${isAct ? 'active' : ''}" data-apply-persona="${esc(p.id)}">` +
                `<div class="persona-card-top">` +
                  `<span class="persona-name">${esc(p.name)}</span>` +
                  `<div style="display:inline-flex;gap:2px">` +
                    `<button type="button" class="sess-act-btn" data-edit-persona="${esc(p.id)}" title="编辑模式">${ICONS.edit}</button>` +
                    (p.id !== 'default'
                      ? `<button type="button" class="sess-act-btn danger" data-del-persona="${esc(p.id)}" title="删除模式">${ICONS.trash}</button>`
                      : '') +
                  `</div>` +
                `</div>` +
                `<div class="persona-desc">${esc(p.description || p.prompt || '')}</div>` +
              `</div>`
            );
          })
          .join('')}</div>` +
      `</div>`;

    // Card 2.5: Shared Antigravity Plugins (MCP & Skills Bridge)
    const sp = state.sharedPlugins || {};
    const sharedList = Array.isArray(sp.sharedMeta) ? sp.sharedMeta : [];
    const hostOnlyList = Array.isArray(sp.hostOnlyPlugins) ? sp.hostOnlyPlugins : [];
    const sharedPluginsCard =
      `<div class="card">` +
        `<div class="card-head">` +
          `<span class="card-title">共享 Antigravity 插件</span>` +
          `<button type="button" class="btn-secondary-sm" data-sync-plugins="1">${ICONS.refresh}<span>同步插件</span></button>` +
        `</div>` +
        `<div class="card-sub">除「纯问答」外，所有沙箱模式均自动挂载以下共享 MCP 插件与 ${Number(sp.skillsCount || 0)} 项本机 Skills（并自动同步至 <code>~/.codebuddy/mcp.json</code>）：</div>` +
        `<div style="display:flex;flex-direction:column;gap:5px;margin-top:6px">` +
          sharedList
            .map(
              (m) =>
                `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:7px;background:rgba(255,255,255,0.025);border:1px solid var(--border-subtle);font-size:11.5px">` +
                  `<span style="color:var(--ink-1);font-weight:500">${esc(m.label || m.name)}</span>` +
                  `<span class="sandbox-tag ro">${esc(m.name)}</span>` +
                `</div>`
            )
            .join('') +
          (hostOnlyList.length > 0
            ? hostOnlyList
                .map(
                  (h) =>
                    `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:7px;background:rgba(245,158,11,0.05);border:1px solid rgba(245,158,11,0.18);font-size:11px">` +
                      `<span style="color:var(--ink-2)">${esc(h.name)} · ${esc(h.reason || '仅 Antigravity 宿主可用')}</span>` +
                      `<span class="sandbox-tag rw">宿主托管</span>` +
                    `</div>`
                )
                .join('')
            : '') +
        `</div>` +
      `</div>`;

    container.innerHTML = `${wsCard}${sharedPluginsCard}${wbCard}${personaCard}`;
  }

  // --------------------------------------------------------------------------
  // 14. Session & Execution Actions
  // --------------------------------------------------------------------------
  async function fetchDiffForSession(sessionId, { silent = false } = {}) {
    if (!sessionId) return;
    try {
      const res = await api(`/api/sessions/${encodeURIComponent(sessionId)}/diff`);
      if (res.diff) {
        state.diffs.set(sessionId, res.diff);
        if (state.paneSessionIds[0] === sessionId) renderPane(0);
        if (state.layout === 'split' && state.paneSessionIds[1] === sessionId) renderPane(1);
        if (getFocusedSession()?.id === sessionId) renderDrawer();
      }
    } catch (err) {
      if (!silent) showToast(`刷新 Diff 失败：${err.message}`, 'err');
    }
  }

  async function patchSession(sessionId, patch, { silentToast = true } = {}) {
    try {
      const res = await api(`/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        body: patch,
      });
      if (res.session) {
        upsertSession(res.session);
        renderSidebar();
        renderAllPanes();
        renderDrawer();
        updatePureModeBar();
        if (patch.cwd || patch.sandboxMode) {
          void fetchDiffForSession(sessionId, { silent: true });
        }
      }
      if (!silentToast) showToast('已更新会话设置', 'ok', 1800);
    } catch (err) {
      showToast(err.message || '更新会话失败', 'err');
    }
  }

  async function sendFromPane(paneIdx, delivery = 'send') {
    const sid = state.paneSessionIds[paneIdx];
    const session = getSession(sid);
    if (!session) return;

    const ta = document.querySelector(`[data-composer-input="${paneIdx}"]`);
    const prompt = String(ta ? ta.value : state.drafts[paneIdx].text || '').trim();
    const attachments = [...state.drafts[paneIdx].attachments];

    if (!prompt && attachments.length === 0) return;

    if (state.voice.active && state.voice.paneIndex === paneIdx) {
      stopVoiceDictation();
    }

    // Clear composer optimistically
    state.drafts[paneIdx] = { text: '', attachments: [] };
    if (ta) {
      ta.value = '';
      autoResizeTextarea(ta);
    }
    closeMentionPopover();

    try {
      const res = await api(`/api/sessions/${encodeURIComponent(session.id)}/send`, {
        method: 'POST',
        body: {
          prompt,
          attachments,
          delivery,
          modelRef: session.modelRef,
          effort: session.effort,
          sandboxMode: session.sandboxMode,
          personaId: session.personaId,
        },
      });
      if (res.session) {
        upsertSession(res.session);
      }
      if (res.queued) {
        showToast('已加入发送队列（可随时点击「立即插队」）', 'info', 2000);
      }
      renderSidebar();
      renderAllPanes();
    } catch (err) {
      // Restore draft on failure
      state.drafts[paneIdx] = { text: prompt, attachments };
      renderPane(paneIdx);
      showToast(`发送失败：${err.message}`, 'err', 4000);
    }
  }

  async function abortPane(paneIdx) {
    const sid = state.paneSessionIds[paneIdx];
    if (!sid) return;
    try {
      await api(`/api/sessions/${encodeURIComponent(sid)}/abort`, { method: 'POST', body: {} });
      showToast('已发送中止指令', 'warn', 1800);
    } catch (err) {
      showToast(`中止失败：${err.message}`, 'err');
    }
  }

  async function steerQueuedItem(paneIdx, qid) {
    const sid = state.paneSessionIds[paneIdx];
    const session = getSession(sid);
    if (!session) return;
    const item = (session.queue || []).find((q) => q.id === qid);
    if (!item) return;

    try {
      await api(`/api/sessions/${encodeURIComponent(sid)}/queue/${encodeURIComponent(qid)}`, { method: 'DELETE' });
      await api(`/api/sessions/${encodeURIComponent(sid)}/send`, {
        method: 'POST',
        body: {
          prompt: item.prompt,
          attachments: item.attachments || [],
          delivery: 'steer',
          modelRef: item.modelRef || session.modelRef,
          effort: item.effort || session.effort,
          sandboxMode: item.sandboxMode || session.sandboxMode,
          personaId: item.personaId || session.personaId,
        },
      });
      showToast('已中止当前轮次并立即插队执行', 'info', 2200);
    } catch (err) {
      showToast(`插队失败：${err.message}`, 'err');
    }
  }

  async function deleteSessionAction(sid) {
    const s = getSession(sid);
    if (!s) return;
    const hasWt = Boolean(s.worktreePath);
    const msg = hasWt
      ? `确认删除会话「${s.title}」并清理其 Git Worktree 沙箱目录？`
      : `确认删除会话「${s.title}」？`;
    if (!window.confirm(msg)) return;

    try {
      await api(`/api/sessions/${encodeURIComponent(sid)}`, {
        method: 'DELETE',
        body: { removeWorktree: hasWt },
      });
      showToast('会话已删除', 'ok', 1800);
    } catch (err) {
      showToast(`删除失败：${err.message}`, 'err');
    }
  }

  async function forkAtMessage(paneIdx, msgIdx) {
    const sid = state.paneSessionIds[paneIdx];
    if (!sid) return;
    try {
      const res = await api(`/api/sessions/${encodeURIComponent(sid)}/fork`, {
        method: 'POST',
        body: { messageIndex: msgIdx },
      });
      if (res.session) {
        upsertSession(res.session);
        if (state.layout === 'split') {
          state.paneSessionIds[paneIdx === 0 ? 1 : 0] = res.session.id;
        } else {
          state.paneSessionIds[0] = res.session.id;
        }
        renderSidebar();
        renderAllPanes();
        renderDrawer();
        syncUrlParams();
        showToast(`已分叉出新会话「${res.session.title}」`, 'ok', 2400);
      }
    } catch (err) {
      showToast(`分叉失败：${err.message}`, 'err');
    }
  }

  // --------------------------------------------------------------------------
  // 15. Store Mutation & SSE Real-Time Event Loop
  // --------------------------------------------------------------------------
  function upsertSession(sess) {
    if (!sess || !sess.id) return;
    const idx = state.sessions.findIndex((s) => s.id === sess.id);
    if (idx >= 0) {
      state.sessions[idx] = { ...state.sessions[idx], ...sess };
    } else {
      state.sessions.unshift(sess);
    }
    if (sess.running && sess.activeRun && !state.streams.has(sess.id)) {
      state.streams.set(sess.id, {
        runId: sess.activeRun.runId,
        statusText: sess.activeRun.statusText || '正在运行…',
        thinking: sess.activeRun.partialThinking || '',
        text: sess.activeRun.partialText || '',
        toolCalls: Array.isArray(sess.activeRun.toolCalls) ? [...sess.activeRun.toolCalls] : [],
        modelRef: sess.activeRun.modelRef || sess.modelRef,
      });
    } else if (!sess.running) {
      state.streams.delete(sess.id);
    }
  }

  function ensureStreamBuffer(sessionId, runId, modelRef) {
    let buf = state.streams.get(sessionId);
    if (!buf || (runId && buf.runId && buf.runId !== runId)) {
      buf = {
        runId: runId || '',
        statusText: '正在连接模型引擎…',
        thinking: '',
        text: '',
        toolCalls: [],
        modelRef: modelRef || getSession(sessionId)?.modelRef || '',
      };
      state.streams.set(sessionId, buf);
    }
    return buf;
  }

  function connectSse() {
    if (state.eventSource) {
      try { state.eventSource.close(); } catch {}
    }

    const dot = document.getElementById('sseStatus');
    const es = new EventSource('/api/events');
    state.eventSource = es;

    es.onopen = () => {
      if (dot) {
        dot.className = 'sse-dot online';
        dot.title = '实时事件流已连接';
      }
    };

    es.onerror = () => {
      if (dot) {
        dot.className = 'sse-dot offline';
        dot.title = '实时事件流重连中…';
      }
    };

    const on = (name, fn) => {
      es.addEventListener(name, (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          fn(data);
        } catch {
          // ignore malformed SSE payload
        }
      });
    };

    on('session_created', ({ session }) => {
      if (!session) return;
      upsertSession(session);
      if (!state.paneSessionIds[0]) state.paneSessionIds[0] = session.id;
      renderSidebar();
      renderAllPanes();
    });

    on('session_updated', ({ session }) => {
      if (!session) return;
      upsertSession(session);
      renderSidebar();
      [0, 1].forEach((i) => {
        if (state.paneSessionIds[i] === session.id) renderPane(i);
      });
      if (getFocusedSession()?.id === session.id) {
        updatePureModeBar();
        renderDrawer();
      }
    });

    on('session_deleted', ({ sessionId }) => {
      state.sessions = state.sessions.filter((s) => s.id !== sessionId);
      state.streams.delete(sessionId);
      state.diffs.delete(sessionId);
      [0, 1].forEach((i) => {
        if (state.paneSessionIds[i] === sessionId) {
          state.paneSessionIds[i] = state.sessions[0]?.id || null;
        }
      });
      renderSidebar();
      renderAllPanes();
      renderDrawer();
      syncUrlParams();
    });

    on('stream_status', ({ sessionId, runId, status, modelRef }) => {
      if (!sessionId) return;
      const buf = ensureStreamBuffer(sessionId, runId, modelRef);
      if (status) buf.statusText = status;
      const s = getSession(sessionId);
      if (s && !s.running) {
        s.running = true;
        renderSidebar();
      }
      scheduleLiveStreamPatch(sessionId);
    });

    on('stream_thinking', ({ sessionId, runId, delta, thinking }) => {
      if (!sessionId) return;
      const buf = ensureStreamBuffer(sessionId, runId);
      if (typeof thinking === 'string') buf.thinking = thinking;
      else if (typeof delta === 'string') buf.thinking += delta;
      scheduleLiveStreamPatch(sessionId);
    });

    on('stream_delta', ({ sessionId, runId, delta, text }) => {
      if (!sessionId) return;
      const buf = ensureStreamBuffer(sessionId, runId);
      if (typeof text === 'string') buf.text = text;
      else if (typeof delta === 'string') buf.text += delta;
      scheduleLiveStreamPatch(sessionId);
    });

    on('stream_tool', ({ sessionId, runId, tool, toolCalls }) => {
      if (!sessionId) return;
      const buf = ensureStreamBuffer(sessionId, runId);
      if (Array.isArray(toolCalls)) {
        buf.toolCalls = toolCalls;
      } else if (tool && tool.id) {
        const idx = buf.toolCalls.findIndex((t) => t.id === tool.id);
        if (idx >= 0) buf.toolCalls[idx] = tool;
        else buf.toolCalls.push(tool);
      }
      scheduleLiveStreamPatch(sessionId);
    });

    on('turn_done', ({ sessionId, session }) => {
      state.streams.delete(sessionId);
      if (session) upsertSession(session);
      else {
        const s = getSession(sessionId);
        if (s) s.running = false;
      }
      renderSidebar();
      [0, 1].forEach((i) => {
        if (state.paneSessionIds[i] === sessionId) renderPane(i);
      });
      if (getFocusedSession()?.id === sessionId) renderDrawer();
    });

    on('turn_aborted', ({ sessionId, session }) => {
      state.streams.delete(sessionId);
      if (session) upsertSession(session);
      else {
        const s = getSession(sessionId);
        if (s) s.running = false;
      }
      renderSidebar();
      [0, 1].forEach((i) => {
        if (state.paneSessionIds[i] === sessionId) renderPane(i);
      });
    });

    on('turn_error', ({ sessionId, error, session }) => {
      state.streams.delete(sessionId);
      if (session) upsertSession(session);
      else {
        const s = getSession(sessionId);
        if (s) s.running = false;
      }
      if (error) showToast(String(error), 'err', 4500);
      renderSidebar();
      [0, 1].forEach((i) => {
        if (state.paneSessionIds[i] === sessionId) renderPane(i);
      });
    });

    on('queue_updated', ({ sessionId, queue }) => {
      const s = getSession(sessionId);
      if (s) {
        s.queue = Array.isArray(queue) ? queue : [];
        [0, 1].forEach((i) => {
          if (state.paneSessionIds[i] === sessionId) renderPane(i);
        });
      }
    });

    on('diff_updated', ({ sessionId, diff }) => {
      if (!sessionId || !diff) return;
      state.diffs.set(sessionId, diff);
      [0, 1].forEach((i) => {
        if (state.paneSessionIds[i] === sessionId) renderPane(i);
      });
      if (getFocusedSession()?.id === sessionId && state.drawerTab === 'diff') {
        renderDrawer();
      }
    });

    on('personas_updated', ({ personas }) => {
      if (Array.isArray(personas)) {
        state.personas = personas;
        renderAllPanes();
        if (state.drawerTab === 'settings') renderDrawer();
      }
    });

    on('quota_updated', ({ quotaSnapshot, externalProviders, models }) => {
      if (quotaSnapshot) state.quotaSnapshot = quotaSnapshot;
      if (externalProviders) state.externalProviders = externalProviders;
      if (models) state.models = models;
      renderQuotaCapsule();
      if (state.modelPopover.open) renderModelPicker();
      if (state.drawerTab === 'settings') renderDrawer();
    });
  }

  // --------------------------------------------------------------------------
  // 16. Modals (New Session & Persona Editor)
  // --------------------------------------------------------------------------
  function openNewSessionModal() {
    const modal = document.getElementById('newSessionModal');
    if (!modal) return;
    const focused = getFocusedSession();
    document.getElementById('nsTitle').value = '';
    document.getElementById('nsCwd').value = focused?.repoRoot || focused?.cwd || state.defaultCwd || '';
    document.getElementById('nsCwdStatus').textContent = '';
    document.getElementById('nsCwdStatus').className = 'field-hint';

    // Populate model options
    const modelSel = document.getElementById('nsModel');
    const all = getAllModelsFlat();
    const defRef = focused?.modelRef || all[0]?.ref || 'workbuddy:deepseek-v4-pro';
    modelSel.innerHTML = all
      .map((m) => `<option value="${esc(m.ref)}" ${m.ref === defRef ? 'selected' : ''}>${esc(m.label)} (${esc(m.creditRate || m.engine)})</option>`)
      .join('');

    // Populate persona options
    const pSel = document.getElementById('nsPersona');
    pSel.innerHTML = (state.personas || [])
      .map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`)
      .join('');

    modal.hidden = false;
    document.getElementById('nsTitle').focus();
  }

  function openPersonaModal(persona = null) {
    const modal = document.getElementById('personaModal');
    if (!modal) return;
    document.getElementById('personaModalTitle').textContent = persona ? '编辑人设模式' : '新建人设模式';
    document.getElementById('pmId').value = persona?.id || '';
    document.getElementById('pmName').value = persona?.name || '';
    document.getElementById('pmDesc').value = persona?.description || '';
    document.getElementById('pmPrompt').value = persona?.prompt || '';
    modal.hidden = false;
    document.getElementById('pmName').focus();
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }

  // --------------------------------------------------------------------------
  // 17. File Paste / Drag-Drop & Textarea Autosize Helpers
  // --------------------------------------------------------------------------
  function autoResizeTextarea(ta) {
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(200, Math.max(44, ta.scrollHeight))}px`;
  }

  function handleFilesAddedToPane(paneIdx, fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    for (const file of files.slice(0, 6)) {
      if (file.type && file.type.startsWith('image/')) {
        if (file.size > 4 * 1024 * 1024) {
          showToast(`图片 ${file.name} 超过 4MB 限制`, 'warn');
          continue;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const kb = Math.max(1, Math.round(file.size / 1024));
          state.drafts[paneIdx].attachments.push({
            type: 'image',
            name: file.name || `screenshot-${Date.now()}.png`,
            mimeType: file.type,
            dataUrl: String(reader.result || ''),
            // Safe text content marker so CLI engines never try to read screenshot name from disk
            content: `[已附带截图图片: ${file.name || 'screenshot.png'} (${kb} KB, ${file.type})]`,
          });
          renderPane(paneIdx);
        };
        reader.readAsDataURL(file);
      } else {
        if (file.size > 128 * 1024) {
          showToast(`文件 ${file.name} 超过 128KB，建议使用 @ 引用工作区路径`, 'warn');
          continue;
        }
        const reader = new FileReader();
        reader.onload = () => {
          state.drafts[paneIdx].attachments.push({
            type: 'file_content',
            name: file.name,
            path: file.name,
            content: String(reader.result || '').slice(0, 65536),
          });
          renderPane(paneIdx);
        };
        reader.readAsText(file);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 18. Global Event Delegation & Drawer Resizing
  // --------------------------------------------------------------------------
  function bindEvents() {
    // Top bar controls
    document.getElementById('btnToggleSidebar')?.addEventListener('click', () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      applySidebarCollapsed();
    });

    document.getElementById('btnToggleDrawer')?.addEventListener('click', () => {
      state.drawerCollapsed = !state.drawerCollapsed;
      applyDrawerCollapsed();
    });

    document.getElementById('layoutSwitch')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-layout]');
      if (!btn) return;
      applyLayout(btn.dataset.layout);
    });

    document.getElementById('btnExitPure')?.addEventListener('click', () => {
      applyLayout(state.prevNonPureLayout || 'single');
    });

    document.getElementById('btnPopoutActive')?.addEventListener('click', () => {
      const s = getFocusedSession();
      if (!s) return showToast('请先选择一个会话', 'warn');
      window.open(`/?session=${encodeURIComponent(s.id)}`, '_blank', 'width=1280,height=860');
    });

    document.getElementById('qWorkbuddy')?.addEventListener('click', () => {
      state.drawerCollapsed = false;
      state.drawerTab = 'settings';
      applyDrawerCollapsed();
      renderDrawer();
    });

    document.getElementById('btnRefreshQuota')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.classList.add('spinning');
      try {
        const res = await api('/api/quota/refresh', { method: 'POST', body: {} });
        if (res.quotaSnapshot) state.quotaSnapshot = res.quotaSnapshot;
        if (res.externalProviders) state.externalProviders = res.externalProviders;
        if (res.models) state.models = res.models;
        renderQuotaCapsule();
        showToast('四池配额已刷新', 'ok', 1800);
      } catch (err) {
        showToast(`刷新失败：${err.message}`, 'err');
      } finally {
        btn.classList.remove('spinning');
      }
    });

    // Sidebar controls
    document.getElementById('btnNewSession')?.addEventListener('click', openNewSessionModal);

    document.getElementById('sessionSearch')?.addEventListener('input', (e) => {
      state.searchQuery = e.target.value || '';
      renderSidebar();
    });

    document.getElementById('sessionList')?.addEventListener('click', (e) => {
      const actBtn = e.target.closest('[data-sess-act]');
      if (actBtn) {
        e.stopPropagation();
        const act = actBtn.dataset.sessAct;
        const sid = actBtn.dataset.sid;
        if (act === 'popout') {
          window.open(`/?session=${encodeURIComponent(sid)}`, '_blank', 'width=1280,height=860');
        } else if (act === 'split') {
          if (state.layout !== 'split') {
            if (!state.paneSessionIds[0]) state.paneSessionIds[0] = sid;
            state.paneSessionIds[1] = sid;
            applyLayout('split');
            setFocusedPane(1);
          } else {
            const targetPane = state.paneSessionIds[0] === sid ? 0 : 1;
            state.paneSessionIds[targetPane] = sid;
            setFocusedPane(targetPane);
            renderAllPanes();
            syncUrlParams();
          }
          void fetchDiffForSession(sid, { silent: true });
        } else if (act === 'delete') {
          void deleteSessionAction(sid);
        }
        return;
      }

      const item = e.target.closest('.session-item');
      if (!item) return;
      const sid = item.dataset.sid;
      state.paneSessionIds[state.focusedPane] = sid;
      renderSidebar();
      renderPane(state.focusedPane);
      updatePureModeBar();
      renderDrawer();
      syncUrlParams();
      void fetchDiffForSession(sid, { silent: true });
    });

    // Stage delegation (both Pane 0 and Pane 1)
    const stage = document.getElementById('stage');
    stage?.addEventListener('mousedown', (e) => {
      const paneEl = e.target.closest('.pane');
      if (paneEl) setFocusedPane(Number(paneEl.dataset.pane || 0));
    });

    stage?.addEventListener('click', async (e) => {
      const target = e.target;

      if (target.closest('[data-open-new-session]')) {
        openNewSessionModal();
        return;
      }

      const cwdBtn = target.closest('[data-open-cwd]');
      if (cwdBtn) {
        try {
          await api('/api/open-path', { method: 'POST', body: { path: cwdBtn.dataset.openCwd } });
          showToast('已在资源管理器中打开目录', 'ok', 1600);
        } catch (err) {
          showToast(`打开目录失败：${err.message}`, 'err');
        }
        return;
      }

      const diffBtn = target.closest('[data-open-diff]');
      if (diffBtn) {
        setFocusedPane(Number(diffBtn.dataset.openDiff));
        state.drawerCollapsed = false;
        state.drawerTab = 'diff';
        applyDrawerCollapsed();
        const s = getFocusedSession();
        if (s) await fetchDiffForSession(s.id, { silent: true });
        renderDrawer();
        return;
      }

      const tpBtn = target.closest('[data-toggle-tp]');
      if (tpBtn) {
        tpBtn.closest('.turn-process')?.classList.toggle('open');
        return;
      }

      const toolOutBtn = target.closest('[data-toggle-tool-out]');
      if (toolOutBtn) {
        const pre = toolOutBtn.parentElement?.querySelector('.tp-tool-out');
        if (pre) pre.hidden = !pre.hidden;
        return;
      }

      const copyCodeBtn = target.closest('[data-copy-code]');
      if (copyCodeBtn) {
        const codeText = copyCodeBtn.closest('.md-code-block')?.querySelector('pre code')?.textContent || '';
        void copyText(codeText, '代码已复制');
        return;
      }

      const copyMsgBtn = target.closest('[data-copy-msg]');
      if (copyMsgBtn) {
        const paneIdx = Number(copyMsgBtn.dataset.pane);
        const msgIdx = Number(copyMsgBtn.dataset.copyMsg);
        const s = getSession(state.paneSessionIds[paneIdx]);
        const msg = s?.messages?.[msgIdx];
        if (msg) void copyText(msg.text || '', '回答已复制');
        return;
      }

      const forkBtn = target.closest('[data-fork-msg]');
      if (forkBtn) {
        void forkAtMessage(Number(forkBtn.dataset.pane), Number(forkBtn.dataset.forkMsg));
        return;
      }

      const quickBtn = target.closest('[data-quick-prompt]');
      if (quickBtn) {
        const paneIdx = Number(quickBtn.dataset.pane);
        state.drafts[paneIdx].text = quickBtn.dataset.quickPrompt;
        renderPane(paneIdx);
        void sendFromPane(paneIdx, 'send');
        return;
      }

      const modelBtn = target.closest('[data-open-model-picker]');
      if (modelBtn) {
        e.stopPropagation();
        openModelPicker(Number(modelBtn.dataset.openModelPicker), modelBtn);
        return;
      }

      const voiceBtn = target.closest('[data-toggle-voice]');
      if (voiceBtn) {
        toggleVoiceDictation(Number(voiceBtn.dataset.toggleVoice));
        return;
      }

      const mentionBtn = target.closest('[data-trigger-mention]');
      if (mentionBtn) {
        const paneIdx = Number(mentionBtn.dataset.triggerMention);
        const ta = document.querySelector(`[data-composer-input="${paneIdx}"]`);
        if (ta) {
          const val = ta.value;
          const prefix = val && !/\s$/.test(val) ? ' @' : '@';
          ta.value = val + prefix;
          state.drafts[paneIdx].text = ta.value;
          ta.focus();
          ta.selectionStart = ta.selectionEnd = ta.value.length;
          detectMentionTrigger(paneIdx, ta);
        }
        return;
      }

      const rmAtt = target.closest('[data-att-rm]');
      if (rmAtt) {
        const paneIdx = Number(rmAtt.dataset.pane);
        const idx = Number(rmAtt.dataset.attRm);
        state.drafts[paneIdx].attachments.splice(idx, 1);
        renderPane(paneIdx);
        return;
      }

      const sendBtn = target.closest('[data-send-delivery]');
      if (sendBtn) {
        void sendFromPane(Number(sendBtn.dataset.pane), sendBtn.dataset.sendDelivery);
        return;
      }

      const abortBtn = target.closest('[data-abort-pane]');
      if (abortBtn) {
        void abortPane(Number(abortBtn.dataset.abortPane));
        return;
      }

      const qSteer = target.closest('[data-queue-steer]');
      if (qSteer) {
        void steerQueuedItem(Number(qSteer.dataset.pane), qSteer.dataset.queueSteer);
        return;
      }

      const qDel = target.closest('[data-queue-del]');
      if (qDel) {
        const sid = state.paneSessionIds[Number(qDel.dataset.pane)];
        if (sid) {
          try {
            await api(`/api/sessions/${encodeURIComponent(sid)}/queue/${encodeURIComponent(qDel.dataset.queueDel)}`, {
              method: 'DELETE',
            });
          } catch (err) {
            showToast(err.message, 'err');
          }
        }
      }
    });

    // Stage change events (title rename, sandbox switch, persona switch)
    stage?.addEventListener('change', (e) => {
      const titleInp = e.target.closest('[data-pane-title]');
      if (titleInp) {
        const sid = state.paneSessionIds[Number(titleInp.dataset.paneTitle)];
        const val = titleInp.value.trim();
        if (sid && val) void patchSession(sid, { title: val });
        return;
      }

      const sbSel = e.target.closest('[data-pane-sandbox]');
      if (sbSel) {
        const sid = state.paneSessionIds[Number(sbSel.dataset.paneSandbox)];
        if (sid) void patchSession(sid, { sandboxMode: sbSel.value }, { silentToast: false });
        return;
      }

      const pSel = e.target.closest('[data-pane-persona]');
      if (pSel) {
        const sid = state.paneSessionIds[Number(pSel.dataset.panePersona)];
        if (sid) void patchSession(sid, { personaId: pSel.value });
      }
    });

    // Composer input, keydown, paste & drag-drop
    stage?.addEventListener('input', (e) => {
      const ta = e.target.closest('[data-composer-input]');
      if (!ta) return;
      const paneIdx = Number(ta.dataset.composerInput);
      state.drafts[paneIdx].text = ta.value;
      autoResizeTextarea(ta);
      detectMentionTrigger(paneIdx, ta);
    });

    stage?.addEventListener('keydown', (e) => {
      const ta = e.target.closest('[data-composer-input]');
      if (!ta) return;
      const paneIdx = Number(ta.dataset.composerInput);

      // Handle @file mention keyboard navigation first
      if (state.mention.open && state.mention.paneIndex === paneIdx) {
        const len = state.mention.files.length;
        if (e.key === 'ArrowDown' && len > 0) {
          e.preventDefault();
          state.mention.activeIdx = (state.mention.activeIdx + 1) % len;
          renderMentionPopover(ta);
          return;
        }
        if (e.key === 'ArrowUp' && len > 0) {
          e.preventDefault();
          state.mention.activeIdx = (state.mention.activeIdx - 1 + len) % len;
          renderMentionPopover(ta);
          return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && len > 0) {
          e.preventDefault();
          applyMentionSelection(state.mention.activeIdx);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMentionPopover();
          return;
        }
      }

      if (e.isComposing) return;

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        const s = getSession(state.paneSessionIds[paneIdx]);
        void sendFromPane(paneIdx, isSessionRunning(s) ? 'steer' : 'send');
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const s = getSession(state.paneSessionIds[paneIdx]);
        void sendFromPane(paneIdx, isSessionRunning(s) ? 'queue' : 'send');
      }
    });

    stage?.addEventListener('paste', (e) => {
      const ta = e.target.closest('[data-composer-input]');
      if (!ta) return;
      const items = Array.from(e.clipboardData?.items || []);
      const imgFiles = items
        .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter(Boolean);
      if (imgFiles.length > 0) {
        e.preventDefault();
        handleFilesAddedToPane(Number(ta.dataset.composerInput), imgFiles);
      }
    });

    stage?.addEventListener('dragover', (e) => {
      const box = e.target.closest('[data-composer-box]');
      if (!box) return;
      e.preventDefault();
      box.classList.add('drag-over');
    });

    stage?.addEventListener('dragleave', (e) => {
      const box = e.target.closest('[data-composer-box]');
      if (!box) return;
      box.classList.remove('drag-over');
    });

    stage?.addEventListener('drop', (e) => {
      const box = e.target.closest('[data-composer-box]');
      if (!box) return;
      e.preventDefault();
      box.classList.remove('drag-over');
      if (e.dataTransfer?.files?.length) {
        handleFilesAddedToPane(Number(box.dataset.composerBox), e.dataTransfer.files);
      }
    });

    // Floating Model Picker Popover events
    document.getElementById('modelPopover')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const provBtn = e.target.closest('[data-toggle-provider]');
      if (provBtn) {
        const key = provBtn.dataset.toggleProvider;
        state.modelPopover.expandedProvider = state.modelPopover.expandedProvider === key ? null : key;
        renderModelPicker();
        return;
      }

      if (e.target.closest('[data-toggle-more-wb]')) {
        state.modelPopover.showMoreWb = !state.modelPopover.showMoreWb;
        renderModelPicker();
        return;
      }

      const efBtn = e.target.closest('[data-pick-effort]');
      if (efBtn) {
        const sid = state.paneSessionIds[state.modelPopover.paneIndex];
        if (sid) {
          void patchSession(sid, { effort: efBtn.dataset.pickEffort });
          renderModelPicker();
        }
        return;
      }

      const modelBtn = e.target.closest('[data-pick-model]');
      if (modelBtn) {
        const sid = state.paneSessionIds[state.modelPopover.paneIndex];
        const nextRef = modelBtn.dataset.pickModel;
        if (sid && nextRef) {
          void patchSession(sid, { modelRef: nextRef });
          closeModelPicker();
        }
      }
    });

    // Mention Popover click
    document.getElementById('mentionPopover')?.addEventListener('click', (e) => {
      const item = e.target.closest('[data-pick-mention]');
      if (item) applyMentionSelection(Number(item.dataset.pickMention));
    });

    // Right Drawer Tabs & Body Delegation
    document.querySelector('.drawer-tabs')?.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-tab]');
      if (!tab) return;
      state.drawerTab = tab.dataset.tab;
      renderDrawer();
      if (state.drawerTab === 'diff') {
        const s = getFocusedSession();
        if (s) void fetchDiffForSession(s.id, { silent: true });
      }
    });

    document.getElementById('drawerBody')?.addEventListener('click', async (e) => {
      const s = getFocusedSession();
      const target = e.target;

      if (target.closest('[data-refresh-diff]')) {
        if (s) {
          await fetchDiffForSession(s.id);
          showToast('Diff 已刷新', 'ok', 1400);
        }
        return;
      }

      const cwdBtn = target.closest('[data-open-cwd]');
      if (cwdBtn) {
        try {
          await api('/api/open-path', { method: 'POST', body: { path: cwdBtn.dataset.openCwd } });
        } catch (err) {
          showToast(err.message, 'err');
        }
        return;
      }

      const selDiff = target.closest('[data-select-diff-file]');
      if (selDiff) {
        const p = selDiff.dataset.selectDiffFile || null;
        state.selectedDiffFile = state.selectedDiffFile === p ? null : p;
        renderDrawer();
        return;
      }

      const revBtn = target.closest('[data-revert-file]');
      if (revBtn && s) {
        const relPath = revBtn.dataset.revertFile;
        if (!window.confirm(`确认撤销文件「${relPath}」的本地修改？此操作不可恢复。`)) return;
        try {
          await api(`/api/sessions/${encodeURIComponent(s.id)}/revert`, {
            method: 'POST',
            body: { path: relPath },
          });
          showToast(`已撤销 ${relPath}`, 'ok', 2000);
        } catch (err) {
          showToast(`撤销失败：${err.message}`, 'err');
        }
        return;
      }

      if (target.closest('[data-set-inspect-cwd]')) {
        const cwdVal = document.getElementById('setCwdInput')?.value?.trim();
        const hintEl = document.getElementById('setCwdInspectHint');
        try {
          const res = await api('/api/workspace/inspect', { method: 'POST', body: { cwd: cwdVal } });
          const ws = res.workspace || {};
          if (hintEl) {
            hintEl.className = `field-hint ${ws.valid ? 'ok' : 'err'}`;
            hintEl.textContent = ws.valid
              ? ws.isGitRepo
                ? `有效 Git 仓库 · 分支 ${ws.branch} (${ws.headSha})`
                : '有效目录（非 Git 仓库，不支持 Worktree 与 Diff）'
              : ws.error || '目录无效';
          }
        } catch (err) {
          if (hintEl) {
            hintEl.className = 'field-hint err';
            hintEl.textContent = err.message;
          }
        }
        return;
      }

      if (target.closest('[data-set-apply-cwd]') && s) {
        const cwdVal = document.getElementById('setCwdInput')?.value?.trim();
        if (cwdVal) await patchSession(s.id, { cwd: cwdVal }, { silentToast: false });
        return;
      }

      if (target.closest('[data-enable-worktree]') && s) {
        await patchSession(s.id, { sandboxMode: 'git_worktree' }, { silentToast: false });
        return;
      }

      // WorkBuddy Quota Calibration
      const presetBtn = target.closest('[data-wb-preset]');
      if (presetBtn) {
        const baseInp = document.getElementById('wbBaseInput');
        if (baseInp) baseInp.value = presetBtn.dataset.wbPreset;
        return;
      }

      if (target.closest('[data-wb-save-quota]')) {
        const baseVal = Number(document.getElementById('wbBaseInput')?.value);
        const remRaw = document.getElementById('wbRemInput')?.value;
        const body = {};
        if (Number.isFinite(baseVal) && baseVal > 0) body.monthlyBase = baseVal;
        if (remRaw !== '' && Number.isFinite(Number(remRaw)) && Number(remRaw) >= 0) body.remaining = Number(remRaw);
        if (!body.monthlyBase) {
          showToast('请先填写有效的月度基础积分（如 1000 / 4000 / 10000）', 'warn');
          return;
        }
        try {
          await api('/api/workbuddy/quota', { method: 'POST', body });
          showToast('WorkBuddy 月度积分校准已保存', 'ok');
        } catch (err) {
          showToast(`校准失败：${err.message}`, 'err');
        }
        return;
      }

      if (target.closest('[data-wb-checkin-bonus]')) {
        const wbQ = getWorkbuddyQuotaView() || {};
        const nextBonus = (Number(wbQ.checkinBonus) || 0) + 100;
        try {
          await api('/api/workbuddy/quota', { method: 'POST', body: { checkinBonus: nextBonus } });
          showToast(`已补记签到 +100（本月累计签到 +${nextBonus}）`, 'ok');
        } catch (err) {
          showToast(`补记失败：${err.message}`, 'err');
        }
        return;
      }

      // Re-sync Shared Antigravity Plugins
      if (target.closest('[data-sync-plugins]')) {
        try {
          const res = await api('/api/plugins/sync', { method: 'POST', body: {} });
          if (res.sharedPlugins) {
            state.sharedPlugins = res.sharedPlugins;
            renderDrawer();
          }
          showToast(`已同步 ${res.sharedPlugins?.sharedServerNames?.length || 0} 个共享 MCP 与 ${res.sharedPlugins?.skillsCount || 0} 项 Skills`, 'ok');
        } catch (err) {
          showToast(`插件同步失败：${err.message}`, 'err');
        }
        return;
      }

      // Persona Modes Manager
      if (target.closest('[data-new-persona]')) {
        openPersonaModal(null);
        return;
      }

      const editP = target.closest('[data-edit-persona]');
      if (editP) {
        e.stopPropagation();
        const found = state.personas.find((p) => p.id === editP.dataset.editPersona);
        if (found) openPersonaModal(found);
        return;
      }

      const delP = target.closest('[data-del-persona]');
      if (delP) {
        e.stopPropagation();
        const pid = delP.dataset.delPersona;
        if (!window.confirm('确认删除该人设模式？')) return;
        try {
          await api(`/api/personas/${encodeURIComponent(pid)}`, { method: 'DELETE' });
          showToast('人设模式已删除', 'ok', 1800);
        } catch (err) {
          showToast(err.message, 'err');
        }
        return;
      }

      const applyP = target.closest('[data-apply-persona]');
      if (applyP && s) {
        await patchSession(s.id, { personaId: applyP.dataset.applyPersona });
        showToast('已切换当前会话人设模式', 'ok', 1600);
      }
    });

    // Modals close & submit
    document.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.dataset.closeModal);
        return;
      }
      if (e.target.classList.contains('modal-backdrop')) {
        e.target.hidden = true;
        return;
      }
      if (state.modelPopover.open && !e.target.closest('#modelPopover') && !e.target.closest('[data-open-model-picker]')) {
        closeModelPicker();
      }
      if (state.mention.open && !e.target.closest('#mentionPopover')) {
        closeMentionPopover();
      }
    });

    document.getElementById('btnNsInspect')?.addEventListener('click', async () => {
      const cwd = document.getElementById('nsCwd')?.value?.trim();
      const st = document.getElementById('nsCwdStatus');
      try {
        const res = await api('/api/workspace/inspect', { method: 'POST', body: { cwd } });
        const ws = res.workspace || {};
        st.className = `field-hint ${ws.valid ? 'ok' : 'err'}`;
        st.textContent = ws.valid
          ? ws.isGitRepo
            ? `Git 仓库就绪 · 分支 ${ws.branch} (${ws.headSha})，支持 Worktree 隔离`
            : '目录有效（非 Git 仓库，建议选择只读沙箱或工作区读写）'
          : ws.error || '目录不存在';
      } catch (err) {
        st.className = 'field-hint err';
        st.textContent = err.message;
      }
    });

    document.getElementById('newSessionForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = document.getElementById('nsTitle').value.trim();
      const cwd = document.getElementById('nsCwd').value.trim();
      const sandboxMode = document.querySelector('input[name="nsSandbox"]:checked')?.value || 'read_only';
      const modelRef = document.getElementById('nsModel').value;
      const personaId = document.getElementById('nsPersona').value;

      try {
        const res = await api('/api/sessions', {
          method: 'POST',
          body: { title: title || undefined, cwd: cwd || undefined, sandboxMode, modelRef, personaId },
        });
        if (res.session) {
          upsertSession(res.session);
          state.paneSessionIds[state.focusedPane] = res.session.id;
          closeModal('newSessionModal');
          renderSidebar();
          renderAllPanes();
          renderDrawer();
          syncUrlParams();
          void fetchDiffForSession(res.session.id, { silent: true });
          showToast('已创建并行会话', 'ok', 1800);
        }
      } catch (err) {
        showToast(`创建失败：${err.message}`, 'err', 4000);
      }
    });

    document.getElementById('personaForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('pmId').value.trim();
      const name = document.getElementById('pmName').value.trim();
      const description = document.getElementById('pmDesc').value.trim();
      const prompt = document.getElementById('pmPrompt').value.trim();
      if (!name || !prompt) return;

      try {
        await api('/api/personas', {
          method: 'POST',
          body: { id: id || undefined, name, description, prompt },
        });
        closeModal('personaModal');
        showToast('人设模式已保存', 'ok', 1800);
      } catch (err) {
        showToast(`保存失败：${err.message}`, 'err');
      }
    });

    // Global keyboard shortcuts (Alt+V voice, Ctrl+B sidebar, Esc close/exit pure)
    document.addEventListener('keydown', (e) => {
      if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        toggleVoiceDictation(state.focusedPane);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        state.sidebarCollapsed = !state.sidebarCollapsed;
        applySidebarCollapsed();
        return;
      }
      if (e.key === 'Escape') {
        if (state.modelPopover.open) return closeModelPicker();
        if (state.mention.open) return closeMentionPopover();
        const openModal = document.querySelector('.modal-backdrop:not([hidden])');
        if (openModal) {
          openModal.hidden = true;
          return;
        }
        if (state.layout === 'pure') {
          applyLayout(state.prevNonPureLayout || 'single');
        }
      }
    });

    // Right Drawer Drag Resizer (280px - 600px)
    const resizer = document.getElementById('drawerResizer');
    const drawer = document.getElementById('detailsDrawer');
    if (resizer && drawer) {
      let dragging = false;
      resizer.addEventListener('mousedown', (e) => {
        e.preventDefault();
        dragging = true;
        resizer.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const nextW = Math.max(280, Math.min(600, window.innerWidth - e.clientX));
        state.drawerWidth = nextW;
        drawer.style.width = `${nextW}px`;
      });
      window.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        resizer.classList.remove('dragging');
        document.body.style.cursor = '';
      });
    }
  }

  // --------------------------------------------------------------------------
  // 19. Bootstrap & URL Deep-Link Restoration
  // --------------------------------------------------------------------------
  async function bootstrap() {
    bindEvents();

    try {
      const data = await api('/api/bootstrap');
      state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
      state.personas = Array.isArray(data.personas) ? data.personas : [];
      state.models = data.models || { workbuddy: [], codex: [], external: [], meta: {} };
      state.quotaSnapshot = data.quotaSnapshot || null;
      state.externalProviders = data.externalProviders || null;
      state.sharedPlugins = data.sharedPlugins || null;
      state.defaultCwd = data.defaultCwd || '';

      // Restore any in-flight active runs into live stream buffers
      for (const s of state.sessions) {
        if (s.running && s.activeRun) {
          state.streams.set(s.id, {
            runId: s.activeRun.runId,
            statusText: s.activeRun.statusText || '正在运行…',
            thinking: s.activeRun.partialThinking || '',
            text: s.activeRun.partialText || '',
            toolCalls: Array.isArray(s.activeRun.toolCalls) ? [...s.activeRun.toolCalls] : [],
            modelRef: s.activeRun.modelRef || s.modelRef,
          });
        }
      }

      // If no sessions exist yet, create a clean default session automatically
      if (state.sessions.length === 0) {
        try {
          const created = await api('/api/sessions', {
            method: 'POST',
            body: { title: '新工作区对话', cwd: state.defaultCwd || undefined, sandboxMode: 'read_only' },
          });
          if (created.session) state.sessions.unshift(created.session);
        } catch {
          // leave empty stage with New Session CTA
        }
      }

      // Apply URL deep-links (?session=<id>&split=<id>&pure=1)
      const params = new URLSearchParams(window.location.search);
      const qSession = params.get('session');
      const qSplit = params.get('split');
      const qPure = params.get('pure') === '1';

      if (qSession && getSession(qSession)) {
        state.paneSessionIds[0] = qSession;
      } else {
        state.paneSessionIds[0] = state.sessions[0]?.id || null;
      }

      if (qSplit && getSession(qSplit)) {
        state.paneSessionIds[1] = qSplit;
        state.layout = 'split';
      } else if (qPure) {
        state.layout = 'pure';
      } else {
        state.layout = 'single';
      }

      renderQuotaCapsule();
      applySidebarCollapsed();
      applyDrawerCollapsed();
      applyLayout(state.layout);
      connectSse();

      // Load initial Diff for active pane(s)
      if (state.paneSessionIds[0]) void fetchDiffForSession(state.paneSessionIds[0], { silent: true });
      if (state.layout === 'split' && state.paneSessionIds[1]) {
        void fetchDiffForSession(state.paneSessionIds[1], { silent: true });
      }
    } catch (err) {
      showToast(`初始化失败：${err.message}`, 'err', 6000);
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
