import { generateFinalReportMarkdown } from "./analyzer.js";
import {
  apiSaveStage1,
  apiMarkComponent,
  apiRunStage3,
  apiSaveFinalReport,
  syncSessionToDirectoryHandle
} from "./sources.js";

const SESSION_KEY = "pcr_studio_v2_session";
const SETTINGS_KEY = "pcr_studio_v2_settings";

/**
 * Evaluates Stage 1, 2, 3 gates identically to `orchestrator/pcr.py`.
 */
export function computeGates(session) {
  if (!session) {
    return {
      stage1: { ok: false, reason: "No active session" },
      stage2: { ok: false, reason: "No active session" },
      stage3: { ok: false, reason: "No active session" },
      allPassed: false
    };
  }

  const summaryLen = (session.summary || "").trim().length;
  const s1Ok = Boolean(session.stage1Confirmed && summaryLen >= 20);
  const s1Why = summaryLen < 20
    ? "Summary must be at least 20 characters"
    : !session.stage1Confirmed
    ? "Confirm scope & reading order to unlock Stage 2"
    : "ok";

  const pending = (session.components || []).filter((c) => c.status === "pending");
  const s2Ok = s1Ok && pending.length === 0;
  const s2Why = !s1Ok
    ? "Complete Stage 1 first"
    : pending.length === 0
    ? "ok"
    : `${pending.length} component(s) pending`;

  const s3 = session.stage3 || {};
  const s3Ok = Boolean(s2Ok && s3.cmd && s3.verdict && s3.verified);
  const s3Why = !s2Ok
    ? "Complete Stage 2 first"
    : !s3.cmd || !s3.verdict
    ? "Record test command & verdict"
    : !s3.verified
    ? "Confirm or run verification"
    : "ok";

  return {
    stage1: { ok: s1Ok, reason: s1Why },
    stage2: { ok: s2Ok, reason: s2Why },
    stage3: { ok: s3Ok, reason: s3Why },
    allPassed: s1Ok && s2Ok && s3Ok
  };
}

