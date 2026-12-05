let mermaidCounter = 0;

export function initRuntimes(theme = "dark") {
  if (window.mermaid) {
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: "loose",
      theme: theme === "light" ? "default" : "dark",
      fontFamily: "Inter, system-ui, sans-serif",
      flowchart: { htmlLabels: true, curve: "basis" }
    });
  }

  if (window.marked) {
    window.marked.setOptions({
      gfm: true,
      breaks: false
    });
  }
}

export async function renderMermaidSvg(code) {
  if (!window.mermaid) {
    throw new Error("Mermaid runtime not loaded from CDN.");
  }
  const clean = (code || "").trim();
  if (!clean) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="80"><text x="20" y="45" fill="#94a3b8" font-family="monospace">Empty Mermaid diagram</text></svg>`;
  }
  mermaidCounter += 1;
  const id = `pcr-mermaid-${Date.now()}-${mermaidCounter}`;
  const { svg } = await window.mermaid.render(id, clean);
  return svg;
}

export async function renderMarkdownWithMermaid(markdownText, targetEl) {
  if (!targetEl) return;
  const rawHtml = window.marked ? window.marked.parse(markdownText || "") : `<pre>${escapeHtml(markdownText || "")}</pre>`;
  const safeHtml = window.DOMPurify ? window.DOMPurify.sanitize(rawHtml) : rawHtml;
  targetEl.innerHTML = safeHtml;

  const codeBlocks = targetEl.querySelectorAll("pre code");
  for (const block of codeBlocks) {
    const isMermaid =
      block.classList.contains("language-mermaid") ||
      block.textContent.trim().startsWith("flowchart ") ||
      block.textContent.trim().startsWith("sequenceDiagram") ||
      block.textContent.trim().startsWith("C4");

    if (isMermaid) {
      const pre = block.parentElement;
      const wrapper = document.createElement("div");
      wrapper.className = "mermaid-inline-render";
      wrapper.style.padding = "14px";
      wrapper.style.background = "var(--bg-code)";
      wrapper.style.border = "1px solid var(--border-subtle)";
      wrapper.style.borderRadius = "8px";
      wrapper.style.margin = "12px 0";
      wrapper.style.overflowX = "auto";
      try {
        wrapper.innerHTML = await renderMermaidSvg(block.textContent);
      } catch (err) {
        wrapper.innerHTML = `<pre style="color:var(--removed)">Mermaid syntax error: ${escapeHtml(err.message)}</pre>`;
      }
      pre.replaceWith(wrapper);
    } else if (window.hljs) {
      window.hljs.highlightElement(block);
    }
  }
}

export function downloadBlob(filename, content, mimeType = "text/plain;charset=utf-8") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSvgAsPng(svgElement, filename = "diagram.png") {
  if (!svgElement) return;
  const serializer = new XMLSerializer();
  const svgStr = serializer.serializeToString(svgElement);
  const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  const img = new Image();
  img.onload = () => {
    const bbox = svgElement.getBoundingClientRect();
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(800, Math.round(bbox.width * scale));
    canvas.height = Math.max(500, Math.round(bbox.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0b0f17";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((pngBlob) => {
      if (pngBlob) downloadBlob(filename, pngBlob, "image/png");
      URL.revokeObjectURL(url);
    });
  };
  img.src = url;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
