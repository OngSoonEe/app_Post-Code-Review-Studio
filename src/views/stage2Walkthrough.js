import { store, computeGates } from "../core/store.js";
import { renderDiffHunksHtml } from "../components/diffTable.js";
import { escapeHtml } from "../core/runtime.js";

let viewingContextPath = null;

export function renderStage2View(container) {
  const s = store.session;
  const comps = s.components || [];
  const gates = computeGates(s);

  if (comps.length === 0) {
    container.innerHTML = `
      <div class="panel" style="max-width:640px;margin:24px auto;padding:24px;text-align:center;">
        <h2 class="panel-title" style="margin-bottom:8px;">No Production Components to Walk</h2>
        <p style="color:var(--text-secondary);margin:0 0 16px 0;">All changed files in this diff are tests, documentation, or noise.</p>
        <button class="btn btn-primary" id="s2-jump-s3">Continue to Stage 3: Test Reality &rarr;</button>
      </div>
    `;
    document.getElementById("s2-jump-s3").onclick = () => store.setStage(3);
    return;
  }

  const idx = Math.min(Math.max(0, store.activeComponentIndex), comps.length - 1);
  const activeItem = viewingContextPath
    ? s.contextFiles.find((cf) => cf.path === viewingContextPath) || comps[idx]
    : comps[idx];
  const isContextView = Boolean(viewingContextPath);

  const parsedFile = s.parsedFiles.find((pf) => pf.path === activeItem.path);
  const doneCount = comps.filter((c) => c.status !== "pending").length;

  container.innerHTML = `
    <div class="walkthrough-layout">
      <!-- Left Sticky Component Queue -->
      <aside class="panel component-sidebar">
        <div class="panel-header" style="padding:10px 14px;">
          <span style="font-weight:600;font-size:12.5px;">Components</span>
          <span class="mono" style="font-size:11.5px;color:var(--text-muted);">${doneCount}/${comps.length} verified</span>
        </div>
        <ul class="queue-list">
          ${comps
            .map((c, i) => {
              const icon = c.status === "done" ? "&#10003;" : c.status === "skipped" ? "&ndash;" : "&bull;";
              const iconCls = c.status === "done" ? "done" : c.status === "skipped" ? "skipped" : "";
              const isAct = !isContextView && i === idx;
              return `
                <li>
                  <button class="queue-item ${isAct ? "active" : ""}" data-pick-idx="${i}">
                    <span class="queue-status-icon ${iconCls}">${icon}</span>
                    <div style="min-width:0;flex:1;">
                      <div class="mono" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(c.path)}">
                        ${i + 1}. ${escapeHtml(c.path.split("/").pop())}
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);display:flex;gap:6px;align-items:center;">
                        <span>${escapeHtml(c.role)}</span>
                        ${c.risk === "HIGH" ? `<span style="color:var(--red-fg);font-weight:500;">&bull; High risk</span>` : ""}
                      </div>
                    </div>
                  </button>
                </li>
              `;
            })
            .join("")}
        </ul>

        ${
          s.contextFiles?.length
            ? `
          <details style="border-top:1px solid var(--border);padding:8px 12px;" ${isContextView ? "open" : ""}>
            <summary style="cursor:pointer;font-size:11.5px;font-weight:600;color:var(--text-muted);user-select:none;">
              Context Files (${s.contextFiles.length})
            </summary>
            <ul class="queue-list" style="padding:6px 0 0 0;">
              ${s.contextFiles
                .map(
                  (cf) => `
                <li>
                  <button class="queue-item ${viewingContextPath === cf.path ? "active" : ""}" data-pick-ctx="${escapeHtml(cf.path)}">
                    <span class="mono" style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                      ${escapeHtml(cf.path.split("/").pop())}
                    </span>
                  </button>
                </li>
              `
                )
                .join("")}
            </ul>
          </details>
        `
            : ""
        }

        ${
          gates.stage2.ok
            ? `
          <div style="padding:10px 12px;border-top:1px solid var(--border);">
            <button class="btn btn-primary" style="width:100%;" id="s2-proceed-rail">
              Stage 3: Test Reality &rarr;
            </button>
          </div>
        `
            : ""
        }
      </aside>

      <!-- Main Component Verification Reader -->
      <section style="min-width:0;">
        <div class="panel">
          <div class="panel-header">
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <h2 class="panel-title mono" style="font-size:14px;">${escapeHtml(activeItem.path)}</h2>
                <span class="tag">${escapeHtml(activeItem.change === "A" ? "Added" : activeItem.change === "D" ? "Deleted" : activeItem.change === "R" ? "Renamed" : "Modified")}</span>
                <span class="tag">${escapeHtml(activeItem.role)}</span>
                <span class="mono" style="font-size:11.5px;color:var(--text-muted);">+${activeItem.additions} / -${activeItem.deletions}</span>
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <select class="select" style="width:auto;height:28px;padding:2px 8px;font-size:12px;" id="s2-depth" aria-label="Walkthrough depth">
                ${["skim", "standard", "deep", "teaching"]
                  .map((d) => `<option value="${d}" ${store.depth === d ? "selected" : ""}>Depth: ${d}</option>`)
                  .join("")}
              </select>

              <div class="segmented">
                <button class="${store.diffLayout === "unified" ? "active" : ""}" data-layout="unified">Unified</button>
                <button class="${store.diffLayout === "split" ? "active" : ""}" data-layout="split">Split</button>
              </div>
            </div>
          </div>

          <div class="panel-body">
            <!-- Walkthrough Narrative -->
            <p style="margin:0 0 14px 0;color:var(--text-secondary);font-size:13.5px;">
              ${escapeHtml(activeItem.narrative)}
              ${
                store.depth === "teaching"
                  ? `<span style="display:block;margin-top:6px;font-size:12.5px;color:var(--text-muted);">
                      Role context: <code>${escapeHtml(activeItem.role)}</code> files sit ${
                      activeItem.role === "foundation"
                        ? "at the contract/schema layer that downstream logic depends on"
                        : activeItem.role === "core"
                        ? "in the primary domain behavior layer"
                        : "in the integration/configuration boundary"
                    }. Click any line number below to pin a review annotation.
                    </span>`
                  : ""
              }
            </p>

            <!-- Integrated Differential Security & Blast Radius Strip (shown only when relevant) -->
            ${
              (activeItem.risk === "HIGH" || activeItem.maxCallers > 0 || activeItem.history?.length) && store.depth !== "skim"
                ? `
              <div class="risk-banner ${activeItem.risk === "HIGH" ? "high" : ""}">
                <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-weight:600;margin-bottom:4px;">
                  <span>Differential Risk: ${escapeHtml(activeItem.risk)}</span>
                  ${activeItem.maxCallers > 0 ? `<span class="mono">Blast radius: ${activeItem.maxCallers} caller file(s)</span>` : ""}
                </div>
                ${
                  activeItem.riskReasons?.length
                    ? `<div style="color:var(--text-secondary);">${escapeHtml(activeItem.riskReasons.join(" • "))}</div>`
                    : ""
                }
                ${
                  activeItem.history?.length
                    ? `<div class="mono" style="margin-top:5px;font-size:11.5px;color:var(--text-muted);">Prior commits: ${escapeHtml(activeItem.history.slice(0, 2).join(" | "))}</div>`
                    : ""
                }
              </div>
            `
                : ""
            }

            <!-- Unified or Split Code Diff with Inline Annotations -->
            <div id="s2-diff-host">
              ${renderDiffHunksHtml(parsedFile, {
                layout: store.diffLayout,
                annotations: activeItem.signals?.annotations || [],
                depth: store.depth
              })}
            </div>
          </div>
        </div>

        <!-- Sticky Pause-Point Bar (pcr.py mark 2) -->
        ${
          !isContextView
            ? `
          <div class="pause-bar">
            <button class="btn btn-sm" id="s2-prev" ${idx === 0 ? "disabled" : ""}>&larr; Prev</button>
            <input
              class="input"
              style="flex:1;min-width:200px;height:32px;"
              id="s2-note"
              value="${escapeHtml(activeItem.note || "")}"
              placeholder="Verification note or finding for ${escapeHtml(activeItem.path.split("/").pop())} (optional)..."
            />
            <button class="btn btn-sm" id="s2-skip">Skip</button>
            <button class="btn btn-primary" id="s2-approve">
              ${
                gates.stage2.ok && activeItem.status === "done"
                  ? "Update & Continue to Stage 3 →"
                  : idx < comps.length - 1
                  ? "Mark Verified & Next →"
                  : "Mark Verified & Finish Stage 2 →"
              }
            </button>
          </div>
        `
            : `
          <div class="pause-bar" style="justify-content:space-between;">
            <span style="font-size:12.5px;color:var(--text-muted);">Viewing context file (not gated in component ledger)</span>
            <button class="btn btn-primary btn-sm" id="s2-back-comp">Return to Component Queue</button>
          </div>
        `
        }
      </section>
    </div>
  `;

  container.querySelectorAll("[data-pick-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewingContextPath = null;
      store.activeComponentIndex = Number(btn.dataset.pickIdx);
      store.notify();
    });
  });

  container.querySelectorAll("[data-pick-ctx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewingContextPath = btn.dataset.pickCtx;
      renderStage2View(container);
    });
  });

  document.getElementById("s2-back-comp")?.addEventListener("click", () => {
    viewingContextPath = null;
    renderStage2View(container);
  });

  document.getElementById("s2-proceed-rail")?.addEventListener("click", () => store.setStage(3));

  document.getElementById("s2-depth")?.addEventListener("change", (e) => {
    store.depth = e.target.value;
    store.notify();
  });

  container.querySelectorAll("[data-layout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.diffLayout = btn.dataset.layout;
      store.notify();
    });
  });

  // Click any diff line number to attach a custom inline concern/note
  document.getElementById("s2-diff-host")?.addEventListener("click", (e) => {
    const cell = e.target.closest("[data-add-pin-line]");
    if (!cell || !cell.dataset.addPinLine) return;
    const lineNum = Number(cell.dataset.addPinLine);
    const side = cell.dataset.addPinSide || "new";
    const text = window.prompt(`Add inline concern/note on ${side} line ${lineNum}:`);
    if (text && text.trim()) {
      activeItem.signals.annotations = activeItem.signals.annotations || [];
      activeItem.signals.annotations.push({
        side,
        line: lineNum,
        kind: "concern",
        text: text.trim()
      });
      store.notify();
    }
  });

  document.getElementById("s2-prev")?.addEventListener("click", () => {
    if (idx > 0) {
      store.activeComponentIndex = idx - 1;
      window.scrollTo({ top: 0, behavior: "smooth" });
      store.notify();
    }
  });

  document.getElementById("s2-skip")?.addEventListener("click", async () => {
    const noteInput = document.getElementById("s2-note")?.value.trim();
    const reason = noteInput || window.prompt(`Reason for skipping ${activeItem.path}:`, "Verified out of band");
    if (reason === null) return;
    await store.markComponentAndAdvance(idx, { status: "skipped", note: reason });
    if (computeGates(store.session).stage2.ok) {
      store.setStage(3);
    }
  });

  document.getElementById("s2-approve")?.addEventListener("click", async () => {
    const note = document.getElementById("s2-note")?.value.trim() || "Verified";
    await store.markComponentAndAdvance(idx, { status: "done", note });
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (computeGates(store.session).stage2.ok) {
      store.setStage(3);
    }
  });
}
