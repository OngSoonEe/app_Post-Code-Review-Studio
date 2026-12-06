import { buildReviewSession, formatDiffComponentArtifact, generateFinalReportMarkdown } from "./analyzer.js";

/**
 * 1. Local Python Backend (`server.py`) Connector
 */
let githubProxyAvailable = false;

export async function probeServerBackend() {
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

export async function apiInspectRepo(repoPath) {
  const res = await fetch("/api/repo/inspect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo: repoPath })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to inspect repository.");
  return data;
}

export async function apiInitRepoReview({ repo, base, head }) {
  const res = await fetch("/api/review/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo, base, head })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to initialize review.");
  return sessionFromServerPayload(data);
}

export async function apiLoadRepoReview(repo) {
  const res = await fetch(`/api/review/load?repo=${encodeURIComponent(repo)}`, { cache: "no-store" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to load existing session.");
  return sessionFromServerPayload(data);
}

function sessionFromServerPayload(data) {
  return buildReviewSession({
    id: `srv-${data.repoName}-${(data.head || "").slice(0, 7)}`,
    sourceType: "server",
    title: data.headMeta?.subject || `${data.repoName} (${(data.base || "").slice(0, 7)}..${(data.head || "").slice(0, 7)})`,
    repo: data.repo,
    repoName: data.repoName,
    base: data.base,
    head: data.head,
    baseMeta: data.baseMeta,
    headMeta: data.headMeta,
    rawDiff: data.rawDiff,
    existingComponents: data.components,
    existingContextFiles: data.contextFiles,
    stage3: data.stage3,
    suggestedTestCmd: data.suggestedTestCmd,
    diffComponentMd: data.diffComponentMd,
    postChangeReviewMd: data.postChangeReviewMd,
    enrichment: data.enrichment || {}
  });
}

export async function apiSaveStage1(session) {
  const diffComponentMd = formatDiffComponentArtifact(session);
  const components = session.components.map(({ path, change, status, note }) => ({
    path,
    change,
    status,
    note
  }));
  const res = await fetch("/api/review/stage1", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      repo: session.repo,
      diffComponentMd,
      components
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Stage 1 save failed.");
  return data;
}

export async function apiMarkComponent(repo, component, { status, skip = false, note = "" }) {
  const res = await fetch("/api/review/mark2", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo, component, status, skip, note })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to update component ledger.");
  return data;
}

export async function apiRunStage3(repo, { cmd, verdict, cov, verify = true }) {
  const res = await fetch("/api/review/stage3", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo, cmd, verdict, cov, verify })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Stage 3 execution failed.");
  return data;
}

export async function apiSaveFinalReport(session, reportMd) {
  const res = await fetch("/api/review/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo: session.repo, postChangeReviewMd: reportMd })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to write post-change-review.md");
  return data;
}

/**
 * 2. Live GitHub PR / Compare / Commit REST Connector (Works in Static Deployment / GitHub Pages)
 */
export function parseGitHubReference(rawInput) {
  const s = (rawInput || "").trim();
  // Shorthand: owner/repo#123
  let m = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/);
  if (m) return { kind: "pr", owner: m[1], repo: m[2], number: m[3] };

  // Full PR URL: https://github.com/owner/repo/pull/123
  m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/);
  if (m) return { kind: "pr", owner: m[1], repo: m[2], number: m[3] };

  // Compare URL: https://github.com/owner/repo/compare/base...head
  m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/compare\/([^?#]+)/);
  if (m) return { kind: "compare", owner: m[1], repo: m[2], spec: decodeURIComponent(m[3]) };

  // Commit URL: https://github.com/owner/repo/commit/sha
  m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/commit\/([0-9a-fA-F]{6,40})/);
  if (m) return { kind: "commit", owner: m[1], repo: m[2], sha: m[3] };

  // Folder/file URL: https://github.com/owner/repo/tree/<branch>/path/to/dir (reviews the latest commit touching it)
  m = s.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(?:tree|blob)\/([^/?#]+)\/?([^?#]*)/);
  if (m) return { kind: "path", owner: m[1], repo: m[2], branch: decodeURIComponent(m[3]), path: decodeURIComponent(m[4]).replace(/\/+$/, "") };

  throw new Error(
    "Unrecognized GitHub reference. Use https://github.com/owner/repo/pull/123, owner/repo#123, .../compare/base...head, .../commit/sha, or .../tree/branch/folder."
  );
}

// Keep only per-file sections of a unified diff whose paths fall under `prefix`.
function filterDiffToPath(rawDiff, prefix) {
  if (!prefix) return rawDiff;
  const sections = rawDiff.split(/^(?=diff --git )/m);
  const kept = sections.filter((sec) => {
    const hdr = sec.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    return hdr && [hdr[1], hdr[2]].some((p) => p === prefix || p.startsWith(prefix + "/"));
  });
  return kept.join("");
}

export async function fetchGitHubSession(rawInput, githubToken = "") {
  const parsed = parseGitHubReference(rawInput);
  const baseHeaders = {
    Accept: "application/vnd.github+json"
  };
  if (githubToken) {
    baseHeaders.Authorization = `Bearer ${githubToken}`;
  }
  // Without a pasted token, use the local server's GitHub proxy (gh / GITHUB_TOKEN) when available.
  const apiBase = !githubToken && githubProxyAvailable ? "/api/github" : "https://api.github.com";

  let ref = parsed;
  let pathFilter = "";
  if (parsed.kind === "path") {
    const q = new URLSearchParams({ sha: parsed.branch, per_page: "1" });
    if (parsed.path) q.set("path", parsed.path);
    const listRes = await fetch(`${apiBase}/repos/${parsed.owner}/${parsed.repo}/commits?${q}`, { headers: baseHeaders });
    if (!listRes.ok) {
      throw new Error(`GitHub API ${listRes.status}: ${(await listRes.text()).slice(0, 180)}`);
    }
    const list = await listRes.json();
    if (!list.length) throw new Error(`No commits found on '${parsed.branch}' touching '${parsed.path}'.`);
    ref = { kind: "commit", owner: parsed.owner, repo: parsed.repo, sha: list[0].sha };
    pathFilter = parsed.path;
  }

  let apiUrl = "";
  if (ref.kind === "pr") {
    apiUrl = `${apiBase}/repos/${ref.owner}/${ref.repo}/pulls/${ref.number}`;
  } else if (ref.kind === "compare") {
    apiUrl = `${apiBase}/repos/${ref.owner}/${ref.repo}/compare/${ref.spec}`;
  } else {
    apiUrl = `${apiBase}/repos/${ref.owner}/${ref.repo}/commits/${ref.sha}`;
  }

  const metaRes = await fetch(apiUrl, { headers: baseHeaders });
  if (!metaRes.ok) {
    const errBody = await metaRes.text();
    throw new Error(`GitHub API ${metaRes.status}: ${errBody.slice(0, 180)}`);
  }
  const meta = await metaRes.json();

  const diffRes = await fetch(apiUrl, {
    headers: {
      ...baseHeaders,
      Accept: "application/vnd.github.v3.diff"
    }
  });
  if (!diffRes.ok) {
    throw new Error(`Failed to fetch unified diff from GitHub (HTTP ${diffRes.status}).`);
  }
  const rawDiff = filterDiffToPath(await diffRes.text(), pathFilter);
  if (!rawDiff.trim()) {
    throw new Error("Diff returned by GitHub is empty.");
  }

  let title = "";
  let base = "base";
  let head = "HEAD";
  let baseMeta = null;
  let headMeta = null;

  if (ref.kind === "pr") {
    title = `PR #${ref.number}: ${meta.title}`;
    base = meta.base?.sha || meta.base?.ref || "base";
    head = meta.head?.sha || meta.head?.ref || "head";
    baseMeta = { sha: base, short: base.slice(0, 8), subject: meta.base?.label || "", author: "", date: "" };
    headMeta = {
      sha: head,
      short: head.slice(0, 8),
      subject: meta.title || "",
      author: meta.user?.login || "",
      date: (meta.updated_at || "").slice(0, 10)
    };
  } else if (ref.kind === "compare") {
    const parts = ref.spec.split(/\.{2,3}/);
    base = meta.base_commit?.sha || parts[0] || "base";
    head = meta.commits?.[meta.commits.length - 1]?.sha || parts[1] || "head";
    const lastCommit = meta.commits?.[meta.commits.length - 1];
    title = `${ref.owner}/${ref.repo} (${base.slice(0, 7)}..${head.slice(0, 7)})`;
    baseMeta = {
      sha: base,
      short: base.slice(0, 8),
      subject: (meta.base_commit?.commit?.message || "").split("\n")[0],
      author: meta.base_commit?.commit?.author?.name || "",
      date: (meta.base_commit?.commit?.author?.date || "").slice(0, 10)
    };
    headMeta = {
      sha: head,
      short: head.slice(0, 8),
      subject: (lastCommit?.commit?.message || title).split("\n")[0],
      author: lastCommit?.commit?.author?.name || "",
      date: (lastCommit?.commit?.author?.date || "").slice(0, 10)
    };
  } else {
    head = meta.sha;
    base = meta.parents?.[0]?.sha || `${head}~1`;
    const subj = (meta.commit?.message || "").split("\n")[0];
    title = subj || `Commit ${head.slice(0, 8)}`;
    baseMeta = { sha: base, short: base.slice(0, 8), subject: "Parent commit", author: "", date: "" };
    headMeta = {
      sha: head,
      short: head.slice(0, 8),
      subject: subj,
      author: meta.commit?.author?.name || "",
      date: (meta.commit?.author?.date || "").slice(0, 10)
    };
  }

  return buildReviewSession({
    id: `gh-${ref.owner}-${ref.repo}-${head.slice(0, 7)}`,
    sourceType: "github",
    title,
    repo: `${ref.owner}/${ref.repo}`,
    repoName: ref.repo,
    base,
    head,
    baseMeta,
    headMeta,
    rawDiff
  });
}

/**
 * 3. Browser File System Access API Connector for `.post-change-review/` Folders
 * Allows static deployments (GitHub Pages) to read & write `state.json`, `diff.component.md`,
 * and `post-change-review.md` directly on the user's disk.
 */
export async function openLocalDirectoryHandle() {
  if (!window.showDirectoryPicker) {
    throw new Error("Your browser does not support direct folder access (use Chrome/Edge, or upload files below).");
  }
  const rootHandle = await window.showDirectoryPicker({ mode: "readwrite" });
  // Accept either `<repo>/.post-change-review` directly OR `<repo>` containing `.post-change-review`
  let pcrHandle = rootHandle;
  if (rootHandle.name !== ".post-change-review") {
    try {
      pcrHandle = await rootHandle.getDirectoryHandle(".post-change-review", { create: false });
    } catch {
      // Keep rootHandle if user picked a custom `--out` folder
    }
  }

  const readTextIfPresent = async (name) => {
    try {
      const fh = await pcrHandle.getFileHandle(name);
      const file = await fh.getFile();
      return await file.text();
    } catch {
      return "";
    }
  };

  const stateRaw = await readTextIfPresent("state.json");
  if (!stateRaw) {
    throw new Error("No state.json found in the selected folder. Run `python3 orchestrator/pcr.py init <repo> <base> <head>` first.");
  }

  const st = JSON.parse(stateRaw);
  const diffComponentMd = await readTextIfPresent("diff.component.md");
  const postChangeReviewMd = await readTextIfPresent("post-change-review.md");
  const rawDiff = (await readTextIfPresent("changes.diff")) || (await readTextIfPresent("patch.diff")) || "";

  const session = buildReviewSession({
    id: `fs-${(st.repo || "repo").split("/").pop()}-${(st.head || "").slice(0, 7)}`,
    sourceType: "fs-handle",
    repo: st.repo || rootHandle.name,
    base: st.base || "base",
    head: st.head || "HEAD",
    rawDiff,
    existingComponents: st.components || [],
    existingContextFiles: st.context_files || [],
    stage3: st.stage3 || null,
    diffComponentMd,
    postChangeReviewMd
  });

  return { session, dirHandle: pcrHandle };
}

export async function syncSessionToDirectoryHandle(dirHandle, session) {
  if (!dirHandle) return;
  const writeText = async (filename, content) => {
    const fh = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
  };

  const statePayload = {
    repo: session.repo,
    base: session.base,
    head: session.head,
    generated: session.generated,
    components: session.components.map(({ path, change, status, note }) => ({ path, change, status, note })),
    context_files: session.contextFiles.map(({ path, change, status, note }) => ({ path, change, status, note })),
    stage3: session.stage3 || {}
  };

  await writeText("state.json", JSON.stringify(statePayload, null, 1));
  if (session.stage1Confirmed) {
    await writeText("diff.component.md", formatDiffComponentArtifact(session));
  }
  await writeText("post-change-review.md", session.postChangeReviewMd || generateFinalReportMarkdown(session));
}

/**
 * 4. File / Archive Upload Importer (`.diff`, `.patch`, `state.json`, `.zip`)
 */
export async function importUploadedFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) throw new Error("Select at least one file.");

  const map = {};
  for (const f of files) {
    if (f.name.endsWith(".zip") && window.JSZip) {
      const zip = await window.JSZip.loadAsync(f);
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (!entry.dir && /\.(json|md|diff|patch|txt)$/i.test(entryName)) {
          map[entryName] = await entry.async("string");
        }
      }
    } else {
      map[f.name] = await f.text();
    }
  }

  const statePair = Object.entries(map).find(([k]) => k.endsWith("state.json"));
  const diffMdPair = Object.entries(map).find(([k]) => k.endsWith("diff.component.md"));
  const reportMdPair = Object.entries(map).find(([k]) => k.endsWith("post-change-review.md"));
  const patchPair = Object.entries(map).find(([k, v]) => /\.(diff|patch)$/i.test(k) || v.startsWith("diff --git "));

  const st = statePair ? JSON.parse(statePair[1]) : null;
  const rawDiff = patchPair ? patchPair[1] : "";

  if (!st && !rawDiff.trim()) {
    throw new Error("Could not find a unified git diff or a PCR state.json in the uploaded files.");
  }

  return buildReviewSession({
    sourceType: "upload",
    repo: st?.repo || "uploaded/repository",
    base: st?.base || "base",
    head: st?.head || "HEAD",
    rawDiff,
    existingComponents: st?.components || null,
    existingContextFiles: st?.context_files || null,
    stage3: st?.stage3 || null,
    diffComponentMd: diffMdPair ? diffMdPair[1] : "",
    postChangeReviewMd: reportMdPair ? reportMdPair[1] : ""
  });
}
