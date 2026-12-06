import { store } from "../core/store.js";
import { renderDiffHtml } from "../components/diffTable.js";
import { sendCopilotPrompt } from "../components/chatDrawer.js";
import { escapeHtml } from "../core/runtime.js";

export function renderWalkthroughLens(container) {
  const ws = store.workspace;
  const files = ws.files || [];
  if (!files.length) {
    container.innerHTML = `<div class="card" style="padding:24px;text-align:center;color:var(--text-muted);">No changed files in this range.</div>`;
    return;
  }

  const idx = Math.min(Math.max(0, store.activeFileIndex), files.length - 1);
  const f = files[idx];
  const reviewedCount = files.filter((x) => x.reviewed).length;

  container.innerHTML = `
    <div class="walkthrough-grid">
      <!-- Reading Order Sidebar -->
      <aside class="card file-rail">
        <div class="card-header" style="padding:10px 12px;">
          <span style="font-weight:600;font-size:12.5px;">Reading Order</span>
          <span class="mono" style="font-size:11.5px;color:var(--text-muted);">${reviewedCount}/${files.length} read</span>
        </div>
        <div>
          ${files
            .map(
              (item, i) => `
            <button class="file-nav-btn ${i === idx ? "active" : ""}" data-file-idx="${i}">
              <span class="mono" style="font-size:12px;color:${item.reviewed ? "var(--green-fg)" : "var(--text-muted)"};">
                ${item.reviewed ? "&#10003;" : `${i + 1}.`}
              </span>
              <div style="min-width:0;flex:1;">
                <div class="mono" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(item.path)}">
                  ${escapeHtml(item.path.split("/").pop())}
                </div>
                <div style="font-size:11px;color:var(--text-muted);display:flex;justify-content:space-between;margin-top:2px;">
                  <span>${escapeHtml(item.role)}</span>
                  <span class="mono">+${item.additions}/-${item.deletions}</span>
                </div>
              </div>
            </button>
          `
            )
            .join("")}
        </div>
      </aside>

      <!-- Rich Explanation + Interactive Diff -->
      <section style="min-width:0;">
        <div class="card">
          <div class="card-header">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
              <h2 class="card-title mono" style="font-size:14px;">${escapeHtml(f.path)}</h2>
              <span class="badge">${escapeHtml(f.language)}</span>
              <span class="badge">${escapeHtml(f.role)}</span>
              <span class="mono" style="font-size:11.5px;color:var(--text-muted);">+${f.additions} / -${f.deletions}</span>
            </div>

            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <div class="segmented">
                <button class="${store.diffMode === "unified" ? "active" : ""}" data-dmode="unified">Unified</button>
                <button class="${store.diffMode === "split" ? "active" : ""}" data-dmode="split">Split</button>
              </div>
              <button class="btn btn-sm ${f.reviewed ? "" : "btn-primary"}" id="wt-toggle-read">
                ${f.reviewed ? "✓ Understood" : "Mark Understood & Next →"}
              </button>
            </div>
          </div>

          <div class="card-body">
            <!-- Rich Multi-Faceted Change & Language Guide (Replaces single-line blurb) -->
            <div class="explain-box">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:12.8px;">What Changed &amp; How to Read This File</strong>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button class="btn btn-sm" id="wt-ask-explain">Deep Dive in Chat</button>
                  <button class="btn btn-sm" id="wt-ask-lang">Explain ${escapeHtml(f.language)} Syntax</button>
                </div>
              </div>

              <div class="explain-grid">
                <div>
                  <div style="font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:4px;">Key Changes</div>
                  <ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--text-secondary);">
                    ${f.details.whatChangedBullets.map((b) => `<li style="margin-bottom:3px;">${escapeHtml(b)}</li>`).join("")}
                  </ul>
                </div>

                <div>
                  <div style="font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:4px;">Verify Intent &amp; Language Notes</div>
                  <ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--text-secondary);">
                    ${f.details.verifyPoints.map((v) => `<li style="margin-bottom:3px;">${escapeHtml(v)}</li>`).join("")}
                    ${f.details.langNotes
                      .map((n) => `<li style="margin-bottom:3px;"><strong>${escapeHtml(n.label)}:</strong> ${escapeHtml(n.explain)}</li>`)
                      .join("")}
                  </ul>
                </div>
              </div>
            </div>

            <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
              Tip: Click any <strong>line number</strong> or <strong>Ask Co-Pilot about hunk</strong> to ask about specific code.
            </div>

            <div id="wt-diff-mount">
              ${renderDiffHtml(f, { mode: store.diffMode })}
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;">
              <button class="btn btn-sm" id="wt-prev" ${idx === 0 ? "disabled" : ""}>&larr; Previous File</button>
              <span style="font-size:12px;color:var(--text-muted);">File ${idx + 1} of ${files.length}</span>
              <button class="btn btn-sm" id="wt-next" ${idx >= files.length - 1 ? "disabled" : ""}>Next File &rarr;</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll("[data-file-idx]").forEach((btn) => {
    btn.onclick = () => store.selectFile(Number(btn.dataset.fileIdx));
  });

  container.querySelectorAll("[data-dmode]").forEach((btn) => {
    btn.onclick = () => {
      store.diffMode = btn.dataset.dmode;
      store.notify();
    };
  });

  document.getElementById("wt-toggle-read").onclick = () => store.toggleReviewed(idx);
  document.getElementById("wt-prev").onclick = () => {
    if (idx > 0) store.selectFile(idx - 1);
  };
  document.getElementById("wt-next").onclick = () => {
    if (idx + 1 < files.length) store.selectFile(idx + 1);
  };

  document.getElementById("wt-ask-explain").onclick = () => {
    sendCopilotPrompt(`Walk me through \`${f.path}\` step by step. Why were these changes made, and do they look clean and idiomatic?`);
  };

  document.getElementById("wt-ask-lang").onclick = () => {
    sendCopilotPrompt(`I'm less familiar with some of the ${f.language} patterns or libraries in \`${f.path}\`. Teach me the syntax, types, and idioms used in this diff.`);
  };

  // Click line number or "Ask Co-Pilot about hunk"
  document.getElementById("wt-diff-mount").addEventListener("click", (e) => {
    const hunkBtn = e.target.closest("[data-ask-hunk]");
    if (hunkBtn) {
      const h = f.hunks[Number(hunkBtn.dataset.askHunk)];
      if (h) {
        const snippet = h.lines
          .slice(0, 25)
          .map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.content}`)
          .join("\n");
        sendCopilotPrompt(`Explain this hunk in \`${f.path}\` (${h.header}):\n\`\`\`diff\n${snippet}\n\`\`\``);
      }
      return;
    }

    const lnCell = e.target.closest("[data-ask-line]");
    if (lnCell && lnCell.dataset.askLine) {
      const ln = lnCell.dataset.askLine;
      const code = lnCell.dataset.askCode || "";
      sendCopilotPrompt(`In \`${f.path}\` around line ${ln}: \`${code.trim()}\` — what does this line do and why is it written this way?`);
    }
  });
}
