import { store } from "../core/store.js";
import { buildReviewSession } from "../core/analyzer.js";
import {
  apiInspectRepo,
  apiInitRepoReview,
  apiLoadRepoReview,
  fetchGitHubSession,
  openLocalDirectoryHandle,
  importUploadedFiles
} from "../core/sources.js";
import { SAMPLE_REVIEW_INPUT } from "../data/sampleDiff.js";
import { escapeHtml } from "../core/runtime.js";

let activeSourceTab = null;

export function renderIntakeView(container) {
  const srv = store.serverStatus;
  if (!activeSourceTab) {
    activeSourceTab = srv.available ? "repo" : "github";
  }

  const existing = store.session;

  container.innerHTML = `
    <div class="intake-shell">
      ${
        existing
          ? `
        <div class="panel" style="margin-bottom:20px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11.5px;color:var(--text-muted);">Active session in progress</div>
            <div style="font-weight:600;margin-top:1px;">${escapeHtml(existing.title)} <span class="ref-pill" style="margin-left:6px;">${escapeHtml(existing.baseShort)}..${escapeHtml(existing.headShort)}</span></div>
          </div>
          <button class="btn btn-primary" id="btn-resume">Resume Review &rarr;</button>
        </div>
      `
          : ""
      }

      <div class="intake-hero">
        <h1>Post-Code Review</h1>
        <p>Structured verification of code changes in one linear pass: architectural C4 diff, guided component walkthrough, and test reality.</p>
      </div>

      <div class="panel">
        <div class="source-tabs">
          <button class="source-tab ${activeSourceTab === "github" ? "active" : ""}" data-src-tab="github">GitHub PR / URL</button>
          <button class="source-tab ${activeSourceTab === "repo" ? "active" : ""}" data-src-tab="repo">
            Local Git Repo ${srv.available ? `<span class="status-dot live" style="display:inline-block;margin-left:4px;"></span>` : ""}
          </button>
          <button class="source-tab ${activeSourceTab === "folder" ? "active" : ""}" data-src-tab="folder">.post-change-review</button>
          <button class="source-tab ${activeSourceTab === "diff" ? "active" : ""}" data-src-tab="diff">Paste / Upload Diff</button>
        </div>

        <div class="panel-body" id="source-form-body"></div>
      </div>

      <div style="margin-top:16px;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--text-muted);flex-wrap:wrap;gap:8px;">
        <span>Enforces <code>orchestrator/pcr.py</code> stage gates (Architecture &rarr; Components &rarr; Test Verification).</span>
        <button class="btn btn-sm btn-ghost" id="btn-load-sample">Load sample diff to preview workflow</button>
      </div>
    </div>
  `;

  document.getElementById("btn-resume")?.addEventListener("click", () => {
    store.openSession(store.session, { dirHandle: store.dirHandle });
  });

  document.getElementById("btn-load-sample")?.addEventListener("click", () => {
    const sample = buildReviewSession({
      id: "sample-hmac",
      sourceType: "sample",
      ...SAMPLE_REVIEW_INPUT,
      suggestedTestCmd: "pytest tests/test_hmac_verifier.py -q"
    });
    store.openSession(sample);
  });

  container.querySelectorAll("[data-src-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSourceTab = btn.dataset.srcTab;
      renderIntakeView(container);
    });
  });

  const body = document.getElementById("source-form-body");
  if (activeSourceTab === "github") renderGitHubForm(body);
  else if (activeSourceTab === "repo") renderLocalRepoForm(body);
  else if (activeSourceTab === "folder") renderFolderForm(body);
  else renderRawDiffForm(body);
}

