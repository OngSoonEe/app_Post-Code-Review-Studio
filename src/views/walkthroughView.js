import { store } from "../core/state.js";
import { parseUnifiedDiff } from "../core/diffParser.js";
import { renderFileDiffHtml } from "../components/diffViewer.js";
import { mountMermaidViewer } from "../components/mermaidViewer.js";
import { escapeHtml } from "../core/runtime.js";

export async function renderWalkthroughView(container) {
  const ws = store.activeWorkspace;
  const parsedFiles = parseUnifiedDiff(ws.rawDiff || "");

  const orderedItems = [
    ...ws.components.map((c) => ({ ...c, isContext: false })),
    ...(ws.context_files || []).map((c) => ({ ...c, isContext: true }))
  ];

  const activePath = store.selectedFilePath || orderedItems[0]?.path || parsedFiles[0]?.path || "";
  const activeMeta = orderedItems.find((i) => i.path === activePath) || {
    path: activePath,
    role: "core",
    status: "pending",
    narrative: "",
    annotations: []
  };
  const activeParsed = parsedFiles.find((f) => f.path === activePath);

  container.innerHTML = `
    <div class="split-walkthrough">
      <aside class="reading-rail">
        <div style="padding:12px;border-bottom:1px solid var(--border-subtle);background:var(--bg-elevated);">
          <div style="font-weight:700;font-size:13px;">Human Reading Order</div>
          <div style="font-size:11px;color:var(--text-muted);">foundation &rarr; core &rarr; wiring &rarr; tests</div>
        </div>
        <div>
          ${orderedItems
            .map(
              (item, idx) => `
            <div class="rail-item ${item.path === activePath ? "active" : ""}" data-select-file="${escapeHtml(item.path)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <span class="mono" style="font-size:12px;font-weight:600;word-break:break-all;">
                  ${idx + 1}. ${escapeHtml(item.path.split("/").pop())}
                </span>
                <span class="badge ${item.status === "done" ? "badge-done" : "badge-pending"}">${escapeHtml(item.status)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted);">
                <span class="mono">${escapeHtml(item.path)}</span>
                <span class="badge badge-purple">${escapeHtml(item.role || "core")}</span>
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </aside>

      <section style="display:flex;flex-direction:column;gap:16px;">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title mono">${escapeHtml(activePath || "No file selected")}</h2>
              <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                Role: <code>${escapeHtml(activeMeta.role || "core")}</code>
                ${activeMeta.callers ? `&bull; Callers in blast radius: <strong>${activeMeta.callers}</strong>` : ""}
              </div>
            </div>

            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <label style="font-size:12px;color:var(--text-secondary);">Depth:</label>
              <select class="select-input" id="wt-depth">
                ${["skim", "standard", "deep", "teaching"]
                  .map((d) => `<option value="${d}" ${store.walkthroughDepth === d ? "selected" : ""}>${d}</option>`)
                  .join("")}
              </select>

              <div style="display:inline-flex;gap:4px;">
                <button class="btn btn-sm ${store.diffMode === "unified" ? "btn-primary" : ""}" data-diff-mode="unified">Unified</button>
                <button class="btn btn-sm ${store.diffMode === "split" ? "btn-primary" : ""}" data-diff-mode="split">Split</button>
              </div>

              ${
                !activeMeta.isContext
                  ? `<button class="btn btn-sm btn-primary" id="wt-mark-done">
                      ${activeMeta.status === "done" ? "Update Note" : "Mark Reviewed"}
                    </button>`
                  : ""
              }
            </div>
          </div>

          ${
            activeMeta.narrative
              ? `<p style="margin:0 0 12px 0;color:var(--text-secondary);font-size:13.5px;">${escapeHtml(activeMeta.narrative)}</p>`
              : ""
          }

          ${renderFileDiffHtml(activeParsed, {
            mode: store.diffMode,
            annotations: activeMeta.annotations || [],
            depth: store.walkthroughDepth
          })}
        </div>

        ${
          ws.walkthrough?.sequenceDiagram && (store.walkthroughDepth === "deep" || store.walkthroughDepth === "teaching")
            ? `<div class="card">
                <div class="card-header"><h3 class="card-title">Runtime Execution Sequence</h3></div>
                <div id="wt-seq-canvas"></div>
              </div>`
            : ""
        }
      </section>
    </div>
  `;

  container.querySelectorAll("[data-select-file]").forEach((el) => {
    el.addEventListener("click", () => {
      store.selectedFilePath = el.dataset.selectFile;
      store.notify();
    });
  });

  document.getElementById("wt-depth")?.addEventListener("change", (e) => {
    store.walkthroughDepth = e.target.value;
    store.notify();
  });

  container.querySelectorAll("[data-diff-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.diffMode = btn.dataset.diffMode;
      store.notify();
    });
  });

  document.getElementById("wt-mark-done")?.addEventListener("click", () => {
    const note = window.prompt(`Pause-point note for ${activePath}:`, activeMeta.note || "Verified component changes");
    if (note !== null) store.markComponent(activePath, "done", note);
  });

  const seqEl = document.getElementById("wt-seq-canvas");
  if (seqEl && ws.walkthrough?.sequenceDiagram) {
    await mountMermaidViewer(seqEl, {
      title: "Interaction Sequence Diagram",
      code: ws.walkthrough.sequenceDiagram,
      height: 360,
      onCodeChange: (val) => {
        ws.walkthrough.sequenceDiagram = val;
        store.persist();
      }
    });
  }
}
