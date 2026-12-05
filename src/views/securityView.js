import { store } from "../core/state.js";
import { mountMermaidViewer } from "../components/mermaidViewer.js";
import { escapeHtml } from "../core/runtime.js";

export async function renderSecurityView(container) {
  const ws = store.activeWorkspace;
  const sec = ws.security || {};
  const findings = sec.findings || [];

  container.innerHTML = `
    <div class="grid-3" style="margin-bottom:16px;">
      <div class="card">
        <div style="font-size:11.5px;color:var(--text-muted);text-transform:uppercase;">Differential Risk Classification</div>
        <div style="font-size:22px;font-weight:800;margin-top:4px;color:${
          sec.riskLevel === "HIGH" || sec.riskLevel === "CRITICAL" ? "var(--removed)" : "var(--added)"
        }">${escapeHtml(sec.riskLevel || "MEDIUM")}</div>
        <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">Codebase Scale: <code>${escapeHtml(sec.codebaseScale || "MEDIUM")}</code></div>
      </div>

      <div class="card">
        <div style="font-size:11.5px;color:var(--text-muted);text-transform:uppercase;">Adversarial Findings</div>
        <div style="font-size:22px;font-weight:800;margin-top:4px;">${findings.length}</div>
        <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">
          Backed by line evidence &amp; exploit scenarios
        </div>
      </div>

      <div class="card">
        <div style="font-size:11.5px;color:var(--text-muted);text-transform:uppercase;">Blast Radius Summary</div>
        <div style="font-size:13px;color:var(--text-primary);margin-top:6px;">${escapeHtml(sec.blastRadiusSummary || "No caller blast radius recorded.")}</div>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:16px;">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Blast Radius &amp; Trust Boundary Graph</h3>
        </div>
        <div id="sec-blast-canvas"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Modified-Code Test Coverage Matrix</h3>
          <span class="badge badge-accent">${escapeHtml(ws.stage3?.cov || "N/A")}</span>
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Modified Symbol / Branch</th>
              <th>Status</th>
              <th>Test Reference</th>
            </tr>
          </thead>
          <tbody>
            ${(sec.coverageMatrix || [])
              .map(
                (row) => `
              <tr>
                <td class="mono">${escapeHtml(row.symbol)}</td>
                <td>
                  <span class="badge ${row.status === "covered" ? "badge-added" : "badge-removed"}">
                    ${escapeHtml(row.status)}
                  </span>
                </td>
                <td class="mono" style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(row.testRef)}</td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Evidence-Backed Security Findings (<code>differential-review</code>)</h3>
      </div>
      ${
        findings.length === 0
          ? `<div style="color:var(--added);font-size:13px;">No concrete security regressions detected in modified hunks.</div>`
          : `<div style="display:flex;flex-direction:column;gap:12px;">
              ${findings
                .map(
                  (f) => `
                <div style="border:1px solid var(--border-subtle);border-radius:8px;padding:14px;background:var(--bg-elevated);">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                    <div>
                      <span class="badge badge-${escapeHtml((f.severity || "medium").toLowerCase())}">${escapeHtml(f.severity)}</span>
                      <strong style="margin-left:6px;">${escapeHtml(f.id)} — ${escapeHtml(f.title)}</strong>
                    </div>
                    <span class="mono" style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(f.cwe || "")} &bull; ${escapeHtml(f.file || "")}</span>
                  </div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:6px;"><strong>Evidence:</strong> ${escapeHtml(f.evidence)}</div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:6px;"><strong>Attack Scenario:</strong> ${escapeHtml(f.poc)}</div>
                  <div style="font-size:12.5px;color:var(--added);"><strong>Remediation:</strong> ${escapeHtml(f.remediation)}</div>
                </div>
              `
                )
                .join("")}
            </div>`
      }
    </div>
  `;

  await mountMermaidViewer(document.getElementById("sec-blast-canvas"), {
    title: "Caller Blast Radius",
    code: sec.blastDiagram || ws.c4?.diff || "",
    height: 320,
    onCodeChange: (val) => {
      ws.security.blastDiagram = val;
      store.persist();
    }
  });
}
