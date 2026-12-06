import { store } from "./core/store.js";
import { configureRuntimes, escapeHtml } from "./core/runtime.js";
import { probeServer } from "./core/sources.js";
import { openSettingsModal } from "./components/settingsModal.js";
import { renderChatDrawer } from "./components/chatDrawer.js";
import { renderSourceSelectView } from "./views/sourceSelectView.js";
import { renderOverviewLens } from "./views/overviewLens.js";
import { renderWalkthroughLens } from "./views/walkthroughLens.js";
import { renderTestsLens } from "./views/testsLens.js";

function applyTheme() {
  const theme = store.settings.theme || "light";
  document.documentElement.setAttribute("data-theme", theme);
  configureRuntimes(theme);
}

function renderHeader() {
  const header = document.getElementById("topbar");
  if (!header) return;

  const ws = store.workspace;
  const inReview = store.screen === "review" && Boolean(ws);

  header.innerHTML = `
    <div class="topbar-left">
      <button class="brand-btn" id="nav-home" title="Select version or repository">PCR</button>
      ${
        inReview
          ? `
        <span style="color:var(--border-strong);">/</span>
        <span class="repo-badge" title="${escapeHtml(ws.repo)}">${escapeHtml(ws.repoName)}</span>
        <span class="range-pill">${escapeHtml(ws.baseShort)}..${escapeHtml(ws.headShort)}</span>
        <button class="btn btn-sm btn-ghost" id="nav-change-range">Change Version</button>
      `
          : `<span style="font-weight:600;font-size:13.5px;">Code Review &amp; Learning Studio</span>`
      }
    </div>

    ${
      inReview
        ? `
      <nav class="lens-switcher" aria-label="Review Lenses">
        <button class="lens-btn ${store.activeLens === "overview" ? "active" : ""}" data-lens="overview">
          Architecture
        </button>
        <button class="lens-btn ${store.activeLens === "walkthrough" ? "active" : ""}" data-lens="walkthrough">
          Code Walkthrough (${ws.files.length})
        </button>
        <button class="lens-btn ${store.activeLens === "tests" ? "active" : ""}" data-lens="tests">
          Tests &amp; CI Evidence
        </button>
      </nav>
    `
        : `<div></div>`
    }

    <div class="topbar-right">
      ${
        inReview
          ? `
        <button class="btn btn-sm ${store.chatOpen ? "btn-primary" : ""}" id="nav-toggle-chat">
          Co-Pilot Chat
        </button>
      `
          : ""
      }
      <button class="btn btn-sm" id="nav-settings">AI / GitHub Settings</button>
      <button class="btn btn-sm" style="width:32px;padding:0;" id="nav-theme" title="Toggle theme">
        ${store.settings.theme === "dark" ? "&#9788;" : "&#9790;"}
      </button>
    </div>
  `;

  document.getElementById("nav-home")?.addEventListener("click", () => {
    store.screen = "source";
    store.notify();
  });

  document.getElementById("nav-change-range")?.addEventListener("click", () => {
    store.screen = "source";
    store.notify();
  });

  header.querySelectorAll("[data-lens]").forEach((btn) => {
    btn.onclick = () => {
      store.activeLens = btn.dataset.lens;
      store.notify();
    };
  });

  document.getElementById("nav-toggle-chat")?.addEventListener("click", () => {
    store.chatOpen = !store.chatOpen;
    store.notify();
  });

  document.getElementById("nav-settings")?.addEventListener("click", () => openSettingsModal());

  document.getElementById("nav-theme")?.addEventListener("click", () => {
    const next = store.settings.theme === "dark" ? "light" : "dark";
    store.saveSettings({ theme: next });
    applyTheme();
  });
}

async function renderApp() {
  renderHeader();

  const splitEl = document.getElementById("workspace-split");
  const mainEl = document.getElementById("workspace-main");
  const chatEl = document.getElementById("chat-dock");
  if (!mainEl || !splitEl || !chatEl) return;

  const showChat = store.screen === "review" && Boolean(store.workspace) && store.chatOpen;
  splitEl.classList.toggle("chat-collapsed", !showChat);

  renderChatDrawer(chatEl);

  if (store.screen === "source" || !store.workspace) {
    renderSourceSelectView(mainEl);
  } else if (store.activeLens === "overview") {
    await renderOverviewLens(mainEl);
  } else if (store.activeLens === "walkthrough") {
    renderWalkthroughLens(mainEl);
  } else if (store.activeLens === "tests") {
    renderTestsLens(mainEl);
  }
}

// Keyboard `[` and `]` to flip through changed files smoothly
window.addEventListener("keydown", (e) => {
  if (store.screen !== "review" || store.activeLens !== "walkthrough") return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

  if (e.key === "[") {
    if (store.activeFileIndex > 0) store.selectFile(store.activeFileIndex - 1);
  } else if (e.key === "]") {
    if (store.activeFileIndex + 1 < (store.workspace?.files?.length || 0)) {
      store.selectFile(store.activeFileIndex + 1);
    }
  }
});

function showFatal(err) {
  console.error(err);
  const mainEl = document.getElementById("workspace-main");
  if (!mainEl) return;
  mainEl.innerHTML = `<div style="padding:24px"><h2>Something went wrong</h2><pre style="white-space:pre-wrap">${escapeHtml(String(err?.stack || err))}</pre><button class="btn" id="fatal-reset">Reset saved session</button></div>`;
  document.getElementById("fatal-reset")?.addEventListener("click", () => {
    localStorage.clear();
    location.reload();
  });
}

window.addEventListener("DOMContentLoaded", async () => {
  applyTheme();
  store.subscribe(() => {
    renderApp().catch(showFatal);
  });
  renderApp().catch(showFatal);
  store.serverInfo = await probeServer();
  await renderApp().catch(showFatal);
});
