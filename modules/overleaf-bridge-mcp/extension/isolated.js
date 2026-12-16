"use strict";

/**
 * Overleaf Bridge MCP — ISOLATED World Content Script
 *
 * Responsibilities:
 * 1. Perform a cryptographic nonce-authenticated window.postMessage handshake with main.js.
 * 2. Relay CALL_MAIN RPC messages from background.js <-> main.js.
 * 3. Wake the MV3 background Service Worker on load and visibility changes.
 * 4. Render a minimal, collapsible Closed-Shadow-DOM corner status badge.
 */

(() => {
  if (window.__OVERLEAF_BRIDGE_MCP_ISOLATED_INIT__) return;
  window.__OVERLEAF_BRIDGE_MCP_ISOLATED_INIT__ = true;

  const CHANNEL = "overleaf-bridge-mcp-v1";
  const COLLAPSE_KEY = "obm_badge_collapsed_v1";

  function generateNonce() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  const channelNonce = generateNonce();
  let handshakeDone = false;
  let reqSeq = 0;
  const handshakeWaiters = [];
  const pendingRequests = new Map();

  function sendHandshakeInit() {
    if (handshakeDone) return;
    window.postMessage(
      {
        channel: CHANNEL,
        type: "HANDSHAKE_INIT",
        nonce: channelNonce
      },
      window.location.origin
    );
  }

  function waitForHandshake(timeoutMs = 5000) {
    if (handshakeDone) return Promise.resolve();
    sendHandshakeInit();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = handshakeWaiters.indexOf(entry);
        if (idx !== -1) handshakeWaiters.splice(idx, 1);
        reject(new Error("Timed out waiting for Overleaf page script handshake. Try refreshing the tab."));
      }, timeoutMs);

      const entry = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        }
      };
      handshakeWaiters.push(entry);
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL) return;

    if (data.type === "MAIN_READY") {
      if (!handshakeDone) sendHandshakeInit();
      return;
    }

    if (data.type === "HANDSHAKE_ACK" && data.nonce === channelNonce) {
      if (!handshakeDone) {
        handshakeDone = true;
        while (handshakeWaiters.length > 0) {
          const waiter = handshakeWaiters.shift();
          waiter.resolve();
        }
      }
      return;
    }

    if (data.type === "RPC_RES" && data.nonce === channelNonce) {
      const pending = pendingRequests.get(data.reqId);
      if (!pending) return;
      pendingRequests.delete(data.reqId);
      clearTimeout(pending.timer);
      if (data.ok) {
        pending.resolve(data.result);
      } else {
        const err = new Error(data.error || "Unknown error from Overleaf page script.");
        if (typeof data.code === "string" && data.code) {
          err.code = data.code;
        }
        pending.reject(err);
      }
    }
  });

  function computeIsolatedTimeoutMs(action, params) {
    const isCompileAction =
      action === "recompile" ||
      (action === "apply_diff" && (params?.recompile === true || params?.auto_recompile === true));
    const parsed = Number(params?.timeout_ms);
    const baseMs =
      Number.isFinite(parsed) && parsed > 0 ? parsed : isCompileAction ? 30000 : 15000;
    return baseMs + 3000;
  }

  async function callMainWorld(action, params = {}) {
    await waitForHandshake(5000);
    reqSeq += 1;
    const reqId = `req_${Date.now()}_${reqSeq}`;
    const timeoutMs = computeIsolatedTimeoutMs(action, params);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(reqId);
        reject(new Error(`Overleaf page action "${action}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      pendingRequests.set(reqId, { resolve, reject, timer });

      window.postMessage(
        {
          channel: CHANNEL,
          type: "RPC_REQ",
          nonce: channelNonce,
          reqId,
          action,
          params
        },
        window.location.origin
      );
    });
  }

  // Kick off handshake with brief retries in case main.js loads slightly later
  sendHandshakeInit();
  for (const delay of [150, 450, 1000, 2000]) {
    setTimeout(() => {
      if (!handshakeDone) sendHandshakeInit();
    }, delay);
  }

  // -------------------------------------------------------------------------
  // Closed-Shadow-DOM Corner Badge (unobtrusive, collapsible)
  // -------------------------------------------------------------------------

  let badgeElements = null;
  let isCollapsed = false;
  try {
    isCollapsed = window.sessionStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    isCollapsed = false;
  }

  function createStatusBadge() {
    if (badgeElements || !document.documentElement) return badgeElements;

    const host = document.createElement("div");
    host.id = "overleaf-bridge-mcp-badge-host";
    host.style.cssText =
      "position:fixed;right:12px;bottom:12px;z-index:2147483000;pointer-events:auto;";

    const shadow = host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 9px 0 7px;
        border-radius: 999px;
        background: rgba(19, 19, 23, 0.9);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.28);
        color: #e6edf3;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 11px;
        font-weight: 500;
        line-height: 1;
        cursor: pointer;
        user-select: none;
        backdrop-filter: blur(6px);
        transition: opacity 0.18s ease, transform 0.15s ease, padding 0.15s ease;
        opacity: 0.86;
      }
      .pill:hover {
        opacity: 1;
        transform: translateY(-1px);
      }
      .pill.collapsed {
        padding: 0 5px;
        width: 20px;
        height: 20px;
        justify-content: center;
        gap: 0;
      }
      .pill.collapsed .label {
        display: none;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
        background: #9ca3af;
        box-shadow: 0 0 0 2px rgba(156, 163, 175, 0.2);
      }
      .dot.connected {
        background: #22c55e;
        box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.25);
      }
      .dot.unpaired {
        background: #f59e0b;
        box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.25);
      }
      .dot.auth_failed {
        background: #ef4444;
        box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.28);
      }
      .dot.waiting {
        background: #9ca3af;
        box-shadow: 0 0 0 2px rgba(156, 163, 175, 0.2);
      }
      .label {
        white-space: nowrap;
        letter-spacing: 0.01em;
      }
    `;

    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = isCollapsed ? "pill collapsed" : "pill";
    pill.setAttribute("aria-label", "Overleaf Bridge MCP status");

    const dot = document.createElement("span");
    dot.className = "dot waiting";

    const label = document.createElement("span");
    label.className = "label";
    label.textContent = "等待 IDE 启动";

    pill.appendChild(dot);
    pill.appendChild(label);

    pill.addEventListener("click", () => {
      isCollapsed = !isCollapsed;
      pill.classList.toggle("collapsed", isCollapsed);
      try {
        window.sessionStorage.setItem(COLLAPSE_KEY, isCollapsed ? "1" : "0");
      } catch {
        // Ignore storage restrictions
      }
    });

    shadow.appendChild(style);
    shadow.appendChild(pill);
    document.documentElement.appendChild(host);

    badgeElements = { host, pill, dot, label };
    return badgeElements;
  }

  function renderBadgeStatus(state) {
    const els = createStatusBadge();
    if (!els || !state) return;

    const status = state.status || "disconnected";
    els.dot.className = "dot";

    if (status === "connected") {
      els.dot.classList.add("connected");
      const portsList =
        Array.isArray(state.connectedPorts) && state.connectedPorts.length > 0
          ? state.connectedPorts
          : state.connectedPort
            ? [state.connectedPort]
            : [];
      els.label.textContent = portsList.length > 1 ? `已连接 ${portsList.length} IDE` : "已连接 IDE";
      const portText = portsList.length > 0 ? ` (127.0.0.1:${portsList.join(", ")})` : "";
      els.pill.title = `Overleaf Bridge MCP · 已连接本地 IDE${portText}（点击折叠）`;
    } else if (status === "unpaired") {
      els.dot.classList.add("unpaired");
      els.label.textContent = "待配对";
      els.pill.title = "Overleaf Bridge MCP · 请点击浏览器工具栏扩展图标完成一次性配对（点击折叠）";
    } else if (status === "auth_failed") {
      els.dot.classList.add("auth_failed");
      els.label.textContent = "配对失败";
      els.pill.title = `Overleaf Bridge MCP · ${state.lastError || "配对 Token 无效"}（点击折叠）`;
    } else {
      els.dot.classList.add("waiting");
      els.label.textContent = "等待 IDE 启动";
      els.pill.title = "Overleaf Bridge MCP · 等待本地 IDE / MCP Server 启动（点击折叠）";
    }
  }

  // -------------------------------------------------------------------------
  // Service Worker Wakeup & RPC Relay
  // -------------------------------------------------------------------------

  function safeSendToBackground(message) {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) return;
        if (response && response.bridgeState) {
          renderBadgeStatus(response.bridgeState);
        }
      });
    } catch {
      // Extension context may be invalidated after extension reload
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;

    if (message.type === "BRIDGE_STATUS") {
      renderBadgeStatus(message.bridgeState || message);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "CALL_MAIN") {
      callMainWorld(message.action, message.params || {})
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err) =>
          sendResponse({
            ok: false,
            ...(err && typeof err === "object" && typeof err.code === "string"
              ? { code: err.code }
              : {}),
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true; // keep channel open for async response
    }

    return false;
  });

  // Initial badge mount + SW wakeup
  createStatusBadge();
  safeSendToBackground({
    type: "WAKEUP",
    url: window.location.href,
    title: document.title
  });

  // Wake SW whenever user returns to this Overleaf tab
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      safeSendToBackground({
        type: "TAB_STATE",
        visible: true,
        url: window.location.href,
        title: document.title
      });
    }
  });
})();
