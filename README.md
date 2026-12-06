# Post-Code Review & Learning Studio (v3)

An interactive companion for reviewing code written by AI agents or teammates — built to help you **understand what changed**, **verify it matches what you want**, and **learn unfamiliar repositories or programming languages** as you read.

---

## Core Workflow

1. **Select Versions & Preview Scope Before Reviewing**
   - Pick **how many versions earlier** (`1`, `2`, `3`, `5`, `10` commits back, or any exact commit from history; plus optional uncommitted working-tree edits) on a local Git repo or a GitHub repo/PR.
   - Immediately see the **changed files, commit messages, and `+lines / -lines` diffstat bars** before entering the review.
2. **Three Unlocked Lenses (Zero Bureaucracy, No Final Report)**
   - **Code Walkthrough**: Guided reading-order file rail, multi-bullet explanation of what changed, verification checkpoints, automatic language-syntax notes, Unified/Split diff viewer, and clickable line numbers / hunk buttons that send any snippet straight into the Co-Pilot Chat.
   - **Architecture**: Interactive `C4Component` Before / After / Diff Mermaid diagrams showing structural & import relationships at a glance.
   - **Tests & CI Evidence (Passive)**: Never asks you to run tests manually. Passively reads JUnit XML, `coverage.xml`, `lcov.info`, GitHub Actions check-runs, `.github/workflows` scripts, test logs, and test files in the diff to show what was tested and how coverage looks.
3. **Persistent Co-Pilot & Learning Chat**
   - Docked right-hand chat grounded in the active diff, full HEAD file source, repository file tree, and README.
   - Ask anything about the code change, repo conventions, or unfamiliar programming language syntax (supports **Google Gemini**, **OpenAI / OpenAI-compatible APIs**, and **local Ollama** with zero API keys).

---

## Quick Start

```bash
# Run locally against any Git repository (Python 3.9+ stdlib only)
python3 server.py --repo /path/to/your/repo --open
```

Or deploy statically to **GitHub Pages** (auto-deployed via `.github/workflows/deploy.yml` on push to `main`) and review any GitHub repo or PR directly in the browser.
