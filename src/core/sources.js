import { createReviewWorkspace, parseUnifiedDiff } from "./analyzer.js";

/**
 * 1. Local Git Server (`server.py`) Connectors
 */
let githubProxyAvailable = false;

export async function probeServer() {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    if (!res.ok) return { available: false };
    const data = await res.json();
    githubProxyAvailable = Boolean(data?.githubProxy);
    return { available: Boolean(data?.ok), ...data };
  } catch {
    return { available: false };
  }
}

export async function fetchLocalHistory(repo, limit = 30) {
  const res = await fetch("/api/repo/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo, limit })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to load repository history.");
  return data;
}

export async function fetchLocalPreview(repo, base, head = "HEAD") {
  const res = await fetch("/api/repo/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo, base, head })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to preview diff range.");
  return data;
}

export async function loadLocalWorkspace(repo, base, head = "HEAD") {
  const res = await fetch("/api/repo/load", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo, base, head })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to load review bundle.");

  return createReviewWorkspace({
    sourceType: "local-git",
    repo: data.preview.repo,
    repoName: data.preview.repoName,
    base: data.preview.base,
    head: data.preview.head,
    commits: data.preview.commits || [],
    rawDiff: data.rawDiff,
    repoOverview: data.repoOverview,
    testEvidence: data.testEvidence,
    fileContexts: data.fileContexts || {}
  });
}

export async function fetchRepoFileOnDemand(repo, path, ref = "HEAD") {
  const res = await fetch(
    `/api/repo/file?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}&ref=${encodeURIComponent(ref)}`
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data.content || null;
}

/**
 * 2. GitHub Repository / PR / Version Selector + Passive GitHub Actions Check-Run Inspector
 */
function ghHeaders(token = "", accept = "application/vnd.github+json") {
  const h = { Accept: accept };
  if (token && token.trim()) h.Authorization = `Bearer ${token.trim()}`;
  return h;
}

// Without a pasted token, route through the local server's GitHub proxy (gh / GITHUB_TOKEN) when available.
function ghBase(token = "") {
  return !token.trim() && githubProxyAvailable ? "/api/github" : "https://api.github.com";
}

export function parseGitHubInput(input) {
  const s = (input || "").trim();
  // PR URL or owner/repo#123
  let m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/) || s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/);
  if (m) return { kind: "pr", owner: m[1], repo: m[2], number: m[3] };

  // Folder/file URL: .../tree/<branch>/<path> lists only commits touching that path
  m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(?:tree|blob)\/([^/?#]+)\/?([^?#]*)/);
  if (m) {
    return { kind: "repo", owner: m[1], repo: m[2], branch: decodeURIComponent(m[3]), path: decodeURIComponent(m[4]).replace(/\/+$/, "") };
  }

  // Repo URL or owner/repo[@branch]
  m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git|\/|$)/) || s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (m) return { kind: "repo", owner: m[1], repo: m[2] };

  throw new Error("Enter `owner/repo`, a GitHub repo URL, or a PR URL (`owner/repo#123`).");
}

export async function fetchGitHubHistory(input, token = "") {
  const parsed = parseGitHubInput(input);
  const baseApi = `${ghBase(token)}/repos/${parsed.owner}/${parsed.repo}`;

  if (parsed.kind === "pr") {
    const prRes = await fetch(`${baseApi}/pulls/${parsed.number}`, { headers: ghHeaders(token) });
    if (!prRes.ok) throw new Error(`GitHub API ${prRes.status}: unable to load PR #${parsed.number}`);
    const pr = await prRes.json();

    const commitsRes = await fetch(`${baseApi}/pulls/${parsed.number}/commits?per_page=30`, { headers: ghHeaders(token) });
    const prCommits = commitsRes.ok ? await commitsRes.json() : [];

    // Prepend PR base as oldest anchor so "all commits in PR" or "N versions earlier" works naturally
    const list = [...prCommits].reverse().map((c, idx) => ({
      stepsBack: idx,
      sha: c.sha,
      short: c.sha.slice(0, 7),
      subject: (c.commit?.message || "").split("\n")[0],
      author: c.commit?.author?.name || c.author?.login || "",
      date: (c.commit?.author?.date || "").slice(0, 10)
    }));

    if (pr.base?.sha) {
      list.push({
        stepsBack: list.length,
        sha: pr.base.sha,
        short: pr.base.sha.slice(0, 7),
        subject: `PR Base (${pr.base.ref})`,
        author: "",
        date: ""
      });
    }

    return {
      owner: parsed.owner,
      repoName: parsed.repo,
      repo: `${parsed.owner}/${parsed.repo}`,
      branch: `PR #${parsed.number} (${pr.head?.ref || "head"})`,
      prNumber: parsed.number,
      defaultStepsBack: Math.max(1, list.length - 1),
      commits: list
    };
  }

  // Standard repository branch commits
  const q = new URLSearchParams({ per_page: "25" });
  if (parsed.branch) q.set("sha", parsed.branch);
  if (parsed.path) q.set("path", parsed.path);
  const commitsRes = await fetch(`${baseApi}/commits?${q}`, { headers: ghHeaders(token) });
  if (!commitsRes.ok) {
    throw new Error(`GitHub API ${commitsRes.status}: check repository name or add a token in Settings for private repos.`);
  }
  const rawCommits = await commitsRes.json();
  const commits = rawCommits.map((c, idx) => ({
    stepsBack: idx,
    sha: c.sha,
    short: c.sha.slice(0, 7),
    subject: (c.commit?.message || "").split("\n")[0],
    author: c.commit?.author?.name || c.author?.login || "",
    date: (c.commit?.author?.date || "").slice(0, 10)
  }));

  return {
    owner: parsed.owner,
    repoName: parsed.repo,
    repo: `${parsed.owner}/${parsed.repo}`,
    branch: "default",
    commits,
    defaultStepsBack: 1
  };
}

