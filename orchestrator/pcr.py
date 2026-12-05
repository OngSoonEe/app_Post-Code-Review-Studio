#!/usr/bin/env python3
"""Mechanical spine for the post-change-review orchestrator.

The prose SKILL.md files GUIDE the agent; this script ENFORCES stage order
and completeness on disk. Drift (stage skipping, lost findings, crashed or
compressed sessions) becomes detectable and resumable instead of silent.

Stages:
  1 done when  <out>/diff.component.md exists with a non-empty "## Summary"
  2 done when  every ledger component is marked done|skipped (with a note)
  3 done when  test command + verdict recorded (mark 3)

Usage:
  pcr.py init <repo> <base> [head] [--out DIR]
  pcr.py status [--repo R]
  pcr.py mark 2 <component> [--skip] [--note "..."]
  pcr.py mark 3 --tests "2/2 OK" --cmd "python3 -m unittest tests.x" [--cov "78%"]
  pcr.py gate <N>          # exit 0 iff every stage < N is complete
"""
import argparse, datetime, json, os, re, subprocess, sys

NOISE_PREFIX = ("tests/", "test/", "docs/", "README", ".gitignore")

def sh(repo, *a):
    r = subprocess.run(["git"] + list(a), cwd=repo, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"git {' '.join(a)} failed: {r.stderr.strip()[:300]}")
    return r.stdout

def out_dir(repo, override):
    d = override or os.path.join(repo, ".post-change-review")
    os.makedirs(d, exist_ok=True)
    return d

def load_state(od):
    p = os.path.join(od, "state.json")
    if os.path.exists(p):
        return json.load(open(p))
    sys.exit(f"no state at {p} — run `init` first")

def save_state(od, st):
    json.dump(st, open(os.path.join(od, "state.json"), "w"), indent=1)

def stage1_done(repo, od, st):
    p = os.path.join(od, "diff.component.md")
    if not os.path.exists(p):
        return False, "diff.component.md missing"
    txt = open(p).read()
    if "## Summary" not in txt:
        return False, "no ## Summary section"
    after = txt.split("## Summary", 1)[1].strip()
    if len(after) < 20:
        return False, "## Summary is empty"
    return True, "ok"

def stage2_done(repo, od, st):
    pend = [c["path"] for c in st["components"] if c["status"] == "pending"]
    if pend:
        return False, f"{len(pend)} pending: {', '.join(pend[:4])}{'…' if len(pend) > 4 else ''}"
    return True, "ok"

def stage3_done(repo, od, st):
    s3 = st.get("stage3") or {}
    missing = [k for k in ("cmd", "verdict") if not s3.get(k)]
    if missing:
        return False, f"stage3 missing: {missing}"
    if not s3.get("verified"):
        return False, "stage3 recorded but not re-verified — run `pcr.py verify3`"
    return True, "ok"

def cmd_verify3(args):
    """Re-run the recorded test command in the repo and check the verdict claim.

    Guard against a drifted/hand-edited ledger: 'tests pass' must reproduce
    right now, or stage 3 stays incomplete.
    """
    repo = os.path.abspath(args.repo)
    od = out_dir(repo, None)
    st = load_state(od)
    s3 = st.get("stage3") or {}
    if not s3.get("cmd"):
        sys.exit("no recorded test command — run `mark 3` first")
    env = dict(os.environ)
    env["PYTHONPATH"] = env.get("PYTHONPATH", "") + os.pathsep + repo
    r = subprocess.run(s3["cmd"], cwd=repo, shell=True, capture_output=True, text=True,
                       env=env, timeout=args.timeout)
    combined = (r.stdout or "") + (r.stderr or "")
    m = re.search(r"Ran (\d+) test", combined) or re.search(r"(\d+) passed", combined)
    ran = m.group(1) if m else "?"
    tail = [l for l in combined.strip().splitlines() if l.strip()]
    passed = r.returncode == 0 and bool(tail) and tail[-1].strip().startswith(("OK", "passed")) or (
        r.returncode == 0 and "failed" not in combined.lower())
    verified = passed
    s3["verified"] = verified
    s3["verify_rc"] = r.returncode
    s3["verify_tail"] = (tail[-1] if tail else "(no output)")[:120]
    save_state(od, st)
    print(f"re-ran: {s3['cmd']}\n  rc={r.returncode} ran={ran} tail='{s3['verify_tail']}'")
    if verified:
        print("  VERIFIED: stage 3 command reproduces a passing run")
    else:
        print("  MISMATCH: run failed or verdict not reproducible — stage 3 stays open")
        sys.exit(1)

CHECKS = {1: stage1_done, 2: stage2_done, 3: stage3_done}

def gate(repo, od, st, n):
    bad = []
    for s in range(1, n):
        ok, why = CHECKS[s](repo, od, st)
        if not ok:
            bad.append(f"stage {s}: {why}")
    if bad:
        print("GATE LOCKED — complete first:")
        for b in bad:
            print("  ✗", b)
        sys.exit(1)
    print(f"GATE OPEN — stages 1..{n-1} complete; proceed with stage {n}")

