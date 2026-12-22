"""PreToolUse hook for Bash commands in the 3D Web Game Studio Workflow.

Enforces clean tool usage so models do not burn turns patching `src/` with
inline python/sed heredocs or dumping entire source files via `cat`.
Exit 0 = allow; exit 2 (with stderr reason) = block and redirect to Edit/Read.
"""

from __future__ import annotations

import json
import re
import sys

# Patterns that mutate project source files via shell instead of Edit/Write.
MUTATE_SRC_PATTERNS = [
    re.compile(r"\bpython3?\b[^\n]*\b(src[/\\]|docs[/\\]PRD\.md)", re.IGNORECASE),
    re.compile(r"\bsed\s+-i\b[^\n]*\b(src[/\\]|docs[/\\])", re.IGNORECASE),
    re.compile(r"\bperl\s+-[a-z]*i\b[^\n]*\b(src[/\\]|docs[/\\])", re.IGNORECASE),
    re.compile(r"(?:^|[;&|]\s*)(?:cat|echo|printf)\b[^\n]*>{1,2}\s*['\"]?src[/\\]", re.IGNORECASE),
    re.compile(r"\bnode\s+-e\b[^\n]*writeFileSync[^\n]*src[/\\]", re.IGNORECASE),
]

# Patterns that abuse Bash to read single source files instead of Read/Grep.
RAW_CAT_SRC = re.compile(r"^\s*cat\s+['\"]?(?:src|docs)[/\\][^\s;|&><]+['\"]?\s*$")


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return 0

    if payload.get("tool_name") != "Bash":
        return 0
    tool_input = payload.get("tool_input") or {}
    cmd = str(tool_input.get("command") or "")
    if not cmd.strip():
        return 0

    for pat in MUTATE_SRC_PATTERNS:
        if pat.search(cmd):
            print(
                "Blocked by workflow hook: do not modify `src/` or `docs/` via Bash "
                "(python/sed/cat redirection). Use the `Edit` or `Write` tool instead.",
                file=sys.stderr,
            )
            return 2

    if RAW_CAT_SRC.match(cmd):
        print(
            "Blocked by workflow hook: use the `Read` tool (with line ranges) instead of "
            "`cat` to inspect source or doc files.",
            file=sys.stderr,
        )
        return 2

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
