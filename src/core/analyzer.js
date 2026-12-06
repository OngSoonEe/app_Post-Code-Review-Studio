/**
 * Code Review & Learning Analyzer (v3)
 * Builds rich multi-point explanations, language/construct notes for unfamiliar codebases,
 * C4 architectural component diffs, and passive test/CI evidence summaries.
 */

const NOISE_RE = /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|poetry\.lock|go\.sum|\.snap$|\.min\.(?:js|css)$|_generated\.|\.pb\.go$|\/vendor\/|\/dist\/)/i;
const TEST_RE = /(?:^tests?\/|\/__tests__\/|(?:^|\/)test_[^/]+\.py$|\.(?:test|spec)\.[a-z0-9]+$|_test\.(?:go|py|rs)$)/i;
const DOCS_RE = /(?:^docs?\/|\.md$|^readme|^changelog|^license)/i;
const FOUNDATION_RE = /(?:schema|types|models|interfaces|proto|migrations?|contracts|domain\/)/i;
const UI_RE = /(?:\.(?:tsx|jsx|vue|svelte|css|scss|html)$|\/(?:views|components|pages|templates|ui)\/)/i;
const WIRING_RE = /(?:config|settings|routes?|router|middleware|main\.|index\.|server\.|app\.|cmd\/|\.(?:ya?ml|toml|json|dockerfile)$|dockerfile)/i;

const ROLE_ORDER = { foundation: 1, core: 2, wiring: 3, ui: 4, test: 5, docs: 6, noise: 7 };

const EXT_LANG = {
  py: "Python",
  ts: "TypeScript",
  tsx: "TypeScript / React JSX",
  js: "JavaScript (ES Modules)",
  jsx: "JavaScript / React JSX",
  go: "Go",
  rs: "Rust",
  sol: "Solidity",
  java: "Java",
  rb: "Ruby",
  cpp: "C++",
  c: "C",
  cs: "C#",
  sh: "POSIX / Bash Shell",
  yml: "YAML Configuration",
  yaml: "YAML Configuration",
  json: "JSON",
  sql: "SQL"
};

export function detectLanguage(path) {
  const ext = (path.split(".").pop() || "").toLowerCase();
  return EXT_LANG[ext] || ext.toUpperCase() || "Source";
}

export function classifyRole(path) {
  if (NOISE_RE.test(path)) return "noise";
  if (TEST_RE.test(path)) return "test";
  if (DOCS_RE.test(path)) return "docs";
  if (UI_RE.test(path)) return "ui";
  if (FOUNDATION_RE.test(path)) return "foundation";
  if (WIRING_RE.test(path)) return "wiring";
  return "core";
}

export function parseUnifiedDiff(diffText) {
  const files = [];
  if (!diffText || !diffText.trim()) return files;

  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  let cur = null;
  let hunk = null;
  let oldLn = 0;
  let newLn = 0;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const oldPath = m ? m[1] : "unknown";
      const newPath = m ? m[2] : oldPath;
      cur = {
        oldPath,
        path: newPath,
        language: detectLanguage(newPath),
        change: "M",
        role: classifyRole(newPath),
        additions: 0,
        deletions: 0,
        hunks: []
      };
      files.push(cur);
      hunk = null;
      continue;
    }

    if (!cur) continue;
    if (line.startsWith("new file mode")) { cur.change = "A"; continue; }
    if (line.startsWith("deleted file mode")) { cur.change = "D"; continue; }
    if (line.startsWith("rename from ")) { cur.change = "R"; continue; }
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
      hunk = {
        header: line,
        scopeHint: (hm[3] || "").trim(),
        lines: []
      };
      cur.hunks.push(hunk);
      continue;
    }

    if (!hunk) continue;
    if (line.startsWith("+")) {
      cur.additions += 1;
      hunk.lines.push({ type: "add", oldLn: null, newLn: newLn++, content: line.slice(1) });
    } else if (line.startsWith("-")) {
      cur.deletions += 1;
      hunk.lines.push({ type: "del", oldLn: oldLn++, newLn: null, content: line.slice(1) });
    } else if (!line.startsWith("\\ No newline")) {
      hunk.lines.push({
        type: "ctx",
        oldLn: oldLn++,
        newLn: newLn++,
        content: line.startsWith(" ") ? line.slice(1) : line
      });
    }
  }
  return files;
}

