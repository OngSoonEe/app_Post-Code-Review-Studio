import { store } from "../core/store.js";
import { sendCopilotPrompt } from "../components/chatDrawer.js";
import { escapeHtml } from "../core/runtime.js";

/**
 * Lens 3: Passive Test & CI Evidence Dashboard.
 * Never asks the user to run tests manually — instead surfaces what tests were written/modified,
 * what JUnit / coverage.xml / LCOV / CI check-runs / test logs show, and which changed modules have test coverage.
 */
export function renderTestsLens(container) {
  const ws = store.workspace;
  const ts = ws.testSummary;

  const totalJunitPassed = ts.junitReports.reduce((s, r) => s + r.passed, 0);
  const totalJunitFailed = ts.junitReports.reduce((s, r) => s + r.failed, 0);
  const latestCov = ts.coverageReports[0]?.overallPct ?? null;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:18px;max-width:1100px;">
      <!-- Top Summary Cards -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;">
        <div class="card" style="padding:14px 16px;">
          <div style="font-size:11.5px;color:var(--text-muted);font-weight:600;">Tests Changed / Added in Diff</div>
          <div style="font-size:22px;font-weight:700;margin-top:4px;">${ts.testFilesInDiff.length} file${ts.testFilesInDiff.length === 1 ? "" : "s"}</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
            ${ts.testFilesInDiff.reduce((s, f) => s + f.cases.length, 0)} test case(s) detected in diff
          </div>
        </div>

        <div class="card" style="padding:14px 16px;">
          <div style="font-size:11.5px;color:var(--text-muted);font-weight:600;">Recorded Test Run Outcome</div>
          <div style="font-size:18px;font-weight:700;margin-top:6px;">
            ${
              ts.junitReports.length
                ? `<span style="color:${totalJunitFailed > 0 ? "var(--red-fg)" : "var(--green-fg)"};">${totalJunitPassed} passed, ${totalJunitFailed} failed</span>`
                : ts.ciCheckRuns.length
                ? `<span>${ts.ciCheckRuns.filter((c) => c.conclusion === "success").length}/${ts.ciCheckRuns.length} CI checks green</span>`
                : ts.agentRecorded?.verdict
                ? `<span>${escapeHtml(ts.agentRecorded.verdict)}</span>`
                : `<span style="color:var(--text-muted);font-weight:500;font-size:14px;">No report artifact found</span>`
            }
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
            ${
              ts.junitReports[0]
                ? `From ${escapeHtml(ts.junitReports[0].file)}`
                : ts.ciCheckRuns.length
                ? "From GitHub Actions check-runs"
                : ts.agentRecorded?.cmd
                ? `Agent ran: ${escapeHtml(ts.agentRecorded.cmd)}`
                : "Inspected passively from repo / CI"
            }
          </div>
        </div>

        <div class="card" style="padding:14px 16px;">
          <div style="font-size:11.5px;color:var(--text-muted);font-weight:600;">Coverage Artifacts</div>
          <div style="font-size:22px;font-weight:700;margin-top:4px;">
            ${
              latestCov !== null
                ? `${latestCov}%`
                : ts.agentRecorded?.cov
                ? escapeHtml(ts.agentRecorded.cov)
                : `<span style="font-size:14px;font-weight:500;color:var(--text-muted);">No coverage.xml / lcov</span>`
            }
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
            ${ts.coverageReports[0] ? `Source: ${escapeHtml(ts.coverageReports[0].file)}` : "Line coverage report"}
          </div>
        </div>
      </div>

      <!-- Changed Code vs Test Coverage Mapping -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">How Modified Files Are Covered</h2>
            <div style="font-size:12px;color:var(--text-muted);">
              Cross-references changed modules against test scripts, coverage reports, and test assertions in the diff
            </div>
          </div>
          <button class="btn btn-sm" id="tst-ask-gaps">Ask Co-Pilot About Test Gaps</button>
        </div>

        <table class="data-table">
          <thead>
            <tr>
              <th>Modified Module</th>
              <th>Changed Symbols</th>
              <th>Test Scripts Referencing Module</th>
              <th>Artifact Coverage</th>
            </tr>
          </thead>
          <tbody>
            ${
              ts.componentCoverage.length
                ? ts.componentCoverage
                    .map(
                      (row) => `
                  <tr>
                    <td class="mono">${escapeHtml(row.path)}</td>
                    <td class="mono" style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(row.symbols.join(", ") || "—")}</td>
                    <td>
                      ${
                        row.hasDiffTests
                          ? `<span class="badge badge-green">${escapeHtml(row.matchedTestFiles.join(", "))}</span>
                             ${
                               row.matchedTestCases.length
                                 ? `<div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:3px;">${escapeHtml(row.matchedTestCases.join(", "))}</div>`
                                 : ""
                             }`
                          : `<span class="badge badge-amber">No test modified in this diff</span>`
                      }
                    </td>
                    <td class="mono">
                      ${row.lineCoveragePct !== null ? `<span class="badge badge-blue">${row.lineCoveragePct}% lines</span>` : "—"}
                    </td>
                  </tr>
                `
                    )
                    .join("")
                : `<tr><td colspan="4" style="color:var(--text-muted);">No non-test source files in this diff.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <!-- GitHub CI Check-Runs (if loaded from GitHub) -->
      ${
        ts.ciCheckRuns.length
          ? `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">CI / CD Check Runs on Head Commit</h3>
          </div>
          <table class="data-table">
            <thead>
              <tr>
                <th>Workflow / Job</th>
                <th>Outcome</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              ${ts.ciCheckRuns
                .map((c) => {
                  const ok = c.conclusion === "success";
                  const fail = c.conclusion === "failure" || c.conclusion === "timed_out";
                  return `
                  <tr>
                    <td style="font-weight:500;">
                      ${c.url ? `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener">${escapeHtml(c.name)} &nearr;</a>` : escapeHtml(c.name)}
                    </td>
                    <td>
                      <span class="badge ${ok ? "badge-green" : fail ? "badge-red" : "badge-amber"}">
                        ${escapeHtml(c.conclusion || c.status)}
                      </span>
                    </td>
                    <td style="color:var(--text-secondary);">${escapeHtml(c.summary.slice(0, 120) || "—")}</td>
                  </tr>
                `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `
          : ""
      }

      <!-- CI Pipeline Definitions & Discovered Test Logs -->
      ${
        ts.ciWorkflows.length || ts.logs.length || ts.testFilesInDiff.length
          ? `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px;">
          ${
            ts.ciWorkflows.length
              ? `
            <div class="card">
              <div class="card-header"><h3 class="card-title">CI / Test Scripts in Repository</h3></div>
              <div class="card-body" style="display:flex;flex-direction:column;gap:10px;">
                ${ts.ciWorkflows
                  .map(
                    (wf) => `
                  <div>
                    <div class="mono" style="font-weight:600;font-size:12px;margin-bottom:4px;">${escapeHtml(wf.file)}</div>
                    ${
                      wf.commands.length
                        ? `<pre style="margin:0;padding:8px 10px;background:var(--bg-code);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:11.5px;overflow-x:auto;"><code>${escapeHtml(wf.commands.join("\n"))}</code></pre>`
                        : ""
                    }
                  </div>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }

          ${
            ts.logs.length
              ? `
            <div class="card">
              <div class="card-header"><h3 class="card-title">Captured Test Output Log</h3></div>
              <div class="card-body">
                ${ts.logs
                  .map(
                    (lg) => `
                  <div class="mono" style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">${escapeHtml(lg.file)}</div>
                  <pre style="margin:0;padding:10px;background:var(--bg-code);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:11.5px;max-height:220px;overflow:auto;"><code>${escapeHtml(lg.excerpt)}</code></pre>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }
        </div>
      `
          : ""
      }
    </div>
  `;

  document.getElementById("tst-ask-gaps")?.addEventListener("click", () => {
    sendCopilotPrompt(
      "Look at the test changes and modified modules in this review. What scenarios are already tested well, and are any important edge cases missing tests?"
    );
  });
}
