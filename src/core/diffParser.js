const ROLE_ORDER = {
  foundation: 1,
  core: 2,
  wiring: 3,
  ui: 4,
  test: 5,
  docs: 6,
  noise: 7
};

export function classifyFileRole(path) {
  const p = path.toLowerCase();
  if (
    p.endsWith(".lock") ||
    p.includes("package-lock.json") ||
    p.includes("pnpm-lock") ||
    p.includes("/vendor/") ||
    p.includes(".snap") ||
    p.includes(".min.")
  ) {
    return "noise";
  }
  if (p.startsWith("tests/") || p.startsWith("test/") || p.includes(".test.") || p.includes(".spec.") || p.includes("test_")) {
    return "test";
  }
  if (p.startsWith("docs/") || p.endsWith(".md") || p.includes("readme") || p.includes("changelog")) {
    return "docs";
  }
  if (
    p.includes("schema") ||
    p.includes("types") ||
    p.includes("models") ||
    p.includes("proto") ||
    p.includes("migration") ||
    p.includes("verifier") ||
    p.includes("interface")
  ) {
    return "foundation";
  }
  if (
    p.includes("config") ||
    p.includes("settings") ||
    p.includes("routes") ||
    p.includes("router") ||
    p.includes("di") ||
    p.endsWith(".yaml") ||
    p.endsWith(".yml") ||
    p.endsWith(".toml")
  ) {
    return "wiring";
  }
  if (
    p.endsWith(".tsx") ||
    p.endsWith(".jsx") ||
    p.endsWith(".vue") ||
    p.endsWith(".css") ||
    p.endsWith(".html") ||
    p.includes("/components/") ||
    p.includes("/views/")
  ) {
    return "ui";
  }
  return "core";
}

export function rolePriority(role) {
  return ROLE_ORDER[role] || 9;
}

export function parseUnifiedDiff(diffText) {
  const files = [];
  if (!diffText || !diffText.trim()) return files;

  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  let currentFile = null;
  let currentHunk = null;
  let oldLn = 0;
  let newLn = 0;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const oldPath = m ? m[1] : "unknown";
      const newPath = m ? m[2] : oldPath;
      currentFile = {
        oldPath,
        path: newPath,
        changeKind: "M",
        role: classifyFileRole(newPath),
        additions: 0,
        deletions: 0,
        hunks: []
      };
      files.push(currentFile);
      currentHunk = null;
      continue;
    }

    if (!currentFile) continue;

    if (line.startsWith("new file mode")) {
      currentFile.changeKind = "A";
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      currentFile.changeKind = "D";
      continue;
    }
    if (line.startsWith("rename from ")) {
      currentFile.changeKind = "R";
      continue;
    }
    if (
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("similarity index") ||
      line.startsWith("rename to ")
    ) {
      continue;
    }

    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunkMatch) {
      oldLn = parseInt(hunkMatch[1], 10);
      newLn = parseInt(hunkMatch[2], 10);
      currentHunk = {
        header: line,
        lines: []
      };
      currentFile.hunks.push(currentHunk);
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith("+")) {
      currentFile.additions += 1;
      currentHunk.lines.push({
        type: "add",
        oldNumber: null,
        newNumber: newLn++,
        content: line.slice(1)
      });
    } else if (line.startsWith("-")) {
      currentFile.deletions += 1;
      currentHunk.lines.push({
        type: "del",
        oldNumber: oldLn++,
        newNumber: null,
        content: line.slice(1)
      });
    } else if (line.startsWith("\\ No newline")) {
      continue;
    } else {
      currentHunk.lines.push({
        type: "ctx",
        oldNumber: oldLn++,
        newNumber: newLn++,
        content: line.slice(1)
      });
    }
  }

  return files;
}

export function buildSplitRows(hunkLines) {
  const rows = [];
  let i = 0;
  while (i < hunkLines.length) {
    const line = hunkLines[i];
    if (line.type === "ctx") {
      rows.push({ left: line, right: line });
      i += 1;
    } else {
      const dels = [];
      const adds = [];
      while (i < hunkLines.length && hunkLines[i].type === "del") {
        dels.push(hunkLines[i]);
        i += 1;
      }
      while (i < hunkLines.length && hunkLines[i].type === "add") {
        adds.push(hunkLines[i]);
        i += 1;
      }
      const maxLen = Math.max(dels.length, adds.length);
      for (let k = 0; k < maxLen; k++) {
        rows.push({ left: dels[k] || null, right: adds[k] || null });
      }
    }
  }
  return rows;
}

