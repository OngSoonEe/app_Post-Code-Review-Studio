import { store } from "../core/state.js";
import { mountMermaidViewer } from "../components/mermaidViewer.js";
import { escapeHtml } from "../core/runtime.js";

export async function renderC4DiffView(container) {
  const ws = store.activeWorkspace;
  const mode = store.c4Mode || "diff";

  container.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Stage 1 — C4 Architectural Component Diff (<code>c4-diff</code>)</h2>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
            Green = Added &bull; Amber = Modified &bull; Red Dashed = Removed
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm ${mode === "diff" ? "btn-primary" : ""}" data-c4-mode="diff">Diff Overlay</button>
          <button class="btn btn-sm ${mode === "before" ? "btn-primary" : ""}" data-c4-mode="before">Before (${escapeHtml(ws.base.slice(0, 7))})</button>
          <button class="btn btn-sm ${mode === "after" ? "btn-primary" : ""}" data-c4-mode="after">After (${escapeHtml(ws.head.slice(0, 7))})</button>
          <button class="btn btn-sm ${mode === "split" ? "btn-primary" : ""}" data-c4-mode="split">Before / After Split</button>
        </div>
      </div>

      ${
        mode === "split"
          ? `<div class="grid-2"><div id="c4-canvas-left"></div><div id="c4-canvas-right"></div></div>`
          : `<div id="c4-canvas-single"></div>`
      }
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Architectural Boundary Impact</h3>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Component</th>
            <th>Change</th>
            <th>Boundary / Layer</th>
            <th>System-Level Impact</th>
          </tr>
        </thead>
        <tbody>
          ${(ws.c4?.boundaries || [])
            .map(
              (b) => `
            <tr>
              <td class="mono">${escapeHtml(b.component)}</td>
              <td>
                <span class="badge ${
                  String(b.change).toLowerCase().includes("add")
                    ? "badge-added"
                    : String(b.change).toLowerCase().includes("rem")
                    ? "badge-removed"
                    : "badge-modified"
                }">${escapeHtml(b.change)}</span>
              </td>
              <td>${escapeHtml(b.boundary)}</td>
              <td style="color:var(--text-secondary);">${escapeHtml(b.impact)}</td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll("[data-c4-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.c4Mode = btn.dataset.c4Mode;
      store.notify();
    });
  });

  if (mode === "split") {
    await mountMermaidViewer(document.getElementById("c4-canvas-left"), {
      title: `Before (${ws.base.slice(0, 7)})`,
      code: ws.c4?.before || "",
      onCodeChange: (val) => {
        ws.c4.before = val;
        store.persist();
      }
    });
    await mountMermaidViewer(document.getElementById("c4-canvas-right"), {
      title: `After (${ws.head.slice(0, 7)})`,
      code: ws.c4?.after || "",
      onCodeChange: (val) => {
        ws.c4.after = val;
        store.persist();
      }
    });
  } else {
    const key = mode === "before" ? "before" : mode === "after" ? "after" : "diff";
    const label =
      key === "diff"
        ? "C4 Combined Diff Overlay"
        : key === "before"
        ? `C4 Before (${ws.base.slice(0, 7)})`
        : `C4 After (${ws.head.slice(0, 7)})`;
    await mountMermaidViewer(document.getElementById("c4-canvas-single"), {
      title: label,
      code: ws.c4?.[key] || "",
      height: 470,
      onCodeChange: (val) => {
        ws.c4[key] = val;
        store.persist();
      }
    });
  }
}
