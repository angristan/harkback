"""Common discovery, text and branch handling for Pi and Claude Code."""

import warnings


def transcripts(root):
    # Both clients group transcripts by project. Never descend into the
    # per-session directories where extensions and Claude store subagents.
    if root.is_symlink():
        return
    for directory in [root, *sorted(root.iterdir())]:
        if not directory.is_dir(follow_symlinks=False) or directory.name == "subagents":
            continue
        for path in sorted(directory.iterdir()):
            if (
                path.suffix == ".jsonl"
                and not path.name.startswith("agent-")
                and path.is_file(follow_symlinks=False)
            ):
                yield path


def hidden(item):
    return item.get("hidden") or item.get("display") is False


def visible_text(message):
    if hidden(message):
        return ""
    content = message["content"]
    if isinstance(content, str):
        return content
    return "\n".join(
        block["text"]
        for block in content
        if block["type"] == "text" and not hidden(block)
    )


def branch(nodes):
    # Keep only ancestry and visible text in memory, even for large tool runs.
    # An incomplete chain ends at the gap; never guess a different parent.
    key = next(reversed(nodes), None)
    messages = []
    seen = set()
    while key in nodes:
        if key in seen:
            raise ValueError("cycle in session ancestry")
        seen.add(key)
        key, message = nodes[key]
        if message:
            messages.append(message)
    if key is not None:
        warnings.warn("missing parent; exported only the connected tail", stacklevel=2)
    messages.reverse()
    return messages
