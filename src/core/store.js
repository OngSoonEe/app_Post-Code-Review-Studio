const SETTINGS_KEY = "pcr_studio_v3_settings";

class AppStore {
  constructor() {
    this.settings = this.#loadSettings();
    this.serverInfo = { available: false, defaultRepo: null, history: null };

    this.workspace = null;
    this.screen = "source"; // "source" | "review"
    this.activeLens = "walkthrough"; // "overview" | "walkthrough" | "tests"
    this.activeFileIndex = 0;
    this.diffMode = "unified"; // "unified" | "split"
    this.c4Tab = "diff"; // "diff" | "before" | "after"
    this.chatOpen = true;
    this.chatMessages = [];
    this.chatBusy = false;

    this.listeners = new Set();
  }

  #loadSettings() {
    const defaults = {
      theme: window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light",
      githubToken: "",
      aiProvider: "gemini", // "gemini" | "openai" | "ollama"
      aiModel: "gemini-2.5-flash",
      aiApiKey: "",
      openaiBaseUrl: "https://api.openai.com/v1",
      ollamaUrl: "http://127.0.0.1:11434"
    };
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      return { ...defaults, ...saved };
    } catch {
      return defaults;
    }
  }

  saveSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
    this.notify();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) fn(this);
  }

  openWorkspace(ws) {
    this.workspace = ws;
    this.screen = "review";
    this.activeLens = "walkthrough";
    this.activeFileIndex = 0;
    this.chatMessages = [
      {
        role: "assistant",
        content: `Loaded **${ws.repoName}** (\`${ws.baseShort}..${ws.headShort}\`, ${ws.files.length} files changed).\n\nAsk me anything about **what changed**, **why it works this way**, **unfamiliar ${ws.repoOverview?.languages?.[0] || "language"} syntax**, or **how this repo is structured** — or click any line number in the diff to ask about that exact line.`
      }
    ];
    this.notify();
  }

  get activeFile() {
    if (!this.workspace?.files?.length) return null;
    const idx = Math.min(Math.max(0, this.activeFileIndex), this.workspace.files.length - 1);
    return this.workspace.files[idx];
  }

  selectFile(idx) {
    this.activeFileIndex = idx;
    this.activeLens = "walkthrough";
    this.notify();
  }

  toggleReviewed(idx) {
    const f = this.workspace?.files?.[idx];
    if (!f) return;
    f.reviewed = !f.reviewed;
    if (f.reviewed && idx + 1 < this.workspace.files.length) {
      const nextUnreviewed = this.workspace.files.findIndex((item, i) => i > idx && !item.reviewed);
      if (nextUnreviewed >= 0) this.activeFileIndex = nextUnreviewed;
    }
    this.notify();
  }
}

export const store = new AppStore();
