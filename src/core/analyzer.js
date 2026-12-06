/**
 * Deterministic multi-language code review analyzer implementing:
 *  - `skills/diff-walkthrough` (file-roles, motif reading-order, sparse key/subtle/concern annotations)
 *  - `skills/c4-diff` (traceable before/after/diff C4 component diagrams + evidence)
 *  - `skills/differential-review` (risk classification, removed-guard detection, test-modification checks)
 */

const LOCK_AND_NOISE_RE = /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|poetry\.lock|go\.sum|\.snap$|\.min\.(?:js|css)$|_generated\.|\.pb\.go$|\/vendor\/|\/dist\/)/i;
const TEST_FILE_RE = /(?:^tests?\/|\/__tests__\/|(?:^|\/)test_[^/]+\.py$|\.(?:test|spec)\.[a-z0-9]+$|_test\.(?:go|py|rs)$)/i;
const DOCS_FILE_RE = /(?:^docs?\/|\.md$|^readme|^changelog|^license)/i;
const FOUNDATION_FILE_RE = /(?:schema|types|models|interfaces|proto|migrations?|contracts|core\/types|domain\/)/i;
const UI_FILE_RE = /(?:\.(?:tsx|jsx|vue|svelte|css|scss|html)$|\/(?:views|components|pages|templates|ui)\/)/i;
const WIRING_FILE_RE = /(?:config|settings|routes?|router|middleware|main\.|index\.|server\.|app\.|cmd\/|di\/|\.(?:ya?ml|toml|json|dockerfile)$|dockerfile)/i;

const TIER_WEIGHT = {
  foundation: 1,
  core: 2,
  wiring: 3,
  ui: 4,
  test: 5,
  docs: 6,
  noise: 7
};

export function classifyRole(path) {
  if (LOCK_AND_NOISE_RE.test(path)) return "noise";
  if (TEST_FILE_RE.test(path)) return "test";
  if (DOCS_FILE_RE.test(path)) return "docs";
  if (UI_FILE_RE.test(path)) return "ui";
  if (FOUNDATION_FILE_RE.test(path)) return "foundation";
  if (WIRING_FILE_RE.test(path)) return "wiring";
  return "core";
}

export function parseUnifiedDiff(diffText) {
  const files = [];
  if (!diffText || !diffText.trim()) return files;

  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  let curFile = null;
  let curHunk = null;
  let oldLn = 0;
  let newLn = 0;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const oldPath = m ? m[1] : "unknown";
      const newPath = m ? m[2] : oldPath;
      curFile = {
        oldPath,
        path: newPath,
        change: "M",
        role: classifyRole(newPath),
        additions: 0,
        deletions: 0,
        hunks: []
      };
      files.push(curFile);
      curHunk = null;
      continue;
    }

    if (!curFile) continue;

    if (line.startsWith("new file mode")) {
      curFile.change = "A";
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      curFile.change = "D";
      continue;
    }
    if (line.startsWith("rename from ")) {
      curFile.change = "R";
      continue;
    }
    if (
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("similarity index") ||
      line.startsWith("rename to ") ||
      line.startsWith("Binary files ")
    ) {
      continue;
    }

    const hm = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hm) {
      oldLn = parseInt(hm[1], 10);
      newLn = parseInt(hm[2], 10);
      curHunk = {
        header: line,
        contextSymbol: (hm[3] || "").trim(),
        lines: []
      };
      curFile.hunks.push(curHunk);
      continue;
    }

    if (!curHunk) continue;

    if (line.startsWith("+")) {
      curFile.additions += 1;
      curHunk.lines.push({ type: "add", oldLn: null, newLn: newLn++, content: line.slice(1) });
    } else if (line.startsWith("-")) {
      curFile.deletions += 1;
      curHunk.lines.push({ type: "del", oldLn: oldLn++, newLn: null, content: line.slice(1) });
    } else if (!line.startsWith("\\ No newline")) {
      curHunk.lines.push({
        type: "ctx",
        oldLn: oldLn++,
        newLn: newLn++,
        content: line.startsWith(" ") ? line.slice(1) : line
      });
    }
  }

  return files;
}

