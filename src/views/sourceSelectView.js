import { store } from "../core/store.js";
import { createReviewWorkspace } from "../core/analyzer.js";
import {
  fetchLocalHistory,
  fetchLocalPreview,
  loadLocalWorkspace,
  fetchGitHubHistory,
  previewGitHubRange,
  loadGitHubWorkspace,
  previewPastedDiff
} from "../core/sources.js";
import { SAMPLE_DIFF_BUNDLE } from "../data/sampleDiff.js";
import { escapeHtml } from "../core/runtime.js";

let activeTab = null;
let localState = {
  repoPath: ".",
  history: null,
  stepsBack: 1,
  includeWorktree: false,
  preview: null
};
let ghState = {
  input: "",
  history: null,
  stepsBack: 1,
  preview: null
};
let pasteState = {
  label: "local/changes",
  rawDiff: "",
  rawTestLog: "",
  preview: null
};

export function renderSourceSelectView(container) {
  if (!activeTab) {
    activeTab = store.serverInfo.available ? "local" : "github";
    if (store.serverInfo.history && !localState.history) {
      localState.history = store.serverInfo.history;
      localState.repoPath = store.serverInfo.history.repo || ".";
    }
  }

  container.innerHTML = `
    <div class="selector-container">
      ${
        store.workspace
          ? `
        <div class="card" style="padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <span style="font-size:12px;color:var(--text-muted);">Current review loaded:</span>
            <strong style="margin-left:6px;">${escapeHtml(store.workspace.repoName)}</strong>
            <span class="range-pill" style="margin-left:6px;">${escapeHtml(store.workspace.baseShort)}..${escapeHtml(store.workspace.headShort)}</span>
          </div>
          <button class="btn btn-primary btn-sm" id="btn-return-ws">Return to Review &rarr;</button>
        </div>
      `
          : ""
      }

      <div>
        <h1 style="margin:0 0 6px 0;font-size:21px;font-weight:600;letter-spacing:-0.02em;">Select Changes to Review</h1>
        <p style="margin:0;color:var(--text-secondary);font-size:13.5px;">
          Choose how many versions back to compare, inspect the changed files &amp; line counts below, then open the interactive walkthrough.
        </p>
      </div>

      <div class="card">
        <div class="source-tabs">
          <button class="source-tab ${activeTab === "local" ? "active" : ""}" data-src="local">
            Local Git Repo ${store.serverInfo.available ? `<span style="color:var(--green-fg);">&bull;</span>` : ""}
          </button>
          <button class="source-tab ${activeTab === "github" ? "active" : ""}" data-src="github">GitHub Repo / PR</button>
          <button class="source-tab ${activeTab === "paste" ? "active" : ""}" data-src="paste">Paste Diff &amp; Test Log</button>
        </div>

        <div class="card-body" id="src-body"></div>
      </div>

      <!-- Diffstat Preview Card (renders as soon as a version range is selected!) -->
      <div id="preview-mount"></div>

      <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--text-muted);">
        <span>Understand what changed &bull; Verify intent &bull; Ask Co-Pilot anything about the repo or language</span>
        <button class="btn btn-sm btn-ghost" id="btn-try-sample">Preview with sample change</button>
      </div>
    </div>
  `;

  document.getElementById("btn-return-ws")?.addEventListener("click", () => {
    store.screen = "review";
    store.notify();
  });

  document.getElementById("btn-try-sample")?.addEventListener("click", () => {
    const ws = createReviewWorkspace({
      sourceType: "sample",
      ...SAMPLE_DIFF_BUNDLE
    });
    store.openWorkspace(ws);
  });

  container.querySelectorAll("[data-src]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.src;
      renderSourceSelectView(container);
    });
  });

  const body = document.getElementById("src-body");
  const previewMount = document.getElementById("preview-mount");

  if (activeTab === "local") renderLocalSelector(body, previewMount);
  else if (activeTab === "github") renderGitHubSelector(body, previewMount);
  else renderPasteSelector(body, previewMount);
}

