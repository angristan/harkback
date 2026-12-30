"""Read Vibe's legacy logs and published Unified Harness generations."""

import hashlib
import json
import re
from pathlib import Path

_RUNTIME_RECORDS = {
    "command_reserved",
    "core_input",
    "action_intent",
    "action_result",
    "process_operation_dispatched",
    "process_state_changed",
    "process_notification_submitted",
    "callback_registered",
    "callback_resolved",
    "receipt_succeeded",
    "receipt_failed",
}


def _require(valid):
    if not valid:
        raise ValueError("inconsistent Vibe session")


def _counter(value):
    _require(type(value) is int and value >= 0)
    return value


def _path(root, *parts):
    # All components are constants, directory entries or validated numbers/digests.
    for part in parts:
        root = root / part
        _require(not root.is_symlink())
    return root


def _document(path, digest):
    raw = path.read_bytes()
    _require(hashlib.sha256(raw.removesuffix(b"\n")).hexdigest() == digest)
    return json.loads(raw)


def _hidden(item):
    return (
        item.get("hidden")
        or item.get("is_hidden")
        or item.get("isHidden")
        or item.get("display") is False
        or item.get("visible") is False
    )


def _visible(message):
    _require(isinstance(message["role"], str) and message["role"])
    if message["role"] not in ("user", "assistant"):
        return
    if message.get("injected") or _hidden(message):
        return
    if message.get("generationStatus", "completed") != "completed":
        return
    outcome = message.get("outcome")
    if outcome is not None and outcome["type"] != "committed":
        return
    content = message.get("content")
    if isinstance(content, str) or content is None:
        return content
    _require(isinstance(content, list))
    texts = []
    for part in content:
        meta = part.get("_meta") or {}
        if part.get("injected") or meta.get("vibe.injected"):
            return
        if part["type"] != "text" or _hidden(part):
            continue
        if meta.get("vibe.hookContext") or meta.get("vibe.loopInstructions"):
            continue
        text = meta.get("vibe.hookOriginalText", part["text"])
        if text.strip():
            texts.append(text)
    return "\n".join(texts)


def _legacy(path):
    # Legacy message_id may be absent or reused, even in a single conversation.
    with path.open("rb") as stream:
        for index, line in enumerate(stream, 1):
            message = json.loads(line)
            text = _visible(message)
            if text and text.strip():
                yield f"line:{index}", message["role"], text, message.get("timestamp")


def _entries(snapshot, session):
    info, history = snapshot["session"], snapshot["history"]
    _require(info["id"] == session and not info.get("parentSessionId"))
    _require(history["range"] == "latest" and isinstance(history["entries"], list))
    return history["entries"]


def _key(entry, session):
    _require(entry.get("sessionId", session) == session)
    _require(isinstance(entry["type"], str) and entry["type"])
    _require(isinstance(entry["id"], str) and entry["id"].strip())
    return entry["id"]


def _append(history, session, entries):
    _require(isinstance(entries, list))
    for entry in entries:
        key = _key(entry, session)
        _require(key not in history)
        history[key] = entry


def _apply(history, session, op):
    match op["op"]:
        case "append_entry":
            _append(history, session, [op["entry"]])
        case "replace_entry":
            key, entry = op["id"], op["entry"]
            _require(key in history and key == _key(entry, session))
            history[key] = entry
        case "remove_entry":
            _require(op["id"] in history)
            del history[op["id"]]
        case "set_history_entries":
            history.clear()
            _append(history, session, op["entries"])
        case "set_envelope":
            _require(not _entries(op["state"], session))
        case _:
            raise ValueError("unknown Vibe projection operation")


