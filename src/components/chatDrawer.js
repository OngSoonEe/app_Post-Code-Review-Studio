import { store } from "../core/store.js";
import { askReviewCopilot } from "../core/copilot.js";
import { renderMarkdownHtml, highlightCodeBlocks, escapeHtml } from "../core/runtime.js";

export function renderChatDrawer(hostEl) {
  if (!hostEl) return;
  if (!store.chatOpen || store.screen !== "review") {
    hostEl.hidden = true;
    hostEl.innerHTML = "";
    return;
  }

  hostEl.hidden = false;
  const ws = store.workspace;
  const af = store.activeFile;
  const hasAi = Boolean(store.settings.aiApiKey?.trim()) || store.settings.aiProvider === "ollama";

  hostEl.innerHTML = `
    <div class="chat-header">
      <div>
        <div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;">
          <span>Review &amp; Learning Co-Pilot</span>
          <span class="badge ${hasAi ? "badge-green" : ""}">${hasAi ? escapeHtml(store.settings.aiProvider) : "Offline Guide"}</span>
        </div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:1px;">
          Context: <code class="mono">${escapeHtml(af ? af.path.split("/").pop() : ws?.repoName || "repo")}</code> + repo structure
        </div>
      </div>
      <button class="btn btn-sm btn-ghost" id="chat-clear" title="Clear conversation">Clear</button>
    </div>

    <div class="chat-messages" id="chat-scroll">
      ${store.chatMessages
        .map(
          (m) => `
        <div class="chat-bubble ${escapeHtml(m.role)}">
          ${m.role === "assistant" ? renderMarkdownHtml(m.content) : escapeHtml(m.content)}
        </div>
      `
        )
        .join("")}
      ${
        store.chatBusy
          ? `<div class="chat-bubble assistant" style="color:var(--text-muted);">Thinking...</div>`
          : ""
      }
    </div>

    <div class="prompt-chips">
      <button class="prompt-chip" data-chip="Explain what changed in this file and why">Explain this file</button>
      <button class="prompt-chip" data-chip="Teach me the programming language syntax and idioms used in this diff">Teach me the syntax</button>
      <button class="prompt-chip" data-chip="What edge cases or subtle bugs should I verify in this change?">What to verify?</button>
      <button class="prompt-chip" data-chip="Give me an overview of this repository's structure and how these files fit together">Repo architecture</button>
    </div>

    <form class="chat-composer" id="chat-form">
      <textarea
        class="textarea"
        rows="2"
        id="chat-input"
        placeholder="Ask anything about this change, the repo, or ${escapeHtml(af?.language || "the programming language")}..."
        ${store.chatBusy ? "disabled" : ""}
      ></textarea>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:11px;color:var(--text-muted);">Enter to send &bull; Shift+Enter for newline</span>
        <button type="submit" class="btn btn-primary btn-sm" ${store.chatBusy ? "disabled" : ""}>Ask</button>
      </div>
    </form>
  `;

  const scrollEl = hostEl.querySelector("#chat-scroll");
  highlightCodeBlocks(scrollEl);
  scrollEl.scrollTop = scrollEl.scrollHeight;

  hostEl.querySelector("#chat-clear")?.addEventListener("click", () => {
    store.chatMessages = store.chatMessages.slice(0, 1);
    store.notify();
  });

  hostEl.querySelectorAll("[data-chip]").forEach((chip) => {
    chip.addEventListener("click", () => sendCopilotPrompt(chip.dataset.chip));
  });

  const inputEl = hostEl.querySelector("#chat-input");
  inputEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (inputEl.value.trim()) sendCopilotPrompt(inputEl.value.trim());
    }
  });

  hostEl.querySelector("#chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (inputEl.value.trim()) sendCopilotPrompt(inputEl.value.trim());
  });
}

export async function sendCopilotPrompt(questionText) {
  if (!questionText || store.chatBusy) return;
  store.chatOpen = true;
  const priorHistory = [...store.chatMessages];
  store.chatMessages.push({ role: "user", content: questionText });
  store.chatBusy = true;
  store.notify();

  try {
    const answer = await askReviewCopilot({
      question: questionText,
      workspace: store.workspace,
      activeFile: store.activeFile,
      history: priorHistory,
      settings: store.settings
    });
    store.chatMessages.push({ role: "assistant", content: answer });
  } catch (err) {
    store.chatMessages.push({
      role: "assistant",
      content: `**Connection Error:** ${err.message}\n\nCheck your API key or Ollama URL in **Settings**.`
    });
  } finally {
    store.chatBusy = false;
    store.notify();
  }
}
