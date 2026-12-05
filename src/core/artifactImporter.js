import { buildHeuristicWorkspaceFromDiff, classifyFileRole } from "./diffParser.js";

export async function importArtifactFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) throw new Error("No files selected.");

  const collected = {};

  for (const file of files) {
    if (file.name.endsWith(".zip")) {
      if (!window.JSZip) throw new Error("JSZip runtime not loaded.");
      const zip = await window.JSZip.loadAsync(file);
      const entries = Object.keys(zip.files);
      for (const entryName of entries) {
        const entry = zip.files[entryName];
        if (entry.dir) continue;
        if (/\.(json|md|diff|patch|txt)$/i.test(entryName)) {
          collected[entryName] = await entry.async("string");
        }
      }
    } else {
      collected[file.name] = await file.text();
    }
  }

  for (const [name, content] of Object.entries(collected)) {
    if (name.endsWith(".json")) {
      try {
        const parsed = JSON.parse(content);
        if (parsed.c4 && parsed.components && parsed.rawDiff !== undefined) {
          return parsed;
        }
      } catch {
        // continue
      }
    }
  }

  const stateEntry = Object.entries(collected).find(([k]) => k.endsWith("state.json"));
  const diffMdEntry = Object.entries(collected).find(([k]) => k.endsWith("diff.component.md"));
  const pcrMdEntry = Object.entries(collected).find(([k]) => k.endsWith("post-change-review.md"));
  const rawDiffEntry = Object.entries(collected).find(([k]) => /\.(diff|patch)$/i.test(k));

  const rawDiff = rawDiffEntry ? rawDiffEntry[1] : "";
  const baseWs = buildHeuristicWorkspaceFromDiff({
    title: stateEntry ? "Imported PCR Ledger" : "Imported Artifact Bundle",
    repo: "imported/repo",
    base: "base",
    head: "HEAD",
    rawDiff
  });

  if (stateEntry) {
    const st = JSON.parse(stateEntry[1]);
    baseWs.repo = st.repo || baseWs.repo;
    baseWs.base = st.base || baseWs.base;
    baseWs.head = st.head || baseWs.head;
    baseWs.generated = st.generated || baseWs.generated;
    baseWs.title = `PCR Ledger — ${baseWs.repo.split("/").pop()} (${baseWs.base.slice(0, 7)}..${baseWs.head.slice(0, 7)})`;
    if (Array.isArray(st.components)) {
      baseWs.components = st.components.map((c, idx) => ({
        path: c.path,
        change: c.change || "M",
        role: classifyFileRole(c.path),
        status: c.status || "pending",
        note: c.note || "",
        order: idx + 1,
        callers: 1,
        narrative: c.note || `Component tracked in state.json (${c.change}).`,
        annotations: []
      }));
    }
    if (Array.isArray(st.context_files)) {
      baseWs.context_files = st.context_files.map((c, idx) => ({
        path: c.path,
        change: c.change || "M",
        role: classifyFileRole(c.path),
        status: c.status || "done",
        note: c.note || "",
        order: idx + 100
      }));
    }
    if (st.stage3) {
      baseWs.stage3 = st.stage3;
    }
  }

  if (diffMdEntry) {
    baseWs.artifacts.diffComponentMd = diffMdEntry[1];
    const mermaidBlocks = [...diffMdEntry[1].matchAll(/```mermaid\s*([\s\S]*?)```/g)].map((m) => m[1].trim());
    if (mermaidBlocks.length === 1) {
      baseWs.c4.diff = mermaidBlocks[0];
    } else if (mermaidBlocks.length >= 3) {
      baseWs.c4.before = mermaidBlocks[0];
      baseWs.c4.after = mermaidBlocks[1];
      baseWs.c4.diff = mermaidBlocks[2];
    }
  }

  if (pcrMdEntry) {
    baseWs.artifacts.postChangeReviewMd = pcrMdEntry[1];
  }

  return baseWs;
}
