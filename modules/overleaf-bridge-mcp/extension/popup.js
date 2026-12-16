"use strict";

(() => {
  const statusDot = document.getElementById("statusDot");
  const statusText = document.getElementById("statusText");
  const portBadge = document.getElementById("portBadge");
  const versionLabel = document.getElementById("versionLabel");
  const errorBanner = document.getElementById("errorBanner");
  const tokenInput = document.getElementById("tokenInput");
  const toggleTokenBtn = document.getElementById("toggleTokenBtn");
  const saveBtn = document.getElementById("saveBtn");
  const reconnectBtn = document.getElementById("reconnectBtn");
  const disconnectBtn = document.getElementById("disconnectBtn");
  const tabsList = document.getElementById("tabsList");
  const tabsCount = document.getElementById("tabsCount");
  const toastMsg = document.getElementById("toastMsg");

  let toastTimer = null;
  let currentPorts = [27123, 27124, 27125, 27126, 27127];

  function showToast(text, isError = false) {
    if (toastTimer) clearTimeout(toastTimer);
    toastMsg.textContent = text || "";
    toastMsg.style.color = isError ? "#fca5a5" : "#7ee787";
    if (text) {
      toastTimer = setTimeout(() => {
        toastMsg.textContent = "";
      }, 3200);
    }
  }

  function setBusy(busy) {
    saveBtn.disabled = busy;
    reconnectBtn.disabled = busy;
    disconnectBtn.disabled = busy;
  }

  function getConnectedPorts(state) {
    if (Array.isArray(state?.connectedPorts) && state.connectedPorts.length > 0) {
      return state.connectedPorts;
    }
    return state?.connectedPort ? [state.connectedPort] : [];
  }

  function renderBridgeState(state) {
    const s = state || { status: "disconnected" };
    const status = s.status || "disconnected";
    const ports = getConnectedPorts(s);
    statusDot.className = `dot ${status}`;

    if (status === "connected") {
      statusText.textContent = ports.length > 1 ? `已连接 ${ports.length} IDE` : "已连接 IDE";
      portBadge.textContent =
        ports.length > 1 ? `Ports: ${ports.join(", ")}` : `127.0.0.1:${ports[0] || 27123}`;
      portBadge.title = `Connected localhost ports: ${ports.join(", ")}`;
    } else if (status === "connecting") {
      statusText.textContent = "连接中...";
      portBadge.textContent = `127.0.0.1:${currentPorts[0]}-${currentPorts[currentPorts.length - 1]}`;
      portBadge.title = "";
    } else if (status === "auth_failed") {
      statusText.textContent = "校验失败";
      portBadge.textContent = "Auth Failed";
      portBadge.title = s.lastError || "";
    } else if (status === "unpaired") {
      statusText.textContent = "待配对";
      portBadge.textContent = "Not Paired";
      portBadge.title = "";
    } else {
      statusText.textContent = "等待 IDE";
      portBadge.textContent = `127.0.0.1:${currentPorts[0]}`;
      portBadge.title = "";
    }

    if (s.extensionVersion) {
      versionLabel.textContent = `v${s.extensionVersion} · Localhost WS`;
    }

    if (s.lastError) {
      errorBanner.textContent = s.lastError;
      errorBanner.classList.add("visible");
    } else {
      errorBanner.textContent = "";
      errorBanner.classList.remove("visible");
    }
  }

  function renderTabs(tabs) {
    const list = Array.isArray(tabs) ? tabs : [];
    tabsCount.textContent = `${list.length} ${list.length === 1 ? "tab" : "tabs"}`;
    tabsList.textContent = "";

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-tabs";
      empty.textContent = "No Overleaf project tabs open. Open overleaf.com/project/... first.";
      tabsList.appendChild(empty);
      return;
    }

    for (const tab of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tab-item";
      btn.title = `Switch to tab #${tab.tabId}`;

      const meta = document.createElement("div");
      meta.className = "tab-meta";

      const title = document.createElement("div");
      title.className = "tab-title";
      title.textContent = tab.title || "Overleaf Project";

      const sub = document.createElement("div");
      sub.className = "tab-sub";
      const activeTag = tab.active ? "Active · " : "";
      const pageTag = tab.pageInfo?.raw ? ` · ${tab.pageInfo.raw}p` : "";
      sub.textContent = `${activeTag}ID: ${tab.projectId || "unknown"}${pageTag}`;

      meta.appendChild(title);
      meta.appendChild(sub);

      const pill = document.createElement("span");
      if (tab.stalled) {
        pill.className = "file-pill stalled";
        pill.textContent = "Stalled";
      } else {
        pill.className = "file-pill";
        pill.textContent = tab.activeFile || (tab.editorReady ? "ready" : "loading");
      }

      btn.appendChild(meta);
      btn.appendChild(pill);

      btn.addEventListener("click", () => {
        if (tab.tabId == null) return;
        chrome.tabs.update(tab.tabId, { active: true });
        if (tab.windowId != null) {
          chrome.windows.update(tab.windowId, { focused: true });
        }
      });

      tabsList.appendChild(btn);
    }
  }

  function sendBg(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false, error: "Empty response from background worker." });
      });
    });
  }

  async function refreshState() {
    const res = await sendBg({ type: "GET_POPUP_STATE" });
    if (!res.ok) {
      renderBridgeState({ status: "disconnected", lastError: res.error });
      return;
    }
    if (Array.isArray(res.ports) && res.ports.length > 0) {
      currentPorts = res.ports;
    }
    if (typeof res.pairingToken === "string" && !tokenInput.value) {
      tokenInput.value = res.pairingToken;
    }
    renderBridgeState(res.bridgeState);
    renderTabs(res.tabs);
  }

  toggleTokenBtn.addEventListener("click", () => {
    const showing = tokenInput.type === "text";
    tokenInput.type = showing ? "password" : "text";
    toggleTokenBtn.textContent = showing ? "Show" : "Hide";
  });

  saveBtn.addEventListener("click", async () => {
    const token = tokenInput.value.trim();
    if (!token) {
      showToast("请先粘贴配对 Token / Please paste your Pairing Token.", true);
      tokenInput.focus();
      return;
    }
    setBusy(true);
    showToast("Connecting to localhost MCP server...");
    const res = await sendBg({
      type: "SAVE_PAIRING",
      pairingToken: token,
      ports: currentPorts
    });
    setBusy(false);

    if (!res.ok) {
      showToast(res.error || "Failed to save pairing.", true);
      return;
    }
    renderBridgeState(res.bridgeState);
    renderTabs(res.tabs);
    if (res.bridgeState?.status === "connected") {
      const ports = getConnectedPorts(res.bridgeState);
      showToast(`Paired & connected on 127.0.0.1: ${ports.join(", ")}!`);
    } else if (res.bridgeState?.status === "auth_failed") {
      showToast(res.bridgeState.lastError || "Authentication failed.", true);
    } else {
      showToast("Token saved. Start your IDE / MCP server to auto-connect.");
    }
  });

  reconnectBtn.addEventListener("click", async () => {
    setBusy(true);
    showToast("Probing localhost ports...");
    const res = await sendBg({ type: "TEST_CONNECT" });
    setBusy(false);
    if (res.bridgeState) renderBridgeState(res.bridgeState);
    if (res.tabs) renderTabs(res.tabs);
    if (res.bridgeState?.status === "connected") {
      const ports = getConnectedPorts(res.bridgeState);
      showToast(`Connected on 127.0.0.1: ${ports.join(", ")}!`);
    } else if (res.bridgeState?.status === "unpaired") {
      showToast("Please enter a Pairing Token first.", true);
    } else if (res.bridgeState?.status === "auth_failed") {
      showToast(res.bridgeState.lastError || "Authentication failed.", true);
    } else {
      showToast("MCP server not reachable yet on localhost.");
    }
  });

  disconnectBtn.addEventListener("click", async () => {
    setBusy(true);
    const res = await sendBg({ type: "DISCONNECT" });
    setBusy(false);
    tokenInput.value = "";
    if (res.bridgeState) renderBridgeState(res.bridgeState);
    if (res.tabs) renderTabs(res.tabs);
    showToast("Disconnected and cleared saved pairing token.");
  });

  tokenInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      saveBtn.click();
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "BRIDGE_STATUS" && message.bridgeState) {
      renderBridgeState(message.bridgeState);
    }
  });

  refreshState();
})();