export function buildSplitRows(hunkLines) {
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
      const n = Math.max(dels.length, adds.length);
      for (let k = 0; k < n; k++) rows.push({ left: dels[k] || null, right: adds[k] || null });
    }
  }
  return rows;
}

/**
 * Generates language-idiom & construct explanations so reviewers unfamiliar with the language/framework
 * immediately understand key constructs in the diff without even typing a question.
 */
const LANGUAGE_NOTES_LIBRARY = [
  { re: /hmac\.compare_digest|crypto\.timingSafeEqual/, label: "Constant-Time Digest Check", explain: "Compares two cryptographic digests in constant time so attackers cannot guess valid signatures byte-by-byte using response-time measurements." },
  { re: /\basync\s+def\b|\bawait\s+/, label: "Async / Coroutine Execution", explain: "`async` / `await` suspends I/O operations without blocking the worker thread, allowing concurrent requests while waiting on network or database calls." },
  { re: /\bnx\s*=\s*True|\bSET\s+\S+\s+\S+\s+NX\b/i, label: "Atomic Set-If-Not-Exists (NX)", explain: "Redis `NX` writes the key only if it does not already exist, acting as an atomic lock or replay-prevention nonce." },
  { re: /FOR\s+UPDATE\s+SKIP\s+LOCKED/i, label: "Row-Level `SKIP LOCKED`", explain: "Locks selected database rows for this transaction while skipping rows already locked by sibling workers — avoiding queue contention." },
  { re: /(?:\?\.)|(?:\?\?)/, label: "Optional Chaining / Nullish Coalescing", explain: "`?.` safely short-circuits to `undefined` when a reference is null/undefined; `??` provides a fallback only on `null` or `undefined`." },
  { re: /\bimpl\b|\bResult<|\bOption<|\?;/, label: "Rust `Result` / `Option` Propagation", explain: "Rust encodes recoverable errors and nullable values in `Result<T, E>` and `Option<T>`; the `?` operator returns early on `Err`/`None`." },
  { re: /\bdefer\b|\bgo\s+[A-Za-z_]/, label: "Go Goroutines / `defer`", explain: "`defer` schedules cleanup when the surrounding function returns; `go fn()` spawns a lightweight concurrent goroutine." },
  { re: /onlyOwner|msg\.sender|nonReentrant/, label: "Solidity Access / Reentrancy Modifier", explain: "`msg.sender` identifies the immediate caller address; modifiers like `onlyOwner` or `nonReentrant` gate state mutations before function execution." },
  { re: /@router\.(?:get|post|put|delete)|APIRouter/, label: "Declarative HTTP Route Decorator", explain: "Registers an HTTP endpoint handler on the application router, automatically binding request/response serialization." }
];

