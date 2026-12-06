#!/usr/bin/env python3
"""Production local server & Git/PCR backend for Post-Code Review Studio.

Bridges the browser UI directly to `orchestrator/pcr.py` and local Git repositories
with zero external Python package dependencies (Python 3.9+ stdlib only).

Usage:
  python3 server.py [--repo /path/to/git/repo] [--host 127.0.0.1] [--port 8420] [--open]
"""
import argparse
import datetime
import functools
import http.server
import json
import mimetypes
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

APP_ROOT = os.path.dirname(os.path.abspath(__file__))
PCR_SCRIPT = os.path.join(APP_ROOT, "orchestrator", "pcr.py")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def run_cmd(cmd, cwd, timeout=30, env=None):
    try:
        proc = subprocess.run(
            cmd,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError as exc:
        return 127, "", f"Executable not found: {exc}"
    except subprocess.TimeoutExpired:
        return 124, "", f"Command timed out after {timeout}s" 


def git_cmd(repo, *args, timeout=20):
    return run_cmd(["git", *args], cwd=repo, timeout=timeout)


def get_commit_meta(repo, ref):
    rc, out, _ = git_cmd(repo, "show", "-s", "--format=%H|%h|%s|%an|%ad", "--date=short", ref)
    if rc != 0 or not out.strip():
        return {"sha": ref, "short": ref[:8], "subject": "", "author": "", "date": ""}
    parts = out.strip().splitlines()[0].split("|", 4)
    while len(parts) < 5:
        parts.append("")
    return {
        "sha": parts[0],
        "short": parts[1],
        "subject": parts[2],
        "author": parts[3],
        "date": parts[4],
    }


def extract_symbols_and_imports(source_text, path):
    """Lightweight deterministic symbol & import extractor for Python, JS/TS, Go, Rust, Solidity."""
    if not source_text:
        return {"symbols": [], "imports": []}
    symbols = []
    imports = []
    ext = os.path.splitext(path)[1].lower()

    for line in source_text.splitlines():
        s = line.strip()
        if ext == ".py":
            m_fn = re.match(r"^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(", s)
            m_cls = re.match(r"^class\s+([A-Za-z_][A-Za-z0-9_]*)", s)
            m_imp = re.match(r"^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))", s)
            if m_fn:
                symbols.append(m_fn.group(1))
            elif m_cls:
                symbols.append(m_cls.group(1))
            elif m_imp:
                imports.append(m_imp.group(1) or m_imp.group(2))
        elif ext in (".js", ".jsx", ".ts", ".tsx", ".mjs"):
            m_fn = re.match(r"^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z0-9_$]+)", s)
            m_const = re.match(r"^(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(", s)
            m_imp = re.search(r"""from\s+['"]([^'"]+)['"]""", s)
            if m_fn:
                symbols.append(m_fn.group(1))
            elif m_const:
                symbols.append(m_const.group(1))
            if m_imp:
                imports.append(m_imp.group(1))
        elif ext == ".go":
            m_fn = re.match(r"^func\s+(?:\([^)]+\)\s+)?([A-Za-z0-9_]+)\s*\(", s)
            if m_fn:
                symbols.append(m_fn.group(1))
        elif ext == ".rs":
            m_fn = re.match(r"^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)", s)
            if m_fn:
                symbols.append(m_fn.group(1))
        elif ext == ".sol":
            m_fn = re.match(r"^function\s+([A-Za-z0-9_]+)\s*\(", s)
            if m_fn:
                symbols.append(m_fn.group(1))

    return {
        "symbols": list(dict.fromkeys(symbols))[:25],
        "imports": list(dict.fromkeys(imports))[:25],
    }


def detect_test_command(repo, context_files):
    test_paths = [c["path"] for c in context_files if "test" in c["path"].lower()]
    if os.path.exists(os.path.join(repo, "pyproject.toml")) or os.path.exists(os.path.join(repo, "pytest.ini")):
        target = " ".join(test_paths[:4]) if test_paths else ""
        return f"pytest {target} -q".strip()
    if any(p.endswith(".py") for p in test_paths):
        return f"python3 -m unittest discover -s tests" if os.path.isdir(os.path.join(repo, "tests")) else f"python3 -m unittest {' '.join(test_paths[:3])}"
    if os.path.exists(os.path.join(repo, "package.json")):
        return "npm test"
    if os.path.exists(os.path.join(repo, "go.mod")):
        return "go test ./..."
    if os.path.exists(os.path.join(repo, "Cargo.toml")):
        return "cargo test"
    return ""


def enrich_repo_analysis(repo, base, head, components, context_files):
    """Collects caller counts (blast radius) and git blame on removed lines per component."""
    enrichment = {}
    for comp in components:
        path = comp["path"]
        rc_b, before_src, _ = git_cmd(repo, "show", f"{base}:{path}")
        rc_a, after_src, _ = git_cmd(repo, "show", f"{head}:{path}")
        before_info = extract_symbols_and_imports(before_src if rc_b == 0 else "", path)
        after_info = extract_symbols_and_imports(after_src if rc_a == 0 else "", path)

        # Count callers across repo for top modified/present symbols
        target_syms = after_info["symbols"][:5] or before_info["symbols"][:5]
        caller_counts = {}
        total_callers = 0
        for sym in target_syms:
            if len(sym) < 3:
                continue
            rc_g, grep_out, _ = git_cmd(repo, "grep", "-l", sym)
            if rc_g == 0 and grep_out.strip():
                files_calling = [f for f in grep_out.strip().splitlines() if f != path]
                caller_counts[sym] = len(files_calling)
                total_callers = max(total_callers, len(files_calling))

        # Check git log context for this file prior to head
        rc_l, log_out, _ = git_cmd(repo, "log", "-n", "3", "--oneline", base, "--", path)
        recent_history = log_out.strip().splitlines() if rc_l == 0 and log_out.strip() else []

        enrichment[path] = {
            "beforeSymbols": before_info["symbols"],
            "afterSymbols": after_info["symbols"],
            "beforeImports": before_info["imports"],
            "afterImports": after_info["imports"],
            "callerCounts": caller_counts,
            "maxCallers": total_callers,
            "history": recent_history,
        }
    return enrichment


def evaluate_gates_from_disk(repo, out_dir, state):
    # Mirrors orchestrator/pcr.py stage1_done, stage2_done, stage3_done
    diff_md_path = os.path.join(out_dir, "diff.component.md")
    s1_ok, s1_why = False, "diff.component.md missing"
    if os.path.exists(diff_md_path):
        txt = open(diff_md_path, "r", encoding="utf-8").read()
        if "## Summary" not in txt:
            s1_why = "no ## Summary section"
        elif len(txt.split("## Summary", 1)[1].strip()) < 20:
            s1_why = "## Summary is empty (< 20 chars)"
        else:
            s1_ok, s1_why = True, "ok"

    pend = [c["path"] for c in state.get("components", []) if c.get("status") == "pending"]
    s2_ok = len(pend) == 0
    s2_why = "ok" if s2_ok else f"{len(pend)} pending"

    s3 = state.get("stage3") or {}
    missing = [k for k in ("cmd", "verdict") if not s3.get(k)]
    if missing:
        s3_ok, s3_why = False, f"missing {', '.join(missing)}"
    elif not s3.get("verified"):
        s3_ok, s3_why = False, "not verified (run verify3)"
    else:
        s3_ok, s3_why = True, "ok"

    return {
        "stage1": {"ok": s1_ok, "reason": s1_why},
        "stage2": {"ok": s2_ok, "reason": s2_why},
        "stage3": {"ok": s3_ok, "reason": s3_why},
        "allPassed": s1_ok and s2_ok and s3_ok,
    }


def assemble_session_payload(repo):
    repo = os.path.abspath(repo)
    od = os.path.join(repo, ".post-change-review")
    state_path = os.path.join(od, "state.json")
    if not os.path.exists(state_path):
        raise FileNotFoundError(f"No .post-change-review/state.json found in {repo}")

    state = json.load(open(state_path, "r", encoding="utf-8"))
    base = state["base"]
    head = state["head"]

    _, raw_diff, _ = git_cmd(repo, "diff", base, head, timeout=30)
    base_meta = get_commit_meta(repo, base)
    head_meta = get_commit_meta(repo, head)

    diff_md_path = os.path.join(od, "diff.component.md")
    diff_md = open(diff_md_path, "r", encoding="utf-8").read() if os.path.exists(diff_md_path) else ""

    report_md_path = os.path.join(od, "post-change-review.md")
    report_md = open(report_md_path, "r", encoding="utf-8").read() if os.path.exists(report_md_path) else ""

    enrichment = enrich_repo_analysis(repo, base, head, state.get("components", []), state.get("context_files", []))
    suggested_cmd = state.get("stage3", {}).get("cmd") or detect_test_command(repo, state.get("context_files", []))

    return {
        "sourceType": "server",
        "repo": repo,
        "repoName": os.path.basename(repo),
        "base": base,
        "head": head,
        "baseMeta": base_meta,
        "headMeta": head_meta,
        "generated": state.get("generated", ""),
        "components": state.get("components", []),
        "contextFiles": state.get("context_files", []),
        "stage3": state.get("stage3") or {"cmd": suggested_cmd, "verdict": "", "cov": "", "verified": False},
        "suggestedTestCmd": suggested_cmd,
        "rawDiff": raw_diff,
        "diffComponentMd": diff_md,
        "postChangeReviewMd": report_md,
        "enrichment": enrichment,
        "gates": evaluate_gates_from_disk(repo, od, state),
    }


def inspect_repo(repo_path):
    repo = os.path.abspath(os.path.expanduser(repo_path))
    if not os.path.isdir(repo):
        raise ValueError(f"Directory does not exist: {repo}")
    rc, top, err = git_cmd(repo, "rev-parse", "--show-toplevel")
    if rc != 0:
        raise ValueError(f"Not a git repository: {err.strip() or repo}")
    repo = top.strip()

    _, branch_out, _ = git_cmd(repo, "rev-parse", "--abbrev-ref", "HEAD")
    current_branch = branch_out.strip() or "HEAD"

    # Determine default base ref
    default_base = "HEAD~1"
    for cand in ("main", "master", "origin/main", "origin/master"):
        if cand != current_branch:
            rc_mb, mb_out, _ = git_cmd(repo, "merge-base", cand, "HEAD")
            if rc_mb == 0 and mb_out.strip():
                sh_mb = mb_out.strip()
                _, head_sha, _ = git_cmd(repo, "rev-parse", "HEAD")
                if sh_mb != head_sha.strip():
                    default_base = sh_mb[:10]
                    break

    _, log_out, _ = git_cmd(repo, "log", "-n", "15", "--format=%h|%s|%an|%ad", "--date=short")
    commits = []
    for line in log_out.strip().splitlines():
        parts = line.split("|", 3)
        if len(parts) == 4:
            commits.append({"short": parts[0], "subject": parts[1], "author": parts[2], "date": parts[3]})

    has_existing = os.path.exists(os.path.join(repo, ".post-change-review", "state.json"))
    return {
        "repo": repo,
        "repoName": os.path.basename(repo),
        "branch": current_branch,
        "suggestedBase": default_base,
        "suggestedHead": "HEAD",
        "recentCommits": commits,
        "hasExistingSession": has_existing,
    }


@functools.lru_cache(maxsize=1)
def github_token():
    tok = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if tok:
        return tok
    try:
        r = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, timeout=10)
        return r.stdout.strip() if r.returncode == 0 else ""
    except Exception:
        return ""


class StudioHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, default_repo=None, **kwargs):
        self.default_repo = default_repo
        super().__init__(*args, directory=APP_ROOT, **kwargs)

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            sys.stderr.write(f"[PCR API] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}\n")

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _send_json(self, status, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        return json.loads(raw or "{}")

    def _github_proxy(self, parsed):
        """Read-only GET proxy to api.github.com using the local GITHUB_TOKEN / `gh auth token`."""
        host = self.headers.get("Host", "").split(":")[0]
        origin = self.headers.get("Origin")
        if host not in ("127.0.0.1", "localhost") or (origin and urllib.parse.urlparse(origin).hostname not in ("127.0.0.1", "localhost")):
            return self._send_json(403, {"error": "Forbidden origin"})
        gh_path = parsed.path[len("/api/github/"):]
        if not gh_path.startswith("repos/"):
            return self._send_json(400, {"error": "Only /repos/ endpoints are proxied"})
        token = github_token()
        headers = {"Accept": self.headers.get("Accept", "application/vnd.github+json"), "User-Agent": "pcr-studio"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        url = "https://api.github.com/" + gh_path + ("?" + parsed.query if parsed.query else "")
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
                status, ctype, body = r.status, r.headers.get("Content-Type", "application/json"), r.read()
        except urllib.error.HTTPError as e:
            status, ctype, body = e.code, e.headers.get("Content-Type", "application/json"), e.read()
        except Exception as exc:
            return self._send_json(502, {"error": f"GitHub request failed: {exc}"})
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/github/"):
            return self._github_proxy(parsed)
        if parsed.path == "/api/health":
            info = {"ok": True, "mode": "server", "defaultRepo": self.default_repo, "githubProxy": bool(github_token())}
            if self.default_repo:
                try:
                    info["repoInfo"] = inspect_repo(self.default_repo)
                except Exception:
                    pass
            return self._send_json(200, info)

        if parsed.path == "/api/review/load":
            qs = urllib.parse.parse_qs(parsed.query)
            repo = qs.get("repo", [self.default_repo or "."])[0]
            try:
                payload = assemble_session_payload(repo)
                return self._send_json(200, payload)
            except Exception as exc:
                return self._send_json(400, {"error": str(exc)})

        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        try:
            body = self._read_json()
        except Exception as exc:
            return self._send_json(400, {"error": f"Invalid JSON: {exc}"})

        if parsed.path == "/api/repo/inspect":
            try:
                res = inspect_repo(body.get("repo") or self.default_repo or ".")
                return self._send_json(200, res)
            except Exception as exc:
                return self._send_json(400, {"error": str(exc)})

        if parsed.path == "/api/review/init":
            repo = os.path.abspath(os.path.expanduser(body.get("repo") or self.default_repo or "."))
            base = (body.get("base") or "HEAD~1").strip()
            head = (body.get("head") or "HEAD").strip()
            rc, out, err = run_cmd([sys.executable, PCR_SCRIPT, "init", repo, base, head], cwd=APP_ROOT)
            if rc != 0:
                return self._send_json(400, {"error": (err or out).strip() or "pcr.py init failed"})
            try:
                payload = assemble_session_payload(repo)
                return self._send_json(200, payload)
            except Exception as exc:
                return self._send_json(500, {"error": str(exc)})

        if parsed.path == "/api/review/stage1":
            repo = os.path.abspath(os.path.expanduser(body.get("repo") or self.default_repo or "."))
            od = os.path.join(repo, ".post-change-review")
            state_path = os.path.join(od, "state.json")
            if not os.path.exists(state_path):
                return self._send_json(400, {"error": "Session not initialized; run init first."})
            diff_md = body.get("diffComponentMd") or ""
            with open(os.path.join(od, "diff.component.md"), "w", encoding="utf-8") as f:
                f.write(diff_md)

            state = json.load(open(state_path, "r", encoding="utf-8"))
            if isinstance(body.get("components"), list):
                state["components"] = body["components"]
                json.dump(state, open(state_path, "w", encoding="utf-8"), indent=1)

            rc, gate_out, gate_err = run_cmd([sys.executable, PCR_SCRIPT, "gate", "2", "--repo", repo], cwd=APP_ROOT)
            return self._send_json(
                200,
                {
                    "ok": rc == 0,
                    "gateOutput": (gate_out or gate_err).strip(),
                    "gates": evaluate_gates_from_disk(repo, od, state),
                    "components": state["components"],
                },
            )

        if parsed.path == "/api/review/mark2":
            repo = os.path.abspath(os.path.expanduser(body.get("repo") or self.default_repo or "."))
            comp = body.get("component")
            skip = bool(body.get("skip"))
            note = body.get("note") or ""
            status = body.get("status")

            od = os.path.join(repo, ".post-change-review")
            state_path = os.path.join(od, "state.json")
            if status == "pending":
                state = json.load(open(state_path, "r", encoding="utf-8"))
                for c in state.get("components", []):
                    if c["path"] == comp:
                        c["status"] = "pending"
                json.dump(state, open(state_path, "w", encoding="utf-8"), indent=1)
                msg = f"Reset {comp} to pending"
            else:
                cmd = [sys.executable, PCR_SCRIPT, "mark", "2", comp, "--repo", repo, "--note", note]
                if skip:
                    cmd.append("--skip")
                rc, out, err = run_cmd(cmd, cwd=APP_ROOT)
                if rc != 0:
                    return self._send_json(400, {"error": (err or out).strip()})
                msg = out.strip()
                state = json.load(open(state_path, "r", encoding="utf-8"))

            return self._send_json(
                200,
                {
                    "ok": True,
                    "message": msg,
                    "components": state.get("components", []),
                    "gates": evaluate_gates_from_disk(repo, od, state),
                },
            )

        if parsed.path == "/api/review/stage3":
            repo = os.path.abspath(os.path.expanduser(body.get("repo") or self.default_repo or "."))
            cmd_str = (body.get("cmd") or "").strip()
            verdict = (body.get("verdict") or "Recorded").strip()
            cov = (body.get("cov") or "").strip()
            run_verify = bool(body.get("verify", True))

            if not cmd_str:
                return self._send_json(400, {"error": "Test command is required."})

            mark_cmd = [
                sys.executable,
                PCR_SCRIPT,
                "mark",
                "3",
                "--tests",
                verdict,
                "--cmd",
                cmd_str,
                "--cov",
                cov,
                "--repo",
                repo,
            ]
            rc_m, out_m, err_m = run_cmd(mark_cmd, cwd=APP_ROOT)
            if rc_m != 0:
                return self._send_json(400, {"error": (err_m or out_m).strip()})

            verify_output = out_m.strip()
            verify_ok = False
            if run_verify:
                rc_v, out_v, err_v = run_cmd(
                    [sys.executable, PCR_SCRIPT, "verify3", "--repo", repo, "--timeout", "120"],
                    cwd=APP_ROOT,
                    timeout=130,
                )
                verify_output = ((out_v or "") + "\n" + (err_v or "")).strip()
                verify_ok = rc_v == 0

            od = os.path.join(repo, ".post-change-review")
            state = json.load(open(os.path.join(od, "state.json"), "r", encoding="utf-8"))
            if verify_ok and state.get("stage3", {}).get("verify_tail"):
                state["stage3"]["verdict"] = state["stage3"]["verify_tail"]
                json.dump(state, open(os.path.join(od, "state.json"), "w", encoding="utf-8"), indent=1)

            return self._send_json(
                200,
                {
                    "ok": True,
                    "verified": verify_ok,
                    "output": verify_output,
                    "stage3": state.get("stage3", {}),
                    "gates": evaluate_gates_from_disk(repo, od, state),
                },
            )

        if parsed.path == "/api/review/report":
            repo = os.path.abspath(os.path.expanduser(body.get("repo") or self.default_repo or "."))
            od = os.path.join(repo, ".post-change-review")
            os.makedirs(od, exist_ok=True)
            report_md = body.get("postChangeReviewMd") or ""
            report_path = os.path.join(od, "post-change-review.md")
            with open(report_path, "w", encoding="utf-8") as f:
                f.write(report_md)
            rc_g, out_g, err_g = run_cmd([sys.executable, PCR_SCRIPT, "gate", "4", "--repo", repo], cwd=APP_ROOT)
            return self._send_json(
                200,
                {
                    "ok": True,
                    "savedTo": report_path,
                    "gate4Passed": rc_g == 0,
                    "gateMessage": (out_g or err_g).strip(),
                },
            )

        return self._send_json(404, {"error": f"Unknown endpoint {parsed.path}"})


def main():
    ap = argparse.ArgumentParser(description="Post-Code Review Studio — Local Git & PCR Server")
    ap.add_argument("--repo", default=None, help="Optional path to a target git repository")
    ap.add_argument("--host", default="127.0.0.1", help="Bind address (use 0.0.0.0 inside Docker)")
    ap.add_argument("--port", type=int, default=8420, help="HTTP port (default: 8420)")
    ap.add_argument("--open", action="store_true", help="Open browser on launch")
    args = ap.parse_args()

    default_repo = os.path.abspath(os.path.expanduser(args.repo)) if args.repo else None
    handler = functools.partial(StudioHandler, default_repo=default_repo)
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://{args.host if args.host != '0.0.0.0' else '127.0.0.1'}:{args.port}"
    print(f"Post-Code Review Studio running at {url}")
    if default_repo:
        print(f"Default repository: {default_repo}")
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