function renderPreviewCard(mountEl, preview, onStartReview, busyLabel = "") {
  if (!preview) {
    mountEl.innerHTML = "";
    return;
  }

  mountEl.innerHTML = `
    <div class="card">
      <div class="preview-stat-bar">
        <div>
          <div style="font-weight:600;font-size:13.5px;">
            ${preview.filesCount} file${preview.filesCount === 1 ? "" : "s"} changed
            <span class="mono" style="color:var(--green-fg);margin-left:8px;">+${preview.totalAdditions}</span>
            <span class="mono" style="color:var(--red-fg);margin-left:4px;">-${preview.totalDeletions}</span>
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
            Comparing <code class="mono">${escapeHtml(String(preview.base).slice(0, 10))}</code> &rarr; <code class="mono">${escapeHtml(String(preview.head).slice(0, 10))}</code>
            ${preview.commitsCount ? ` &bull; ${preview.commitsCount} commit(s) included` : ""}
          </div>
        </div>
        <button class="btn btn-primary" id="btn-start-review" ${preview.filesCount === 0 || busyLabel ? "disabled" : ""}>
          ${busyLabel || "Review These Changes →"}
        </button>
      </div>

      ${
        preview.commits?.length
          ? `
        <div style="padding:10px 16px;border-bottom:1px solid var(--border);background:var(--bg-panel);">
          <div style="font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:4px;">Commits in Selected Range</div>
          <div style="display:flex;flex-direction:column;gap:3px;max-height:110px;overflow-y:auto;">
            ${preview.commits
              .map(
                (c) => `
              <div style="font-size:12px;display:flex;gap:8px;align-items:baseline;">
                <code class="mono" style="color:var(--accent);">${escapeHtml(c.short)}</code>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.subject)}</span>
                <span style="color:var(--text-muted);font-size:11px;">${escapeHtml(c.author)} ${escapeHtml(c.date)}</span>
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
        preview.filesCount === 0
          ? `<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px;">No file differences between these versions. Pick an earlier version above.</div>`
          : `
        <div style="max-height:320px;overflow-y:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>File Path</th>
                <th style="text-align:right;">Lines Changed</th>
              </tr>
            </thead>
            <tbody>
              ${preview.files
                .map((f) => {
                  const tot = Math.max(1, f.additions + f.deletions);
                  const addW = Math.round((f.additions / tot) * 100);
                  const badgeCls = f.change === "A" ? "badge-green" : f.change === "D" ? "badge-red" : "badge-amber";
                  return `
                  <tr>
                    <td style="width:64px;"><span class="badge ${badgeCls} mono">${escapeHtml(f.change)}</span></td>
                    <td class="mono" style="font-size:12px;">${escapeHtml(f.path)}</td>
                    <td class="mono" style="text-align:right;white-space:nowrap;width:170px;">
                      <span style="color:var(--green-fg);">+${f.additions}</span>
                      <span style="color:var(--red-fg);margin-left:4px;">-${f.deletions}</span>
                      <span class="diffstat-meter" style="margin-left:8px;">
                        <span style="width:${addW}%;background:var(--green-fg);"></span>
                        <span style="width:${100 - addW}%;background:var(--red-fg);"></span>
                      </span>
                    </td>
                  </tr>
                `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `
      }
    </div>
  `;

  document.getElementById("btn-start-review")?.addEventListener("click", onStartReview);
}

async function renderLocalSelector(body, previewMount) {
  if (!store.serverInfo.available) {
    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div style="color:var(--text-secondary);font-size:13px;">
          To browse local Git commit history and inspect local test/coverage artifacts, start the zero-dependency server:
        </div>
        <pre style="margin:0;padding:11px;background:var(--bg-code);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:12px;"><code>python3 server.py --repo /path/to/your/repo --open</code></pre>
        <div style="font-size:12px;color:var(--text-muted);">
          On a static host (like GitHub Pages), switch to the <strong>GitHub Repo / PR</strong> or <strong>Paste Diff &amp; Test Log</strong> tab above.
        </div>
      </div>
    `;
    previewMount.innerHTML = "";
    return;
  }

  const hist = localState.history;
  const commits = hist?.commits || [];
  const maxBack = Math.max(1, commits.length - 1);
  const steps = Math.min(localState.stepsBack, maxBack);
  const baseCommit = commits[steps] || commits[commits.length - 1];
  const headRef = localState.includeWorktree ? "WORKTREE" : commits[0]?.sha || "HEAD";

  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div style="display:flex;gap:8px;align-items:flex-end;">
        <div style="flex:1;">
          <label style="font-size:12px;font-weight:500;color:var(--text-secondary);display:block;margin-bottom:4px;">Local Repository Directory</label>
          <input class="input mono" id="loc-repo" value="${escapeHtml(localState.repoPath)}" placeholder="/path/to/git/repo" />
        </div>
        <button class="btn" id="loc-load-hist" style="height:34px;">Load History</button>
      </div>

      ${
        commits.length > 1
          ? `
        <div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:7px;flex-wrap:wrap;gap:8px;">
            <label style="font-size:12.5px;font-weight:600;">How many versions earlier do you want to compare?</label>
            <span style="font-size:12px;color:var(--text-muted);">Branch: <code class="mono">${escapeHtml(hist.branch)}</code></span>
          </div>

          <div class="version-chips" style="margin-bottom:10px;">
            ${[1, 2, 3, 5, 10]
              .filter((n) => n <= maxBack)
              .map(
                (n) => `
              <button class="version-chip ${steps === n ? "active" : ""}" data-step="${n}">
                ${n} version${n > 1 ? "s" : ""} ago (HEAD~${n})
              </button>
            `
              )
              .join("")}
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div>
              <label style="font-size:11.5px;color:var(--text-muted);display:block;margin-bottom:4px;">Or pick exact base version (${commits.length} recent commits)</label>
              <select class="select mono" style="font-size:12px;" id="loc-base-select">
                ${commits
                  .slice(1)
                  .map(
                    (c) => `
                  <option value="${c.stepsBack}" ${c.stepsBack === steps ? "selected" : ""}>
                    -${c.stepsBack} (${escapeHtml(c.short)}) ${escapeHtml(c.subject.slice(0, 48))}
                  </option>
                `
                  )
                  .join("")}
              </select>
            </div>
            <div style="display:flex;align-items:flex-end;">
              ${
                hist.dirtyFilesCount > 0
                  ? `
                <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;padding-bottom:6px;cursor:pointer;">
                  <input type="checkbox" id="loc-worktree" ${localState.includeWorktree ? "checked" : ""} />
                  Include uncommitted working-tree edits (${hist.dirtyFilesCount} file${hist.dirtyFilesCount > 1 ? "s" : ""})
                </label>
              `
                  : `<div style="font-size:12px;color:var(--text-muted);padding-bottom:8px;">Working tree clean (comparing against <code>HEAD</code>)</div>`
              }
            </div>
          </div>
        </div>
      `
          : ""
      }

      <div id="loc-err" style="color:var(--red-fg);font-size:12.5px;"></div>
    </div>
  `;

  const triggerPreview = async () => {
    if (!baseCommit) return;
    const errEl = document.getElementById("loc-err");
    try {
      const p = await fetchLocalPreview(
        localState.repoPath,
        baseCommit.sha,
        localState.includeWorktree ? "WORKTREE" : commits[0].sha
      );
      localState.preview = p;
      renderPreviewCard(previewMount, p, async () => {
        renderPreviewCard(previewMount, p, () => {}, "Loading workspace...");
        const ws = await loadLocalWorkspace(localState.repoPath, p.base, p.head);
        store.openWorkspace(ws);
      });
    } catch (err) {
      if (errEl) errEl.textContent = err.message;
    }
  };

  document.getElementById("loc-load-hist").onclick = async () => {
    const errEl = document.getElementById("loc-err");
    errEl.textContent = "";
    try {
      localState.repoPath = document.getElementById("loc-repo").value.trim() || ".";
      localState.history = await fetchLocalHistory(localState.repoPath, 30);
      localState.stepsBack = 1;
      renderLocalSelector(body, previewMount);
    } catch (err) {
      errEl.textContent = err.message;
    }
  };

  body.querySelectorAll("[data-step]").forEach((chip) => {
    chip.onclick = () => {
      localState.stepsBack = Number(chip.dataset.step);
      renderLocalSelector(body, previewMount);
    };
  });

  document.getElementById("loc-base-select")?.addEventListener("change", (e) => {
    localState.stepsBack = Number(e.target.value);
    renderLocalSelector(body, previewMount);
  });

  document.getElementById("loc-worktree")?.addEventListener("change", (e) => {
    localState.includeWorktree = e.target.checked;
    triggerPreview();
  });

  if (commits.length > 1) {
    await triggerPreview();
  }
}

async function renderGitHubSelector(body, previewMount) {
  const hist = ghState.history;
  const commits = hist?.commits || [];
  const maxBack = Math.max(1, commits.length - 1);
  const steps = Math.min(ghState.stepsBack, maxBack);

  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div style="display:flex;gap:8px;align-items:flex-end;">
        <div style="flex:1;">
          <label style="font-size:12px;font-weight:500;color:var(--text-secondary);display:block;margin-bottom:4px;">GitHub Repository or Pull Request</label>
          <input class="input mono" id="gh-input" value="${escapeHtml(ghState.input)}" placeholder="owner/repo  or  https://github.com/owner/repo/pull/123" />
        </div>
        <button class="btn btn-primary" id="gh-fetch-btn" style="height:34px;">Load Versions</button>
      </div>

      ${
        commits.length > 1
          ? `
        <div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:7px;">
            <label style="font-size:12.5px;font-weight:600;">Select how many versions earlier to compare against latest (${escapeHtml(commits[0].short)})</label>
            <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(hist.branch)}</span>
          </div>

          <div class="version-chips" style="margin-bottom:10px;">
            ${[1, 2, 3, 5, 10, maxBack]
              .filter((v, i, a) => v <= maxBack && a.indexOf(v) === i)
              .map(
                (n) => `
              <button class="version-chip ${steps === n ? "active" : ""}" data-gh-step="${n}">
                ${hist.prNumber && n === maxBack ? `All PR commits (${n})` : `${n} version${n > 1 ? "s" : ""} ago`}
              </button>
            `
              )
              .join("")}
          </div>

          <div>
            <label style="font-size:11.5px;color:var(--text-muted);display:block;margin-bottom:4px;">Or choose specific earlier commit</label>
            <select class="select mono" style="font-size:12px;" id="gh-base-select">
              ${commits
                .slice(1)
                .map(
                  (c) => `
                <option value="${c.stepsBack}" ${c.stepsBack === steps ? "selected" : ""}>
                  -${c.stepsBack} (${escapeHtml(c.short)}) ${escapeHtml(c.subject.slice(0, 60))}
                </option>
              `
                )
                .join("")}
            </select>
          </div>
        </div>
      `
          : ""
      }

      <div id="gh-err" style="color:var(--red-fg);font-size:12.5px;"></div>
    </div>
  `;

  const refreshGhPreview = async () => {
    if (commits.length < 2) return;
    const baseSha = commits[steps].sha;
    const headSha = commits[0].sha;
    const errEl = document.getElementById("gh-err");
    try {
      const p = await previewGitHubRange(hist.owner, hist.repoName, baseSha, headSha, store.settings.githubToken);
      ghState.preview = p;
      renderPreviewCard(previewMount, p, async () => {
        renderPreviewCard(previewMount, p, () => {}, "Fetching full diff & CI checks...");
        const ws = await loadGitHubWorkspace(hist.owner, hist.repoName, baseSha, headSha, store.settings.githubToken);
        store.openWorkspace(ws);
      });
    } catch (err) {
      if (errEl) errEl.textContent = err.message;
    }
  };

  const loadVersions = async () => {
    const val = document.getElementById("gh-input").value.trim();
    const errEl = document.getElementById("gh-err");
    if (!val) {
      errEl.textContent = "Enter a GitHub repository (owner/repo) or PR URL.";
      return;
    }
    errEl.textContent = "";
    ghState.input = val;
    const btn = document.getElementById("gh-fetch-btn");
    btn.disabled = true;
    btn.textContent = "Loading...";
    try {
      ghState.history = await fetchGitHubHistory(val, store.settings.githubToken);
      ghState.stepsBack = ghState.history.defaultStepsBack || 1;
      renderGitHubSelector(body, previewMount);
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Load Versions";
    }
  };

  document.getElementById("gh-fetch-btn").onclick = loadVersions;
  document.getElementById("gh-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadVersions();
  });

  body.querySelectorAll("[data-gh-step]").forEach((chip) => {
    chip.onclick = () => {
      ghState.stepsBack = Number(chip.dataset.ghStep);
      renderGitHubSelector(body, previewMount);
    };
  });

  document.getElementById("gh-base-select")?.addEventListener("change", (e) => {
    ghState.stepsBack = Number(e.target.value);
    renderGitHubSelector(body, previewMount);
  });

  if (commits.length > 1) {
    await refreshGhPreview();
  } else {
    previewMount.innerHTML = "";
  }
}

