import { store } from "../core/state.js";
import { renderMarkdownWithMermaid, downloadBlob, escapeHtml } from "../core/runtime.js";

export async function renderArtifactsView(container) {
  const ws = store.activeWorkspace;
  let activeDoc = "postChangeReviewMd";

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <h2 class="card-title">PCR Artifacts &amp; Markdown + Mermaid Sandbox</h2>
          <button class="btn btn-sm btn-primary" data-doc="postChangeReviewMd">post-change-review.md</button>
          <button class="btn btn-sm" data-doc="diffComponentMd">diff.component.md</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="exp-state-json">Export <code>state.json</code></button>
          <button class="btn btn-sm" id="exp-md">Download <code>.md</code></button>
          <button class="btn btn-sm btn-primary" id="exp-workspace">Export Full Workspace JSON</button>
        </div>
      </div>

      <div class="grid-2">
        <div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
            Markdown Source (supports fenced <code>\`\`\`mermaid</code> blocks)
          </div>
          <textarea class="textarea-input" rows="22" id="art-editor">${escapeHtml(ws.artifacts?.postChangeReviewMd || "")}</textarea>
        </div>
        <div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">Live Rendered Report</div>
          <div id="art-preview" class="markdown-body" style="border:1px solid var(--border-subtle);border-radius:8px;padding:16px;background:var(--bg-code);max-height:520px;overflow-y:auto;"></div>
        </div>
      </div>
    </div>
  `;

  const editor = document.getElementById("art-editor");
  const preview = document.getElementById("art-preview");
  const docBtns = container.querySelectorAll("[data-doc]");

  async function refreshPreview() {
    await renderMarkdownWithMermaid(editor.value, preview);
  }

  await refreshPreview();

  let debounceTimer = null;
  editor.addEventListener("input", () => {
    ws.artifacts[activeDoc] = editor.value;
    store.persist();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(refreshPreview, 260);
  });

  docBtns.forEach((btn) => {
    btn.addEventListener("click", async () => {
      activeDoc = btn.dataset.doc;
      docBtns.forEach((b) => b.classList.toggle("btn-primary", b === btn));
      editor.value = ws.artifacts?.[activeDoc] || "";
      await refreshPreview();
    });
  });

  document.getElementById("exp-state-json").addEventListener("click", () => {
    const ledger = {
      repo: ws.repo,
      base: ws.base,
      head: ws.head,
      generated: ws.generated,
      components: ws.components.map(({ path, change, status, note }) => ({ path, change, status, note })),
      context_files: (ws.context_files || []).map(({ path, change, status, note }) => ({ path, change, status, note })),
      stage3: ws.stage3 || {}
    };
    downloadBlob("state.json", JSON.stringify(ledger, null, 2), "application/json");
  });

  document.getElementById("exp-md").addEventListener("click", () => {
    const fname = activeDoc === "diffComponentMd" ? "diff.component.md" : "post-change-review.md";
    downloadBlob(fname, editor.value, "text/markdown");
  });

  document.getElementById("exp-workspace").addEventListener("click", () => {
    downloadBlob(`${ws.id}.pcr-workspace.json`, JSON.stringify(ws, null, 2), "application/json");
  });
}
