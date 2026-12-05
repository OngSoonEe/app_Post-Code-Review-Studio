import { SAMPLE_WORKSPACES } from "../data/sampleWorkspaces.js";

const STORAGE_KEY = "pcr_studio_state_v1";

export function evaluatePcrGates(workspace) {
  const diffMd = workspace?.artifacts?.diffComponentMd || "";
  let s1Ok = false;
  let s1Why = "diff.component.md missing";
  if (diffMd) {
    if (!diffMd.includes("## Summary")) {
      s1Why = "no ## Summary section";
    } else {
      const after = diffMd.split("## Summary")[1]?.trim() || "";
      if (after.length < 20) {
        s1Why = "## Summary is empty (< 20 chars)";
      } else {
        s1Ok = true;
        s1Why = "ok";
      }
    }
  }

  const pending = (workspace?.components || []).filter((c) => c.status === "pending");
  const s2Ok = pending.length === 0;
  const s2Why = s2Ok
    ? "ok"
    : `${pending.length} pending: ${pending.slice(0, 3).map((c) => c.path).join(", ")}${pending.length > 3 ? "…" : ""}`;

  const s3 = workspace?.stage3 || {};
  let s3Ok = false;
  let s3Why = "stage3 missing cmd/verdict";
  if (s3.cmd && s3.verdict) {
    if (s3.verified) {
      s3Ok = true;
      s3Why = "ok";
    } else {
      s3Why = "recorded but not re-verified (`pcr.py verify3`)";
    }
  }

  return {
    stage1: { ok: s1Ok, reason: s1Why },
    stage2: { ok: s2Ok, reason: s2Why },
    stage3: { ok: s3Ok, reason: s3Why },
    allPassed: s1Ok && s2Ok && s3Ok
  };
}

class Store {
  constructor() {
    const saved = this.#loadFromStorage();
    this.workspaces = saved?.workspaces?.length ? saved.workspaces : structuredClone(SAMPLE_WORKSPACES);
    this.activeWorkspaceId = saved?.activeWorkspaceId || this.workspaces[0].id;
    this.activeTab = saved?.activeTab || "overview";
    this.theme = saved?.theme || "dark";
    this.walkthroughDepth = saved?.walkthroughDepth || "deep";
    this.diffMode = saved?.diffMode || "unified";
    this.selectedFilePath = null;
    this.c4Mode = "diff";
    this.bridgeAvailable = false;
    this.listeners = new Set();
  }

  #loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  persist() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          workspaces: this.workspaces,
          activeWorkspaceId: this.activeWorkspaceId,
          activeTab: this.activeTab,
          theme: this.theme,
          walkthroughDepth: this.walkthroughDepth,
          diffMode: this.diffMode
        })
      );
    } catch {
      // ignore quota
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    this.persist();
    for (const fn of this.listeners) fn(this);
  }

  get activeWorkspace() {
    return this.workspaces.find((w) => w.id === this.activeWorkspaceId) || this.workspaces[0];
  }

  setActiveTab(tab, filePath = null) {
    this.activeTab = tab;
    if (filePath) this.selectedFilePath = filePath;
    this.notify();
  }

  setActiveWorkspace(id) {
    this.activeWorkspaceId = id;
    this.selectedFilePath = null;
    this.notify();
  }

  addWorkspace(ws) {
    const existingIdx = this.workspaces.findIndex((w) => w.id === ws.id);
    if (existingIdx >= 0) {
      this.workspaces[existingIdx] = ws;
    } else {
      this.workspaces.unshift(ws);
    }
    this.activeWorkspaceId = ws.id;
    this.selectedFilePath = null;
    this.notify();
  }

  resetDemoWorkspaces() {
    this.workspaces = structuredClone(SAMPLE_WORKSPACES);
    this.activeWorkspaceId = this.workspaces[0].id;
    this.selectedFilePath = null;
    this.notify();
  }

  markComponent(path, status, note = "") {
    const ws = this.activeWorkspace;
    const comp = ws.components.find((c) => c.path === path);
    if (comp) {
      comp.status = status;
      if (note !== null) comp.note = note;
      this.notify();
    }
  }

  updateStage3({ cmd, verdict, cov, verified }) {
    const ws = this.activeWorkspace;
    ws.stage3 = {
      ...ws.stage3,
      cmd,
      verdict,
      cov,
      verified: Boolean(verified)
    };
    this.notify();
  }
}

export const store = new Store();
