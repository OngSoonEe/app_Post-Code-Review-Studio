import { store, computeGates } from "../core/store.js";
import { copyText, escapeHtml } from "../core/runtime.js";

export function renderStage3View(container) {
  const s = store.session;
  const ta = s.testAnalysis || { matrix: [], testsRewritten: [] };
  const s3 = s.stage3 || {};
  const isServerSession = s.sourceType === "server";
  const gates = computeGates(s);

  container.innerHTML = `
    <div style="max-width:980px;margin:0 auto;display:flex;flex-direction:column;gap:18px;">
      ${
        ta.testsRewritten?.length
          ? `
        <div class="risk-banner">
          <strong>Test Contract Notice:</strong> Existing assertions were modified in <code>${escapeHtml(ta.testsRewritten.join(", "))}</code>.
          Confirm the updated assertions reflect desired invariants rather than simply accommodating a regression.
        </div>
      `
          : ""
      }

      <!-- Coverage Mapping Table -->
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Modified-Code Test Coverage Map</h2>
            <div style="font-size:12px;color:var(--text-muted);">
              Maps touched components &amp; symbols against executable test files in this change
            </div>
          </div>
          <span class="tag">${ta.testFilesCount || 0} test file(s) in diff</span>
        </div>

        <table class="clean-table">
          <thead>
            <tr>
              <th>Modified Component</th>
              <th>Symbols Touched</th>
              <th>Risk</th>
              <th>Diff Test Coverage</th>
              <th>Matched Test Files</th>
            </tr>
          </thead>
          <tbody>
            ${
              ta.matrix.length
                ? ta.matrix
                    .map((row) => {
                      const statusTag =
                        row.status === "covered"
                          ? `<span class="tag tag-green">Covered in diff</span>`
                          : row.status === "uncovered-high"
                          ? `<span class="tag tag-red">Uncovered &middot; High Risk</span>`
                          : `<span class="tag tag-amber">No test in diff</span>`;
                      return `
                    <tr>
                      <td class="mono">${escapeHtml(row.path)}</td>
                      <td class="mono" style="color:var(--text-secondary);font-size:11.5px;">${escapeHtml(row.symbols.join(", ") || "—")}</td>
                      <td><span class="tag ${row.risk === "HIGH" ? "tag-red" : ""}">${escapeHtml(row.risk)}</span></td>
                      <td>${statusTag}</td>
                      <td class="mono" style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(row.matchedTests.join(", ") || "—")}</td>
                    </tr>
                  `;
                    })
                    .join("")
                : `<tr><td colspan="5" style="color:var(--text-muted);">No production components to map.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <!-- Stage 3 Execution & Verification (pcr.py mark 3 + verify3) -->
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Test Suite Execution &amp; Verification</h2>
            <div style="font-size:12px;color:var(--text-muted);">
              ${
                isServerSession
                  ? "Connected to local repository — executes `pcr.py mark 3` and `pcr.py verify3` directly."
                  : "Record the scoped test command and verdict for the final review ledger."
              }
            </div>
          </div>
          ${
            s3.verified
              ? `<span class="tag tag-green">Verified</span>`
              : `<span class="tag tag-amber">Pending verification</span>`
          }
        </div>

        <div class="panel-body" style="display:flex;flex-direction:column;gap:14px;">
          <div class="field-row">
            <div>
              <label class="field-label">Scoped Test Command</label>
              <input class="input mono" id="s3-cmd" value="${escapeHtml(s3.cmd || "")}" placeholder="e.g. pytest tests/test_auth.py -q" />
            </div>
            <div>
              <label class="field-label">Modified-Files Coverage % (optional)</label>
              <input class="input mono" id="s3-cov" value="${escapeHtml(s3.cov || "")}" placeholder="e.g. 88%" />
            </div>
          </div>

          ${
            isServerSession
              ? `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
              <button class="btn btn-primary" id="s3-run-server">Run &amp; Verify in Repository (pcr.py verify3)</button>
              ${
                gates.stage3.ok
                  ? `<button class="btn btn-primary" id="s3-next">Proceed to Final Report &rarr;</button>`
                  : ""
              }
            </div>
          `
              : `
            <div>
              <label class="field-label">Test Run Verdict / Output Summary</label>
              <input class="input mono" id="s3-verdict" value="${escapeHtml(s3.verdict || "")}" placeholder="e.g. 12 passed in 0.42s (OK)" />
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
                <input type="checkbox" id="s3-check" ${s3.verified ? "checked" : ""} />
                I ran this test command against HEAD and confirmed the verdict above
              </label>
              <div style="display:flex;gap:8px;">
                <button class="btn btn-sm" id="s3-copy-cli">Copy pcr.py CLI Command</button>
                <button class="btn btn-primary" id="s3-save-manual">Save &amp; Generate Final Report &rarr;</button>
              </div>
            </div>
          `
          }

          <div id="s3-err" style="color:var(--red-fg);font-size:12.5px;"></div>

          ${
            s3.output
              ? `
            <div>
              <label class="field-label">Verification Output</label>
              <pre style="margin:0;padding:12px;background:var(--bg-code);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:12px;overflow-x:auto;"><code>${escapeHtml(s3.output)}</code></pre>
            </div>
          `
              : ""
          }
        </div>
      </div>
    </div>
  `;

  document.getElementById("s3-run-server")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const errEl = document.getElementById("s3-err");
    const cmd = document.getElementById("s3-cmd").value.trim();
    const cov = document.getElementById("s3-cov").value.trim();
    if (!cmd) {
      errEl.textContent = "Enter the test command to run in the repository.";
      return;
    }
    errEl.textContent = "";
    btn.disabled = true;
    btn.textContent = "Running test command...";
    try {
      const res = await store.recordStage3({ cmd, verdict: "Running...", cov, verified: false, runOnServer: true });
      if (!res.verified) {
        errEl.textContent = "Verification failed or output did not reproduce a passing test run. Check output below.";
      }
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Run & Verify in Repository (pcr.py verify3)";
    }
  });

  document.getElementById("s3-next")?.addEventListener("click", () => {
    store.setStage(4);
  });

  document.getElementById("s3-copy-cli")?.addEventListener("click", async (ev) => {
    const cmd = document.getElementById("s3-cmd").value.trim() || "pytest -q";
    const verdict = document.getElementById("s3-verdict").value.trim() || "OK";
    const cov = document.getElementById("s3-cov").value.trim();
    const cli = `python3 orchestrator/pcr.py mark 3 --tests "${verdict}" --cmd "${cmd}"${cov ? ` --cov "${cov}"` : ""} --repo ${s.repo} && python3 orchestrator/pcr.py verify3 --repo ${s.repo}`;
    await copyText(cli);
    ev.currentTarget.textContent = "Copied";
    setTimeout(() => {
      ev.currentTarget.textContent = "Copy pcr.py CLI Command";
    }, 1500);
  });

  document.getElementById("s3-save-manual")?.addEventListener("click", async () => {
    const errEl = document.getElementById("s3-err");
    const cmd = document.getElementById("s3-cmd").value.trim();
    const verdict = document.getElementById("s3-verdict").value.trim();
    const cov = document.getElementById("s3-cov").value.trim();
    const verified = document.getElementById("s3-check").checked;

    if (!cmd || !verdict) {
      errEl.textContent = "Enter both the test command and verdict (use 'Not runnable' if no suite exists).";
      return;
    }
    if (!verified) {
      errEl.textContent = "Confirm the verification checkbox to unlock the final report gate.";
      return;
    }
    await store.recordStage3({ cmd, verdict, cov, verified: true, runOnServer: false });
    store.setStage(4);
  });
}