function renderGitHubForm(body) {
  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div>
        <label class="field-label">Pull Request, Compare, or Commit Reference</label>
        <input class="input mono" id="gh-ref" placeholder="https://github.com/owner/repo/pull/123  or  owner/repo#123" />
        <div style="font-size:11.5px;color:var(--text-muted);margin-top:5px;">
          Supports public repositories directly, or private repositories when a GitHub token is set in Settings.
        </div>
      </div>
      <div id="intake-err" style="color:var(--red-fg);font-size:12.5px;"></div>
      <div style="display:flex;justify-content:flex-end;">
        <button class="btn btn-primary" id="gh-submit">Fetch &amp; Start Review &rarr;</button>
      </div>
    </div>
  `;

  const submit = async () => {
    const btn = document.getElementById("gh-submit");
    const errEl = document.getElementById("intake-err");
    const val = document.getElementById("gh-ref").value.trim();
    if (!val) {
      errEl.textContent = "Enter a GitHub PR URL, compare URL, or owner/repo#number.";
      return;
    }
    btn.disabled = true;
    btn.textContent = "Fetching from GitHub...";
    errEl.textContent = "";
    try {
      const session = await fetchGitHubSession(val, store.settings.githubToken);
      store.openSession(session);
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Fetch & Start Review →";
    }
  };

  document.getElementById("gh-submit").onclick = submit;
  document.getElementById("gh-ref").addEventListener("keydown", (e) => {
    if (e.key === "Enter") submit();
  });
}

function renderLocalRepoForm(body) {
  const srv = store.serverStatus;
  if (!srv.available) {
    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div style="font-size:13px;color:var(--text-secondary);">
          Direct local Git repository execution requires running the built-in Python server on your machine:
        </div>
        <pre style="margin:0;padding:12px;background:var(--bg-code);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:12px;"><code>python3 server.py --repo /path/to/your/repo --open</code></pre>
        <div style="font-size:12px;color:var(--text-muted);">
          If you are using the hosted web app, use <strong>GitHub PR / URL</strong>, <strong>.post-change-review</strong> folder sync, or <strong>Paste / Upload Diff</strong>.
        </div>
      </div>
    `;
    return;
  }

  const info = srv.repoInfo || {};
  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;gap:8px;align-items:flex-end;">
        <div style="flex:1;">
          <label class="field-label">Local Repository Path</label>
          <input class="input mono" id="rp-path" value="${escapeHtml(info.repo || srv.defaultRepo || ".")}" placeholder="/path/to/git/repository" />
        </div>
        <button class="btn" id="rp-inspect" style="height:34px;">Inspect Refs</button>
      </div>

      <div class="field-row">
        <div>
          <label class="field-label">Base Ref (before)</label>
          <input class="input mono" id="rp-base" value="${escapeHtml(info.suggestedBase || "HEAD~1")}" />
        </div>
        <div>
          <label class="field-label">Head Ref (after)</label>
          <input class="input mono" id="rp-head" value="${escapeHtml(info.suggestedHead || "HEAD")}" />
        </div>
      </div>

      <div id="rp-meta" style="font-size:12px;color:var(--text-muted);">
        ${info.branch ? `Detected branch: <code class="mono">${escapeHtml(info.branch)}</code>` : ""}
        ${info.hasExistingSession ? ` &bull; Existing <code>.post-change-review/state.json</code> found.` : ""}
      </div>

      <div id="intake-err" style="color:var(--red-fg);font-size:12.5px;"></div>

      <div style="display:flex;justify-content:flex-end;gap:8px;">
        ${
          info.hasExistingSession
            ? `<button class="btn" id="rp-load-existing">Resume Existing state.json</button>`
            : ""
        }
        <button class="btn btn-primary" id="rp-init">Initialize Review (pcr.py init) &rarr;</button>
      </div>
    </div>
  `;

  document.getElementById("rp-inspect").onclick = async () => {
    const errEl = document.getElementById("intake-err");
    errEl.textContent = "";
    try {
      const inspected = await apiInspectRepo(document.getElementById("rp-path").value.trim());
      store.serverStatus.repoInfo = inspected;
      renderLocalRepoForm(body);
    } catch (err) {
      errEl.textContent = err.message;
    }
  };

  document.getElementById("rp-load-existing")?.addEventListener("click", async () => {
    const errEl = document.getElementById("intake-err");
    try {
      const session = await apiLoadRepoReview(document.getElementById("rp-path").value.trim());
      store.openSession(session);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  document.getElementById("rp-init").onclick = async (e) => {
    const btn = e.currentTarget;
    const errEl = document.getElementById("intake-err");
    errEl.textContent = "";
    btn.disabled = true;
    btn.textContent = "Running pcr.py init...";
    try {
      const session = await apiInitRepoReview({
        repo: document.getElementById("rp-path").value.trim(),
        base: document.getElementById("rp-base").value.trim(),
        head: document.getElementById("rp-head").value.trim()
      });
      store.openSession(session);
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Initialize Review (pcr.py init) →";
    }
  };
}

function renderFolderForm(body) {
  const supportsFs = Boolean(window.showDirectoryPicker);
  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="font-size:13px;color:var(--text-secondary);">
        Open an existing <code>.post-change-review/</code> directory (or upload <code>state.json</code> / <code>.zip</code>) created by <code>orchestrator/pcr.py</code>.
      </div>

      ${
        supportsFs
          ? `<div>
              <button class="btn btn-primary" id="fs-open-dir">Select Local Repository or .post-change-review Folder</button>
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:5px;">
                Reads and writes <code>state.json</code>, <code>diff.component.md</code>, and <code>post-change-review.md</code> directly on disk.
              </div>
            </div>
            <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />`
          : ""
      }

      <div>
        <label class="field-label">Or upload artifact files (<code>state.json</code>, <code>.diff</code>, <code>.md</code>, or <code>.zip</code>)</label>
        <input type="file" id="fs-upload" multiple accept=".json,.md,.diff,.patch,.zip,.txt" class="input" />
      </div>

      <div id="intake-err" style="color:var(--red-fg);font-size:12.5px;"></div>
    </div>
  `;

  document.getElementById("fs-open-dir")?.addEventListener("click", async () => {
    const errEl = document.getElementById("intake-err");
    errEl.textContent = "";
    try {
      const { session, dirHandle } = await openLocalDirectoryHandle();
      store.openSession(session, { dirHandle });
    } catch (err) {
      if (err.name !== "AbortError") errEl.textContent = err.message;
    }
  });

  document.getElementById("fs-upload").addEventListener("change", async (e) => {
    const errEl = document.getElementById("intake-err");
    errEl.textContent = "";
    try {
      const session = await importUploadedFiles(e.target.files);
      store.openSession(session);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });
}

