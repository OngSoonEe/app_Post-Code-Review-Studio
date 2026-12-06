import { store } from "../core/store.js";
import { mountDiagramCanvas } from "../components/diagramCanvas.js";
import { sendCopilotPrompt } from "../components/chatDrawer.js";
import { escapeHtml } from "../core/runtime.js";

export async function renderOverviewLens(container) {
  const ws = store.workspace;
  const tab = store.c4Tab || "diff";
  const ov = ws.repoOverview || {};

  container.innerHTML = `
    <div class="overview-grid">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Architecture &amp; Dependency Map</h2>
            <div style="font-size:12px;color:var(--text-muted);">
              <code>[+]</code> Green = Added &bull; <code>[~]</code> Amber = Modified &bull; <code>[-]</code> Red = Removed
            </div>
          </div>
          <div class="segmented">
            <button class="${tab === "diff" ? "active" : ""}" data-c4="diff">Diff</button>
            <button class="${tab === "before" ? "active" : ""}" data-c4="before">Before</button>
            <button class="${tab === "after" ? "active" : ""}" data-c4="after">After</button>
          </div>
        </div>
        <div id="ov-c4-mount"></div>
      </div>

      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Repository Context</h3>
            <button class="btn btn-sm" id="ov-ask-arch">Ask Co-Pilot to Explain Repo</button>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:10px;font-size:12.8px;">
            <div>
              <span style="color:var(--text-muted);">Languages:</span>
              <strong style="margin-left:6px;">${escapeHtml((ov.languages || []).join(", ") || "Source")}</strong>
            </div>
            ${
              ov.manifests?.length
                ? `<div><span style="color:var(--text-muted);">Manifests:</span> <code class="mono">${escapeHtml(ov.manifests.join(", "))}</code></div>`
                : ""
            }
            <div>
              <span style="color:var(--text-muted);">Scope:</span>
              <strong>${ws.files.length} files</strong>
              (<span class="mono" style="color:var(--green-fg);">+${ws.totalAdditions}</span> /
              <span class="mono" style="color:var(--red-fg);">-${ws.totalDeletions}</span> lines)
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Suggested Reading Order</h3>
            <span style="font-size:11.5px;color:var(--text-muted);">Click any file to inspect</span>
          </div>
          <div style="max-height:300px;overflow-y:auto;">
            ${ws.files
              .map(
                (f, idx) => `
              <button class="file-nav-btn" data-jump-idx="${idx}">
                <span class="mono" style="color:var(--text-muted);font-size:11.5px;">${idx + 1}.</span>
                <div style="min-width:0;flex:1;">
                  <div class="mono" style="font-size:12px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(f.path)}</div>
                  <div style="font-size:11px;color:var(--text-muted);display:flex;gap:6px;margin-top:2px;">
                    <span class="badge">${escapeHtml(f.role)}</span>
                    <span>${escapeHtml(f.language)}</span>
                    <span class="mono">+${f.additions}/-${f.deletions}</span>
                  </div>
                </div>
              </button>
            `
              )
              .join("")}
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll("[data-c4]").forEach((btn) => {
    btn.onclick = () => {
      store.c4Tab = btn.dataset.c4;
      store.notify();
    };
  });

  container.querySelectorAll("[data-jump-idx]").forEach((btn) => {
    btn.onclick = () => store.selectFile(Number(btn.dataset.jumpIdx));
  });

  document.getElementById("ov-ask-arch")?.addEventListener("click", () => {
    sendCopilotPrompt(
      `Give me a high-level walkthrough of how ${ws.repoName} is structured and how these ${ws.files.length} changed files interact.`
    );
  });

  const code = tab === "before" ? ws.c4.before : tab === "after" ? ws.c4.after : ws.c4.diff;
  await mountDiagramCanvas(document.getElementById("ov-c4-mount"), {
    code,
    filename: `${ws.repoName}-${tab}.svg`,
    height: 430
  });
}