class StudioStore {
  constructor() {
    this.session = this.#loadJson(SESSION_KEY, null);
    this.settings = this.#loadJson(SETTINGS_KEY, {
      theme: window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light",
      githubToken: "",
      aiProvider: "gemini",
      aiModel: "gemini-2.5-flash",
      aiApiKey: ""
    });

    this.serverStatus = { available: false, defaultRepo: null, repoInfo: null };
    this.dirHandle = null; // File System Access API directory handle when connected
    this.stage = this.#initialStage(this.session); // "intake" | 1 | 2 | 3 | 4
    this.activeComponentIndex = 0;
    this.depth = "deep"; // skim | standard | deep | teaching
    this.diffLayout = "unified"; // unified | split
    this.c4Tab = "diff"; // diff | before | after | source
    this.lastSyncLabel = "";
    this.listeners = new Set();
  }

  #loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  #initialStage(session) {
    if (!session) return "intake";
    const g = computeGates(session);
    if (!g.stage1.ok) return 1;
    if (!g.stage2.ok) return 2;
    if (!g.stage3.ok) return 3;
    return 4;
  }

  persist() {
    try {
      if (this.session) {
        localStorage.setItem(SESSION_KEY, JSON.stringify(this.session));
      } else {
        localStorage.removeItem(SESSION_KEY);
      }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore storage quota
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

  openSession(session, { dirHandle = null } = {}) {
    this.session = session;
    this.dirHandle = dirHandle;
    const g = computeGates(session);
    this.stage = !g.stage1.ok ? 1 : !g.stage2.ok ? 2 : !g.stage3.ok ? 3 : 4;
    const firstPending = session.components.findIndex((c) => c.status === "pending");
    this.activeComponentIndex = firstPending >= 0 ? firstPending : 0;
    this.lastSyncLabel =
      session.sourceType === "server"
        ? "Synced with .post-change-review"
        : dirHandle
        ? "Synced to local folder"
        : "Saved in browser";
    this.notify();
  }

  goToIntake() {
    this.stage = "intake";
    this.notify();
  }

  setStage(n) {
    if (n === "intake") {
      this.stage = "intake";
      this.notify();
      return;
    }
    const g = computeGates(this.session);
    if (n === 2 && !g.stage1.ok) return;
    if (n === 3 && !g.stage2.ok) return;
    if (n === 4 && !g.stage3.ok) return;
    this.stage = n;
    window.scrollTo({ top: 0, behavior: "smooth" });
    this.notify();
  }

  async confirmStage1AndProceed(summaryText) {
    if (!this.session) return;
    this.session.summary = summaryText.trim();
    this.session.stage1Confirmed = true;

    if (this.session.sourceType === "server") {
      await apiSaveStage1(this.session);
      this.lastSyncLabel = "Saved diff.component.md";
    } else if (this.dirHandle) {
      await syncSessionToDirectoryHandle(this.dirHandle, this.session);
      this.lastSyncLabel = "Saved diff.component.md";
    }

    const firstPending = this.session.components.findIndex((c) => c.status === "pending");
    this.activeComponentIndex = firstPending >= 0 ? firstPending : 0;
    this.stage = this.session.components.length === 0 ? 3 : 2;
    window.scrollTo({ top: 0, behavior: "smooth" });
    this.notify();
  }

  moveComponent(index, delta) {
    const arr = this.session?.components;
    if (!arr) return;
    const target = index + delta;
    if (target < 0 || target >= arr.length) return;
    const [item] = arr.splice(index, 1);
    arr.splice(target, 0, item);
    this.notify();
  }

  async markComponentAndAdvance(index, { status = "done", note = "" }) {
    const comp = this.session?.components?.[index];
    if (!comp) return;
    comp.status = status;
    comp.note = note;

    if (this.session.sourceType === "server") {
      await apiMarkComponent(this.session.repo, comp.path, {
        status,
        skip: status === "skipped",
        note
      });
      this.lastSyncLabel = `Saved state.json (${comp.path.split("/").pop()})`;
    } else if (this.dirHandle) {
      await syncSessionToDirectoryHandle(this.dirHandle, this.session);
    }

    // Smoothly advance to next pending component if one exists
    const nextPending = this.session.components.findIndex((c, idx) => idx > index && c.status === "pending");
    const anyPending = this.session.components.findIndex((c) => c.status === "pending");
    if (nextPending >= 0) {
      this.activeComponentIndex = nextPending;
    } else if (anyPending >= 0) {
      this.activeComponentIndex = anyPending;
    }
    this.notify();
  }

  async recordStage3({ cmd, verdict, cov, verified, runOnServer = false }) {
    if (!this.session) return null;
    if (this.session.sourceType === "server" && runOnServer) {
      const res = await apiRunStage3(this.session.repo, {
        cmd,
        verdict: verdict || "Pending verify3",
        cov,
        verify: true
      });
      this.session.stage3 = {
        ...res.stage3,
        output: res.output || ""
      };
      this.lastSyncLabel = res.verified ? "Stage 3 verified via pcr.py" : "Verification mismatch";
      this.notify();
      return res;
    }

    this.session.stage3 = {
      ...this.session.stage3,
      cmd,
      verdict,
      cov,
      verified: Boolean(verified)
    };
    if (this.dirHandle) {
      await syncSessionToDirectoryHandle(this.dirHandle, this.session);
    }
    this.notify();
    return { ok: true, verified: Boolean(verified) };
  }

  async finalizeReport(customMd = null) {
    if (!this.session) return null;
    const md = customMd ?? generateFinalReportMarkdown(this.session);
    this.session.postChangeReviewMd = md;

    let res = { ok: true };
    if (this.session.sourceType === "server") {
      res = await apiSaveFinalReport(this.session, md);
      this.lastSyncLabel = "Saved post-change-review.md";
    } else if (this.dirHandle) {
      await syncSessionToDirectoryHandle(this.dirHandle, this.session);
      this.lastSyncLabel = "Saved post-change-review.md";
    }
    this.notify();
    return res;
  }

  updateSettings(partial) {
    this.settings = { ...this.settings, ...partial };
    this.notify();
  }
}

export const store = new StudioStore();
