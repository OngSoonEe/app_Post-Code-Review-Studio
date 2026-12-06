let mermaidSeq = 0;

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
  if (!window.mermaid) {
    throw new Error("Mermaid runtime unavailable.");
  }
  const src = (code || "").trim();
  if (!src) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><text x="16" y="34" fill="#71717a" font-size="12" font-family="monospace">No diagram content</text></svg>`;
  }
  mermaidSeq += 1;
  const id = `mmd-${Date.now()}-${mermaidSeq}`;
  const { svg } = await window.mermaid.render(id, src);
  return svg;
}

export async function renderMarkdownDocument(mdText, container) {
  if (!container) return;
  const html = window.marked ? window.marked.parse(mdText || "") : `<pre>${escapeHtml(mdText || "")}</pre>`;
  container.innerHTML = window.DOMPurify ? window.DOMPurify.sanitize(html) : html;

  const blocks = container.querySelectorAll("pre code");
  for (const block of blocks) {
    const raw = block.textContent.trim();
    const isMermaid =
      block.classList.contains("language-mermaid") ||
      raw.startsWith("C4Component") ||
      raw.startsWith("flowchart ") ||
      raw.startsWith("sequenceDiagram");

    if (isMermaid) {
      const box = document.createElement("div");
      box.style.cssText = "padding:16px;background:var(--bg-code);border:1px solid var(--border);border-radius:6px;margin:12px 0;overflow-x:auto;";
      try {
        box.innerHTML = await renderMermaid(raw);
      } catch (err) {
        box.innerHTML = `<pre style="color:var(--red-fg);margin:0;">Diagram syntax error: ${escapeHtml(err.message)}</pre>`;
      }
      block.parentElement.replaceWith(box);
    } else if (window.hljs) {
      window.hljs.highlightElement(block);
    }
  }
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

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

export function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
