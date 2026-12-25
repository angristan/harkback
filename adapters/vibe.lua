-- Vibe unified-session-store/v1 exports with self-contained projection history.
-- A generation number can exceed snapshot_sequence, so guessing the current
-- snapshot or its journal by sorting filenames is unsafe.
assert(api_version == 1)

function discover(rows)
    local snapshots, journals, items, pointers = {}, {}, {}, {}
    for _, row in ipairs(rows) do
        local path = "/" .. row.id
        local root, generation = path:match("^(.-)/generations/([^/]+)/projection%-state%.json$")
        local owner, first = path:match("^(.-)/journal/([^/]+)%.jsonl$")
        local pointer = path:match("^(.-)/CURRENT$")
        if root then
            assert(#generation == 16 and generation:match("^%d+$") and not snapshots[root])
            snapshots[root] = {id = row.id}
            items[#items + 1] = snapshots[root]
        elseif owner then
            assert(#first == 16 and first:match("^%d+$") and not journals[owner])
            journals[owner] = row.id
        elseif pointer then
            pointers[pointer] = true
        elseif path:find("/chunks/", 1, true) or path:match("/logs/%d+%-%x+%.jsonl$") then
            -- A detached history looks exactly like an empty snapshot.
            error("unsupported Vibe storage layout")
        end
    end
    for root in pairs(pointers) do assert(snapshots[root]) end
    for root, id in pairs(journals) do
        local snapshot = assert(snapshots[root])
        snapshot.companion = id
    end
    return {complete = true, items = items}
end

local function array(values)
    assert(type(values) == "table")
    -- JSON arrays arrive densely numbered; reject objects in their place.
    for key in pairs(values) do assert(type(key) == "number") end
    return values
end

local function counter(n)
    assert(type(n) == "number" and n >= 0 and n < 9007199254740992 and n % 1 == 0)
    return n
end

local function checked(entry, session)
    assert(type(entry) == "table" and type(entry.id) == "string" and entry.id ~= "")
    assert(type(entry.type) == "string" and entry.type ~= "")
    assert(not entry.sessionId or entry.sessionId == session)
    return entry
end

-- Keep all entries until replay finishes: a previously hidden entry can be
-- replaced or removed too. Tombstones preserve order without shifting IDs.
local function append(history, entry)
    checked(entry, history.session)
    assert(not history.positions[entry.id])
    local i = #history.entries + 1
    history.entries[i], history.positions[entry.id] = entry, i
end

local function reset(history, entries)
    history.entries, history.positions = {}, {}
    for _, entry in ipairs(array(entries)) do append(history, entry) end
end

local function snapshot_entries(snapshot, session)
    assert(not snapshot.session or (snapshot.session.id == session and not snapshot.session.parentSessionId))
    assert(not snapshot.history.range or snapshot.history.range == "latest")
    return array(snapshot.history.entries)
end

local function apply(history, op)
    if op.op == "append_entry" then
        append(history, op.entry)
    elseif op.op == "replace_entry" then
        local i = assert(history.positions[op.id])
        assert(checked(op.entry, history.session).id == op.id)
        history.entries[i] = op.entry
    elseif op.op == "remove_entry" then
        local i = assert(history.positions[op.id])
        history.entries[i], history.positions[op.id] = false, nil
    elseif op.op == "set_history_entries" then
        reset(history, op.entries)
    elseif op.op == "set_envelope" then
        assert(#snapshot_entries(op.state, history.session) == 0)
    else
        error("unknown Vibe projection operation")
    end
end

local runtime = {
    command_reserved = true, core_input = true, action_intent = true, action_result = true,
    process_operation_dispatched = true, process_state_changed = true,
    process_notification_submitted = true, callback_registered = true,
    callback_resolved = true, receipt_succeeded = true, receipt_failed = true
}

local function replay(history, data, journal)
    local sequence, watermark = counter(data.snapshot_sequence), counter(data.watermark)
    if not journal then return end
    assert(journal.id:match("(%d+)%.jsonl$") == string.format("%016d", sequence + 1))
    local previous = false
    for _, record in ipairs(journal.rows) do
        sequence = sequence + 1
        assert(record.sequence == sequence and record.recovery_journal_record_version == 1)
        assert(record.previous_record_sha256 == previous)
        previous = record.record_sha256
        assert(type(previous) == "string" and #previous == 64 and previous:match("^%x+$"))
        local kind, payload = record.type, record.payload
        assert(type(payload) == "table")
        if not runtime[kind] then
            assert(counter(payload.watermark) >= watermark)
            if kind == "projection_advanced" then
                reset(history, snapshot_entries(payload.snapshot, history.session))
            elseif kind == "projection_delta" or kind == "session_relocated" then
                for _, op in ipairs(array(payload.delta)) do apply(history, op) end
            else
                error("unknown Vibe journal record")
            end
            watermark = payload.watermark
        end
    end
end

local function visible(entry)
    assert(type(entry.role) == "string" and entry.role ~= "")
    if entry.role ~= "user" and entry.role ~= "assistant" then return end
    if entry.generationStatus and entry.generationStatus ~= "completed" then return end
    if entry.outcome and entry.outcome.type ~= "committed" then return end
    local parts = {}
    for _, part in ipairs(array(entry.content)) do
        assert(type(part) == "table" and type(part.type) == "string")
        local meta = part._meta or {}
        if meta["vibe.injected"] then return end
        if part.type == "text" and not meta["vibe.hookContext"] and not meta["vibe.loopInstructions"] then
            local text = meta["vibe.hookOriginalText"] or part.text
            assert(type(text) == "string")
            if text:find("%S") then parts[#parts + 1] = text end
        end
    end
    if #parts > 0 then
        return {id = entry.id, role = entry.role, text = table.concat(parts, "\n")}
    end
end

function read(file)
    local data = file.data
    assert(data.projection_state_version == 1)
    assert(type(data.session_id) == "string" and data.session_id ~= "")
    if data.snapshot.session and data.snapshot.session.parentSessionId then
        return {complete = true, items = {}}
    end
    local history = {session = data.session_id}
    reset(history, snapshot_entries(data.snapshot, history.session))
    replay(history, data, file.companion)
    local items = {}
    for _, entry in ipairs(history.entries) do
        if entry and entry.type == "message" then
            local item = visible(entry)
            if item then items[#items + 1] = item end
        end
    end
    return {complete = true, items = items}
end

return {input = "files", format = "jsonl"}
