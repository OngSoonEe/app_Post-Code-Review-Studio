import { store } from "../core/store.js";
import { escapeHtml } from "../core/runtime.js";
import { testAiConnection } from "../core/copilot.js";

const PROVIDERS = {
  gemini: { label: "Google Gemini API", model: "gemini-2.5-flash", keyLabel: "Gemini API Key", help: "Create a key in Google AI Studio." },
  openai: {
    label: "OpenAI / OpenAI-Compatible API",
    model: "gpt-4o-mini",
    keyLabel: "API Key",
    help: "Any server exposing /chat/completions (OpenAI, Azure gateway, vLLM, LiteLLM, LM Studio...). Set the Base URL below."
  },
  bedrock: {
    label: "AWS Bedrock (Anthropic Claude, API key)",
    model: "us.anthropic.claude-sonnet-5-5",
    keyLabel: "Bedrock API Key (Bearer token)",
    help: "Uses the Bedrock Converse API. Model is the model ID or inference profile ID. Requests go through the local server (python server.py)."
  },
  ollama: { label: "Local Ollama (no API key)", model: "qwen2.5-coder:7b", keyLabel: "", help: "Ollama must be running and allow requests from this origin (OLLAMA_ORIGINS)." }
};

// Which inputs each provider needs.
const FIELDS = {
  model: ["gemini", "openai", "bedrock", "ollama"],
  key: ["gemini", "openai", "bedrock"],
  "oai-url": ["openai"],
  bedrock: ["bedrock"],
  ollama: ["ollama"]
};

const LBL = "font-size:12px;font-weight:500;color:var(--text-secondary);display:block;margin-bottom:4px;";

export function openSettingsModal() {
  const modal = document.getElementById("modal-backdrop");
  if (!modal) return;
  const s = store.settings;
  const current = PROVIDERS[s.aiProvider] ? s.aiProvider : "gemini";

  modal.hidden = false;
  modal.innerHTML = `
    <div class="modal-box">
      <div class="card-header">
        <h3 class="card-title">Co-Pilot AI &amp; GitHub Settings</h3>
        <button class="btn btn-sm btn-ghost" data-close>&times;</button>
      </div>
      <div class="card-body" style="overflow-y:auto;display:flex;flex-direction:column;gap:14px;">
        <div>
          <label style="font-size:12px;font-weight:600;display:block;margin-bottom:4px;">Co-Pilot AI Provider</label>
          <select class="select" id="st-provider">
            ${Object.entries(PROVIDERS)
              .map(([id, p]) => `<option value="${id}" ${id === current ? "selected" : ""}>${escapeHtml(p.label)}</option>`)
              .join("")}
          </select>
          <div id="st-help" style="font-size:11.5px;color:var(--text-muted);margin-top:4px;"></div>
        </div>

        <div data-field="oai-url">
          <label style="${LBL}">OpenAI-Compatible Base URL</label>
          <input class="input mono" id="st-oai-url" value="${escapeHtml(s.openaiBaseUrl || "https://api.openai.com/v1")}" placeholder="https://api.openai.com/v1" />
        </div>

        <div data-field="bedrock">
          <label style="${LBL}">Bedrock Runtime Endpoint</label>
          <input class="input mono" id="st-bedrock" value="${escapeHtml(s.bedrockEndpoint || "https://bedrock-runtime.us-east-2.amazonaws.com")}" placeholder="https://bedrock-runtime.us-east-2.amazonaws.com" />
        </div>

        <div data-field="ollama">
          <label style="${LBL}">Ollama URL</label>
          <input class="input mono" id="st-ollama" value="${escapeHtml(s.ollamaUrl || "http://127.0.0.1:11434")}" placeholder="http://127.0.0.1:11434" />
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div data-field="model">
            <label style="${LBL}" id="st-model-label">Model</label>
            <input class="input mono" id="st-model" value="${escapeHtml(s.aiModel || PROVIDERS[current].model)}" />
          </div>
          <div data-field="key">
            <label style="${LBL}" id="st-key-label">API Key</label>
            <input type="password" class="input mono" id="st-key" value="${escapeHtml(s.aiApiKey || "")}" placeholder="Paste key (stored locally)" autocomplete="off" />
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:10px;">
          <button class="btn" id="st-test">Test Connection</button>
          <span id="st-test-result" style="font-size:12px;min-width:0;overflow-wrap:anywhere;" aria-live="polite"></span>
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />

        <div>
          <label style="font-size:12px;font-weight:600;display:block;margin-bottom:4px;">GitHub Personal Access Token (optional)</label>
          <input type="password" class="input mono" id="st-gh" value="${escapeHtml(s.githubToken || "")}" placeholder="ghp_... (for private repos & higher rate limits)" autocomplete="off" />
        </div>
      </div>
      <div style="padding:12px 16px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px;">
        <button class="btn" data-close>Cancel</button>
        <button class="btn btn-primary" id="st-save">Save</button>
      </div>
    </div>
  `;

  const $ = (id) => document.getElementById(id);
  const resultEl = $("st-test-result");

  const close = () => {
    modal.hidden = true;
    modal.innerHTML = "";
  };

  const applyProvider = (provider, { resetModel = false } = {}) => {
    const p = PROVIDERS[provider];
    modal.querySelectorAll("[data-field]").forEach((el) => {
      el.hidden = !FIELDS[el.dataset.field].includes(provider);
    });
    $("st-help").textContent = p.help;
    $("st-key-label").textContent = p.keyLabel || "API Key";
    $("st-model-label").textContent = provider === "bedrock" ? "Model ID / Inference Profile" : "Model";
    $("st-model").placeholder = p.model;
    const modelEl = $("st-model");
    const isAnyDefault = Object.values(PROVIDERS).some((x) => x.model === modelEl.value.trim());
    if (resetModel && (!modelEl.value.trim() || isAnyDefault)) modelEl.value = p.model;
    resultEl.textContent = "";
  };

  const readForm = () => ({
    aiProvider: $("st-provider").value,
    aiModel: $("st-model").value.trim(),
    aiApiKey: $("st-key").value.trim(),
    openaiBaseUrl: $("st-oai-url").value.trim(),
    ollamaUrl: $("st-ollama").value.trim(),
    bedrockEndpoint: $("st-bedrock").value.trim(),
    githubToken: $("st-gh").value.trim()
  });

  modal.onclick = (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
  };

  $("st-provider").onchange = (e) => applyProvider(e.target.value, { resetModel: true });
  applyProvider(current);

  $("st-test").onclick = async () => {
    const btn = $("st-test");
    btn.disabled = true;
    btn.textContent = "Testing...";
    resultEl.style.color = "var(--text-muted)";
    resultEl.textContent = "";
    try {
      const r = await testAiConnection(readForm());
      resultEl.style.color = r.ok ? "var(--green-fg, #1a7f37)" : "var(--red-fg, #cf222e)";
      resultEl.textContent = (r.ok ? "Connected: " : "Failed: ") + r.message;
    } catch (err) {
      resultEl.style.color = "var(--red-fg, #cf222e)";
      resultEl.textContent = `Failed: ${err.message || err}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Test Connection";
    }
  };

  $("st-save").onclick = () => {
    store.saveSettings(readForm());
    close();
  };
}