export async function previewGitHubRange(owner, repo, base, head, token = "") {
  const url = `${ghBase(token)}/repos/${owner}/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  const res = await fetch(url, { headers: ghHeaders(token) });
  if (!res.ok) throw new Error(`GitHub compare failed (HTTP ${res.status}).`);
  const data = await res.json();

  const files = (data.files || []).map((f) => ({
    path: f.filename,
    oldPath: f.previous_filename || f.filename,
    change: f.status === "added" ? "A" : f.status === "removed" ? "D" : f.status === "renamed" ? "R" : "M",
    additions: f.additions || 0,
    deletions: f.deletions || 0
  }));

  return {
    owner,
    repo: `${owner}/${repo}`,
    repoName: repo,
    base,
    head,
    commitsCount: data.total_commits || (data.commits || []).length,
    commits: (data.commits || []).map((c) => ({
      short: c.sha.slice(0, 7),
      subject: (c.commit?.message || "").split("\n")[0],
      author: c.commit?.author?.name || "",
      date: (c.commit?.author?.date || "").slice(0, 10)
    })),
    filesCount: files.length,
    totalAdditions: files.reduce((s, f) => s + f.additions, 0),
    totalDeletions: files.reduce((s, f) => s + f.deletions, 0),
    files
  };
}

export async function loadGitHubWorkspace(owner, repo, base, head, token = "") {
  const baseApi = `${ghBase(token)}/repos/${owner}/${repo}`;
  const cmpUrl = `${baseApi}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`;

  const [preview, diffRes, checksRes, repoRes] = await Promise.all([
    previewGitHubRange(owner, repo, base, head, token),
    fetch(cmpUrl, { headers: ghHeaders(token, "application/vnd.github.v3.diff") }),
    fetch(`${baseApi}/commits/${encodeURIComponent(head)}/check-runs?per_page=20`, { headers: ghHeaders(token) }).catch(() => null),
    fetch(baseApi, { headers: ghHeaders(token) }).catch(() => null)
  ]);

  if (!diffRes.ok) throw new Error(`Unable to fetch unified diff from GitHub (HTTP ${diffRes.status}).`);
  const rawDiff = await diffRes.text();

  let ciCheckRuns = [];
  if (checksRes && checksRes.ok) {
    const cj = await checksRes.json();
    ciCheckRuns = (cj.check_runs || []).map((r) => ({
      name: r.name,
      status: r.status,
      conclusion: r.conclusion || r.status,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      url: r.html_url,
      summary: r.output?.title || r.output?.summary || ""
    }));
  }

  let primaryLang = "";
  if (repoRes && repoRes.ok) {
    const rj = await repoRes.json();
    primaryLang = rj.language || "";
  }

  return createReviewWorkspace({
    sourceType: "github",
    repo: `${owner}/${repo}`,
    repoName: repo,
    base,
    head,
    commits: preview.commits,
    rawDiff,
    repoOverview: primaryLang
      ? {
          totalTrackedFiles: preview.filesCount,
          languages: [primaryLang],
          topDirectories: [],
          manifests: [],
          readmeExcerpt: "",
          sampleTree: preview.files.map((f) => f.path)
        }
      : null,
    ciCheckRuns
  });
}

/**
 * 3. Raw Diff / Patch Preview & Loader (with optional pasted CI/test log)
 */
export function previewPastedDiff(rawDiff, label = "pasted-diff") {
  const parsed = parseUnifiedDiff(rawDiff);
  return {
    repo: label,
    repoName: label.split("/").pop() || "diff",
    base: "before",
    head: "after",
    commitsCount: 1,
    commits: [],
    filesCount: parsed.length,
    totalAdditions: parsed.reduce((s, f) => s + f.additions, 0),
    totalDeletions: parsed.reduce((s, f) => s + f.deletions, 0),
    files: parsed.map((f) => ({
      path: f.path,
      oldPath: f.oldPath,
      change: f.change,
      additions: f.additions,
      deletions: f.deletions
    }))
  };
}