function analyzeFileDetails(pf) {
  const symRe = /(?:def|class|function|func|fn|interface|type|struct)\s+([A-Za-z_][A-Za-z0-9_]*)|(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?\(/;
  const impRe = /(?:from\s+['"]?([A-Za-z0-9_./@-]+)['"]?\s+import|import\s+(?:.*?\s+from\s+)?['"]([A-Za-z0-9_./@-]+)['"]|import\s+([A-Za-z0-9_.]+)|require\(\s*['"]([^'"]+)['"]\s*\))/;

  const addedSymbols = [];
  const removedSymbols = [];
  const scopeSymbols = [];
  const addedImports = [];
  const removedImports = [];
  const callouts = [];
  const verifyPoints = [];
  const langNotes = [];
  const seenNotes = new Set();

  for (const h of pf.hunks) {
    if (h.scopeHint) {
      const m = h.scopeHint.match(symRe);
      if (m && (m[1] || m[2])) scopeSymbols.push(m[1] || m[2]);
    }
    for (const ln of h.lines) {
      const raw = ln.content;
      const trimmed = raw.trim();
      if (!trimmed) continue;

      if (ln.type !== "ctx") {
        for (const item of LANGUAGE_NOTES_LIBRARY) {
          if (!seenNotes.has(item.label) && item.re.test(raw)) {
            seenNotes.add(item.label);
            langNotes.push(item);
          }
        }
      }

      const sm = trimmed.match(symRe);
      const sym = sm ? sm[1] || sm[2] : null;
      const im = trimmed.match(impRe);
      const imp = im ? im[1] || im[2] || im[3] || im[4] : null;

      if (ln.type === "add") {
        if (sym) {
          addedSymbols.push(sym);
          if (callouts.length < 3) {
            callouts.push({
              side: "new",
              line: ln.newLn,
              kind: "key",
              text: `Defines or updates \`${sym}\`.`
            });
          }
        }
        if (imp) addedImports.push(imp);

        if (/(?:SECRET|TOKEN|PASSWORD|API_KEY)\s*(?::\s*str\s*)?=\s*['"]['"]/.test(trimmed)) {
          const msg = "Empty default string on secret/credential setting — verify production config rejects blank secrets.";
          verifyPoints.push(msg);
          callouts.push({ side: "new", line: ln.newLn, kind: "concern", text: msg });
        }
        if (/except\s+[A-Za-z0-9_,\s]+:\s*$|catch\s*\([^)]*\)\s*\{/.test(trimmed)) {
          verifyPoints.push(`Check error handling around line ${ln.newLn}: confirm whether caught exceptions should fail closed or continue.`);
          callouts.push({
            side: "new",
            line: ln.newLn,
            kind: "subtle",
            text: "Exception catch block introduced — check whether failure modes should abort or degrade gracefully."
          });
        }
        if (/(?:shell\s*=\s*True|eval\(|exec\(|dangerouslySetInnerHTML|\.call\{value:)/i.test(trimmed)) {
          const msg = `Privileged execution primitive on line ${ln.newLn} — verify untrusted inputs cannot reach it.`;
          verifyPoints.push(msg);
          callouts.push({ side: "new", line: ln.newLn, kind: "concern", text: msg });
        }
      } else if (ln.type === "del") {
        if (sym) removedSymbols.push(sym);
        if (imp) removedImports.push(imp);
        if (/(?:\brequire\s*\(|\bassert\b|onlyOwner|verify_[a-z0-9_]+|check_[a-z0-9_]+|raise\s+(?:HTTPException|PermissionError|ValueError))/.test(trimmed)) {
          const msg = `Prior guard or check removed (old line ${ln.oldLn}) — verify replacement logic preserves this invariant.`;
          verifyPoints.push(msg);
          callouts.push({ side: "old", line: ln.oldLn, kind: "concern", text: msg });
        }
      }
    }
  }

  const allSymbols = [...new Set([...addedSymbols, ...scopeSymbols, ...removedSymbols])];

  // Build structured multi-bullet breakdown (replaces the old single-line summary)
  const whatChangedBullets = [];
  if (pf.change === "A") {
    whatChangedBullets.push(`Creates new ${pf.language} ${pf.role} file (+${pf.additions} lines).`);
  } else if (pf.change === "D") {
    whatChangedBullets.push(`Deletes ${pf.path} (-${pf.deletions} lines).`);
  } else {
    whatChangedBullets.push(`Updates ${pf.hunks.length} hunk(s) across \`${pf.path}\` (+${pf.additions} / -${pf.deletions} lines).`);
  }
  if (addedSymbols.length) {
    whatChangedBullets.push(`Introduces/updates declarations: \`${[...new Set(addedSymbols)].slice(0, 5).join("`, `")}\`.`);
  }
  if (removedSymbols.length) {
    whatChangedBullets.push(`Removes/replaces declarations: \`${[...new Set(removedSymbols)].slice(0, 5).join("`, `")}\`.`);
  }
  if (scopeSymbols.length && !addedSymbols.length) {
    whatChangedBullets.push(`Modifies logic inside \`${[...new Set(scopeSymbols)].slice(0, 4).join("`, `")}\`.`);
  }
  if (addedImports.length || removedImports.length) {
    const parts = [];
    if (addedImports.length) parts.push(`adds \`${[...new Set(addedImports)].slice(0, 4).join("`, `")}\``);
    if (removedImports.length) parts.push(`removes \`${[...new Set(removedImports)].slice(0, 4).join("`, `")}\``);
    whatChangedBullets.push(`Dependency wiring: ${parts.join("; ")}.`);
  }

  if (verifyPoints.length === 0 && pf.role !== "docs" && pf.role !== "test") {
    verifyPoints.push("Confirm edge-case inputs and return types align with callers of this module.");
  }

  return {
    symbols: allSymbols.slice(0, 12),
    addedSymbols: [...new Set(addedSymbols)],
    removedSymbols: [...new Set(removedSymbols)],
    addedImports: [...new Set(addedImports)],
    removedImports: [...new Set(removedImports)],
    whatChangedBullets,
    verifyPoints: [...new Set(verifyPoints)].slice(0, 4),
    langNotes: langNotes.slice(0, 3),
    callouts: callouts.slice(0, 5)
  };
}

function nodeId(str) {
  return "c_" + String(str).replace(/[^A-Za-z0-9]/g, "_").slice(0, 36);
}

function shortLabel(path) {
  const segs = path.split("/");
  return segs.length > 2 ? segs.slice(-2).join("/") : path;
}

export function buildC4ComponentDiff(repoName, baseShort, headShort, files) {
  const archFiles = files.filter((f) => f.role !== "test" && f.role !== "docs" && f.role !== "noise");
  const allPaths = archFiles.map((f) => f.path);

  const bNodes = new Map();
  const aNodes = new Map();
  const bEdges = new Map();
  const aEdges = new Map();

  for (const f of archFiles) {
    const id = nodeId(f.path);
    const lbl = shortLabel(f.path);
    const desc = f.details.symbols.slice(0, 2).join(", ") || f.role;
    if (f.change !== "A") bNodes.set(id, { id, name: lbl, tech: f.language, desc });
    if (f.change !== "D") aNodes.set(id, { id, name: lbl, tech: f.language, desc });

    const matchImp = (imp) => {
      const clean = imp.replace(/^\.+/, "").replace(/\./g, "/").replace(/^\//, "");
      if (!clean) return null;
      const hit = allPaths.find((p) => p.replace(/\.[a-z0-9]+$/i, "").endsWith(clean));
      return hit ? shortLabel(hit) : clean.split("/").slice(-2).join("/");
    };

    if (f.change !== "A") {
      for (const imp of f.details.removedImports.slice(0, 3)) {
        const t = matchImp(imp);
        if (!t || t === lbl) continue;
        const tid = nodeId(t);
        if (!bNodes.has(tid)) bNodes.set(tid, { id: tid, name: t, tech: "Module", desc: "Dependency" });
        bEdges.set(`${id}->${tid}`, { from: id, to: tid });
      }
    }
    if (f.change !== "D") {
      for (const imp of f.details.addedImports.slice(0, 3)) {
        const t = matchImp(imp);
        if (!t || t === lbl) continue;
        const tid = nodeId(t);
        if (!aNodes.has(tid)) aNodes.set(tid, { id: tid, name: t, tech: "Module", desc: "Dependency" });
        aEdges.set(`${id}->${tid}`, { from: id, to: tid });
      }
    }
  }

  const buildSnap = (title, nMap, eMap) => {
    if (!nMap.size) {
      return `C4Component\n  title ${title}\n  Component(none, "No architectural components changed", "Info", "Tests/docs/config only")`;
    }
    const out = [`C4Component`, `  title ${title}`, `  Container_Boundary(b, "${repoName.replace(/"/g, "")}") {`];
    for (const n of nMap.values()) out.push(`    Component(${n.id}, "${n.name}", "${n.tech}", "${n.desc}")`);
    out.push(`  }`);
    for (const e of eMap.values()) out.push(`  Rel(${e.from}, ${e.to}, "imports")`);
    return out.join("\n");
  };

  const unionIds = new Set([...bNodes.keys(), ...aNodes.keys()]);
  const unionEdges = new Set([...bEdges.keys(), ...aEdges.keys()]);
  const diffOut = [
    `C4Component`,
    `  title Structural Diff (${baseShort} -> ${headShort})`,
    `  Container_Boundary(b, "${repoName.replace(/"/g, "")}") {`
  ];
  const styles = [];

  if (!unionIds.size) {
    diffOut.push(`    Component(none, "No structural component changes", "Info", "Tests or docs only")`);
    diffOut.push(`  }`);
  } else {
    for (const id of unionIds) {
      const b = bNodes.get(id);
      const a = aNodes.get(id);
      const n = a || b;
      const changedFile = archFiles.find((f) => nodeId(f.path) === id);
      let pfx = "";
      if (b && !a) {
        pfx = "[-] ";
        styles.push(`  UpdateElementStyle(${id}, $bgColor="#ffeef0", $borderColor="#cb2431", $fontColor="#cb2431")`);
      } else if (!b && a && changedFile?.change === "A") {
        pfx = "[+] ";
        styles.push(`  UpdateElementStyle(${id}, $bgColor="#e6ffed", $borderColor="#22863a", $fontColor="#22863a")`);
      } else if (changedFile) {
        pfx = "[~] ";
        styles.push(`  UpdateElementStyle(${id}, $bgColor="#fff5b1", $borderColor="#b08800", $fontColor="#735c0f")`);
      }
      diffOut.push(`    Component(${id}, "${pfx}${n.name}", "${n.tech}", "${n.desc}")`);
    }
    diffOut.push(`  }`);
    for (const ek of unionEdges) {
      const bE = bEdges.get(ek);
      const aE = aEdges.get(ek);
      const e = aE || bE;
      diffOut.push(`  Rel(${e.from}, ${e.to}, "imports")`);
      if (aE && !bE) styles.push(`  UpdateRelStyle(${e.from}, ${e.to}, $lineColor="#22863a", $textColor="#22863a")`);
      else if (bE && !aE) styles.push(`  UpdateRelStyle(${e.from}, ${e.to}, $lineColor="#cb2431", $textColor="#cb2431")`);
    }
    diffOut.push(...styles);
  }

  return {
    before: buildSnap(`Before (${baseShort})`, bNodes, bEdges),
    after: buildSnap(`After (${headShort})`, aNodes, aEdges),
    diff: diffOut.join("\n")
  };
}

/**
 * Passive Test & Coverage Inspector:
 * Extracts what tests exist in the diff, which changed components they reference,
 * and combines them with any passive CI/JUnit/coverage/log evidence discovered.
 */
export function buildPassiveTestSummary(files, serverTestEvidence = null, ciCheckRuns = []) {
  const prodFiles = files.filter((f) => f.role !== "test" && f.role !== "docs" && f.role !== "noise");
  const testFiles = files.filter((f) => f.role === "test");

  const testCasesByFile = testFiles.map((tf) => {
    const fullText = tf.hunks.flatMap((h) => h.lines.map((l) => l.content)).join("\n");
    const cases = [];
    for (const h of tf.hunks) {
      for (const l of h.lines) {
        if (l.type === "del") continue;
        const m =
          l.content.match(/def\s+(test_[A-Za-z0-9_]+)/) ||
          l.content.match(/(?:it|test)\(\s*['"`]([^'"`]+)['"`]/) ||
          l.content.match(/func\s+(Test[A-Za-z0-9_]+)/) ||
          l.content.match(/fn\s+(test_[A-Za-z0-9_]+)/);
        if (m && !cases.includes(m[1])) cases.push(m[1]);
      }
    }
    return {
      path: tf.path,
      change: tf.change,
      additions: tf.additions,
      deletions: tf.deletions,
      cases,
      fullText
    };
  });

  // Coverage lookup from passive coverage.xml / lcov if present
  const fileCovPct = {};
  for (const covReport of serverTestEvidence?.coverage || []) {
    for (const [k, pct] of Object.entries(covReport.perFile || {})) {
      fileCovPct[k] = pct;
    }
  }

  const componentCoverage = prodFiles.map((pf) => {
    const stem = pf.path.split("/").pop().replace(/\.[a-z0-9]+$/i, "");
    const terms = [stem, ...pf.details.symbols].filter((t) => t && t.length > 2);
    const matchingTests = testCasesByFile.filter((tc) =>
      terms.some((term) => tc.fullText.includes(term) || tc.path.includes(stem))
    );

    const exactPct =
      fileCovPct[pf.path] ??
      Object.entries(fileCovPct).find(([k]) => k.endsWith(pf.path) || pf.path.endsWith(k))?.[1] ??
      null;

    return {
      path: pf.path,
      symbols: pf.details.symbols.slice(0, 4),
      matchedTestFiles: matchingTests.map((m) => m.path),
      matchedTestCases: matchingTests.flatMap((m) => m.cases).slice(0, 6),
      lineCoveragePct: exactPct,
      hasDiffTests: matchingTests.length > 0
    };
  });

  return {
    testFilesInDiff: testCasesByFile,
    componentCoverage,
    junitReports: serverTestEvidence?.reports || [],
    coverageReports: serverTestEvidence?.coverage || [],
    agentRecorded: serverTestEvidence?.agentRecorded || null,
    ciWorkflows: serverTestEvidence?.ciWorkflows || [],
    logs: serverTestEvidence?.logs || [],
    ciCheckRuns: ciCheckRuns || []
  };
}

export function createReviewWorkspace({
  sourceType = "local-git",
  repo = "local/repo",
  repoName = "",
  base = "HEAD~1",
  head = "HEAD",
  commits = [],
  rawDiff = "",
  repoOverview = null,
  testEvidence = null,
  ciCheckRuns = [],
  fileContexts = {}
}) {
  const parsed = parseUnifiedDiff(rawDiff);
  const enrichedFiles = parsed
    .map((pf) => ({
      ...pf,
      reviewed: false,
      details: analyzeFileDetails(pf)
    }))
    .sort((a, b) => (ROLE_ORDER[a.role] || 9) - (ROLE_ORDER[b.role] || 9));

  const rName = repoName || repo.split("/").filter(Boolean).pop() || "repository";
  const baseShort = String(base).slice(0, 8);
  const headShort = String(head).slice(0, 8);

  const prodCount = enrichedFiles.filter((f) => f.role !== "test" && f.role !== "docs" && f.role !== "noise").length;
  const totalAdd = enrichedFiles.reduce((s, f) => s + f.additions, 0);
  const totalDel = enrichedFiles.reduce((s, f) => s + f.deletions, 0);

  const c4 = buildC4ComponentDiff(rName, baseShort, headShort, enrichedFiles);
  const testSummary = buildPassiveTestSummary(enrichedFiles, testEvidence, ciCheckRuns);

  // Detect languages from diff if repoOverview wasn't supplied by server
  const diffLangs = [...new Set(enrichedFiles.map((f) => f.language).filter(Boolean))];
  const overview = repoOverview || {
    totalTrackedFiles: enrichedFiles.length,
    languages: diffLangs,
    topDirectories: [...new Set(enrichedFiles.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : ".")))],
    manifests: [],
    readmeExcerpt: "",
    sampleTree: enrichedFiles.map((f) => f.path)
  };

  return {
    id: `ws-${Date.now()}`,
    sourceType,
    repo,
    repoName: rName,
    base,
    head,
    baseShort,
    headShort,
    commits,
    totalAdditions: totalAdd,
    totalDeletions: totalDel,
    prodCount,
    files: enrichedFiles,
    c4,
    repoOverview: overview,
    testSummary,
    fileContexts
  };
}
