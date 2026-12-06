let mmdCounter = 0;

export function configureRuntimes(theme = "light") {
  if (window.mermaid) {
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: "loose",
      theme: theme === "dark" ? "dark" : "neutral",
      fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
      flowchart: { htmlLabels: true, curve: "basis" }
    });
  }
  if (window.marked) {
    window.marked.setOptions({ gfm: true, breaks: false });
  }
}

export async function renderMermaid(code) {
  if (!window.mermaid) throw new Error("Mermaid runtime unavailable.");
  const src = (code || "").trim();
  if (!src) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="60"><text x="14" y="34" fill="#6b7280" font-size="12" font-family="monospace">No diagram</text></svg>`;
  }
  mmdCounter += 1;
  const id = `mmd-${Date.now()}-${mmdCounter}`;
  const { svg } = await window.mermaid.render(id, src);
  return svg;
}

export function renderMarkdownHtml(mdText) {
  const html = window.marked ? window.marked.parse(mdText || "") : `<pre>${escapeHtml(mdText || "")}</pre>`;
  return window.DOMPurify ? window.DOMPurify.sanitize(html) : html;
}

export function highlightCodeBlocks(rootEl) {
  if (!rootEl || !window.hljs) return;
  rootEl.querySelectorAll("pre code").forEach((el) => {
    try {
      window.hljs.highlightElement(el);
    } catch {
      // ignore
    }
  });
}

export function downloadFile(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
