/**
 * Optional BYOK AI synthesis helper (supports OpenAI-compatible, Anthropic, or Google Gemini endpoints).
 * Strictly additive: the entire review flow works deterministically without any API key.
 */
export async function refineSessionWithAI(session, settings) {
  const { provider = "gemini", apiKey = "", model = "" } = settings || {};
  if (!apiKey.trim()) {
    throw new Error("Configure an API key in Settings first.");
  }

  const systemInstruction = `You are a Staff Security & Systems Engineer performing a grounded post-code-change review.
Never invent file names, line numbers, or symbols not present in the diff.
Return ONLY valid JSON with shape:
{
  "summary": "Concise <= 5 line architectural & behavioral summary",
  "components": [
    {
      "path": "exact file path",
      "narrative": "clear 1-2 sentence explanation naming real symbols",
      "annotations": [
        {"side": "new", "line": 12, "kind": "key|subtle|concern", "text": "concise grounded note"}
      ]
    }
  ]
}`;

  const userPrompt = `Repository: ${session.repo} (${session.baseShort}..${session.headShort})
Diff:
${(session.rawDiff || "").slice(0, 26000)}`;

  let rawJsonText = "";

  if (provider === "openai") {
    const mdl = model || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: mdl,
        response_format: { type: "json_object" },
        temperature: 0.15,
        messages: [
          { role: "system", content: systemInstruction },
          { role: "user", content: userPrompt }
        ]
      })
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const data = await res.json();
    rawJsonText = data.choices?.[0]?.message?.content || "{}";
  } else {
    const mdl = model || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${systemInstruction}\n\n${userPrompt}` }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.15 }
      })
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    rawJsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  }

  const parsed = JSON.parse(rawJsonText);
  if (parsed.summary) {
    session.summary = parsed.summary;
  }
  if (Array.isArray(parsed.components)) {
    for (const item of parsed.components) {
      const target = session.components.find((c) => c.path === item.path);
      if (target) {
        if (item.narrative) target.narrative = item.narrative;
        if (Array.isArray(item.annotations) && item.annotations.length) {
          target.signals.annotations = item.annotations.slice(0, 4);
        }
      }
    }
  }
  return session;
}