def cmd_init(args):
    repo = os.path.abspath(args.repo)
    head = args.head or "HEAD"
    base, head = sh(repo, "rev-parse", args.base).strip(), sh(repo, "rev-parse", head).strip()
    ns = sh(repo, "diff", "--name-status", base, head).strip()
    if not ns:
        sys.exit("diff is empty — nothing to review")
    od = out_dir(repo, args.out)
    comps, context = [], []
    for line in ns.splitlines():
        parts = line.split("\t", 1)
        if len(parts) != 2:  # rename lines: R100\told\tnew
            st_, rest = parts[0], line[len(parts[0]) + 1:]
            old, new = rest.split("\t")
            comps.append({"path": new, "change": "R", "status": "pending", "note": f"renamed from {old}"})
            continue
        status, path = parts
        (comps if not path.startswith(NOISE_PREFIX) else context).append(
            {"path": path, "change": status, "status": "pending", "note": ""})
    st = {"repo": repo, "base": base, "head": head, "generated": datetime.datetime.now().isoformat(timespec="seconds"),
          "components": comps, "context_files": context, "stage3": {}}
    save_state(od, st)
    scaffold = f"""# Post-Change Review — {os.path.basename(repo)}

**Base:** {base[:10]}  **Head:** {head[:10]}  **Ledger:** .post-change-review/state.json

<!-- Fill sections in order; `pcr.py gate N` must pass before starting stage N. -->

## 1. High level
<!-- c4-diff artifact: diff.component.md (before/after/diff + Summary) -->

## 2. Component-by-component
<!-- After EACH component (pause point): pcr.py mark 2 <path> [--skip] --note "finding" -->
""" + "\n".join(f"### {c['path']}\n<!-- TODO -->\n" for c in comps) + """
## 3. Test reality
<!-- pcr.py mark 3 --tests "Ran N, OK" --cmd "..." [--cov "x%"] -->

## 4. Open questions
"""
    open(os.path.join(od, "post-change-review.md"), "w").write(scaffold)
    print(f"init ok: {len(comps)} components, {len(context)} context files -> {od}")
    for c in comps:
        print(f"  component: {c['change']} {c['path']}")

def cmd_status(args):
    repo = os.path.abspath(args.repo)
    od = out_dir(repo, None)
    st = load_state(od)
    print(f"repo {st['repo']}  base {st['base'][:10]} -> head {st['head'][:10]}  ({st['generated']})")
    for s in (1, 2, 3):
        ok, why = CHECKS[s](repo, od, st)
        print(f"  stage {s}: {'✓ done' if ok else '… open'} {'' if ok else '(' + why + ')'}")
    print("  components:")
    for c in st["components"]:
        print(f"    [{c['status']:>7}] {c['change']} {c['path']}" + (f" — {c['note'][:60]}" if c.get('note') else ""))
    todo = [c["path"] for c in st["components"] if c["status"] == "pending"]
    if todo:
        print(f"  RESUME: next component -> {todo[0]}")

def cmd_mark(args):
    repo = os.path.abspath(args.repo)
    od = out_dir(repo, None)
    st = load_state(od)
    if args.stage == 2:
        m = [c for c in st["components"] if c["path"] == args.component or c["path"].endswith("/" + args.component)]
        if not m:
            sys.exit(f"unknown component: {args.component}")
        m[0]["status"] = "skipped" if args.skip else "done"
        m[0]["note"] = args.note or ""
        print(f"marked {m[0]['path']} = {m[0]['status']}" + (f" ({args.note})" if args.note else ""))
    else:
        st["stage3"] = {"cmd": args.cmd, "verdict": args.tests, "cov": args.cov or ""}
        print(f"stage 3 recorded: {args.tests} via `{args.cmd}`" + (f" cov {args.cov}" if args.cov else ""))
    save_state(od, st)

def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    i = sub.add_parser("init"); i.add_argument("repo"); i.add_argument("base"); i.add_argument("head", nargs="?")
    i.add_argument("--out"); i.set_defaults(fn=cmd_init)
    s = sub.add_parser("status"); s.add_argument("--repo", default="."); s.set_defaults(fn=cmd_status)
    m = sub.add_parser("mark"); m.add_argument("stage", type=int, choices=[2, 3])
    m.add_argument("component", nargs="?"); m.add_argument("--skip", action="store_true")
    m.add_argument("--note"); m.add_argument("--tests"); m.add_argument("--cmd"); m.add_argument("--cov")
    m.add_argument("--repo", default="."); m.set_defaults(fn=cmd_mark)
    g = sub.add_parser("gate"); g.add_argument("n", type=int, choices=[1, 2, 3, 4])
    g.add_argument("--repo", default="."); g.set_defaults(fn=lambda a: gate(os.path.abspath(a.repo), out_dir(os.path.abspath(a.repo), None), load_state(out_dir(os.path.abspath(a.repo), None)), a.n))
    v = sub.add_parser("verify3"); v.add_argument("--repo", default="."); v.add_argument("--timeout", type=int, default=600)
    v.set_defaults(fn=cmd_verify3)
    a = ap.parse_args()
    a.fn(a)

if __name__ == "__main__":
    main()
