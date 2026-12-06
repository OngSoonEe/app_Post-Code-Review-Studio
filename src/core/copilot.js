import { fetchRepoFileOnDemand } from "./sources.js";

/**
 * Review & Learning Co-Pilot Engine.
 * Supports:
 *   1. Full conversational LLM answers (Gemini, OpenAI, Anthropic, or Local Ollama) grounded in:
 *      - Active file diff & full HEAD file source
 *      - Overall repository structure, languages, README, and other changed files
 *      - Any repo file path mentioned in the user's question (auto-fetched on demand!)
 *   2. Instant Offline Knowledge & Code Explainer fallback when no API key or Ollama is configured,
 *      so clicking "Explain this change", "Teach me the syntax", or "What should I verify?" always works immediately.
 */

export async function askReviewCopilot({ question, workspace, activeFile, history = [], settings = {} }) {
  // Check if user mentioned a specific file path in the repo so we can pull its content automatically
  let extraFileSnippet = "";
  const pathMatch = question.match(/([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,6})/);
  if (pathMatch && workspace) {
    const mentioned = pathMatch[1];
    const cached = workspace.fileContexts?.[mentioned];
    if (cached) {
      extraFileSnippet = `\nReferenced file \`${mentioned}\`:\n\`\`\`\n${cached.slice(0, 6000)}\n\`\`\``;
    } else if (workspace.sourceType === "local-git") {
      const fetched = await fetchRepoFileOnDemand(workspace.repo, mentioned, workspace.head);
      if (fetched) {
        workspace.fileContexts[mentioned] = fetched;
        extraFileSnippet = `\nFetched repo file \`${mentioned}\`:\n\`\`\`\n${fetched.slice(0, 6000)}\n\`\`\``;
      }
    }
  }

  const provider = settings.aiProvider || "gemini";
  const hasKey = Boolean(settings.aiApiKey?.trim()) || provider === "ollama";

  if (!hasKey) {
    return buildOfflineGuidedAnswer(question, workspace, activeFile);
  }

  const systemPrompt = buildSystemContext(workspace, activeFile, extraFileSnippet);

  if (provider === "ollama") {
    const baseUrl = (settings.ollamaUrl || "http://127.0.0.1:11434").replace(/\/$/, "");
    const model = settings.aiModel || "qwen2.5-coder:7b";
    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: question }
    ];
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false })
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status} — ensure Ollama is running at ${baseUrl}`);
    const data = await res.json();
    return data.message?.content || "No response from local model.";
  }

  if (provider === "bedrock") {
    return askBedrock({ systemPrompt, history, question, settings });
  }

  if (provider === "openai") {
    const model = settings.aiModel || "gpt-4o-mini";
    const baseUrl = (settings.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: question }
    ];
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.aiApiKey.trim()}`
      },
      body: JSON.stringify({ model, messages, temperature: 0.25 })
    });
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`API HTTP ${res.status}: ${errTxt.slice(0, 160)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "Empty response.";
  }

  // Default: Google Gemini API
  const model = settings.aiModel || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.aiApiKey.trim())}`;

  const contents = [
    ...history.slice(-8).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }]
    })),
    { role: "user", parts: [{ text: question }] }
  ];

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.25 }
    })
  });

  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Gemini HTTP ${res.status}: ${errTxt.slice(0, 160)}`);
  }
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || "Empty response.";
}

// Sends a tiny prompt with the (possibly unsaved) settings so the user can verify them before saving.
export async function testAiConnection(settings) {
  const provider = settings.aiProvider || "gemini";
  if (provider !== "ollama" && !settings.aiApiKey?.trim()) return { ok: false, message: "API key / token is empty." };
  if (!settings.aiModel?.trim()) return { ok: false, message: "Model is empty." };
  if (provider === "bedrock" && !/^https:\/\/bedrock-runtime(-fips)?\.[a-z0-9-]+\.amazonaws\.com(\.cn)?\/?$/.test(settings.bedrockEndpoint || "")) {
    return { ok: false, message: "Endpoint must look like https://bedrock-runtime.<region>.amazonaws.com" };
  }
  if (provider === "openai" && !/^https?:\/\//.test(settings.openaiBaseUrl || "")) return { ok: false, message: "Base URL must start with http(s)://" };

  const started = performance.now();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Timed out after 30s.")), 30000);
  });
  try {
    const reply = await Promise.race([
      askReviewCopilot({ question: "Reply with the single word OK", workspace: null, activeFile: null, history: [], settings }),
      timeout
    ]);
    const ms = Math.round(performance.now() - started);
    return { ok: true, message: `${settings.aiModel.trim()} replied "${String(reply).trim().slice(0, 40)}" (${ms} ms)` };
  } catch (err) {
    return { ok: false, message: String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

// Bedrock Converse API (Bearer API key). Via the local server proxy because bedrock-runtime sends no CORS headers.
async function askBedrock({ systemPrompt, history, question, settings }) {
  const endpoint = (settings.bedrockEndpoint || "https://bedrock-runtime.us-east-1.amazonaws.com").trim().replace(/\/$/, "");
  const model = (settings.aiModel || "").trim();
  if (!model) throw new Error("Set the Bedrock model / inference profile ID in Settings (e.g. us.anthropic.claude-sonnet-5-5).");
  const token = settings.aiApiKey.trim();

  // Converse requires alternating roles starting with `user`.
  const turns = [];
  for (const m of [...history.slice(-8), { role: "user", content: question }]) {
    const role = m.role === "assistant" ? "assistant" : "user";
    if (!turns.length && role !== "user") continue;
    if (turns.length && turns[turns.length - 1].role === role) {
      turns[turns.length - 1].content[0].text += `\n\n${m.content}`;
    } else {
      turns.push({ role, content: [{ text: m.content }] });
    }
  }
  const payload = { system: [{ text: systemPrompt }], messages: turns, inferenceConfig: { maxTokens: 4096 } };

  let res = await fetch("/api/llm/bedrock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint, model, token, payload })
  }).catch(() => null);

  // No local server (static hosting): attempt a direct call; works only if the endpoint allows this origin.
  if (!res || res.status === 404 || res.status === 405 || res.status === 501) {
    res = await fetch(`${endpoint}/model/${encodeURIComponent(model)}/converse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload)
    }).catch(() => {
      throw new Error("Bedrock is not reachable from the browser. Run the app via `python server.py` so requests are proxied.");
    });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Bedrock HTTP ${res.status}: ${String(data.error || data.message || data.Message || "").slice(0, 200)}`);
  const text = (data.output?.message?.content || []).map((b) => b.text || "").join("");
  return text || "Empty response.";
}

function buildSystemContext(workspace, activeFile, extraFileSnippet) {
  if (!workspace) {
    return "You are a clear, grounded senior software engineer helping the user understand code, architecture, and programming languages.";
  }

  const ov = workspace.repoOverview || {};
  const fileListSummary = workspace.files
    .map((f) => `- ${f.change} ${f.path} (${f.role}, +${f.additions}/-${f.deletions})`)
    .join("\n");

  let activeDiffText = "";
  let activeFullSource = "";
  if (activeFile) {
    activeDiffText = activeFile.hunks
      .map(
        (h) =>
          h.header +
          "\n" +
          h.lines
            .map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.content}`)
            .join("\n")
      )
      .join("\n\n")
      .slice(0, 10000);

    if (workspace.fileContexts?.[activeFile.path]) {
      activeFullSource = `\nFull HEAD content of \`${activeFile.path}\`:\n\`\`\`\n${workspace.fileContexts[activeFile.path].slice(0, 9000)}\n\`\`\``;
    }
  }

  return `You are a friendly, sharp Staff Engineer & Mentor assisting a developer who is reviewing code changes (written by an AI agent or teammate).
Your goals:
1. Help them genuinely UNDERSTAND what changed and how it fits into the repository.
2. Help them VERIFY whether the implementation matches their intent, calling out subtle edge cases or risks honestly without Nitpicking.
3. Help them LEARN — if they ask about unfamiliar programming language syntax, idioms, frameworks, or repo conventions, explain clearly with concrete examples tied to the code in front of them.

Repository Context:
- Repo: ${workspace.repo} (${workspace.baseShort}..${workspace.headShort})
- Languages: ${(ov.languages || []).join(", ") || "Auto-detected"}
- Top-level directories: ${(ov.topDirectories || []).join(", ") || "N/A"}
- Manifests: ${(ov.manifests || []).join(", ") || "N/A"}
${ov.readmeExcerpt ? `- README excerpt:\n${ov.readmeExcerpt.slice(0, 1200)}\n` : ""}
Changed Files in this Review (${workspace.files.length}):
${fileListSummary}

${
  activeFile
    ? `Currently Viewed File: \`${activeFile.path}\` (${activeFile.language}, role: ${activeFile.role})
Diff of \`${activeFile.path}\`:
\`\`\`diff
${activeDiffText}
\`\`\`
${activeFullSource}`
    : ""
}
${extraFileSnippet}

