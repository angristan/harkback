"""Read Pi session trees, including legacy linear transcripts."""

import json
from pathlib import Path

from transcript import branch, hidden, transcripts, visible_text


def transcript(lines):
    """Keep disconnected runs separate when the file is otherwise linear."""
    header = json.loads(next(lines, "{}"))
    if header.get("type") != "session" or header.get("version", 1) not in (1, 2, 3):
        raise ValueError("unsupported Pi session header")
    if header.get("isSubagent") or header.get("agentId"):
        return

    legacy = header.get("version", 1) == 1
    nodes = {}
    for number, line in enumerate(lines, 2):
        row = json.loads(line)
        if legacy:
            key, parent = f"record:{number}", next(reversed(nodes), None)
        else:
            key, parent = row["id"], row["parentId"]
        if key in nodes:
            raise ValueError("duplicate Pi entry ID")

        result = None
        if row["type"] == "message" and not hidden(row):
            message = row["message"]
            role = message["role"]
            if role in ("user", "assistant") and (text := visible_text(message)):
                stamp = message.get("timestamp", row.get("timestamp"))
                result = key, role, text, stamp
        nodes[key] = parent, result
    session = header["id"]
    previous = None
    missing = set()
    for key, (parent, _) in nodes.items():
        if parent != previous:
            if parent is None or parent in nodes or parent in missing:
                # This is a branch or reset. Only follow the selected leaf.
                yield session, branch(nodes)
                return
            missing.add(parent)
        previous = key
    if not missing:
        yield session, branch(nodes)
        return

    # A missing entry can disconnect an otherwise intact linear transcript.
    # Never present the next reply as an answer to a question across the gap.
    run = []
    first = None
    for key, (parent, message) in nodes.items():
        if parent in missing:
            if run:
                yield f"{session}:fragment:{first}", run
            run = []
            first = None
        if first is None:
            first = key
        if message:
            run.append(message)
    yield session, run


def sessions(root: Path):
    for path in transcripts(root):
        with path.open("rb") as lines:
            yield from transcript(lines)