function renderPasteSelector(body, previewMount) {
  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div>
          <label style="font-size:12px;font-weight:500;color:var(--text-secondary);display:block;margin-bottom:4px;">Project / Change Name</label>
          <input class="input" id="ps-label" value="${escapeHtml(pasteState.label)}" />
        </div>
        <div>
          <label style="font-size:12px;font-weight:500;color:var(--text-secondary);display:block;margin-bottom:4px;">Or Upload <code>.diff</code> / <code>.patch</code></label>
          <input type="file" id="ps-file" accept=".diff,.patch,.txt" class="input" />
        </div>
      </div>

      <div>
        <label style="font-size:12px;font-weight:500;color:var(--text-secondary);display:block;margin-bottom:4px;">Unified Git Diff</label>
        <textarea class="textarea mono" rows="7" id="ps-diff" placeholder="diff --git a/src/... b/src/...">${escapeHtml(pasteState.rawDiff)}</textarea>
      </div>

      <details>
        <summary style="cursor:pointer;font-size:12px;color:var(--text-secondary);font-weight:500;">
          Optional: Paste CI / Test / Coverage Output Log (for passive Test Evidence view)
        </summary>
        <textarea class="textarea mono" rows="4" id="ps-log" style="margin-top:6px;" placeholder="Paste pytest / jest / cargo test / CI log output if available...">${escapeHtml(pasteState.rawTestLog)}</textarea>
      </details>
    </div>
  `;

  const syncPreview = () => {
    pasteState.label = document.getElementById("ps-label").value.trim() || "local/changes";
    pasteState.rawDiff = document.getElementById("ps-diff").value;
    pasteState.rawTestLog = document.getElementById("ps-log").value;

    if (!pasteState.rawDiff.trim()) {
      previewMount.innerHTML = "";
      return;
    }
    const p = previewPastedDiff(pasteState.rawDiff, pasteState.label);
    renderPreviewCard(previewMount, p, () => {
      const ws = createReviewWorkspace({
        sourceType: "paste",
        repo: pasteState.label,
        rawDiff: pasteState.rawDiff,
        testEvidence: pasteState.rawTestLog.trim()
          ? {
              reports: [],
              coverage: [],
              ciWorkflows: [],
              logs: [{ file: "pasted-test-output.log", excerpt: pasteState.rawTestLog.trim() }]
            }
          : null
      });
      store.openWorkspace(ws);
    });
  };

  document.getElementById("ps-diff").addEventListener("input", syncPreview);
  document.getElementById("ps-label").addEventListener("input", syncPreview);
  document.getElementById("ps-log").addEventListener("input", syncPreview);
  document.getElementById("ps-file").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (f) {
      document.getElementById("ps-diff").value = await f.text();
      syncPreview();
    }
  });

  syncPreview();
}
