import { renderMermaid, downloadFile, escapeHtml } from "../core/runtime.js";

export async function mountDiagramCanvas(hostEl, { code, filename = "architecture-diff.svg", height = 420 }) {
  if (!hostEl) return;
  let scale = 1;
  let x = 0;
  let y = 0;

  hostEl.innerHTML = `
    <div style="position:relative;">
      <div style="position:absolute;top:10px;right:10px;z-index:5;display:flex;gap:4px;">
        <button class="btn btn-sm" data-zoom="in">+</button>
        <button class="btn btn-sm" data-zoom="out">&minus;</button>
        <button class="btn btn-sm" data-zoom="reset">Reset</button>
        <button class="btn btn-sm" data-zoom="svg">SVG</button>
      </div>
      <div class="diagram-stage" style="height:${height}px;" data-stage>
        <div data-canvas style="transform-origin:center center;"></div>
      </div>
    </div>
  `;

  const stage = hostEl.querySelector("[data-stage]");
  const canvas = hostEl.querySelector("[data-canvas]");

  const apply = () => {
    canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };

  try {
    canvas.innerHTML = await renderMermaid(code);
  } catch (err) {
    canvas.innerHTML = `<pre style="color:var(--red-fg);padding:16px;font-size:12px;">Diagram error: ${escapeHtml(err.message)}</pre>`;
  }

  let drag = false;
  let sx = 0;
  let sy = 0;
  stage.addEventListener("pointerdown", (e) => {
    drag = true;
    sx = e.clientX - x;
    sy = e.clientY - y;
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (!drag) return;
    x = e.clientX - sx;
    y = e.clientY - sy;
    apply();
  });
  stage.addEventListener("pointerup", () => {
    drag = false;
  });
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      scale = Math.min(3, Math.max(0.35, scale + (e.deltaY < 0 ? 0.1 : -0.1)));
      apply();
    },
    { passive: false }
  );

  hostEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-zoom]");
    if (!btn) return;
    const z = btn.dataset.zoom;
    if (z === "in") scale = Math.min(3, scale + 0.18);
    else if (z === "out") scale = Math.max(0.35, scale - 0.18);
    else if (z === "reset") { scale = 1; x = 0; y = 0; }
    else if (z === "svg") {
      const svg = canvas.querySelector("svg");
      if (svg) downloadFile(filename, svg.outerHTML, "image/svg+xml");
      return;
    }
    apply();
  });
}
