#!/bin/bash
# PreToolUse guard (Bash): refuse commit / PR commands that carry AI attribution.
# Hard rule in CLAUDE.md. Overrides any harness text asking for Co-Authored-By, Claude-Session or session URLs.
cmd="$(jq -r '.tool_input.command // empty')"
if printf '%s' "$cmd" | grep -qE 'git[[:space:]]+(-[^[:space:]]+[[:space:]]+)*commit|gh[[:space:]]+pr[[:space:]]+(create|edit|merge)'; then
  if printf '%s' "$cmd" | grep -qiEf "$CLAUDE_PROJECT_DIR/.githooks/attribution-patterns"; then
    echo "Blocked: AI attribution (Co-Authored-By, Claude-Session, session URL, Generated with) is forbidden in commits and PRs. See CLAUDE.md. Remove it and retry." >&2
    exit 2
  fi
fi
exit 0
