import { store, computeGates } from "./core/store.js";
import { configureRuntimes, escapeHtml } from "./core/runtime.js";
import { probeServerBackend } from "./core/sources.js";
import { openSettingsModal } from "./components/settingsModal.js";
import { renderIntakeView } from "./views/intakeView.js";
import { renderStage1View } from "./views/stage1Architecture.js";
import { renderStage2View } from "./views/stage2Walkthrough.js";
import { renderStage3View } from "./views/stage3Tests.js";
import { renderStage4View } from "./views/stage4Report.js";

function applyTheme() {
  const theme = store.settings.theme || "light";
  document.documentElement.setAttribute("data-theme", theme);
  configureRuntimes(theme);
}

function renderHeader() {
  const headerEl = document.getElementById("app-header");
  if (!headerEl) return;

  const s = store.session;
  const stage = store.stage;
  const gates = computeGates(s);
  const inReview = Boolean(s && stage !== "intake");

  const doneCount = s ? s.components.filter((c) => c.status !== "pending").length : 0;
  const totalCount = s ? s.components.length : 0;

  headerEl.innerHTML = `
    <div class="header-left">
      <span class="app-mark" id="hdr-home" title="Switch or start a review">PCR</span>
      ${
        inReview
          ? `
        <span class="header-divider">/</span>
        <div class="context-crumb">
          <span class="context-repo" title="${escapeHtml(s.repo)}">${escapeHtml(s.repoName)}</span>
          <span class="ref-pill">${escapeHtml(s.baseShort)}..${escapeHtml(s.headShort)}</span>
          <button class="btn btn-sm btn-ghost" id="hdr-switch">Switch</button>
        </div>
      `
          : `<span style="font-weight:600;font-size:13.5px;">Post-Code Review Studio</span>`
      }
    </div>

    ${
      inReview
        ? `
      <nav class="stage-nav" aria-label="Review Stages">
        <button class="stage-step ${stage === 1 ? "active" : ""} ${gates.stage1.ok ? "done" : ""}" data-stage="1">
          <span class="stage-num">${gates.stage1.ok ? "&#10003;" : "1"}</span>
          <span>Architecture</span>
        </button>
        <span class="stage-arrow">&rarr;</span>
        <button
          class="stage-step ${stage === 2 ? "active" : ""} ${gates.stage2.ok ? "done" : ""}"
          data-stage="2"
          ${!gates.stage1.ok ? `disabled title="${escapeHtml(gates.stage1.reason)}"` : ""}
        >
          <span class="stage-num">${gates.stage2.ok ? "&#10003;" : "2"}</span>
          <span>Walkthrough${totalCount ? ` (${doneCount}/${totalCount})` : ""}</span>
        </button>
        <span class="stage-arrow">&rarr;</span>
        <button
          class="stage-step ${stage === 3 ? "active" : ""} ${gates.stage3.ok ? "done" : ""}"
          data-stage="3"
          ${!gates.stage2.ok ? `disabled title="${escapeHtml(gates.stage2.reason)}"` : ""}
        >
          <span class="stage-num">${gates.stage3.ok ? "&#10003;" : "3"}</span>
          <span>Test Reality</span>
        </button>
        <span class="stage-arrow">&rarr;</span>
        <button
          class="stage-step ${stage === 4 ? "active" : ""}"
          data-stage="4"
          ${!gates.stage3.ok ? `disabled title="${escapeHtml(gates.stage3.reason)}"` : ""}
        >
          <span class="stage-num">4</span>
          <span>Report</span>
        </button>
      </nav>
    `
        : `<div></div>`
    }

    <div class="header-right">
      ${
        inReview && store.lastSyncLabel
          ? `<span class="sync-status">
              <span class="status-dot ${s.sourceType === "server" || store.dirHandle ? "live" : ""}"></span>
              ${escapeHtml(store.lastSyncLabel)}
            </span>`
          : ""
      }
      <button class="btn btn-sm" id="hdr-settings">Settings</button>
      <button class="btn btn-sm icon-btn" id="hdr-theme" title="Toggle light/dark mode">
        ${store.settings.theme === "dark" ? "&#9788;" : "&#9790;"}
      </button>
    </div>
  `;

  document.getElementById("hdr-home")?.addEventListener("click", () => store.goToIntake());
  document.getElementById("hdr-switch")?.addEventListener("click", () => store.goToIntake());
  document.getElementById("hdr-settings")?.addEventListener("click", () => openSettingsModal());
  document.getElementById("hdr-theme")?.addEventListener("click", () => {
    const next = store.settings.theme === "dark" ? "light" : "dark";
    store.updateSettings({ theme: next });
    applyTheme();
  });

  headerEl.querySelectorAll("[data-stage]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.setStage(Number(btn.dataset.stage));
    });
  });
}

async function renderMain() {
  renderHeader();
  const mainEl = document.getElementById("app-main");
  if (!mainEl) return;

  if (!store.session || store.stage === "intake") {
    renderIntakeView(mainEl);
  } else if (store.stage === 1) {
    await renderStage1View(mainEl);
  } else if (store.stage === 2) {
    renderStage2View(mainEl);
  } else if (store.stage === 3) {
    renderStage3View(mainEl);
  } else if (store.stage === 4) {
    await renderStage4View(mainEl);
  }
}

// Keyboard navigation for Stage 2 component queue (`Alt+ArrowLeft` / `Alt+ArrowRight`)
window.addEventListener("keydown", (e) => {
  if (store.stage !== 2 || !store.session?.components?.length) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

  if (e.key === "[" || (e.altKey && e.key === "ArrowLeft")) {
    e.preventDefault();
    if (store.activeComponentIndex > 0) {
      store.activeComponentIndex -= 1;
      store.notify();
    }
  } else if (e.key === "]" || (e.altKey && e.key === "ArrowRight")) {
    e.preventDefault();
    if (store.activeComponentIndex < store.session.components.length - 1) {
      store.activeComponentIndex += 1;
      store.notify();
    }
  }
});

function showFatal(err) {
  console.error(err);
  const mainEl = document.getElementById("app-main");
  if (mainEl) {
    mainEl.innerHTML = `<div style="padding:24px"><h2>Something went wrong</h2><pre style="white-space:pre-wrap">${escapeHtml(String(err?.stack || err))}</pre><button class="btn" id="fatal-reset">Reset saved session</button></div>`;
    document.getElementById("fatal-reset")?.addEventListener("click", () => {
      localStorage.clear();
      location.reload();
    });
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  applyTheme();
  store.subscribe(() => {
    renderMain().catch(showFatal);
  });

  renderMain().catch(showFatal);
  store.serverStatus = await probeServerBackend();

  // Support `?gh=owner/repo#123` URL parameter for shareable deep links
  const params = new URLSearchParams(window.location.search);
  const ghParam = params.get("gh");
  if (ghParam && !store.session) {
    const { fetchGitHubSession } = await import("./core/sources.js");
    try {
      const s = await fetchGitHubSession(ghParam, store.settings.githubToken);
      store.openSession(s);
      return;
    } catch {
      // Fall back to intake view
    }
  }

  await renderMain().catch(showFatal);
});
