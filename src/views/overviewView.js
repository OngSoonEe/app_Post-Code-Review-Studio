import { store, evaluatePcrGates } from "../core/state.js";
import { escapeHtml } from "../core/runtime.js";

export function renderOverviewView(container) {
  const ws = store.activeWorkspace;
  const gates = evaluatePcrGates(ws);

  const stageBadge = (g) =>
    g.ok
      ? `<span class="badge badge-done">GATE OPEN</span>`
      : `<span class="badge badge-pending">LOCKED</span>`;

  container.innerHTML = `
    <div class="stage-stepper">
      <div class="stage-card ${gates.stage1.ok ? "stage-ok" : "stage-open"}">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>Stage 1 — Structural C4 Diff</strong>
          ${stageBadge(gates.stage1)}
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
          Requires <code>diff.component.md</code> with a populated <code>## Summary</code>. Status: <code>${escapeHtml(gates.stage1.reason)}</code>
        </div>
        <button class="btn btn-sm" data-goto="c4">Open C4 Diff &rarr;</button>
      </div>

      <div class="stage-card ${gates.stage2.ok ? "stage-ok" : "stage-open"}">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>Stage 2 — Component Ledger</strong>
          ${stageBadge(gates.stage2)}
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
          Every non-noise component marked <code>done</code> or <code>skipped</code>. Status: <code>${escapeHtml(gates.stage2.reason)}</code>
        </div>
        <button class="btn btn-sm" data-goto="walkthrough">Walk Components &rarr;</button>
      </div>

      <div class="stage-card ${gates.stage3.ok ? "stage-ok" : "stage-open"}">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>Stage 3 — Test Reality &amp; Verify</strong>
          ${stageBadge(gates.stage3)}
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
          Requires recorded test command + reproducible pass. Status: <code>${escapeHtml(gates.stage3.reason)}</code>
        </div>
        <button class="btn btn-sm" data-goto="security">Differential &amp; Tests &rarr;</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="card-header">
        <h2 class="card-title">Executive Synthesis</h2>
        <span class="badge ${ws.security?.riskLevel === "HIGH" || ws.security?.riskLevel === "CRITICAL" ? "badge-removed" : "badge-added"}">
          Risk: ${escapeHtml(ws.security?.riskLevel || "MEDIUM")}
        </span>
      </div>
      <p style="margin:0;color:var(--text-secondary);font-size:13.5px;">${escapeHtml(ws.summary)}</p>
    </div>

    <div class="grid-2" style="margin-bottom:16px;">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Component Review Ledger (<code>state.json</code>)</h3>
          <span class="badge badge-accent">${ws.components.filter((c) => c.status !== "pending").length}/${ws.components.length} reviewed</span>
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Component</th>
              <th>Role</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${ws.components
              .map(
                (c, i) => `
              <tr class="clickable-row" data-open-file="${escapeHtml(c.path)}">
                <td class="mono">${i + 1}</td>
                <td class="mono">
                  <span class="badge ${c.change === "A" ? "badge-added" : c.change === "D" ? "badge-removed" : "badge-modified"}">${escapeHtml(c.change)}</span>
                  ${escapeHtml(c.path)}
                  ${c.note ? `<div style="font-size:11px;color:var(--text-muted);font-family:var(--font-sans);margin-top:2px;">${escapeHtml(c.note)}</div>` : ""}
                </td>
                <td><span class="badge badge-purple">${escapeHtml(c.role || "core")}</span></td>
                <td>
                  <span class="badge ${c.status === "done" ? "badge-done" : c.status === "skipped" ? "badge-accent" : "badge-pending"}">
                    ${escapeHtml(c.status)}
                  </span>
                </td>
                <td onclick="event.stopPropagation()">
                  <button class="btn btn-sm" data-mark-done="${escapeHtml(c.path)}">Done</button>
                  <button class="btn btn-sm" data-mark-pending="${escapeHtml(c.path)}">Reset</button>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Stage 3 Test Reality Gate (<code>pcr.py mark 3 / verify3</code>)</h3>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div>
            <label style="font-size:11.5px;color:var(--text-muted);display:block;margin-bottom:3px;">Test Command</label>
            <input class="text-input mono" style="width:100%" id="s3-cmd" value="${escapeHtml(ws.stage3?.cmd || "")}" placeholder="pytest tests/ -q" />
          </div>
          <div class="grid-2">
            <div>
              <label style="font-size:11.5px;color:var(--text-muted);display:block;margin-bottom:3px;">Verdict</label>
              <input class="text-input" style="width:100%" id="s3-verdict" value="${escapeHtml(ws.stage3?.verdict || "")}" placeholder="11 passed in 0.48s" />
            </div>
            <div>
              <label style="font-size:11.5px;color:var(--text-muted);display:block;margin-bottom:3px;">Modified-Code Coverage</label>
              <input class="text-input" style="width:100%" id="s3-cov" value="${escapeHtml(ws.stage3?.cov || "")}" placeholder="86%" />
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
            <input type="checkbox" id="s3-verified" ${ws.stage3?.verified ? "checked" : ""} />
            Re-verified clean test execution (<code>pcr.py verify3</code>)
          </label>
          <div style="display:flex;justify-content:flex-end;">
            <button class="btn btn-primary btn-sm" id="s3-save">Save Stage 3 Record</button>
          </div>
        </div>

        ${
          ws.context_files?.length
            ? `
          <hr style="border:none;border-top:1px solid var(--border-subtle);margin:14px 0;" />
          <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:var(--text-secondary);">Context Files (Tests / Docs / Noise)</div>
          <ul style="margin:0;padding-left:18px;font-size:12px;color:var(--text-secondary);">
            ${ws.context_files.map((cf) => `<li class="mono">${escapeHtml(cf.path)} <span class="badge badge-accent">${escapeHtml(cf.role || "context")}</span></li>`).join("")}
          </ul>
        `
            : ""
        }
      </div>
    </div>
  `;

  container.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => store.setActiveTab(btn.dataset.goto));
  });

  container.querySelectorAll("[data-open-file]").forEach((row) => {
    row.addEventListener("click", () => store.setActiveTab("walkthrough", row.dataset.openFile));
  });

  container.querySelectorAll("[data-mark-done]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.markDone;
      const existing = ws.components.find((c) => c.path === p)?.note || "";
      const note = window.prompt(`Review note for ${p}:`, existing || "Verified invariants");
      if (note !== null) store.markComponent(p, "done", note);
    });
  });

  container.querySelectorAll("[data-mark-pending]").forEach((btn) => {
    btn.addEventListener("click", () => store.markComponent(btn.dataset.markPending, "pending", null));
  });

  document.getElementById("s3-save")?.addEventListener("click", () => {
    store.updateStage3({
      cmd: document.getElementById("s3-cmd").value.trim(),
      verdict: document.getElementById("s3-verdict").value.trim(),
      cov: document.getElementById("s3-cov").value.trim(),
      verified: document.getElementById("s3-verified").checked
    });
  });
}
