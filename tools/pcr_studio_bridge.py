#!/usr/bin/env python3
"""Local HTTP server + live PCR ledger bridge for Post-Code Review Studio.

Serves the multi-file ES Module web app AND exposes `/api/pcr/workspace`
reading `.post-change-review/state.json`, `diff.component.md`,
`post-change-review.md`, and `git diff <base> <head>` from any local git repo!

Usage:
  python3 tools/pcr_studio_bridge.py --port 8080
  python3 tools/pcr_studio_bridge.py --repo /path/to/target-repo --port 8080
"""
import argparse
import functools
import http.server
import json
import os
import subprocess
import webbrowser

STUDIO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def build_live_workspace(repo_path):
    pcr_dir = os.path.join(repo_path, ".post-change-review")
    state_file = os.path.join(pcr_dir, "state.json")
    if not os.path.exists(state_file):
        return None

    with open(state_file, "r", encoding="utf-8") as f:
        st = json.load(f)

    base = st.get("base", "HEAD~1")
    head = st.get("head", "HEAD")

    raw_diff = ""
    try:
        r = subprocess.run(
            ["git", "diff", base, head],
            cwd=repo_path,
            capture_output=True,
            text=True,
            timeout=15,
        )
        if r.returncode == 0:
            raw_diff = r.stdout
    except Exception:
        pass

    diff_md = ""
    diff_md_path = os.path.join(pcr_dir, "diff.component.md")
    if os.path.exists(diff_md_path):
        diff_md = open(diff_md_path, "r", encoding="utf-8").read()

    pcr_md = ""
    pcr_md_path = os.path.join(pcr_dir, "post-change-review.md")
    if os.path.exists(pcr_md_path):
        pcr_md = open(pcr_md_path, "r", encoding="utf-8").read()

    components = [
        {
            "path": c["path"],
            "change": c.get("change", "M"),
            "role": "core",
            "status": c.get("status", "pending"),
            "note": c.get("note", ""),
            "order": idx + 1,
            "callers": 1,
            "narrative": c.get("note", ""),
            "annotations": [],
        }
        for idx, c in enumerate(st.get("components", []))
    ]

    return {
        "id": f"live-{os.path.basename(repo_path)}",
        "title": f"Live Repo — {os.path.basename(repo_path)} ({base[:7]}..{head[:7]})",
        "repo": repo_path,
        "base": base,
        "head": head,
        "generated": st.get("generated", ""),
        "summary": f"Connected to local .post-change-review/state.json in {repo_path}.",
        "stage3": st.get("stage3") or {},
        "components": components,
        "context_files": st.get("context_files", []),
        "rawDiff": raw_diff,
        "c4": {
            "before": f'flowchart LR\n  b["Base {base[:7]}"]',
            "after": f'flowchart LR\n  h["Head {head[:7]}"]',
            "diff": 'flowchart LR\n  b["Base"] --> h["Head (Edit diff.component.md to customize)"]',
            "boundaries": [],
        },
        "walkthrough": {"sequenceDiagram": ""},
        "security": {
            "riskLevel": "MEDIUM",
            "codebaseScale": "MEDIUM",
            "blastRadiusSummary": "Loaded from local .post-change-review ledger.",
            "blastDiagram": "",
            "findings": [],
            "coverageMatrix": [],
        },
        "artifacts": {
            "diffComponentMd": diff_md or "# C4 Component Diff\n\n## Summary\nLoaded from local bridge.\n",
            "postChangeReviewMd": pcr_md or "# Post-Change Review\n",
        },
    }


class PcrRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, target_repo=None, **kwargs):
        self.target_repo = target_repo
        super().__init__(*args, directory=STUDIO_ROOT, **kwargs)

    def do_GET(self):
        if self.path == "/api/pcr/workspace":
            ws = build_live_workspace(self.target_repo) if self.target_repo else None
            if not ws:
                self.send_response(404)
                self.end_headers()
                return
            payload = json.dumps(ws).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()


def main():
    ap = argparse.ArgumentParser(description="Serve PCR Studio + optional local git repo bridge")
    ap.add_argument("--repo", default=".", help="Path to git repo containing .post-change-review/")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--open", action="store_true", help="Open browser automatically")
    args = ap.parse_args()

    repo_abs = os.path.abspath(args.repo)
    handler = functools.partial(PcrRequestHandler, target_repo=repo_abs)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    url = f"http://127.0.0.1:{args.port}"
    print(f"PCR Studio serving at {url}")
    print(f"Bridged target repo: {repo_abs}")
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")


if __name__ == "__main__":
    main()
