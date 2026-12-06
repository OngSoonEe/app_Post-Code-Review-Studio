import { renderMermaid, downloadFile, escapeHtml } from "../core/runtime.js";

export async function mountDiagramCanvas(hostEl, { code, filename = "c4-diff.svg", height = 430 }) {
  if (!hostEl) return;
  let scale = 1;
  let x = 0;
  let y = 0;

  hostEl.innerHTML = `
    <div style="position:relative;">
      <div style="position:absolute;top:10px;right:10px;z-index:5;display:flex;gap:4px;">
        <button class="btn btn-sm" data-zoom="in" title="Zoom in">+</button>
        <button class="btn btn-sm" data-zoom="out" title="Zoom out">&minus;</button>
        <button class="btn btn-sm" data-zoom="fit" title="Reset view">Reset</button>
        <button class="btn btn-sm" data-zoom="svg" title="Download SVG">SVG</button>
      </div>
      <div class="diagram-viewport" style="height:${height}px;" data-vp>
        <div class="diagram-canvas" data-canvas></div>
      </div>
    </div>
  `;

  const vp = hostEl.querySelector("[data-vp]");
  const canvas = hostEl.querySelector("[data-canvas]");

  const updateTransform = () => {
    canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };

  try {
    canvas.innerHTML = await renderMermaid(code);
  } catch (err) {
    canvas.innerHTML = `<pre style="color:var(--red-fg);padding:16px;font-size:12px;">Diagram syntax error:\n${escapeHtml(err.message)}</pre>`;
  }

  let dragging = false;
  let sx = 0;
  let sy = 0;

  vp.addEventListener("pointerdown", (e) => {
    dragging = true;
    sx = e.clientX - x;
    sy = e.clientY - y;
    vp.setPointerCapture(e.pointerId);
  });

  vp.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    x = e.clientX - sx;
    y = e.clientY - sy;
    updateTransform();
  });

  vp.addEventListener("pointerup", () => {
    dragging = false;
  });

  vp.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      scale = Math.min(3, Math.max(0.35, scale + (e.deltaY < 0 ? 0.1 : -0.1)));
      updateTransform();
    },
    { passive: false }
  );

  hostEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-zoom]");
    if (!btn) return;
    const act = btn.dataset.zoom;
    if (act === "in") scale = Math.min(3, scale + 0.18);
    else if (act === "out") scale = Math.max(0.35, scale - 0.18);
    else if (act === "fit") {
      scale = 1;
      x = 0;
      y = 0;
    } else if (act === "svg") {
      const svg = canvas.querySelector("svg");
      if (svg) downloadFile(filename, svg.outerHTML, "image/svg+xml");
      return;
    }
    updateTransform();
  });
}