export function buildHeuristicWorkspaceFromDiff({ title, repo, base, head, rawDiff }) {
  const parsed = parseUnifiedDiff(rawDiff);
  const sorted = [...parsed].sort((a, b) => rolePriority(a.role) - rolePriority(b.role));

  const components = [];
  const context_files = [];

  sorted.forEach((f, idx) => {
    const item = {
      path: f.path,
      change: f.changeKind,
      role: f.role,
      status: "pending",
      note: "",
      order: idx + 1,
      callers: 1,
      narrative: `${f.changeKind === "A" ? "Adds" : f.changeKind === "D" ? "Removes" : "Modifies"} \`${f.path}\` (+${f.additions} / -${f.deletions} lines) in role \`${f.role}\`.`,
      annotations: []
    };
    if (f.role === "test" || f.role === "docs" || f.role === "noise") {
      item.status = "done";
      context_files.push(item);
    } else {
      components.push(item);
    }
  });

  const sanitizeId = (p, i) => `C${i}_${p.replace(/[^a-zA-Z0-9]/g, "_")}`;
  const diffNodes = sorted
    .slice(0, 12)
    .map((f, i) => {
      const cls = f.changeKind === "A" ? "added" : f.changeKind === "D" ? "removed" : "modified";
      return `  ${sanitizeId(f.path, i)}["${f.path}\\n[${f.role} | +${f.additions}/-${f.deletions}]"]:::${cls}`;
    })
    .join("\n");

  const diffEdges = sorted
    .slice(0, 11)
    .map((f, i) =>
      i + 1 < Math.min(sorted.length, 12)
        ? `  ${sanitizeId(f.path, i)} --> ${sanitizeId(sorted[i + 1].path, i + 1)}`
        : ""
    )
    .filter(Boolean)
    .join("\n");

  const c4DiffDiagram = `flowchart LR
${diffNodes || '  empty["No changed components"]'}
${diffEdges}
  classDef added fill:#14532d,stroke:#22c55e,stroke-width:2px,color:#f0fdf4;
  classDef modified fill:#78350f,stroke:#f59e0b,stroke-width:2px,color:#fffbeb;
  classDef removed fill:#7f1d1d,stroke:#ef4444,stroke-dasharray: 5 5,color:#fef2f2;`;

  return {
    id: `ws-${Date.now()}`,
    title: title || `Diff Review (${sorted.length} files)`,
    repo: repo || "local/repository",
    base: base || "main",
    head: head || "HEAD",
    generated: new Date().toISOString().slice(0, 19),
    summary: `Heuristic analysis of ${sorted.length} changed files (${components.length} reviewable components, ${context_files.length} test/docs/noise context files).`,
    stage3: { cmd: "", verdict: "", cov: "", verified: false },
    components,
    context_files,
    rawDiff,
    c4: {
      before: `flowchart LR\n  base["Base Commit (${base || "main"})"]`,
      after: `flowchart LR\n  head["Head Commit (${head || "HEAD"})"]`,
      diff: c4DiffDiagram,
      boundaries: components.map((c) => ({
        component: c.path,
        change: c.change === "A" ? "Added" : c.change === "D" ? "Removed" : "Modified",
        boundary: `Role: ${c.role}`,
        impact: c.narrative
      }))
    },
    walkthrough: {
      sequenceDiagram: `sequenceDiagram\n  participant Reviewer\n  participant Diff as Changed Components (${components.length})\n  Reviewer->>Diff: Inspect in reading order (foundation -> core -> wiring)`
    },
    security: {
      riskLevel: "MEDIUM",
      codebaseScale: sorted.length > 15 ? "LARGE" : sorted.length > 5 ? "MEDIUM" : "SMALL",
      blastRadiusSummary: `Auto-triaged ${components.length} non-test components. Run AI Orchestrator or inspect hunks to confirm security invariants.`,
      blastDiagram: c4DiffDiagram,
      findings: [],
      coverageMatrix: components.map((c) => ({
        symbol: c.path,
        file: c.path,
        status: context_files.some((t) => t.role === "test") ? "covered" : "uncovered",
        testRef: context_files.find((t) => t.role === "test")?.path || "No test file in diff"
      }))
    },
    artifacts: {
      diffComponentMd: `# C4 Component Diff\n\n## Summary\nHeuristic structural summary covering ${components.length} components.\n\n\`\`\`mermaid\n${c4DiffDiagram}\n\`\`\`\n`,
      postChangeReviewMd: `# Post-Change Review — ${repo || "local/repo"}\n\n**Base:** ${base || "main"}  **Head:** ${head || "HEAD"}\n\n## 1. High level\n${components.length} components queued for review.\n`
    }
  };
}
