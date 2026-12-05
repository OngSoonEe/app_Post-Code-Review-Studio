# Post-Code Review (PCR) Studio

Modular web application and Python stage-gate orchestrator for structured post-change code reviews — combining **C4 architectural diff diagrams** (`c4-diff`), **human reading-order diff walkthroughs** (`diff-walkthrough`), and **differential security & test-coverage verification** (`differential-review`).

---

## Repository Architecture

```text
app_Post-Code-Review-Studio/
├── index.html                        # App shell & CDN runtimes (Mermaid, Marked, DOMPurify, Highlight.js, JSZip)
├── package.json                      # Optional Vite dev/build scripts
├── vite.config.js                    # Vite config with relative base ('./') for GitHub Pages
├── .github/workflows/deploy.yml      # Automatic GitHub Pages deployment on push to main
├── src/
│   ├── main.js                       # Application bootstrap, event routing & local bridge auto-discovery
│   ├── styles/                       # Modular CSS (variables, layout, components, unified/split diff)
│   ├── core/
│   │   ├── state.js                  # Reactive store, localStorage persistence & Stage 1-2-3 gate evaluator
│   │   ├── runtime.js                # Mermaid SVG/PNG renderer & Markdown+Mermaid sanitizer
│   │   ├── diffParser.js             # Unified/Split Git diff parser & file-role heuristic classifier
│   │   ├── artifactImporter.js       # Loader for .zip, .post-change-review/state.json, .md & .diff
│   │   └── aiOrchestrator.js         # Optional Gemini API client for live review generation
│   ├── components/
│   │   ├── mermaidViewer.js          # Interactive pan/zoom/fit/export Mermaid canvas + live editor
│   │   ├── diffViewer.js             # Unified & Split hunk renderer with key/subtle/concern annotations
│   │   └── modals.js                 # New Diff Review, Artifact Import & pcr.py CLI helper modals
│   ├── views/                        # 5 Stage-aligned UI views (Overview, C4, Walkthrough, Security, Artifacts)
│   └── data/sampleWorkspaces.js      # Built-in sample PR workspaces
├── orchestrator/                     # Mechanical CLI spine (`pcr.py`) & orchestrator skill definition
├── skills/                           # Upstream sub-skills (`c4-diff`, `diff-walkthrough`, `differential-review`)
└── tools/
    └── pcr_studio_bridge.py          # Zero-dependency Python server bridging `.post-change-review/` to the UI
```

---

## Quick Start

### Option 1: Zero-Build Python Server + Live Repo Bridge (Recommended Locally)
Requires only Python 3.8+ (zero `npm` packages needed):

```bash
# Initialize a review ledger on any local git repo
python3 orchestrator/pcr.py init /path/to/your-repo main HEAD

# Launch PCR Studio connected to your repo's .post-change-review/ directory
python3 tools/pcr_studio_bridge.py --repo /path/to/your-repo --port 8080 --open
```

### Option 2: Vite Frontend Dev Server / Production Bundle
If you want hot-module replacement (HMR) or a minified `dist/` bundle:

```bash
npm install
npm run dev       # Starts Vite dev server at http://localhost:5173
npm run build     # Outputs optimized bundle to dist/
```

### Option 3: GitHub Pages
Push to `main` — `.github/workflows/deploy.yml` automatically publishes the application to GitHub Pages with zero build configuration required.

---

## Licenses

- Orchestrator, Web Studio, `skills/c4-diff`, `skills/diff-walkthrough`: **MIT**
- `skills/differential-review`: **CC-BY-SA-4.0** (Trail of Bits) — see `LICENSES.md`.
