import { renderMermaidSvg, downloadBlob, exportSvgAsPng, escapeHtml } from "../core/runtime.js";

/**
 * Mounts an interactive Mermaid diagram viewer with pan, zoom, fit, SVG/PNG export,
 * and an optional collapsible live Mermaid source editor.
 */
export async function mountMermaidViewer(containerEl, { title, code, allowEdit = true, onCodeChange = null, height = 430 }) {
  if (!containerEl) return;

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let currentCode = code || "";
  let editorOpen = false;

  containerEl.innerHTML = `
    <div class="mermaid-shell">
      <div class="mermaid-toolbar">
        <div style="display:flex;align-items:center;gap:8px;">
          <strong style="font-size:12.5px;">${escapeHtml(title || "Mermaid Diagram")}</strong>
          <span class="badge badge-accent" data-zoom-label>100%</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm" data-act="zoom-in" title="Zoom In">+</button>
          <button class="btn btn-sm" data-act="zoom-out" title="Zoom Out">&minus;</button>
          <button class="btn btn-sm" data-act="reset" title="Reset Pan/Zoom">Fit</button>
          <button class="btn btn-sm" data-act="svg">SVG</button>
          <button class="btn btn-sm" data-act="png">PNG</button>
          ${allowEdit ? `<button class="btn btn-sm" data-act="toggle-edit">Live Source</button>` : ""}
        </div>
      </div>
      <div class="mermaid-stage" style="height:${height}px;" data-stage>
        <div class="mermaid-transform" data-transform></div>
      </div>
      <div data-editor-wrap hidden style="border-top:1px solid var(--border-subtle);padding:12px;background:var(--bg-surface);">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span style="font-size:11.5px;color:var(--text-muted);">Edit Mermaid syntax (auto-renders)</span>
          <button class="btn btn-sm btn-primary" data-act="apply-code">Render</button>
        </div>
        <textarea class="textarea-input" rows="7" data-code-input>${escapeHtml(currentCode)}</textarea>
      </div>
    </div>
  `;

  const stage = containerEl.querySelector("[data-stage]");
  const transformEl = containerEl.querySelector("[data-transform]");
  const zoomLabel = containerEl.querySelector("[data-zoom-label]");
  const editorWrap = containerEl.querySelector("[data-editor-wrap]");
  const codeInput = containerEl.querySelector("[data-code-input]");

  function applyTransform() {
    transformEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  }

  async function draw() {
    try {
      const svg = await renderMermaidSvg(currentCode);
      transformEl.innerHTML = svg;
    } catch (err) {
      transformEl.innerHTML = `<pre style="color:var(--removed);padding:16px;">Mermaid Error:\n${escapeHtml(err.message)}</pre>`;
    }
  }

  await draw();

  // Drag to pan + Ctrl/Wheel to zoom
  let dragging = false;
  let startX = 0;
  let startY = 0;

  stage.addEventListener("pointerdown", (e) => {
    dragging = true;
    startX = e.clientX - tx;
    startY = e.clientY - ty;
    stage.setPointerCapture(e.pointerId);
  });

  stage.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    tx = e.clientX - startX;
    ty = e.clientY - startY;
    applyTransform();
  });

  stage.addEventListener("pointerup", () => {
    dragging = false;
  });

  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      scale = Math.min(3.2, Math.max(0.35, scale + delta));
      applyTransform();
    },
    { passive: false }
  );

  containerEl.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === "zoom-in") {
      scale = Math.min(3.2, scale + 0.2);
      applyTransform();
    } else if (act === "zoom-out") {
      scale = Math.max(0.35, scale - 0.2);
      applyTransform();
    } else if (act === "reset") {
      scale = 1;
      tx = 0;
      ty = 0;
      applyTransform();
    } else if (act === "svg") {
      const svgEl = transformEl.querySelector("svg");
      if (svgEl) downloadBlob("pcr-diagram.svg", svgEl.outerHTML, "image/svg+xml");
    } else if (act === "png") {
      const svgEl = transformEl.querySelector("svg");
      if (svgEl) exportSvgAsPng(svgEl, "pcr-diagram.png");
    } else if (act === "toggle-edit") {
      editorOpen = !editorOpen;
      editorWrap.hidden = !editorOpen;
    } else if (act === "apply-code") {
      currentCode = codeInput.value;
      await draw();
      if (onCodeChange) onCodeChange(currentCode);
    }
  });
}
