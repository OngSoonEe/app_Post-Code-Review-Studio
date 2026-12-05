---
name: post-change-review
description: "Guided post-change verification of AI-agent code edits: high-level structural diff with C4 diagrams, component-by-component walkthrough with pause points, then an honest test-coverage report of the modified code. Use when the user asks to check/review/verify what an agent changed, walk through a diff component by component, or summarize what the tests cover after a change."
---

# Post-Change Review (orchestrator)

Chain three sub-skills into one guided verification pass over a code change:

1. `c4-diff` — structural before/after/diff diagrams
2. `diff-walkthrough` — narrative walkthrough in human reading order
3. `differential-review` — risk, blast radius, and test coverage of modified code

The orchestrator adds what the pieces don't have: a single entry point,
stage gating (you approve/ask between stages), component-by-component pacing,
and one final combined report.

## Inputs

- `repo` — path to the working clone (default: current directory).
- `base` — the "before" commit-ish (SHA, tag, branch). Optional: auto-detect
  with `git merge-base <default-branch> HEAD` (typically `main`). State the
  resolved base explicitly.
- `head` — defaults to `HEAD`.
- `depth` — `skim | standard | deep | teaching` (default `standard`), passed to
  diff-walkthrough.
- `format` — `markdown | html` for artifacts (default `markdown`).
- Output dir: `<repo>/.post-change-review/` unless the user gives a path.

Before anything: resolve refs and confirm the diff is non-empty
(`git rev-parse <base> <head>`; `git diff --name-status <base> <head>`). A bad
ref or empty diff fails here, not mid-stage.

## Stage 1 — High-level changes (c4-diff + walkthrough intro)

Run `c4-diff` with the resolved base/head. Deliver:

- The three Mermaid diagrams (before / after / diff with overlay).
- A ≤6-line high-level summary: what's new, what's gone, what relationships
  changed, and whether the change is structural or behavioural only.

Then run `diff-walkthrough` at `depth=skim` to get the motif and reading order
(foundation → core → wiring → UI → tests → docs). Present the motif and the
reading-order map. **PAUSE.** Give the user the component list you are about to
walk and let them confirm, reorder, or descope (e.g. "skip tests").

## Stage 2 — Component-by-component (walkthrough deep + risk)

Group the changed files into components (class/module/feature cluster; use the
import graph, not the file tree). For each component, in the agreed order:

1. Run `diff-walkthrough` narration for that component at the requested depth
   (`deep` recommended): what changed concretely, named symbols, representative
   hunks, subtle behaviour changes separated from obvious edits.
2. Where the component is HIGH risk per `differential-review`'s risk triggers
   (auth, crypto, external calls, value transfer, validation removal), add the
   differential-review lens: git blame on removed code, blast radius = count
   callers of changed functions, concrete failure scenarios.
3. After each component: **PAUSE** — present findings + concerns, answer
   questions, then move to the next component.

Keep a running findings list (component → concern → evidence file:line).
Never fabricate line numbers or symbols; every claim cites the diff or file.

## Stage 3 — Test reality (differential-review Phase 2 + run)

Finish with the differential-review test-coverage phase:

1. Map every modified function/method to the tests that exercise it (directly
   or transitively). List: covered / uncovered / uncovered-and-HIGH-risk.
2. Run the test suite **scoped to the touched components** when a scoped
   command exists (`pytest path/to/tests`, `npm test -- <files>`, …). Record
   pass/fail counts and failures verbatim.
3. Report: what is covered, how it looks (pass rate, gaps), honest coverage
   limits and confidence. If coverage tooling exists (`--cov`, `coverage
   report`), include the number for modified files only — do not present
   whole-repo coverage as if it were change coverage.

## Final report

Write `<out>/post-change-review.md` (and HTML if `format=html`):

1. Header: repo, base/head SHAs with subject/author/date, generated timestamp.
2. High-level: c4-diff diagrams + ≤6-line summary.
3. Component-by-component findings (including anything the user descope'd).
4. Risk & blast radius table (HIGH/MEDIUM/LOW with evidence).
5. Test summary: commands run, pass/fail, covered vs uncovered modified
   functions, coverage % for modified files, not-runnable notes.
6. Open questions the user raised during pauses, with answers/status.

Then give the user a chat summary: the 3 questions that matter — **What
changed? Was it done correctly? What do the tests actually cover?** — each
answered in 2-3 lines with links to the artifacts.


## Mechanical spine (anti-drift)

The prose above guides; `pcr.py` (same dir) **enforces**. Drift — stage
skipping, lost findings, compressed context, crashed sessions — becomes
detectable and resumable instead of silent. State lives in
`<repo>/.post-change-review/state.json`; a fresh session recovers exactly by
running `pcr.py status`.

```bash
P=<path-to>/orchestrator/pcr.py
python3 $P init <repo> <base> [head]   # ledger from git diff --name-status
python3 $P gate 2 --repo <repo>        # REFUSES until stage 1 artifact real
python3 $P mark 2 <path> --note "..." [--skip]   # after EACH component pause
python3 $P gate 3 --repo <repo>        # REFUSES while components pending
python3 $P mark 3 --tests "Ran N, OK" --cmd "<real test cmd>"
python3 $P verify3 --repo <repo>       # RE-RUNS the cmd; verdict must reproduce
python3 $P gate 4 --repo <repo>        # final gate
python3 $P status --repo <repo>        # where am I / what's next (RESUME hint)
```

Agent rules when using the spine:
1. Run `gate N` BEFORE starting stage N; never bypass a locked gate.
2. After each component walkthrough (pause point): `mark 2 <path> --note`.
   Skipped components need `--skip --note "why"`.
3. Stage 3 is only done after `verify3` reproduces the verdict (exit 0).
4. `state.json` is written by pcr.py, never hand-edited.

## Rules

- Never push, commit, or fix code during a review — this is read-only
  verification. Fixes only when the user explicitly asks afterward.
- All three sub-skills' own rules apply when invoked (ground claims in the
  diff; never fabricate symbols; c4-diff honesty rules; no invented risks).
- If a sub-skill is missing, say which and degrade gracefully: stage 1 falls
  back to manual `git diff --stat` + narrative; stage 3 falls back to manual
  test-mapping.
- Time-box: skim pass ~2 min, standard ~10 min per component, deep ~20 min.
  If the diff is huge (>50 files), propose starting with `depth=skim` and a
  component shortlist instead of refusing.
- Diagram rendering (verified 2026-12-05): mermaid-cli needs a puppeteer
  config on this box — `npx -y @mermaid-js/mermaid-cli -i diff.mmd -o out.svg
  -p pptr.json` where pptr.json = `{"args":["--no-sandbox","--disable-setuid-sandbox"]}`.
  Long option is `--width` (not `-w`). Verify diagram semantics by extracting
  text from the SVG (`[~]`/`[+]`/`[-]` runs and style fills), NOT by vision
  OCR — small tildes read as dashes.
- Test runners: `unittest` writes results to stderr (parse stdout+stderr
  combined); pytest may be absent (fall back to `python3 -m unittest` or
  `python3 tests/x.py`); when tests use `src.`-style imports, add the repo
  root to PYTHONPATH. If the agent's change edits tests to assert the NEW
  behaviour (e.g. removed validation), the report must flag that the tests
  were changed too — coverage numbers on rewritten tests describe the new
  contract, not the old one.
