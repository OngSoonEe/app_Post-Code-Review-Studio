import { buildHeuristicWorkspaceFromDiff } from "./diffParser.js";

export async function runGeminiOrchestrator({ apiKey, model = "gemini-2.5-flash", title, repo, base, head, rawDiff }) {
  const fallback = buildHeuristicWorkspaceFromDiff({ title, repo, base, head, rawDiff });
  if (!apiKey) return fallback;

  const prompt = `You are the Post-Code Review (PCR) Orchestrator chaining three skills: c4-diff, diff-walkthrough, and differential-review.
Analyze the following git diff and return ONLY valid JSON matching this structure:
{
  "summary": "2-sentence executive summary",
  "c4": {
    "before": "valid Mermaid flowchart TB for before architecture",
    "after": "valid Mermaid flowchart TB for after architecture",
    "diff": "valid Mermaid flowchart TB with classDef added/modified/removed",
    "boundaries": [{"component":"path","change":"Added|Modified|Removed","boundary":"layer","impact":"1 sentence"}]
  },
  "componentEnrichment": [
    {
      "path": "exact file path from diff",
      "narrative": "concise explanation",
      "annotations": [{"line": 10, "side": "new", "kind": "key|subtle|concern", "text": "insight"}]
    }
  ],
  "security": {
    "riskLevel": "LOW|MEDIUM|HIGH|CRITICAL",
    "blastRadiusSummary": "summary of caller impact",
    "findings": [
      {"id":"DR-001","severity":"HIGH|MEDIUM|LOW","cwe":"CWE-XXX","file":"path:line","title":"short title","evidence":"diff evidence","poc":"attack scenario","remediation":"fix"}
    ]
  }
}

Git Diff:
${rawDiff.slice(0, 28000)}`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
    })
  });

  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Gemini API HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
  }

  const data = await res.json();
  const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const ai = JSON.parse(rawJson);

  fallback.summary = ai.summary || fallback.summary;
  if (ai.c4) {
    fallback.c4 = { ...fallback.c4, ...ai.c4 };
  }
  if (Array.isArray(ai.componentEnrichment)) {
    for (const item of ai.componentEnrichment) {
      const target = fallback.components.find((c) => c.path === item.path);
      if (target) {
        target.narrative = item.narrative || target.narrative;
        target.annotations = Array.isArray(item.annotations) ? item.annotations : [];
      }
    }
  }
  if (ai.security) {
    fallback.security = {
      ...fallback.security,
      ...ai.security,
      blastDiagram: fallback.c4.diff
    };
  }
  fallback.artifacts.diffComponentMd = `# C4 Component Diff — ${fallback.title}\n\n## Summary\n${fallback.summary}\n\n\`\`\`mermaid\n${fallback.c4.diff}\n\`\`\`\n`;

  return fallback;
}
