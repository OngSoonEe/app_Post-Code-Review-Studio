import { store } from "../core/store.js";
import { mountDiagramCanvas } from "../components/diagramCanvas.js";
import { refineSessionWithAI } from "../core/llmClient.js";
import { escapeHtml } from "../core/runtime.js";

export async function renderStage1View(container) {
  const s = store.session;
  const tab = store.c4Tab || "diff";
  const hasAiKey = Boolean(store.settings.aiApiKey);

  container.innerHTML = `
    <div class="stage1-grid">
      <!-- Left: C4 Diagram + Traceable Evidence -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Structural Component Diff</h2>
              <div style="font-size:12px;color:var(--text-muted);margin-top:1px;">
                ${s.c4.isStructural ? "Structural component or dependency change detected" : "Behavioral edit within existing component boundaries"}
              </div>
            </div>
            <div class="segmented">
              <button class="${tab === "diff" ? "active" : ""}" data-c4-tab="diff">Diff</button>
              <button class="${tab === "before" ? "active" : ""}" data-c4-tab="before">Before</button>
              <button class="${tab === "after" ? "active" : ""}" data-c4-tab="after">After</button>
              <button class="${tab === "source" ? "active" : ""}" data-c4-tab="source">Mermaid</button>
            </div>
          </div>

          ${
            tab === "source"
              ? `
            <div class="panel-body">
              <label class="field-label">Edit C4 Diff Mermaid Source</label>
              <textarea class="textarea mono" rows="14" id="s1-mmd-src">${escapeHtml(s.c4.diff)}</textarea>
              <div style="display:flex;justify-content:flex-end;margin-top:10px;">
                <button class="btn btn-primary btn-sm" id="s1-apply-mmd">Apply &amp; Render</button>
              </div>
            </div>
          `
              : `<div id="s1-diagram-mount"></div>`
          }

          ${
            tab === "diff"
              ? `
            <div class="diagram-legend">
              <div class="legend-items">
                <span><span class="legend-swatch" style="background:#22863a;"></span><code>[+]</code> Added</span>
                <span><span class="legend-swatch" style="background:#b08800;"></span><code>[~]</code> Changed</span>
                <span><span class="legend-swatch" style="background:#cb2431;"></span><code>[-]</code> Removed</span>
              </div>
              <span>Drag to pan &bull; Scroll to zoom</span>
            </div>
          `
              : ""
          }
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Traceable Evidence</h3>
            <span style="font-size:12px;color:var(--text-muted);">${s.c4.evidence.length} component(s)</span>
          </div>
          <div class="panel-body" style="padding-top:8px;padding-bottom:8px;">
            <ul class="evidence-list">
              ${
                s.c4.evidence.length
                  ? s.c4.evidence
                      .map((ev) => {
                        const tagCls =
                          ev.state === "added" ? "tag-green" : ev.state === "removed" ? "tag-red" : "tag-amber";
                        return `
                      <li class="evidence-item">
                        <span class="tag ${tagCls} mono">${escapeHtml(ev.prefix)}</span>
                        <div>
                          <code class="mono" style="font-weight:600;">${escapeHtml(ev.component)}</code>
                          <span style="color:var(--text-secondary);"> &mdash; ${escapeHtml(ev.detail)}</span>
                        </div>
                      </li>
                    `;
                      })
                      .join("")
                  : `<li class="evidence-item" style="color:var(--text-muted);">No architectural components modified (tests, docs, or noise only).</li>`
              }
            </ul>
          </div>
        </div>
      </div>

      <!-- Right: Summary + Reading Order Confirmation (Pause Point 1) -->
      <div class="panel" style="position:sticky;top:72px;">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Scope &amp; Reading Order</h2>
            <div style="font-size:12px;color:var(--text-muted);">Motif: <code class="mono">${escapeHtml(s.motif)}</code></div>
          </div>
          ${
            hasAiKey
              ? `<button class="btn btn-sm" id="s1-ai-refine">Refine with AI</button>`
              : ""
          }
        </div>

        <div class="panel-body" style="display:flex;flex-direction:column;gap:16px;">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:5px;">
              <label class="field-label" style="margin:0;">High-Level Summary (<code>diff.component.md</code>)</label>
              <span id="s1-char-hint" style="font-size:11px;color:var(--text-muted);"></span>
            </div>
            <textarea class="textarea" rows="4" id="s1-summary">${escapeHtml(s.summary)}</textarea>
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;">
              <span class="field-label" style="margin:0;">Component Walkthrough Queue (${s.components.length})</span>
              <span style="font-size:11px;color:var(--text-muted);">foundation &rarr; core &rarr; wiring &rarr; ui</span>
            </div>

            ${
              s.components.length === 0
                ? `<div style="padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);font-size:12.5px;color:var(--text-muted);">
                    No production components in diff (${s.contextFiles.length} test/doc files only). Confirm below to proceed directly to Stage 3.
                  </div>`
                : `
                <div class="scope-queue">
                  ${s.components
                    .map(
                      (c, idx) => `
                    <div class="scope-item ${c.status === "skipped" ? "skipped" : ""}">
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:6px;">
                          <span class="mono" style="color:var(--text-muted);font-size:11.5px;">${idx + 1}.</span>
                          <span class="mono" style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(c.path)}">
                            ${escapeHtml(c.path)}
                          </span>
                        </div>
                        <div style="display:flex;gap:6px;margin-top:3px;padding-left:18px;">
                          <span class="tag">${escapeHtml(c.role)}</span>
                          ${c.risk === "HIGH" ? `<span class="tag tag-red">High risk</span>` : ""}
                          <span class="mono" style="font-size:11px;color:var(--text-muted);">+${c.additions}/-${c.deletions}</span>
                        </div>
                      </div>
                      <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
                        <button class="btn btn-sm btn-ghost" data-move-idx="${idx}" data-move-dir="-1" ${idx === 0 ? "disabled" : ""} title="Move earlier">&uarr;</button>
                        <button class="btn btn-sm btn-ghost" data-move-idx="${idx}" data-move-dir="1" ${idx === s.components.length - 1 ? "disabled" : ""} title="Move later">&darr;</button>
                        <button class="btn btn-sm" data-toggle-skip="${idx}">
                          ${c.status === "skipped" ? "Include" : "Skip"}
                        </button>
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>
              `
            }

            ${
              s.contextFiles.length > 0
                ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:8px;">
                    +${s.contextFiles.length} context file(s) (${s.contextFiles.map((f) => f.role).filter((v, i, a) => a.indexOf(v) === i).join(", ")}) available in Stage 2 &amp; Stage 3.
                  </div>`
                : ""
            }
          </div>

          <div id="s1-err" style="color:var(--red-fg);font-size:12px;"></div>

          <button class="btn btn-primary" style="width:100%;height:36px;" id="s1-confirm">
            ${s.stage1Confirmed ? "Update Scope & Continue Walkthrough →" : "Confirm Scope & Start Walkthrough →"}
          </button>
        </div>
      </div>
    </div>
  `;

  // Live summary char counter matching `pcr.py` >= 20 char requirement
  const sumEl = document.getElementById("s1-summary");
  const hintEl = document.getElementById("s1-char-hint");
  const updateHint = () => {
    const len = sumEl.value.trim().length;
    s.summary = sumEl.value;
    hintEl.textContent = len >= 20 ? "Gate ready" : `${len}/20 chars min`;
    hintEl.style.color = len >= 20 ? "var(--green-fg)" : "var(--amber-fg)";
  };
  updateHint();
  sumEl.addEventListener("input", updateHint);

  container.querySelectorAll("[data-c4-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.c4Tab = btn.dataset.c4Tab;
      store.notify();
    });
  });

  document.getElementById("s1-apply-mmd")?.addEventListener("click", () => {
    s.c4.diff = document.getElementById("s1-mmd-src").value;
    store.c4Tab = "diff";
    store.notify();
  });

  container.querySelectorAll("[data-move-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.moveComponent(Number(btn.dataset.moveIdx), Number(btn.dataset.moveDir));
    });
  });

  container.querySelectorAll("[data-toggle-skip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.toggleSkip);
      const comp = s.components[idx];
      if (comp.status === "skipped") {
        comp.status = "pending";
        comp.note = "";
        store.notify();
      } else {
        const reason = window.prompt(`Reason for skipping ${comp.path}:`, comp.note || "Out of scope for deep walkthrough");
        if (reason !== null) {
          store.markComponentAndAdvance(idx, { status: "skipped", note: reason || "Descope approved in Stage 1" });
        }
      }
    });
  });

  document.getElementById("s1-ai-refine")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const errEl = document.getElementById("s1-err");
    btn.disabled = true;
    btn.textContent = "Synthesizing...";
    errEl.textContent = "";
    try {
      await refineSessionWithAI(s, store.settings);
      store.notify();
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Refine with AI";
    }
  });

  document.getElementById("s1-confirm").addEventListener("click", async (ev) => {
    const errEl = document.getElementById("s1-err");
    if (sumEl.value.trim().length < 20) {
      errEl.textContent = "Provide a brief architectural summary (at least 20 characters) to satisfy Stage 1 gate.";
      return;
    }
    ev.currentTarget.disabled = true;
    try {
      await store.confirmStage1AndProceed(sumEl.value);
    } catch (err) {
      errEl.textContent = err.message;
      ev.currentTarget.disabled = false;
    }
  });

  if (tab !== "source") {
    const code = tab === "before" ? s.c4.before : tab === "after" ? s.c4.after : s.c4.diff;
    await mountDiagramCanvas(document.getElementById("s1-diagram-mount"), {
      code,
      filename: `${s.repoName}-${tab}.svg`,
      height: 430
    });
  }
}
