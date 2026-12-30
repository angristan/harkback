"""Read Claude Code project transcripts."""

import json
from pathlib import Path

from transcript import branch, hidden, transcripts, visible_text

INJECTED = (
    "<command-",
    "<local-command-",
    "<bash-",
    "<task-notification>",
    "<system-reminder>",
    "[Request interrupted by user",
    "This session is being continued from a previous conversation",
)


def message(row):
    role = row["type"]
    if role not in ("user", "assistant") or hidden(row):
        return None
    if row.get("isMeta") or row.get("isCompactSummary") or row.get("isApiErrorMessage"):
        return None
    data = row["message"]
    if data["role"] != role or data.get("model") == "<synthetic>":
        return None
    text = visible_text(data)
    if not text.strip():
        return None
    if role == "user":
        # Tool results can include sibling text. Other injected entries
        # (skills, task notifications) can look exactly like user prompts.
        if {"toolUseResult", "sourceToolAssistantUUID", "sourceToolUseID"} & row.keys():
            return None
        content = data["content"]
        if isinstance(content, list) and any(
            p["type"] == "tool_result" for p in content
        ):
            return None
        origin = (row.get("origin") or {}).get("kind")
        if origin not in (None, "human") or row.get("promptSource") == "system":
            return None
        if origin is None and text.lstrip().startswith(INJECTED):
            return None
    return row["uuid"], role, text, row.get("timestamp")


def transcript(lines):
    nodes = {}
    session = None
    for line in lines:
        row = json.loads(line)
        if "uuid" not in row or row.get("isSidechain") or row.get("agentId"):
            continue
        if row["type"] in ("user", "assistant"):
            if session is not None and row["sessionId"] != session:
                raise ValueError("multiple Claude session IDs")
            session = row["sessionId"]
        elif "parentUuid" not in row and "logicalParentUuid" not in row:
            continue
        key = row["uuid"]
        if key in nodes:
            raise ValueError("duplicate Claude entry ID")
        # A compact boundary starts a new context but retains a logical
        # link to the original conversation before the generated summary.
        parent = row.get("parentUuid") or row.get("logicalParentUuid")
        nodes[key] = parent, message(row)
    if session is not None:
        return session, branch(nodes)


def sessions(root: Path):
    for path in transcripts(root):
        with path.open("rb") as lines:
            if result := transcript(lines):
                yield result