export function buildSplitHunkRows(hunkLines) {
  const rows = [];
  let i = 0;
  while (i < hunkLines.length) {
    if (hunkLines[i].type === "ctx") {
      rows.push({ left: hunkLines[i], right: hunkLines[i] });
      i += 1;
    } else {
      const dels = [];
      const adds = [];
      while (i < hunkLines.length && hunkLines[i].type === "del") dels.push(hunkLines[i++]);
      while (i < hunkLines.length && hunkLines[i].type === "add") adds.push(hunkLines[i++]);
      const len = Math.max(dels.length, adds.length);
      for (let k = 0; k < len; k++) {
        rows.push({ left: dels[k] || null, right: adds[k] || null });
      }
    }
  }
  return rows;
}

function extractDiffSignals(parsedFile) {
  const addedSymbols = [];
  const removedSymbols = [];
  const touchedSymbols = [];
  const addedImports = [];
  const removedImports = [];
  const annotations = [];
  const riskReasons = [];

  const symRe = /(?:def|class|function|func|fn)\s+([A-Za-z_][A-Za-z0-9_]*)|(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?\(/;
  const impRe = /(?:from\s+['"]?([A-Za-z0-9_./@-]+)['"]?\s+import|import\s+(?:.*?\s+from\s+)?['"]([A-Za-z0-9_./@-]+)['"]|import\s+([A-Za-z0-9_.]+)|require\(\s*['"]([^'"]+)['"]\s*\))/;

  const highRiskPathRe = /(?:auth|security|crypto|jwt|hmac|oauth|token|secret|vault|payment|billing|wallet|ledger|permission|rbac|acl|webhook|sql|db)/i;
  if (highRiskPathRe.test(parsedFile.path)) {
    riskReasons.push("Touches security, auth, or financial module");
  }

  for (const hunk of parsedFile.hunks) {
    if (hunk.contextSymbol) {
      const cm = hunk.contextSymbol.match(symRe);
      if (cm && (cm[1] || cm[2])) touchedSymbols.push(cm[1] || cm[2]);
    }

    for (const ln of hunk.lines) {
      const text = ln.content.trim();
      if (!text || text.startsWith("//") || text.startsWith("#")) continue;

      const sm = text.match(symRe);
      const sym = sm ? sm[1] || sm[2] : null;
      const im = text.match(impRe);
      const imp = im ? im[1] || im[2] || im[3] || im[4] : null;

      if (ln.type === "add") {
        if (sym) {
          addedSymbols.push(sym);
          if (annotations.length < 3) {
            annotations.push({
              side: "new",
              line: ln.newLn,
              kind: "key",
              text: `Defines or updates \`${sym}\` entry point.`
            });
          }
        }
        if (imp) addedImports.push(imp);

        // Subtle & concern heuristics grounded in visible diff lines
        if (/except\s+[A-Za-z0-9_,\s]+:\s*$/.test(text) || /catch\s*\([^)]*\)\s*\{\s*\}/.test(text)) {
          annotations.push({
            side: "new",
            line: ln.newLn,
            kind: "subtle",
            text: "Exception handler introduced — verify whether errors fail closed or continue execution."
          });
        }
        if (/(?:shell\s*=\s*True|eval\(|exec\(|dangerouslySetInnerHTML|\.call\{value:|unchecked\s*\{)/i.test(text)) {
          riskReasons.push("Introduces privileged execution or unchecked block");
          annotations.push({
            side: "new",
            line: ln.newLn,
            kind: "concern",
            text: "High-risk execution primitive added (`shell=True` / `eval` / external value call / `unchecked`). Verify input bounds."
          });
        }
        if (/(?:SECRET|TOKEN|PASSWORD|API_KEY)\s*(?::\s*str\s*)?=\s*['"]['"]/.test(text)) {
          riskReasons.push("Empty default credential or signing secret");
          annotations.push({
            side: "new",
            line: ln.newLn,
            kind: "concern",
            text: "Empty string default on secret/token configuration can allow unauthenticated or empty-key fallback if env var is unset."
          });
        }
      } else if (ln.type === "del") {
        if (sym) removedSymbols.push(sym);
        if (imp) removedImports.push(imp);

        // Detect removed validation / access control (`differential-review/patterns.md`)
        if (/(?:\brequire\s*\(|\bassert\b|onlyOwner|onlyAdmin|@login_required|verify_[a-z0-9_]+|check_[a-z0-9_]+|raise\s+(?:HTTPException|PermissionError|ValueError)|status_code\s*=\s*40[13])/.test(text)) {
          riskReasons.push("Removes prior validation, assertion, or auth check");
          annotations.push({
            side: "old",
            line: ln.oldLn,
            kind: "concern",
            text: "Removed guard or authorization check — confirm an equivalent check is enforced upstream or in replacement code."
          });
        }
      }
    }
  }

  const allSyms = [...new Set([...addedSymbols, ...touchedSymbols, ...removedSymbols])];
  let risk = "LOW";
  if (parsedFile.role === "test" || parsedFile.role === "docs" || parsedFile.role === "noise") {
    risk = "LOW";
  } else if (riskReasons.length > 0) {
    risk = "HIGH";
  } else if (parsedFile.role === "foundation" || parsedFile.role === "core") {
    risk = "MEDIUM";
  }

  return {
    addedSymbols: [...new Set(addedSymbols)],
    removedSymbols: [...new Set(removedSymbols)],
    symbols: allSyms.slice(0, 12),
    addedImports: [...new Set(addedImports)],
    removedImports: [...new Set(removedImports)],
    annotations: annotations.slice(0, 4),
    risk,
    riskReasons: [...new Set(riskReasons)]
  };
}

export function detectMotif(parsedFiles, headSubject = "") {
  const subj = (headSubject || "").toLowerCase();
  if (/\brevert\b|\bbackout\b/.test(subj)) return "revert";
  if (/\bfix\b|\bbug\b|\bhotfix\b|\bpatch\b/.test(subj)) return "bugfix";
  if (/\brefactor\b|\bextract\b|\bcleanup\b/.test(subj)) return "refactor";
  if (/\bmigrat/.test(subj)) return "migration";

  const nonTest = parsedFiles.filter((f) => f.role !== "test" && f.role !== "docs" && f.role !== "noise");
  if (nonTest.length === 0 && parsedFiles.some((f) => f.role === "docs")) return "docs-only";
  if (nonTest.some((f) => f.change === "A")) return "feature";
  if (nonTest.length > 6 && nonTest.every((f) => f.additions + f.deletions < 12)) return "mechanical";
  return "feature";
}

export function sortComponentsByMotif(items, motif) {
  return [...items].sort((a, b) => {
    if (motif === "bugfix") {
      const bugWeight = (r) => (r === "core" ? 1 : r === "foundation" ? 2 : r === "wiring" ? 3 : TIER_WEIGHT[r] || 8);
      return bugWeight(a.role) - bugWeight(b.role);
    }
    return (TIER_WEIGHT[a.role] || 8) - (TIER_WEIGHT[b.role] || 8);
  });
}

function sanitizeNodeId(raw) {
  return "n_" + String(raw).replace(/[^A-Za-z0-9]/g, "_").replace(/^_+/, "").slice(0, 36);
}

function shortComponentName(path) {
  const parts = path.split("/");
  return parts.length > 2 ? parts.slice(-2).join("/") : path;
}

function resolveImportToComponent(imp, allPaths) {
  const clean = imp.replace(/^\.+/, "").replace(/\./g, "/").replace(/^\//, "");
  if (!clean) return null;
  const hit = allPaths.find((p) => {
    const noExt = p.replace(/\.[a-z0-9]+$/i, "");
    return noExt.endsWith(clean) || clean.endsWith(noExt.split("/").pop());
  });
  return hit || clean.split("/").slice(-2).join("/");
}

/**
 * Generates traceable `before`, `after`, and `diff` C4 Component Mermaid diagrams
 * following `skills/c4-diff/SKILL.md` color & `[+]/[-]/[~]` accessibility rules.
 */
export function buildC4Diagrams({ repoName, baseShort, headShort, headSubject, components, enrichment = {} }) {
  const allPaths = components.map((c) => c.path);
  const beforeNodes = new Map();
  const afterNodes = new Map();
  const beforeEdges = new Map();
  const afterEdges = new Map();
  const evidence = [];

  for (const comp of components) {
    const id = sanitizeNodeId(comp.path);
    const label = shortComponentName(comp.path);
    const ext = (comp.path.split(".").pop() || "module").toUpperCase();
    const enrich = enrichment[comp.path] || {};

    const bImports = enrich.beforeImports?.length
      ? enrich.beforeImports
      : comp.signals.removedImports;
    const aImports = enrich.afterImports?.length
      ? enrich.afterImports
      : comp.signals.addedImports;

    const descSym = comp.signals.symbols.slice(0, 2).join(", ") || comp.role;

    if (comp.change !== "A") {
      beforeNodes.set(id, { id, name: label, tech: ext, desc: descSym, path: comp.path });
    }
    if (comp.change !== "D") {
      afterNodes.set(id, { id, name: label, tech: ext, desc: descSym, path: comp.path });
    }

    if (comp.change === "A") {
      evidence.push({
        state: "added",
        prefix: "[+]",
        component: comp.path,
        detail: `New ${comp.role} component${comp.signals.symbols.length ? ` defining \`${comp.signals.symbols.slice(0, 3).join("`, `")}\`` : ""}.`
      });
    } else if (comp.change === "D") {
      evidence.push({
        state: "removed",
        prefix: "[-]",
        component: comp.path,
        detail: `Removed component${comp.signals.removedSymbols.length ? ` (\`${comp.signals.removedSymbols.slice(0, 3).join("`, `")}\`)` : ""}.`
      });
    } else {
      const depDelta =
        comp.signals.addedImports.length || comp.signals.removedImports.length
          ? `dependencies updated (+${comp.signals.addedImports.length}/-${comp.signals.removedImports.length} imports)`
          : `modified behavior (+${comp.additions}/-${comp.deletions} lines)`;
      evidence.push({
        state: "changed",
        prefix: "[~]",
        component: comp.path,
        detail: `Updated ${comp.role} component — ${depDelta}${comp.signals.symbols.length ? ` in \`${comp.signals.symbols.slice(0, 3).join("`, `")}\`` : ""}.`
      });
    }

    // Build 1-hop dependency edges
    if (comp.change !== "A") {
      for (const imp of bImports.slice(0, 4)) {
        const targetLabel = resolveImportToComponent(imp, allPaths);
        if (!targetLabel || targetLabel === label) continue;
        const tid = sanitizeNodeId(targetLabel);
        if (!beforeNodes.has(tid)) {
          beforeNodes.set(tid, { id: tid, name: targetLabel, tech: "Dependency", desc: "Neighbor", external: true });
        }
        beforeEdges.set(`${id}->${tid}`, { from: id, to: tid, label: "imports" });
      }
    }

    if (comp.change !== "D") {
      for (const imp of aImports.slice(0, 4)) {
        const targetLabel = resolveImportToComponent(imp, allPaths);
        if (!targetLabel || targetLabel === label) continue;
        const tid = sanitizeNodeId(targetLabel);
        if (!afterNodes.has(tid)) {
          afterNodes.set(tid, { id: tid, name: targetLabel, tech: "Dependency", desc: "Neighbor", external: true });
        }
        afterEdges.set(`${id}->${tid}`, { from: id, to: tid, label: "imports" });
      }
    }
  }

  const renderSnapshot = (titleText, nodesMap, edgesMap) => {
    if (nodesMap.size === 0) {
      return `C4Component\n  title ${titleText}\n  Component(none, "No structural components", "N/A", "Docs or tests only")`;
    }
    const lines = [
      `C4Component`,
      `  title ${titleText.replace(/["\n]/g, " ")}`,
      `  Container_Boundary(repo, "${(repoName || "Repository").replace(/"/g, "")}") {`
    ];
    for (const n of nodesMap.values()) {
      lines.push(`    Component(${n.id}, "${n.name}", "${n.tech}", "${n.desc}")`);
    }
    lines.push(`  }`);
    for (const e of edgesMap.values()) {
      lines.push(`  Rel(${e.from}, ${e.to}, "${e.label}")`);
    }
    return lines.join("\n");
  };

  // Union graph for diff
  const allNodeIds = new Set([...beforeNodes.keys(), ...afterNodes.keys()]);
  const allEdgeKeys = new Set([...beforeEdges.keys(), ...afterEdges.keys()]);

  const diffLines = [
    `C4Component`,
    `  title Component Diff — ${(headSubject || headShort || "HEAD").replace(/["\n]/g, " ").slice(0, 56)} (${baseShort}..${headShort})`,
    `  Container_Boundary(repo, "${(repoName || "Repository").replace(/"/g, "")}") {`
  ];
  const styleLines = [];

  if (allNodeIds.size === 0) {
    diffLines.push(`    Component(no_arch, "No architectural component changes", "Info", "Diff touches tests, docs, or config only")`);
    diffLines.push(`  }`);
  } else {
    for (const id of allNodeIds) {
      const b = beforeNodes.get(id);
      const a = afterNodes.get(id);
      const node = a || b;
      const changedComp = components.find((c) => sanitizeNodeId(c.path) === id);

      let prefix = "";
      if (b && !a) {
        prefix = "[-] ";
        styleLines.push(`  UpdateElementStyle(${id}, $bgColor="#ffeef0", $borderColor="#cb2431", $fontColor="#cb2431")`);
      } else if (!b && a && changedComp?.change === "A") {
        prefix = "[+] ";
        styleLines.push(`  UpdateElementStyle(${id}, $bgColor="#e6ffed", $borderColor="#22863a", $fontColor="#22863a")`);
      } else if (changedComp) {
        prefix = "[~] ";
        styleLines.push(`  UpdateElementStyle(${id}, $bgColor="#fff5b1", $borderColor="#b08800", $fontColor="#735c0f")`);
      }
      diffLines.push(`    Component(${id}, "${prefix}${node.name}", "${node.tech}", "${node.desc}")`);
    }
    diffLines.push(`  }`);

    for (const ek of allEdgeKeys) {
      const bE = beforeEdges.get(ek);
      const aE = afterEdges.get(ek);
      const edge = aE || bE;
      diffLines.push(`  Rel(${edge.from}, ${edge.to}, "${edge.label}")`);
      if (aE && !bE) {
        styleLines.push(`  UpdateRelStyle(${edge.from}, ${edge.to}, $lineColor="#22863a", $textColor="#22863a")`);
      } else if (bE && !aE) {
        styleLines.push(`  UpdateRelStyle(${edge.from}, ${edge.to}, $lineColor="#cb2431", $textColor="#cb2431")`);
      }
    }
    diffLines.push(...styleLines);
  }

  const structuralEdgeChanges = [...allEdgeKeys].filter((k) => !(beforeEdges.has(k) && afterEdges.has(k))).length;
  const addedCount = components.filter((c) => c.change === "A").length;
  const removedCount = components.filter((c) => c.change === "D").length;
  const modCount = components.filter((c) => c.change !== "A" && c.change !== "D").length;

  const isStructural = addedCount > 0 || removedCount > 0 || structuralEdgeChanges > 0;
  const defaultSummary = isStructural
    ? `Structural change across ${components.length} component(s): ${addedCount} added, ${modCount} modified, ${removedCount} removed, with ${structuralEdgeChanges} dependency relationship delta(s).`
    : `Behavioral change within ${components.length} existing component(s) (${modCount} modified; no component additions, removals, or new cross-module dependency edges detected).`;

  return {
    before: renderSnapshot(`Before (${baseShort})`, beforeNodes, beforeEdges),
    after: renderSnapshot(`After (${headShort})`, afterNodes, afterEdges),
    diff: diffLines.join("\n"),
    evidence,
    isStructural,
    defaultSummary
  };
}

/**
 * Maps modified components/symbols against test files in the diff (`Stage 3 — Test Reality`).
 */
export function analyzeTestCoverage(components, parsedFiles) {
  const testFiles = parsedFiles.filter((f) => f.role === "test");
  const testCorpus = testFiles.map((tf) => ({
    path: tf.path,
    text: tf.hunks.flatMap((h) => h.lines.map((l) => l.content)).join("\n"),
    modifiedExistingAssertions:
      tf.change === "M" &&
      tf.hunks.some((h) => h.lines.some((l) => l.type === "del" && /\b(?:assert|expect|should|raises)\b/i.test(l.content)))
  }));

  const testsRewritten = testCorpus.filter((t) => t.modifiedExistingAssertions).map((t) => t.path);

  const matrix = components.map((comp) => {
    const baseStem = comp.path.split("/").pop().replace(/\.[a-z0-9]+$/i, "");
    const candidateTerms = [baseStem, ...(comp.signals?.symbols || [])].filter((s) => s && s.length > 2);

    const matchedTests = testCorpus
      .filter((tc) => candidateTerms.some((term) => tc.text.includes(term) || tc.path.includes(baseStem)))
      .map((tc) => tc.path);

    let status = matchedTests.length > 0 ? "covered" : "uncovered";
    if (status === "uncovered" && comp.risk === "HIGH") {
      status = "uncovered-high";
    }

    return {
      path: comp.path,
      symbols: comp.signals?.symbols?.slice(0, 4) || [],
      risk: comp.risk,
      status,
      matchedTests
    };
  });

  return {
    matrix,
    testFilesCount: testFiles.length,
    testsRewritten
  };
}

/**
 * Builds a complete, normalized Studio Session from raw diff + optional server ledger/enrichment.
 */
export function buildReviewSession({
  id,
  sourceType = "diff",
  title,
  repo = "local/repository",
  repoName,
  base = "base",
  head = "HEAD",
  baseMeta = null,
  headMeta = null,
  rawDiff = "",
  existingComponents = null,
  existingContextFiles = null,
  stage3 = null,
  suggestedTestCmd = "",
  diffComponentMd = "",
  postChangeReviewMd = "",
  enrichment = {}
}) {
  const parsedFiles = parseUnifiedDiff(rawDiff);
  const motif = detectMotif(parsedFiles, headMeta?.subject || title || "");

  // Build components & context files, merging existing status/notes from state.json if provided
  const rawComponents = [];
  const rawContext = [];

  for (const pf of parsedFiles) {
    const signals = extractDiffSignals(pf);
    const enrich = enrichment[pf.path] || {};
    const maxCallers = enrich.maxCallers || 0;
    const risk = maxCallers >= 20 && signals.risk === "MEDIUM" ? "HIGH" : signals.risk;

    const existing =
      existingComponents?.find((c) => c.path === pf.path) ||
      existingContextFiles?.find((c) => c.path === pf.path);

    const entry = {
      path: pf.path,
      change: existing?.change || pf.change,
      role: pf.role,
      additions: pf.additions,
      deletions: pf.deletions,
      status: existing?.status || "pending",
      note: existing?.note || "",
      risk,
      riskReasons: signals.riskReasons,
      maxCallers,
      callerCounts: enrich.callerCounts || {},
      history: enrich.history || [],
      signals,
      narrative: buildComponentNarrative(pf, signals, maxCallers)
    };

    const isContextByLedger = existingContextFiles?.some((c) => c.path === pf.path);
    const isComponentByLedger = existingComponents?.some((c) => c.path === pf.path);

    if (isComponentByLedger) {
      rawComponents.push(entry);
    } else if (isContextByLedger || pf.role === "test" || pf.role === "docs" || pf.role === "noise") {
      rawContext.push(entry);
    } else {
      rawComponents.push(entry);
    }
  }

  // Respect saved ledger ordering if present, otherwise sort by motif reading order
  const orderedComponents = existingComponents?.length
    ? existingComponents
        .map((ec) => rawComponents.find((rc) => rc.path === ec.path) || {
          path: ec.path,
          change: ec.change || "M",
          role: classifyRole(ec.path),
          additions: 0,
          deletions: 0,
          status: ec.status || "pending",
          note: ec.note || "",
          risk: "LOW",
          riskReasons: [],
          maxCallers: 0,
          callerCounts: {},
          history: [],
          signals: { symbols: [], addedSymbols: [], removedSymbols: [], addedImports: [], removedImports: [], annotations: [] },
          narrative: `Tracked component (${ec.change || "M"}).`
        })
    : sortComponentsByMotif(rawComponents, motif);

  const rName = repoName || repo.split("/").filter(Boolean).pop() || "repo";
  const baseShort = (baseMeta?.short || base || "base").slice(0, 8);
  const headShort = (headMeta?.short || head || "HEAD").slice(0, 8);

  const c4 = buildC4Diagrams({
    repoName: rName,
    baseShort,
    headShort,
    headSubject: headMeta?.subject || title || "",
    components: orderedComponents,
    enrichment
  });

  // Extract user's saved summary from diff.component.md if already written
  let summaryText = c4.defaultSummary;
  let stage1Confirmed = false;
  if (diffComponentMd && diffComponentMd.includes("## Summary")) {
    const extracted = diffComponentMd.split("## Summary")[1].trim();
    if (extracted.length >= 20) {
      summaryText = extracted;
      stage1Confirmed = true;
    }
  }

  const testAnalysis = analyzeTestCoverage(orderedComponents, parsedFiles);

  return {
    id: id || `pcr-${Date.now()}`,
    sourceType,
    title: title || headMeta?.subject || `${rName} (${baseShort}..${headShort})`,
    repo,
    repoName: rName,
    base,
    head,
    baseShort,
    headShort,
    baseMeta: baseMeta || { sha: base, short: baseShort, subject: "", author: "", date: "" },
    headMeta: headMeta || { sha: head, short: headShort, subject: "", author: "", date: "" },
    generated: new Date().toISOString().slice(0, 19),
    motif,
    summary: summaryText,
    stage1Confirmed,
    c4,
    components: orderedComponents,
    contextFiles: rawContext,
    parsedFiles,
    rawDiff,
    testAnalysis,
    stage3: stage3 || {
      cmd: suggestedTestCmd || "",
      verdict: "",
      cov: "",
      verified: false,
      output: ""
    },
    openQuestions: "",
    postChangeReviewMd
  };
}

function buildComponentNarrative(pf, signals, maxCallers) {
  const verb = pf.change === "A" ? "Introduces" : pf.change === "D" ? "Removes" : pf.change === "R" ? "Renames and updates" : "Modifies";
  const symPart = signals.symbols.length
    ? ` touching \`${signals.symbols.slice(0, 4).join("`, `")}\``
    : "";
  const impPart =
    signals.addedImports.length || signals.removedImports.length
      ? ` Imports changed (+${signals.addedImports.length} / -${signals.removedImports.length}).`
      : "";
  const callerPart = maxCallers > 0 ? ` Referenced across ${maxCallers} caller file(s) in repository.` : "";
  return `${verb} ${pf.role} module \`${pf.path}\` (+${pf.additions} / -${pf.deletions} lines)${symPart}.${impPart}${callerPart}`;
}

export function formatDiffComponentArtifact(session) {
  const evBullets = session.c4.evidence
    .map((e) => `- \`${e.prefix}\` \`${e.component}\` — ${e.detail}`)
    .join("\n");

  return `# Component Diagram (diff) — ${session.repoName}

**Base:** \`${session.baseShort}\` ${session.baseMeta?.subject ? `— ${session.baseMeta.subject}` : ""}
**Head:** \`${session.headShort}\` ${session.headMeta?.subject ? `— ${session.headMeta.subject}` : ""}

\`\`\`mermaid
${session.c4.diff}
\`\`\`

## Evidence
${evBullets || "- No structural component changes."}

## Summary
${(session.summary || "").trim()}
`;
}

export function generateFinalReportMarkdown(session) {
  const doneCount = session.components.filter((c) => c.status === "done").length;
  const skipCount = session.components.filter((c) => c.status === "skipped").length;
  const highRiskComps = session.components.filter((c) => c.risk === "HIGH");
  const concerns = session.components.flatMap((c) =>
    (c.signals?.annotations || [])
      .filter((a) => a.kind === "concern")
      .map((a) => ({ path: c.path, line: a.line, text: a.text }))
  );

  const compSections = session.components
    .map((c) => {
      const statusLabel = c.status === "done" ? "Verified" : c.status === "skipped" ? "Skipped" : "Pending";
      const concernLines = (c.signals?.annotations || [])
        .filter((a) => a.kind === "concern")
        .map((a) => `  - Concern (line ${a.line || "?"}): ${a.text}`)
        .join("\n");
      return `### \`${c.path}\` (${c.change} · ${c.role} · ${statusLabel})
- ${c.narrative}
- **Reviewer note:** ${c.note || "_No note recorded._"}${concernLines ? `\n${concernLines}` : ""}`;
    })
    .join("\n\n");

  const riskRows = session.components
    .map(
      (c) =>
        `| \`${c.path}\` | ${c.risk} | ${c.maxCallers || "—"} | ${c.riskReasons?.join("; ") || "Standard module edit"} |`
    )
    .join("\n");

  const covRows = (session.testAnalysis?.matrix || [])
    .map(
      (m) =>
        `| \`${m.path}\` | ${m.risk} | ${m.status} | ${m.matchedTests.length ? m.matchedTests.map((t) => `\`${t}\``).join(", ") : "None in diff"} |`
    )
    .join("\n");

  const s3 = session.stage3 || {};
  const rewrittenNote = session.testAnalysis?.testsRewritten?.length
    ? `\n> **Note:** Existing test assertions were modified in: ${session.testAnalysis.testsRewritten.map((p) => `\`${p}\``).join(", ")}. Verify tests assert intended invariants rather than merely mirroring new behavior.\n`
    : "";

  return `# Post-Change Review — ${session.repoName}

**Repository:** \`${session.repo}\`  
**Range:** \`${session.baseShort}..${session.headShort}\`  
**Generated:** ${session.generated}

## Key Verification Answers

1. **What changed?**  
   ${session.summary}
2. **Was it done correctly?**  
   ${doneCount}/${session.components.length} component(s) verified${skipCount ? ` (${skipCount} skipped)` : ""}; ${highRiskComps.length} high-risk component(s) and ${concerns.length} inline concern(s) flagged.
3. **What do the tests actually cover?**  
   Command: \`${s3.cmd || "not recorded"}\` — Verdict: **${s3.verdict || "unverified"}**${s3.cov ? ` (Modified-file coverage: ${s3.cov})` : ""}.

---

## 1. High-Level Architecture (\`c4-diff\`)

\`\`\`mermaid
${session.c4.diff}
\`\`\`

## 2. Component-by-Component Findings

${compSections || "_No components in ledger._"}

## 3. Risk & Blast Radius (\`differential-review\`)

| Component | Risk | Repo Callers | Trigger / Evidence |
|-----------|------|--------------|--------------------|
${riskRows || "| — | — | — | — |"}

## 4. Test Reality

- **Test command:** \`${s3.cmd || "None"}\`
- **Verdict:** ${s3.verdict || "Not run"} (${s3.verified ? "Re-verified clean run" : "Unverified"})
- **Modified-code coverage:** ${s3.cov || "Not reported"}
${rewrittenNote}
| Modified Component | Risk | Coverage Status | Matched Test Files |
|--------------------|------|-----------------|--------------------|
${covRows || "| — | — | — | — |"}

## 5. Open Questions

${(session.openQuestions || "").trim() || "- None recorded."}
`;
}
