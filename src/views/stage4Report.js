import { store } from "../core/store.js";
import { generateFinalReportMarkdown } from "../core/analyzer.js";
import { renderMarkdownDocument, downloadFile, copyText, escapeHtml } from "../core/runtime.js";

let reportMode = "preview"; // "preview" | "markdown"

export async function renderStage4View(container) {
  const s = store.session;
  const doneCount = s.components.filter((c) => c.status === "done").length;
  const skipCount = s.components.filter((c) => c.status === "skipped").length;
  const concernsCount = s.components.reduce(
    (acc, c) => acc + (c.signals?.annotations?.filter((a) => a.kind === "concern").length || 0),
    0
  );

  const generatedMd = generateFinalReportMarkdown(s);
  const canSaveDisk = s.sourceType === "server" || Boolean(store.dirHandle);

  container.innerHTML = `
    <div style="max-width:1040px;margin:0 auto;">
      <!-- The 3 Questions That Matter (orchestrator/SKILL.md) -->
      <div class="trio-grid">
        <div class="panel" style="padding:14px 16px;">
          <div style="font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:4px;">1. What changed?</div>
          <div style="font-size:13px;color:var(--text);">${escapeHtml(s.summary)}</div>
        </div>
        <div class="panel" style="padding:14px 16px;">
          <div style="font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:4px;">2. Was it done correctly?</div>
          <div style="font-size:13px;color:var(--text);">
            <strong>${doneCount}/${s.components.length}</strong> component(s) verified${skipCount ? `, ${skipCount} skipped` : ""}.
            <strong>${concernsCount}</strong> grounded concern(s) noted across diff hunks.
          </div>
        </div>
        <div class="panel" style="padding:14px 16px;">
          <div style="font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:4px;">3. What do tests cover?</div>
          <div style="font-size:13px;color:var(--text);">
            <code class="mono" style="font-size:12px;">${escapeHtml(s.stage3?.cmd || "—")}</code><br />
            Verdict: <strong>${escapeHtml(s.stage3?.verdict || "—")}</strong> ${s.stage3?.cov ? `(${escapeHtml(s.stage3.cov)} modified-file cov)` : ""}
          </div>
        </div>
      </div>

      <!-- Open Questions Pause Notes -->
      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-body" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <label style="font-size:12.5px;font-weight:600;white-space:nowrap;">Open Questions / Follow-ups:</label>
          <input
            class="input"
            style="flex:1;min-width:240px;"
            id="s4-questions"
            value="${escapeHtml(s.openQuestions || "")}"
            placeholder="Optional open questions to append to section 5 of post-change-review.md..."
          />
          <button class="btn btn-sm" id="s4-apply-q">Update Report</button>
        </div>
      </div>

      <!-- Full Report Artifact (post-change-review.md) -->
      <div class="panel">
        <div class="panel-header">
          <div style="display:flex;align-items:center;gap:10px;">
            <h2 class="panel-title mono">post-change-review.md</h2>
            <div class="segmented">
              <button class="${reportMode === "preview" ? "active" : ""}" data-rmode="preview">Document</button>
              <button class="${reportMode === "markdown" ? "active" : ""}" data-rmode="markdown">Markdown</button>
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              canSaveDisk
                ? `<button class="btn btn-primary btn-sm" id="s4-save-repo">Save to .post-change-review/</button>`
                : ""
            }
            <button class="btn btn-sm" id="s4-copy-md">Copy Markdown</button>
            <button class="btn btn-sm" id="s4-dl-md">Download .md</button>
            <button class="btn btn-sm" id="s4-dl-state">state.json</button>
          </div>
        </div>

        <div class="panel-body">
          <div id="s4-toast" style="font-size:12px;color:var(--green-fg);margin-bottom:8px;"></div>
          ${
            reportMode === "markdown"
              ? `<textarea class="textarea mono" rows="24" id="s4-md-raw">${escapeHtml(generatedMd)}</textarea>`
              : `<div class="report-doc" id="s4-doc-preview"></div>`
          }
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll("[data-rmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      reportMode = btn.dataset.rmode;
      renderStage4View(container);
    });
  });

  document.getElementById("s4-apply-q").onclick = () => {
    s.openQuestions = document.getElementById("s4-questions").value;
    store.notify();
  };

  document.getElementById("s4-save-repo")?.addEventListener("click", async () => {
    const raw = document.getElementById("s4-md-raw")?.value || generatedMd;
    const toast = document.getElementById("s4-toast");
    try {
      const res = await store.finalizeReport(raw);
      toast.textContent = res.savedTo ? `Saved to ${res.savedTo}` : "Saved to .post-change-review/post-change-review.md";
    } catch (err) {
      toast.style.color = "var(--red-fg)";
      toast.textContent = err.message;
    }
  });

  document.getElementById("s4-copy-md").onclick = async (ev) => {
    const raw = document.getElementById("s4-md-raw")?.value || generatedMd;
    await copyText(raw);
    ev.currentTarget.textContent = "Copied";
    setTimeout(() => {
      ev.currentTarget.textContent = "Copy Markdown";
    }, 1500);
  };

  document.getElementById("s4-dl-md").onclick = () => {
    const raw = document.getElementById("s4-md-raw")?.value || generatedMd;
    downloadFile("post-change-review.md", raw, "text/markdown");
  };

  document.getElementById("s4-dl-state").onclick = () => {
    const ledger = {
      repo: s.repo,
      base: s.base,
      head: s.head,
      generated: s.generated,
      components: s.components.map(({ path, change, status, note }) => ({ path, change, status, note })),
      context_files: s.contextFiles.map(({ path, change, status, note }) => ({ path, change, status, note })),
      stage3: s.stage3 || {}
    };
    downloadFile("state.json", JSON.stringify(ledger, null, 2), "application/json");
  };

  if (reportMode === "preview") {
    await renderMarkdownDocument(generatedMd, document.getElementById("s4-doc-preview"));
  }
}