def _replay(path, session, history, sequence, watermark):
    previous = None
    with path.open("rb") as stream:
        for line in stream:
            record = json.loads(line)
            sequence += 1
            _require(_counter(record["recovery_journal_record_version"]) == 1)
            _require(_counter(record["sequence"]) == sequence)
            _require(record["previous_record_sha256"] == previous)
            previous = record.pop("record_sha256")
            encoded = json.dumps(
                record, sort_keys=True, ensure_ascii=False, separators=(",", ":")
            )
            _require(hashlib.sha256(encoded.encode()).hexdigest() == previous)
            kind, payload = record["type"], record["payload"]
            _require(isinstance(payload, dict))
            if kind in _RUNTIME_RECORDS:
                continue
            _require(_counter(payload["watermark"]) >= watermark)
            watermark = payload["watermark"]
            if kind == "projection_advanced":
                history.clear()
                _append(history, session, _entries(payload["snapshot"], session))
            elif kind in ("projection_delta", "session_relocated"):
                _require(isinstance(payload["delta"], list))
                for op in payload["delta"]:
                    _apply(history, session, op)
            else:
                raise ValueError("unknown Vibe journal record")


def _unified(path):
    session = path.name
    current = json.loads(_path(path, "CURRENT").read_bytes())
    _require(current["store_format"] == "mistral.vibe.unified-session-store/v1")
    _require(current["session_id"] == session)
    sequence = _counter(current["snapshot_sequence"])
    generation = current["generation"]
    _require(re.fullmatch("[0-9]{16}", generation))
    folder = _path(path, "generations", generation)
    manifest = _document(_path(folder, "manifest.json"), current["manifest_sha256"])
    _require(_counter(manifest["manifest_version"]) == 1)
    _require(manifest["session_id"] == session and manifest["generation"] == generation)
    _require(_counter(manifest["snapshot_sequence"]) == sequence)

    def state(kind, version):
        ref = manifest[kind]
        name = kind.replace("_", "-") + ".json"
        _require(ref["path"] == name)
        data = _document(_path(folder, name), ref["sha256"])
        _require(_counter(data[kind + "_version"]) == version)
        _require(data["session_id"] == session)
        _require(_counter(data["snapshot_sequence"]) == sequence)
        return data

    runtime = state("runtime_state", 3)
    identity = runtime["identity"]
    _require(identity["session_id"] == session)
    if identity["kind"] == "subagent" or runtime["storage_lifetime"] == "ephemeral":
        return
    metadata = runtime["session_metadata"]
    if identity.get("parent_session_id") or metadata.get("parent_session_id"):
        return
    _require(identity["kind"] in ("root", "fork"))
    _require(runtime["storage_lifetime"] == "persistent")

    projection = state("projection_state", 1)
    entries = _entries(projection["snapshot"], session)
    chunks = manifest["projection_state"].get("chunks")
    # Keep even non-message entries until replay finishes: deltas can target them.
    history = {}
    if chunks is None:
        _append(history, session, entries)
    else:
        _require(isinstance(chunks, list) and not entries)
        for digest in chunks:
            _require(re.fullmatch("[0-9a-f]{64}", digest))
            chunk = _document(_path(path, "chunks", digest + ".json"), digest)
            _append(history, session, chunk)

    segment = manifest["recovery_journal_segment"]
    name = f"{sequence + 1:016d}.jsonl"
    _require(_counter(segment["first_sequence"]) == sequence + 1)
    _require(segment["path"] == "journal/" + name)
    journal = _path(path, "journal", name)
    _replay(journal, session, history, sequence, _counter(projection["watermark"]))
    messages = []
    for key, entry in history.items():
        if entry["type"] == "message":
            _require(isinstance(entry["content"], list))
            if text := _visible(entry):
                messages.append((key, entry["role"], text, entry.get("createdAt")))
    return messages


def sessions(root: Path):
    _require(not root.is_symlink())
    for path in sorted(root.iterdir()):
        if not path.name.startswith("session_"):
            continue
        _require(not path.is_symlink())
        if path.is_dir():
            meta = json.loads(_path(path, "meta.json").read_bytes())
            if (
                meta.get("parent_session_id")
                or meta.get("storage_lifetime") == "ephemeral"
            ):
                continue
            yield meta["session_id"], _legacy(_path(path, "messages.jsonl"))

    unified = _path(root, "unified")
    if unified.exists():
        for folder in sorted(unified.iterdir()):
            if folder.name.startswith("."):
                continue
            _require(not folder.is_symlink())
            if folder.is_dir() and (rows := _unified(folder)) is not None:
                yield folder.name, rows
