"""Stream Codex UI events, including large and compressed rollouts."""

import json
import stat
from compression import zstd
from pathlib import Path


def message(event, number):
    kind = event["type"]
    if kind == "user_message":
        return "user", event["message"], f"record:{number}"
    if kind == "agent_message" and not event.get("moderation"):
        return "assistant", event["message"], f"record:{number}"
    if kind != "item_completed":
        return None
    item = event["item"]
    if item["type"] == "UserMessage":
        role, block = "user", "text"
    elif item["type"] == "AgentMessage" and not item.get("moderation"):
        role, block = "assistant", "Text"
    else:
        return None
    text = "\n".join(p["text"] for p in item["content"] if p["type"] == block)
    return role, text, "item:" + item["id"]


def rollout(lines):
    session = None
    user_format = None
    messages = []
    starts = []
    for number, line in enumerate(lines, 1):
        row = json.loads(line)
        event = row["payload"]
        if row["type"] == "session_meta":
            source = event.get("source")
            if isinstance(source, dict) and (
                "subagent" in source or "internal" in source
            ):
                return None
            if event.get("thread_source") not in (None, "user"):
                return None
            if session is not None and event["id"] != session:
                raise ValueError("multiple Codex session IDs")
            session = event["id"]
        elif session is None:
            raise ValueError("missing Codex session header")
        elif row["type"] == "event_msg":
            if event["type"] == "thread_rolled_back":
                turns = event["num_turns"]
                if type(turns) is not int or not 0 <= turns <= len(starts):
                    raise ValueError("invalid Codex rollback")
                for _ in range(turns):
                    del messages[starts.pop() :]
            elif result := message(event, number):
                role, text, key = result
                if role == "user":
                    if user_format and user_format != event["type"]:
                        raise ValueError("mixed Codex user event formats")
                    user_format = event["type"]
                    starts.append(len(messages))
                    marker = "## My request for Codex:"
                    if marker in text:
                        text = text.partition(marker)[2].lstrip()
                if text.strip():
                    messages.append((key, role, text, row.get("timestamp")))
    if session is None:
        raise ValueError("empty Codex rollout")
    return session, messages


def paths(root):
    # rglob suppresses directory scan errors. Publishing a partial tree
    # would remove the omitted sessions at the next sync.
    files = set()
    for path in sorted(root.iterdir()):
        mode = path.lstat().st_mode
        if stat.S_ISDIR(mode):
            yield from paths(path)
        elif stat.S_ISREG(mode) and path.name.startswith("rollout-"):
            files.add(path)
    for path in sorted(files):
        if path.suffix == ".jsonl":
            yield path, open
        elif path.name.endswith(".jsonl.zst") and path.with_suffix("") not in files:
            yield path, zstd.open


def sessions(root: Path):
    for path, opener in paths(root):
        with opener(path, "rb") as lines:
            if result := rollout(lines):
                yield result