function renderRawDiffForm(body) {
  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div class="field-row">
        <div>
          <label class="field-label">Repository / Change Label</label>
          <input class="input" id="df-repo" placeholder="owner/repo" />
        </div>
        <div>
          <label class="field-label">Upload <code>.diff</code> / <code>.patch</code> file (optional)</label>
          <input type="file" id="df-file" accept=".diff,.patch,.txt" class="input" />
        </div>
      </div>
      <div>
        <label class="field-label">Unified Git Diff (<code>git diff main...HEAD</code>)</label>
        <textarea class="textarea mono" rows="9" id="df-raw" placeholder="diff --git a/src/... b/src/..."></textarea>
      </div>
      <div id="intake-err" style="color:var(--red-fg);font-size:12.5px;"></div>
      <div style="display:flex;justify-content:flex-end;">
        <button class="btn btn-primary" id="df-submit">Parse Diff &amp; Start Review &rarr;</button>
      </div>
    </div>
  `;

  document.getElementById("df-file").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (f) {
      document.getElementById("df-raw").value = await f.text();
    }
  });

  document.getElementById("df-submit").onclick = () => {
    const rawDiff = document.getElementById("df-raw").value;
    const errEl = document.getElementById("intake-err");
    if (!rawDiff.trim()) {
      errEl.textContent = "Paste or upload a non-empty unified diff.";
      return;
    }
    const repo = document.getElementById("df-repo").value.trim() || "local/repository";
    const session = buildReviewSession({
      sourceType: "diff",
      repo,
      rawDiff
    });
    store.openSession(session);
  };
}
