#!/usr/bin/env python3
"""Local Git, Test-Evidence & Context Server for Post-Code Review Studio (v3).

Zero external Python dependencies (Python 3.9+ stdlib + git).
Designed for understanding, verifying, and learning from code changes:
  - Commit history selector ("1..N versions earlier" or custom commit range)
  - Live diffstat preview (files & +lines/-lines) BEFORE starting review
  - Read-only repo file/tree reader so the Co-Pilot Chat can inspect any file in the repo
  - Passive test/coverage/CI artifact discovery (reads existing logs, JUnit XML,
    coverage.xml, lcov.info, .github/workflows, test scripts — never forces user to run tests)

Usage:
  python3 server.py [--repo /path/to/git/repo] [--host 127.0.0.1] [--port 8420] [--open]
"""
import argparse
import functools
import glob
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
import xml.etree.ElementTree as ET

APP_ROOT = os.path.dirname(os.path.abspath(__file__))

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def run_cmd(cmd, cwd, timeout=25):
    try:
        proc = subprocess.run(
            cmd,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError as exc:
        return 127, "", f"Executable not found: {exc}"
    except subprocess.TimeoutExpired:
        return 124, "", f"Command timed out after {timeout}s"


def git_cmd(repo, *args, timeout=20):
    return run_cmd(["git", *args], cwd=repo, timeout=timeout)


def resolve_git_repo(path_str):
    cand = os.path.abspath(os.path.expanduser(path_str or "."))
    if not os.path.isdir(cand):
        raise ValueError(f"Directory does not exist: {cand}")
    rc, top, err = git_cmd(cand, "rev-parse", "--show-toplevel")
    if rc != 0:
        raise ValueError(f"Not a Git repository: {err.strip() or cand}")
    return top.strip()


def get_commit_history(repo, limit=30):
    """Returns recent commits on HEAD so user can pick 'N versions earlier'."""
    rc, branch_out, _ = git_cmd(repo, "rev-parse", "--abbrev-ref", "HEAD")
    branch = branch_out.strip() if rc == 0 else "HEAD"

    rc, log_out, err = git_cmd(
        repo,
        "log",
        f"-n{int(limit)}",
        "--format=%H|%h|%s|%an|%ad|%ar",
        "--date=short",
    )
    if rc != 0:
        raise ValueError(err.strip() or "Failed to read git log")

    commits = []
    for idx, line in enumerate(log_out.strip().splitlines()):
        parts = line.split("|", 5)
        while len(parts) < 6:
            parts.append("")
        commits.append(
            {
                "stepsBack": idx,
                "sha": parts[0],
                "short": parts[1],
                "subject": parts[2],
                "author": parts[3],
                "date": parts[4],
                "relTime": parts[5],
            }
        )

    # Check working tree uncommitted changes too
    _, status_out, _ = git_cmd(repo, "status", "--porcelain")
    dirty_count = len([l for l in status_out.splitlines() if l.strip()])

    return {
        "repo": repo,
        "repoName": os.path.basename(repo),
        "branch": branch,
        "commits": commits,
        "dirtyFilesCount": dirty_count,
    }


def preview_diff_range(repo, base, head="HEAD"):
    """Returns file list + additions/deletions + commit list between base and head before starting review."""
    if head == "WORKTREE":
        rc_ns, ns_out, err = git_cmd(repo, "diff", "--name-status", base)
        rc_num, num_out, _ = git_cmd(repo, "diff", "--numstat", base)
        commits_between = [{"short": "WORKTREE", "subject": "Uncommitted working tree changes", "author": "local", "date": "now"}]
    else:
        rc_ns, ns_out, err = git_cmd(repo, "diff", "--name-status", base, head)
        if rc_ns != 0:
            raise ValueError(err.strip() or f"Invalid range {base}..{head}")
        rc_num, num_out, _ = git_cmd(repo, "diff", "--numstat", base, head)
        _, log_out, _ = git_cmd(repo, "log", "--oneline", "--format=%h|%s|%an|%ad", "--date=short", f"{base}..{head}")
        commits_between = []
        for l in log_out.strip().splitlines():
            p = l.split("|", 3)
            if len(p) == 4:
                commits_between.append({"short": p[0], "subject": p[1], "author": p[2], "date": p[3]})

    status_map = {}
    for line in ns_out.strip().splitlines():
        parts = line.split("\t")
        if len(parts) >= 3 and parts[0].startswith("R"):
            status_map[parts[2]] = {"change": "R", "oldPath": parts[1]}
        elif len(parts) >= 2:
            status_map[parts[1]] = {"change": parts[0][0], "oldPath": parts[1]}

    files = []
    total_add = 0
    total_del = 0
    for line in num_out.strip().splitlines():
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        add_s, del_s, raw_path = parts[0], parts[1], parts[2]
        # Handle rename path formatting like src/{old => new}.py
        if "=>" in raw_path:
            raw_path = re.sub(r"\{[^}]*=>\s*([^}]*)\}", r"\1", raw_path).replace("//", "/")
            if " => " in raw_path:
                raw_path = raw_path.split(" => ")[-1]
        add_n = int(add_s) if add_s.isdigit() else 0
        del_n = int(del_s) if del_s.isdigit() else 0
        total_add += add_n
        total_del += del_n
        st = status_map.get(raw_path, {"change": "M", "oldPath": raw_path})
        files.append(
            {
                "path": raw_path,
                "oldPath": st["oldPath"],
                "change": st["change"],
                "additions": add_n,
                "deletions": del_n,
            }
        )

    return {
        "repo": repo,
        "repoName": os.path.basename(repo),
        "base": base,
        "head": head,
        "commitsCount": len(commits_between),
        "commits": commits_between,
        "filesCount": len(files),
        "totalAdditions": total_add,
        "totalDeletions": total_del,
        "files": files,
    }


def detect_repo_overview(repo):
    """Summarizes languages, frameworks, and top-level layout for unfamiliar reviewers & Co-Pilot context."""
    rc, tracked, _ = git_cmd(repo, "ls-files")
    file_list = tracked.strip().splitlines() if rc == 0 else []
    ext_counts = {}
    top_dirs = set()
    for f in file_list:
        if "/" in f:
            top_dirs.add(f.split("/", 1)[0])
        ext = os.path.splitext(f)[1].lower()
        if ext:
            ext_counts[ext] = ext_counts.get(ext, 0) + 1

    lang_map = {
        ".py": "Python",
        ".ts": "TypeScript",
        ".tsx": "TypeScript (React)",
        ".js": "JavaScript",
        ".jsx": "JavaScript (React)",
        ".go": "Go",
        ".rs": "Rust",
        ".java": "Java",
        ".sol": "Solidity",
        ".rb": "Ruby",
        ".cpp": "C++",
        ".c": "C",
        ".cs": "C#",
        ".vue": "Vue",
        ".svelte": "Svelte",
    }
    languages = []
    for ext, cnt in sorted(ext_counts.items(), key=lambda x: -x[1]):
        if ext in lang_map and lang_map[ext] not in languages:
            languages.append(lang_map[ext])

    manifests = [
        m
        for m in ("package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "pom.xml", "Makefile", "Dockerfile")
        if os.path.exists(os.path.join(repo, m))
    ]

    readme_excerpt = ""
    for rname in ("README.md", "README.rst", "README.txt", "README"):
        rp = os.path.join(repo, rname)
        if os.path.isfile(rp):
            try:
                readme_excerpt = open(rp, "r", encoding="utf-8", errors="replace").read(2400)
                break
            except Exception:
                pass

    return {
        "totalTrackedFiles": len(file_list),
        "languages": languages[:6],
        "topDirectories": sorted(top_dirs)[:18],
        "manifests": manifests,
        "readmeExcerpt": readme_excerpt,
        "sampleTree": file_list[:160],
    }


def parse_junit_xml(xml_path):
    try:
        tree = ET.parse(xml_path)
        root = tree.getroot()
        suites = [root] if root.tag == "testsuite" else root.findall(".//testsuite")
        if not suites and root.tag == "testsuites":
            suites = [root]
        tests = failures = errors = skipped = 0
        time_sec = 0.0
        failed_cases = []
        for s in suites:
            tests += int(s.attrib.get("tests", 0))
            failures += int(s.attrib.get("failures", 0))
            errors += int(s.attrib.get("errors", 0))
            skipped += int(s.attrib.get("skipped", 0))
            try:
                time_sec += float(s.attrib.get("time", 0))
            except ValueError:
                pass
        for tc in root.findall(".//testcase"):
            fail_el = tc.find("failure") or tc.find("error")
            if fail_el is not None:
                failed_cases.append(
                    {
                        "name": f"{tc.attrib.get('classname', '')}.{tc.attrib.get('name', '')}".strip("."),
                        "message": (fail_el.attrib.get("message") or (fail_el.text or "")[:200]).strip(),
                    }
                )
        passed = max(0, tests - failures - errors - skipped)
        return {
            "kind": "junit",
            "file": xml_path,
            "total": tests,
            "passed": passed,
            "failed": failures + errors,
            "skipped": skipped,
            "durationSec": round(time_sec, 2),
            "failedCases": failed_cases[:10],
        }
    except Exception:
        return None


def parse_coverage_xml(xml_path):
    try:
        tree = ET.parse(xml_path)
        root = tree.getroot()
        line_rate = root.attrib.get("line-rate")
        pct = round(float(line_rate) * 100, 1) if line_rate is not None else None
        per_file = {}
        for cls in root.findall(".//class"):
            fn = cls.attrib.get("filename")
            lr = cls.attrib.get("line-rate")
            if fn and lr is not None:
                per_file[fn] = round(float(lr) * 100, 1)
        return {"kind": "coverage-xml", "file": xml_path, "overallPct": pct, "perFile": per_file}
    except Exception:
        return None


def parse_lcov(lcov_path):
    try:
        txt = open(lcov_path, "r", encoding="utf-8", errors="replace").read()
        per_file = {}
        cur = None
        lf = lh = total_lf = total_lh = 0
        for line in txt.splitlines():
            if line.startswith("SF:"):
                cur = line[3:].strip()
                lf = lh = 0
            elif line.startswith("LF:"):
                lf = int(line[3:].strip() or 0)
            elif line.startswith("LH:"):
                lh = int(line[3:].strip() or 0)
            elif line.startswith("end_of_record") and cur:
                total_lf += lf
                total_lh += lh
                if lf > 0:
                    per_file[cur] = round((lh / lf) * 100, 1)
                cur = None
        overall = round((total_lh / total_lf) * 100, 1) if total_lf > 0 else None
        return {"kind": "lcov", "file": lcov_path, "overallPct": overall, "perFile": per_file}
    except Exception:
        return None


def discover_passive_test_evidence(repo):
    """Passively inspects the repository for existing test reports, coverage artifacts, CI configs, and agent logs."""
    reports = []
    coverage = []
    ci_workflows = []
    logs = []

    # 1. JUnit / test result XMLs
    for pat in ("**/junit*.xml", "**/test-results/**/*.xml", "**/pytest*.xml", "test-report.xml"):
        for p in glob.glob(os.path.join(repo, pat), recursive=True)[:6]:
            parsed = parse_junit_xml(p)
            if parsed:
                parsed["file"] = os.path.relpath(p, repo)
                reports.append(parsed)

    # 2. Coverage XML / LCOV / JSON summary
    for pat in ("coverage.xml", "**/coverage.xml", "**/cobertura*.xml"):
        for p in glob.glob(os.path.join(repo, pat), recursive=True)[:4]:
            parsed = parse_coverage_xml(p)
            if parsed:
                parsed["file"] = os.path.relpath(p, repo)
                coverage.append(parsed)

    for pat in ("lcov.info", "**/lcov.info", "coverage/lcov.info"):
        for p in glob.glob(os.path.join(repo, pat), recursive=True)[:4]:
            parsed = parse_lcov(p)
            if parsed:
                parsed["file"] = os.path.relpath(p, repo)
                coverage.append(parsed)

    # 3. Existing PCR state.json if an AI agent recorded Stage 3 earlier
    pcr_state = os.path.join(repo, ".post-change-review", "state.json")
    agent_recorded = None
    if os.path.isfile(pcr_state):
        try:
            st = json.load(open(pcr_state, "r", encoding="utf-8"))
            if st.get("stage3"):
                agent_recorded = st["stage3"]
        except Exception:
            pass

    # 4. CI/CD workflow definitions (.github/workflows, .gitlab-ci.yml)
    wf_dir = os.path.join(repo, ".github", "workflows")
    if os.path.isdir(wf_dir):
        for fn in sorted(os.listdir(wf_dir)):
            if fn.endswith((".yml", ".yaml")):
                fp = os.path.join(wf_dir, fn)
                txt = open(fp, "r", encoding="utf-8", errors="replace").read(8000)
                run_cmds = [m.group(1).strip() for m in re.finditer(r"^\s*run:\s*(.+)$", txt, re.MULTILINE)]
                ci_workflows.append(
                    {
                        "file": f".github/workflows/{fn}",
                        "commands": [c for c in run_cmds if c and not c.startswith("|")][:8],
                    }
                )
    gitlab_ci = os.path.join(repo, ".gitlab-ci.yml")
    if os.path.isfile(gitlab_ci):
        ci_workflows.append({"file": ".gitlab-ci.yml", "commands": []})

    # 5. Any recent test log files
    for pat in ("*test*.log", "pytest.log", ".post-change-review/*.log", "logs/*test*.log"):
        for p in glob.glob(os.path.join(repo, pat))[:4]:
            if os.path.isfile(p):
                tail = open(p, "r", encoding="utf-8", errors="replace").read()[-2500:]
                logs.append({"file": os.path.relpath(p, repo), "excerpt": tail})

    return {
        "reports": reports,
        "coverage": coverage,
        "agentRecorded": agent_recorded,
        "ciWorkflows": ci_workflows,
        "logs": logs,
    }


def load_full_review_bundle(repo, base, head="HEAD"):
    preview = preview_diff_range(repo, base, head)
    if head == "WORKTREE":
        _, raw_diff, _ = git_cmd(repo, "diff", base, timeout=30)
    else:
        _, raw_diff, _ = git_cmd(repo, "diff", base, head, timeout=30)

    # Fetch full HEAD (or worktree) contents of changed non-binary files (up to 15 files) for rich explanations & Q&A
    file_contexts = {}
    for f in preview["files"][:18]:
        path = f["path"]
        if f["change"] == "D":
            continue
        if head == "WORKTREE":
            disk_p = os.path.join(repo, path)
            if os.path.isfile(disk_p):
                try:
                    file_contexts[path] = open(disk_p, "r", encoding="utf-8", errors="replace").read(18000)
                except Exception:
                    pass
        else:
            rc, content, _ = git_cmd(repo, "show", f"{head}:{path}")
            if rc == 0:
                file_contexts[path] = content[:18000]

    return {
        "sourceType": "local-git",
        "preview": preview,
        "rawDiff": raw_diff,
        "repoOverview": detect_repo_overview(repo),
        "testEvidence": discover_passive_test_evidence(repo),
        "fileContexts": file_contexts,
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
            sys.stderr.write(f"[Studio] {self.command} {self.path}\n")

    def _send_json(self, status, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        n = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(n).decode("utf-8") if n > 0 else "{}"
        return json.loads(raw or "{}")

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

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

    def _bedrock_proxy(self, body):
        """Forward a Bedrock Converse call (browsers can't call bedrock-runtime directly: no CORS)."""
        host = self.headers.get("Host", "").split(":")[0]
        origin = self.headers.get("Origin")
        if host not in ("127.0.0.1", "localhost") or (origin and urllib.parse.urlparse(origin).hostname not in ("127.0.0.1", "localhost")):
            return self._send_json(403, {"error": "Forbidden origin"})
        endpoint = (body.get("endpoint") or "").strip().rstrip("/")
        model = (body.get("model") or "").strip()
        token = (body.get("token") or "").strip()
        if not re.fullmatch(r"https://bedrock-runtime(-fips)?\.[a-z0-9-]+\.amazonaws\.com(\.cn)?", endpoint):
            return self._send_json(400, {"error": "Endpoint must look like https://bedrock-runtime.<region>.amazonaws.com"})
        if not model or not token:
            return self._send_json(400, {"error": "Model ID and Bedrock API key are required"})
        url = f"{endpoint}/model/{urllib.parse.quote(model, safe='')}/converse"
        req = urllib.request.Request(
            url,
            data=json.dumps(body.get("payload") or {}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json", "Authorization": f"Bearer {token}"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        except Exception as exc:
            return self._send_json(502, {"error": f"Bedrock request failed: {exc}"})
        try:
            return self._send_json(status, json.loads(raw.decode("utf-8")))
        except Exception:
            return self._send_json(status, {"error": raw.decode("utf-8", "replace")[:300]})

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)

        if parsed.path.startswith("/api/github/"):
            return self._github_proxy(parsed)

        if parsed.path == "/api/health":
            resp = {"ok": True, "defaultRepo": self.default_repo, "githubProxy": bool(github_token())}
            if self.default_repo:
                try:
                    repo = resolve_git_repo(self.default_repo)
                    resp["history"] = get_commit_history(repo, limit=30)
                except Exception as exc:
                    resp["repoError"] = str(exc)
            return self._send_json(200, resp)

        if parsed.path == "/api/repo/file":
            try:
                repo = resolve_git_repo(qs.get("repo", [self.default_repo or "."])[0])
                rel_path = qs.get("path", [""])[0]
                ref = qs.get("ref", ["HEAD"])[0]
                if not rel_path or ".." in rel_path.split("/"):
                    return self._send_json(400, {"error": "Invalid file path"})
                if ref == "WORKTREE":
                    full_p = os.path.join(repo, rel_path)
                    content = open(full_p, "r", encoding="utf-8", errors="replace").read(40000)
                else:
                    rc, content, err = git_cmd(repo, "show", f"{ref}:{rel_path}")
                    if rc != 0:
                        return self._send_json(404, {"error": err.strip() or "File not found at ref"})
                    content = content[:40000]
                return self._send_json(200, {"path": rel_path, "ref": ref, "content": content})
            except Exception as exc:
                return self._send_json(400, {"error": str(exc)})

        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        try:
            body = self._read_json()
        except Exception as exc:
            return self._send_json(400, {"error": f"Bad JSON: {exc}"})

        if parsed.path == "/api/llm/bedrock":
            return self._bedrock_proxy(body)

        if parsed.path == "/api/repo/history":
            try:
                repo = resolve_git_repo(body.get("repo") or self.default_repo or ".")
                limit = int(body.get("limit") or 30)
                return self._send_json(200, get_commit_history(repo, limit=limit))
            except Exception as exc:
                return self._send_json(400, {"error": str(exc)})

        if parsed.path == "/api/repo/preview":
            try:
                repo = resolve_git_repo(body.get("repo") or self.default_repo or ".")
                base = (body.get("base") or "HEAD~1").strip()
                head = (body.get("head") or "HEAD").strip()
                return self._send_json(200, preview_diff_range(repo, base, head))
            except Exception as exc:
                return self._send_json(400, {"error": str(exc)})

        if parsed.path == "/api/repo/load":
            try:
                repo = resolve_git_repo(body.get("repo") or self.default_repo or ".")
                base = (body.get("base") or "HEAD~1").strip()
                head = (body.get("head") or "HEAD").strip()
                return self._send_json(200, load_full_review_bundle(repo, base, head))
            except Exception as exc:
                return self._send_json(400, {"error": str(exc)})

        return self._send_json(404, {"error": f"Unknown route {parsed.path}"})


def main():
    ap = argparse.ArgumentParser(description="Post-Code Review Studio v3 — Local Git & Learning Companion Server")
    ap.add_argument("--repo", default=".", help="Path to target Git repository (default: current directory)")
    ap.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    ap.add_argument("--port", type=int, default=8420, help="Port (default: 8420)")
    ap.add_argument("--open", action="store_true", help="Open browser automatically")
    args = ap.parse_args()

    default_repo = os.path.abspath(os.path.expanduser(args.repo)) if args.repo else None
    handler = functools.partial(StudioHandler, default_repo=default_repo)
    srv = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://{args.host if args.host != '0.0.0.0' else '127.0.0.1'}:{args.port}"
    print(f"Code Review Studio v3 running at {url}")
    if default_repo:
        print(f"Target repository: {default_repo}")
    if args.open:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")


if __name__ == "__main__":
    main()
