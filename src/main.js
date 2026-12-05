import { store, evaluatePcrGates } from "./core/state.js";
import { initRuntimes, escapeHtml } from "./core/runtime.js";
import { initModals } from "./components/modals.js";
import { renderOverviewView } from "./views/overviewView.js";
import { renderC4DiffView } from "./views/c4DiffView.js";
import { renderWalkthroughView } from "./views/walkthroughView.js";
import { renderSecurityView } from "./views/securityView.js";
import { renderArtifactsView } from "./views/artifactsView.js";

const modals = initModals();

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  initRuntimes(theme);
}

async function tryConnectLocalBridge() {
  try {
    const res = await fetch("/api/pcr/workspace", { cache: "no-store" });
    if (res.ok) {
      const liveWs = await res.json();
      store.bridgeAvailable = true;
      store.addWorkspace(liveWs);
    }
  } catch {
    // Running statically (e.g. GitHub Pages or Vite without Python bridge)
  }
}

async function renderApp() {
  const ws = store.activeWorkspace;
  const gates = evaluatePcrGates(ws);

  // Workspace selector
  const selector = document.getElementById("workspace-select");
  if (selector) {
    selector.innerHTML = store.workspaces
      .map((w) => `<option value="${escapeHtml(w.id)}" ${w.id === ws.id ? "selected" : ""}>${escapeHtml(w.title)}</option>`)
      .join("");
  }

  // Banner info
  const banner = document.getElementById("workspace-banner");
  if (banner) {
    banner.innerHTML = `
      <div class="banner-meta">
        <span>Repo: <code class="mono">${escapeHtml(ws.repo)}</code></span>
        <span>Range: <code class="mono">${escapeHtml(ws.base.slice(0, 10))}..${escapeHtml(ws.head.slice(0, 10))}</code></span>
        <span>Components: <strong>${ws.components.length}</strong></span>
        ${store.bridgeAvailable ? `<span class="badge badge-added">LIVE BRIDGE CONNECTED</span>` : ""}
      </div>
      <div>
        <span class="badge ${gates.allPassed ? "badge-done" : "badge-pending"}">
          ${gates.allPassed ? "ALL 3 PCR GATES VERIFIED" : "REVIEW IN PROGRESS"}
        </span>
      </div>
    `;
  }

  // Nav tabs active state
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === store.activeTab);
  });

  // Render active view
  const viewport = document.getElementById("main-viewport");
  if (!viewport) return;

  if (store.activeTab === "overview") {
    renderOverviewView(viewport);
  } else if (store.activeTab === "c4") {
    await renderC4DiffView(viewport);
  } else if (store.activeTab === "walkthrough") {
    await renderWalkthroughView(viewport);
  } else if (store.activeTab === "security") {
    await renderSecurityView(viewport);
  } else if (store.activeTab === "artifacts") {
    await renderArtifactsView(viewport);
  }
}

function bindShellEvents() {
  document.getElementById("workspace-select")?.addEventListener("change", (e) => {
    store.setActiveWorkspace(e.target.value);
  });

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => store.setActiveTab(btn.dataset.tab));
  });

  document.getElementById("btn-new-diff")?.addEventListener("click", () => modals.openNewDiffModal());
  document.getElementById("btn-import")?.addEventListener("click", () => modals.openImportModal());
  document.getElementById("btn-cli")?.addEventListener("click", () => modals.openCliModal());

  document.getElementById("btn-reset-demo")?.addEventListener("click", () => {
    if (window.confirm("Reset workspaces back to the built-in sample PRs?")) {
      store.resetDemoWorkspaces();
    }
  });

  document.getElementById("btn-theme")?.addEventListener("click", () => {
    store.theme = store.theme === "dark" ? "light" : "dark";
    applyTheme(store.theme);
    store.notify();
  });
}

window.addEventListener("DOMContentLoaded", async () => {
  applyTheme(store.theme);
  bindShellEvents();
  store.subscribe(() => {
    renderApp();
  });
  await renderApp();
  await tryConnectLocalBridge();
});
