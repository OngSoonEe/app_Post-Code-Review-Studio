import { store } from "../core/store.js";
import { escapeHtml } from "../core/runtime.js";

export function openSettingsModal() {
  const modal = document.getElementById("modal-overlay");
  if (!modal) return;
  const s = store.settings;

  modal.hidden = false;
  modal.innerHTML = `
    <div class="modal-card">
      <div class="panel-header">
        <h3 class="panel-title">Settings &amp; Integrations</h3>
        <button class="btn btn-sm btn-ghost" data-close>&times;</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:16px;">
        <div>
          <label class="field-label">GitHub Personal Access Token (optional)</label>
          <input type="password" class="input mono" id="cfg-gh-token" value="${escapeHtml(s.githubToken || "")}" placeholder="ghp_... (for private PRs & higher API rate limits)" />
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">
            Stored locally in your browser. Used only when fetching GitHub PR/compare diffs.
          </div>
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />

        <div>
          <div style="font-weight:600;font-size:12.5px;margin-bottom:8px;">Optional AI Narrative Enhancement (BYOK)</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
            PCR Studio analyzes diffs, C4 graphs, and risk patterns deterministically offline. Add an API key only if you want optional LLM-assisted narrative refinement.
          </div>
          <div class="field-row" style="margin-bottom:10px;">
            <div>
              <label class="field-label">Provider</label>
              <select class="select" id="cfg-ai-provider">
                <option value="gemini" ${s.aiProvider === "gemini" ? "selected" : ""}>Google Gemini</option>
                <option value="openai" ${s.aiProvider === "openai" ? "selected" : ""}>OpenAI</option>
              </select>
            </div>
            <div>
              <label class="field-label">Model</label>
              <input class="input mono" id="cfg-ai-model" value="${escapeHtml(s.aiModel || "gemini-2.5-flash")}" />
            </div>
          </div>
          <div>
            <label class="field-label">API Key</label>
            <input type="password" class="input mono" id="cfg-ai-key" value="${escapeHtml(s.aiApiKey || "")}" placeholder="Optional API key" />
          </div>
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />

        <div>
          <div style="font-weight:600;font-size:12.5px;margin-bottom:6px;">Local Git &amp; CLI Backend</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px;">
            To connect directly to local Git repositories and execute <code>orchestrator/pcr.py</code> stage gates &amp; test suites:
          </div>
          <pre style="margin:0;padding:10px;background:var(--bg-code);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:11.5px;"><code>python3 server.py --repo /path/to/repo --open</code></pre>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" data-close>Cancel</button>
        <button class="btn btn-primary" id="cfg-save">Save Settings</button>
      </div>
    </div>
  `;

  const close = () => {
    modal.hidden = true;
    modal.innerHTML = "";
  };

  modal.onclick = (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
  };

  document.getElementById("cfg-save").onclick = () => {
    store.updateSettings({
      githubToken: document.getElementById("cfg-gh-token").value.trim(),
      aiProvider: document.getElementById("cfg-ai-provider").value,
      aiModel: document.getElementById("cfg-ai-model").value.trim(),
      aiApiKey: document.getElementById("cfg-ai-key").value.trim()
    });
    close();
  };
}
