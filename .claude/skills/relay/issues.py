#!/usr/bin/env python3
"""Which issues a relay can take, and in what order. Reads GitHub through `gh`; changes nothing.

issues.py 91 92 94   those issues, each replaced by its open sub-issues if it has any
issues.py            suggests the lowest issue ready to be developed, or whatever blocks it
"""

import json
import subprocess
import sys

READY = "ready-for-agent"


def gh(path):
    run = subprocess.run(
        ["gh", "api", "--paginate", "--jq", ".[]", f"repos/{{owner}}/{{repo}}/{path}"], capture_output=True, text=True,
    )
    if run.returncode:
        sys.exit(f"gh api {path}: {run.stderr.strip()}")
    return [json.loads(line) for line in run.stdout.splitlines() if line]


def load():
    """Every open issue: its title, labels, and the numbers of its open sub-issues and open blockers."""
    issues = {}
    for raw in gh("issues?state=open&per_page=100"):
        if raw.get("pull_request"):
            continue
        n = raw["number"]
        subs = raw.get("sub_issues_summary") or {}
        deps = raw.get("issue_dependencies_summary") or {}
        issues[n] = {
            "title": raw["title"],
            "ready": READY in [label["name"] for label in raw["labels"]],
            "subs": open_numbers(f"issues/{n}/sub_issues") if subs.get("total", 0) > subs.get("completed", 0) else [],
            "blockers": open_numbers(f"issues/{n}/dependencies/blocked_by") if deps.get("blocked_by") else [],
        }
    return issues


def open_numbers(path):
    return sorted(raw["number"] for raw in gh(path) if raw["state"] == "open")


def leaves(issues, n, seen=frozenset()):
    """What there is to implement in an issue: its open sub-issues, or itself if it has none."""
    subs = issues[n]["subs"] if n in issues else []
    if not subs or n in seen:
        return {n}
    return set().union(*(leaves(issues, sub, seen | {n}) for sub in subs))


def plan(issues, numbers):
    """The issues a relay of `numbers` can implement, in order, and those it can't, with the reason."""
    left_out, warnings, todo = {}, [], set()
    for n in numbers:
        if n not in issues:
            left_out[n] = {"reason": "not an open issue"}
            continue
        todo |= leaves(issues, n)
        outside = [b for b in issues[n]["blockers"] if issues[n]["subs"] and not leaves(issues, b) <= todo]
        if outside:
            warnings.append(f"#{n} itself is blocked by {outside}, although its sub-issues may not be")
    waits = {n: set().union(*(leaves(issues, b) for b in issues[n]["blockers"])) for n in todo if n in issues}
    for n in sorted(todo):
        if n not in issues:
            left_out[n] = {"reason": "not an open issue"}
        elif not issues[n]["ready"]:
            left_out[n] = {"reason": f"not labelled {READY}"}
    todo -= left_out.keys()

    order = []
    while True:
        free = sorted(n for n in todo if waits[n] <= set(order))
        if not free:
            break
        order.append(free[0])
        todo.remove(free[0])
    for n in sorted(todo):
        left_out[n] = {"reason": "blocked", "blocked_by": sorted(waits[n] - set(order))}

    return {
        "order": [told(issues, n) for n in order],
        "left_out": [told(issues, n) | why for n, why in sorted(left_out.items())],
        "warnings": warnings,
    }


def told(issues, n):
    issue = issues.get(n)
    parents = [p for p, other in issues.items() if n in other["subs"]]
    return {"number": n, "title": issue["title"] if issue else None, "parent": parents[0] if parents else None,
            "blocked_by": issue["blockers"] if issue else []}


def startable(issues, n, path=()):
    """The path from an issue, through what blocks it, to one that can start now; None if there is no such path."""
    if n not in issues or n in path:
        return None
    path = (*path, n)
    blockers = issues[n]["blockers"]
    if not blockers:
        found = plan(issues, [n])
        if found["order"]:
            return path
        blockers = [b for out in found["left_out"] for b in out["blocked_by"]]
    for blocker in sorted(blockers):
        found = startable(issues, blocker, path)
        if found:
            return found
    return None


def suggest(issues):
    dead_ends = []
    for n in sorted(n for n, issue in issues.items() if issue["ready"]):
        path = startable(issues, n)
        if path:
            return {"suggestion": told(issues, path[-1]), "path": list(path), "dead_ends": dead_ends,
                    **plan(issues, [path[-1]])}
        dead_ends.append(told(issues, n))
    return {"suggestion": None, "dead_ends": dead_ends}


if __name__ == "__main__":
    try:
        wanted = [int(arg.lstrip("#")) for arg in sys.argv[1:]]
    except ValueError:
        sys.exit(__doc__)
    open_issues = load()
    print(json.dumps(plan(open_issues, wanted) if wanted else suggest(open_issues), indent=1, ensure_ascii=False))