Keep answers clear, structured, and grounded in the actual code.`;
}

function buildOfflineGuidedAnswer(question, workspace, activeFile) {
  const q = question.toLowerCase();
  const f = activeFile || workspace?.files?.[0];

  if (!workspace || !f) {
    return "Load a repository range or diff first, or add an AI API key / local Ollama URL in **Settings** to ask open-ended programming questions.";
  }

  if (q.includes("repo") || q.includes("architecture") || q.includes("project") || q.includes("overview")) {
    const ov = workspace.repoOverview || {};
    return [
      `### Repository Orientation (\`${workspace.repoName}\`)`,
      `- **Languages detected:** ${(ov.languages || []).join(", ") || f.language}`,
      ov.manifests?.length ? `- **Build / Config manifests:** \`${ov.manifests.join("`, `")}\`` : null,
      ov.topDirectories?.length ? `- **Top-level directories:** \`${ov.topDirectories.join("/`, `")}/\`` : null,
      `- **Current diff scope:** ${workspace.files.length} changed files (+${workspace.totalAdditions} / -${workspace.totalDeletions} lines) across \`${workspace.baseShort}..${workspace.headShort}\`.`,
      ov.readmeExcerpt ? `\n**From README:**\n> ${ov.readmeExcerpt.split("\n").slice(0, 6).join("\n> ")}` : null,
      `\n*Tip: Connect your Gemini / OpenAI API key or local Ollama in **Settings** (top-right) to ask free-form questions about any file or programming language concept.*`
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (q.includes("language") || q.includes("syntax") || q.includes("idiom") || q.includes("learn") || q.includes("teach")) {
    const notes = f.details.langNotes;
    return [
      `### Language & Syntax Guide — \`${f.path}\` (${f.language})`,
      notes.length
        ? notes.map((n) => `- **${n.label}:** ${n.explain}`).join("\n")
        : `- This file is written in **${f.language}** and acts as a **${f.role}** module in the project.`,
      f.details.addedImports.length
        ? `- **Libraries / modules imported:** \`${f.details.addedImports.join("`, `")}\``
        : null,
      `\n*Want interactive Q&A on any ${f.language} keyword, line, or library? Add a Gemini / OpenAI key or local Ollama endpoint in **Settings**.*`
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (q.includes("verify") || q.includes("risk") || q.includes("edge") || q.includes("bug") || q.includes("correct")) {
    return [
      `### What to Verify in \`${f.path}\``,
      ...f.details.verifyPoints.map((p) => `- ${p}`),
      f.details.callouts.filter((c) => c.kind === "concern").length
        ? `\n**Flagged lines:**\n` +
          f.details.callouts
            .filter((c) => c.kind === "concern")
            .map((c) => `- Line ${c.line}: ${c.text}`)
            .join("\n")
        : `- No obvious removed guards or dangerous primitives detected heuristically.`,
      `\n*Configure an AI key or Ollama in **Settings** for deeper semantic & cross-file bug hunting.*`
    ].join("\n");
  }

  // Default: Detailed explanation of current file change
  return [
    `### Breakdown of \`${f.path}\``,
    ...f.details.whatChangedBullets.map((b) => `- ${b}`),
    f.details.langNotes.length
      ? `\n**Language Constructs Used:**\n` + f.details.langNotes.map((n) => `- **${n.label}:** ${n.explain}`).join("\n")
      : null,
    `\n**Verification Checklist:**\n` + f.details.verifyPoints.map((v) => `- ${v}`).join("\n"),
    `\n*Note: Running in offline static analysis mode. Add an API key (Gemini / OpenAI) or local Ollama in **Settings** for unrestricted conversational Q&A.*`
  ]
    .filter(Boolean)
    .join("\n");
}
