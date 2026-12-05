import { store } from "../core/state.js";
import { buildHeuristicWorkspaceFromDiff } from "../core/diffParser.js";
import { runGeminiOrchestrator } from "../core/aiOrchestrator.js";
import { importArtifactFiles } from "../core/artifactImporter.js";
import { escapeHtml } from "../core/runtime.js";

export function initModals() {
  const host = document.getElementById("modal-root");

  function closeModal() {
    host.hidden = true;
    host.innerHTML = "";
  }

  host.addEventListener("click", (e) => {
    if (e.target === host || e.target.closest("[data-close-modal]")) {
      closeModal();
    }
  });

  return {
    openNewDiffModal() {
      host.hidden = false;
      host.innerHTML = `
        <div class="modal-panel">
          <div class="modal-header">
            <h3 style="margin:0;font-size:15.5px;">New Review from Git Diff</h3>
            <button class="btn btn-sm" data-close-modal>&times;</button>
          </div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
            <div class="grid-2">
              <div>
                <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px;">Review Title</label>
                <input class="text-input" style="width:100%" id="nd-title" placeholder="e.g. PR #610 — Auth Token Rotation" />
              </div>
              <div>
                <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px;">Repository</label>
                <input class="text-input" style="width:100%" id="nd-repo" value="local/repo" />
              </div>
            </div>
            <div class="grid-2">
              <div>
                <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px;">Base Ref</label>
                <input class="text-input" style="width:100%" id="nd-base" value="main" />
              </div>
              <div>
                <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px;">Head Ref</label>
                <input class="text-input" style="width:100%" id="nd-head" value="HEAD" />
              </div>
            </div>
            <div>
              <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px;">Optional Gemini API Key (leave blank for instant offline heuristic parser)</label>
              <input type="password" class="text-input" style="width:100%" id="nd-key" placeholder="AIza... (optional — runs C4 + Walkthrough + Security synthesis)" />
            </div>
            <div>
              <label style="font-size:12px;color:var(--text-secondary);display:block;margin-bottom:4px;">Unified Git Diff (<code>git diff main...HEAD</code>)</label>
              <textarea class="textarea-input" rows="9" id="nd-diff" placeholder="diff --git a/src/app.py b/src/app.py..."></textarea>
            </div>
            <div id="nd-status" style="font-size:12px;color:var(--accent);"></div>
          </div>
          <div class="modal-footer">
            <button class="btn" data-close-modal>Cancel</button>
            <button class="btn btn-primary" id="nd-submit">Create Review Workspace</button>
          </div>
        </div>
      `;

      document.getElementById("nd-submit").addEventListener("click", async (ev) => {
        const btn = ev.currentTarget;
        const rawDiff = document.getElementById("nd-diff").value;
        if (!rawDiff.trim()) {
          document.getElementById("nd-status").textContent = "Please paste a unified git diff first.";
          return;
        }
        const payload = {
          title: document.getElementById("nd-title").value.trim(),
          repo: document.getElementById("nd-repo").value.trim(),
          base: document.getElementById("nd-base").value.trim(),
          head: document.getElementById("nd-head").value.trim(),
          apiKey: document.getElementById("nd-key").value.trim(),
          rawDiff
        };

        btn.disabled = true;
        document.getElementById("nd-status").textContent = payload.apiKey
          ? "Running Gemini PCR Orchestrator (c4-diff + walkthrough + differential-review)..."
          : "Parsing diff hunks & classifying file roles...";

        try {
          const ws = payload.apiKey
            ? await runGeminiOrchestrator(payload)
            : buildHeuristicWorkspaceFromDiff(payload);
          store.addWorkspace(ws);
          closeModal();
        } catch (err) {
          btn.disabled = false;
          document.getElementById("nd-status").textContent = `Error: ${err.message}`;
        }
      });
    },

    openImportModal() {
      host.hidden = false;
      host.innerHTML = `
        <div class="modal-panel">
          <div class="modal-header">
            <h3 style="margin:0;font-size:15.5px;">Import PCR Artifacts (.zip, state.json, .md, .diff)</h3>
            <button class="btn btn-sm" data-close-modal>&times;</button>
          </div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
            <p style="margin:0;color:var(--text-secondary);font-size:13px;">
              Select a <code>.post-change-review/</code> archive (<code>.zip</code>) or individual files generated by
              <code>orchestrator/pcr.py</code> (<code>state.json</code>, <code>diff.component.md</code>, <code>post-change-review.md</code>, <code>.diff</code>).
            </p>
            <input type="file" id="imp-files" multiple accept=".zip,.json,.md,.diff,.patch,.txt" class="text-input" />
            <div id="imp-error" style="color:var(--removed);font-size:12px;"></div>
          </div>
          <div class="modal-footer">
            <button class="btn" data-close-modal>Cancel</button>
            <button class="btn btn-primary" id="imp-submit">Load into Studio</button>
          </div>
        </div>
      `;

      document.getElementById("imp-submit").addEventListener("click", async () => {
        const input = document.getElementById("imp-files");
        try {
          const ws = await importArtifactFiles(input.files);
          store.addWorkspace(ws);
          closeModal();
        } catch (err) {
          document.getElementById("imp-error").textContent = err.message;
        }
      });
    },

    openCliModal() {
      const ws = store.activeWorkspace;
      const pendingComp = ws.components.find((c) => c.status === "pending")?.path || "<component_path>";
      host.hidden = false;
      host.innerHTML = `
        <div class="modal-panel">
          <div class="modal-header">
            <h3 style="margin:0;font-size:15.5px;"><code>orchestrator/pcr.py</code> CLI Helper</h3>
            <button class="btn btn-sm" data-close-modal>&times;</button>
          </div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
            <p style="margin:0;color:var(--text-secondary);font-size:12.5px;">
              Run these commands in your repository to enforce stage gates on disk or bridge live into PCR Studio:
            </p>
            <pre style="background:var(--bg-code);padding:12px;border-radius:8px;border:1px solid var(--border-subtle);overflow-x:auto;font-size:12px;"><code># 1. Initialize .post-change-review/ ledger
python3 orchestrator/pcr.py init ${escapeHtml(ws.repo)} ${escapeHtml(ws.base)} ${escapeHtml(ws.head)}

# 2. Check gate & ledger status
python3 orchestrator/pcr.py status --repo ${escapeHtml(ws.repo)}
python3 orchestrator/pcr.py gate 2 --repo ${escapeHtml(ws.repo)}

# 3. Mark next pending component (${escapeHtml(pendingComp)})
python3 orchestrator/pcr.py mark 2 ${escapeHtml(pendingComp)} --note "Reviewed invariants" --repo ${escapeHtml(ws.repo)}

# 4. Record & verify Stage 3 test reality
python3 orchestrator/pcr.py mark 3 --tests "${escapeHtml(ws.stage3?.verdict || "Ran tests, OK")}" --cmd "${escapeHtml(ws.stage3?.cmd || "pytest -q")}" --cov "${escapeHtml(ws.stage3?.cov || "85%")}" --repo ${escapeHtml(ws.repo)}
python3 orchestrator/pcr.py verify3 --repo ${escapeHtml(ws.repo)}

# 5. Serve PCR Studio locally connected to your repo's .post-change-review/
python3 tools/pcr_studio_bridge.py --repo ${escapeHtml(ws.repo)} --port 8080</code></pre>
          </div>
          <div class="modal-footer">
            <button class="btn btn-primary" data-close-modal>Done</button>
          </div>
        </div>
      `;
    }
  };
}
