# Post-Code Review Studio

A linear, stage-gated code verification studio and CLI orchestrator for reviewing AI-agent or human code changes:

1. **Stage 1 — Architecture & Scope (`c4-diff` + `walkthrough` reading order)**: Inspect traceable before/after/diff C4 component diagrams, confirm or reorder the human reading-order queue (`foundation → core → wiring → ui`), and descope non-essential files.
2. **Stage 2 — Component-by-Component Walkthrough (`diff-walkthrough` + `differential-review`)**: Step through one component at a time (`[` / `]` keyboard navigation) with depth control (`skim`, `standard`, `deep`, `teaching`), unified/split diffs, inline `key`/`subtle`/`concern` callouts, caller blast radius, and per-component pause notes (`pcr.py mark 2`).
3. **Stage 3 — Test Reality (`pcr.py mark 3` & `verify3`)**: Map modified symbols against test files, flag rewritten test assertions, and execute or verify the scoped test command.
4. **Stage 4 — Final Report (`post-change-review.md`)**: Answer *What changed? Was it done correctly? What do the tests actually cover?* and save/export `post-change-review.md` and `state.json`.

---

## Deployment & Usage Modes

### 1. Local Git + CLI Server (Full Read/Write + Test Execution)
Requires only Python 3.9+ and `git` (zero `pip` or `npm` packages needed):

```bash
python3 server.py --repo /path/to/your/git-repo --open
```

- Executes `orchestrator/pcr.py init`, `gate`, `mark 2`, `mark 3`, and `verify3` directly against `<repo>/.post-change-review/`.
- Computes live caller counts (`git grep`) and prior commit context (`git log`).

### 2. Docker Self-Hosted Deployment

```bash
TARGET_REPO=/path/to/your/git-repo docker compose up --build
# Open http://127.0.0.1:8420
```

### 3. Static Web Deployment (GitHub Pages / Vercel / Netlify)
Pushing to `main` automatically deploys via `.github/workflows/deploy.yml`. When hosted statically without a backend server, PCR Studio supports:
- **GitHub PR / Compare / Commit URLs**: Paste `https://github.com/owner/repo/pull/123` or `owner/repo#123` (supports private repos via optional GitHub PAT in Settings, plus shareable `?gh=owner/repo#123` URLs).
- **Direct `.post-change-review` Folder Sync**: Read and write `state.json`, `diff.component.md`, and `post-change-review.md` directly on local disk via the browser File System Access API.
- **Unified Diff / Patch Upload**: Paste `git diff main...HEAD` or upload `.diff`/`.patch`/`.zip` files.

### 4. Frontend Development with Vite (Optional)

```bash
npm install
python3 server.py --port 8420 &   # Optional API backend
npm run dev                       # Vite dev server on http://localhost:5173 (proxies /api to :8420)
npm run build                     # Production bundle into dist/
```

---

## Repository Structure

```text
├── index.html                    # Clean application shell
├── server.py                     # Zero-dependency Python HTTP + Git + pcr.py backend
├── Dockerfile & docker-compose.yml
├── Makefile & package.json & vite.config.js
├── orchestrator/                 # Mechanical CLI spine (`pcr.py`) & `SKILL.md`
├── skills/                       # `c4-diff`, `diff-walkthrough`, `differential-review`
└── src/
    ├── main.js                   # Linear 4-stage pipeline router & keyboard shortcuts
    ├── styles/                   # Minimalist light/dark design system (tokens, shell, review)
    ├── core/                     # Deterministic diff/C4/risk analyzer, GitHub/FS/API connectors & store
    ├── components/               # Pan/zoom Mermaid canvas, Unified/Split diff table & Settings modal
    └── views/                    # Intake -> Stage 1 -> Stage 2 -> Stage 3 -> Stage 4 views
```

## Licenses

- Orchestrator, Web Studio, `skills/c4-diff`, `skills/diff-walkthrough`: **MIT**
- `skills/differential-review`: **CC-BY-SA-4.0** (Trail of Bits) — see `LICENSES.md`.
