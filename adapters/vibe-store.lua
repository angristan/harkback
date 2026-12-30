-- Read a live Vibe store through the host's ordered file queue. Metadata
-- comes first so excluded sessions never need their message files opened.
assert(api_version == 1)

local legacy = "^(session_[^/]*)/meta%.json$"
local unified = "^unified/([^./][^/]*)/CURRENT$"

function discover(rows)
    local items = {}
    for _, row in ipairs(rows) do
        -- A directory that survived an interrupted transfer still requires
        -- its pointer. Missing metadata must not look like a deletion.
        if row.id:match("^session_[^/]*/$") then
            items[#items + 1] = {id = row.id .. "meta.json"}
        elseif row.id:match("^unified/[^./][^/]*/$") then
            items[#items + 1] = {id = row.id .. "CURRENT"}
        end
    end
    return {complete = true, items = items}
end

local function array(values)
    -- JSON arrays are dense; even an empty object has a non-array key.
    assert(type(values) == "table" and (values[1] ~= nil or next(values) == nil))
    return values
end

local function counter(n)
    assert(type(n) == "number" and n >= 0 and n < 9007199254740992 and n % 1 == 0)
    return n
end

local function digest(value)
    assert(type(value) == "string" and #value == 64 and value:match("^[0-9a-f]+$"))
    return value
end

local function hidden(item)
    return item.injected or item.hidden or item.is_hidden or item.isHidden
        or item.display == false or item.visible == false
end

local function has_parent(id)
    return id and id ~= ""
end

-- Lua's %s misses Unicode whitespace. Skip blank parts without trimming
-- the original bytes of a message that contains text.
local function nonblank(text)
    local pos = 1
    while true do
        local i = text:find("[^%s\028-\031]", pos)
        if not i then return false end
        local lead = text:byte(i)
        if lead == 0xC2 and (text:byte(i + 1) == 0x85 or text:byte(i + 1) == 0xA0) then
            pos = i + 2
        elseif lead >= 0xE1 and lead <= 0xE3 then
            local code = (lead - 0xE0) * 4096 + (text:byte(i + 1) - 128) * 64 + text:byte(i + 2) - 128
            if code ~= 0x1680 and (code < 0x2000 or code > 0x200A) and code ~= 0x2028 and
                code ~= 0x2029 and code ~= 0x202F and code ~= 0x205F and code ~= 0x3000 then return true end
            pos = i + 3
        else
            return true
        end
    end
end

local function visible(entry, id, timestamp)
    local role = entry.role
    assert(type(role) == "string" and role ~= "")
    if role ~= "user" and role ~= "assistant" or hidden(entry) then return end
    if entry.generationStatus ~= nil and entry.generationStatus ~= "completed" then return end
    if entry.outcome then
        assert(entry.outcome.type ~= nil)
        if entry.outcome.type ~= "committed" then return end
    end
    local text = entry.content
    if not text then return end
    if type(text) ~= "string" then
        local parts = {}
        for _, part in ipairs(array(text)) do
            local meta = part._meta or {}
            -- Injection on even one part excludes the entire message.
            if part.injected or meta["vibe.injected"] then return end
            assert(type(part.type) == "string")
            if part.type == "text" and not hidden(part)
                and not meta["vibe.hookContext"] and not meta["vibe.loopInstructions"] then
                local value = meta["vibe.hookOriginalText"]
                if value == nil then value = part.text end
                assert(type(value) == "string")
                if nonblank(value) then parts[#parts + 1] = value end
            end
        end
        text = table.concat(parts, "\n")
    end
    if nonblank(text) then
        assert(not timestamp or type(timestamp) == "string" or type(timestamp) == "number")
        return {id = id, role = role, text = text, timestamp = timestamp or nil}
    end
end

local state

function begin(id)
    local folder = id:match(legacy)
    if folder then
        state = {pointer = id, messages = folder .. "/messages.jsonl", line = 0, items = {}}
    else
        local session = assert(id:match(unified))
        state = {pointer = id, session = session, root = "unified/" .. session .. "/",
                 previous = false, positions = {}, items = {}}
    end
end

local function snapshot_entries(snapshot)
    assert(snapshot.session.id == state.session and not has_parent(snapshot.session.parentSessionId))
    assert(snapshot.history.range == "latest")
    return array(snapshot.history.entries)
end

-- Keep positions for invisible entries too: a delta can replace or remove
-- any entry. A false slot preserves order without retaining its raw payload.
local function put(entry, replace)
    assert(entry.sessionId == nil or entry.sessionId == state.session)
    assert(type(entry.type) == "string" and entry.type ~= "")
    local id = entry.id
    assert(type(id) == "string" and nonblank(id))
    local i = state.positions[id]
    if replace then
        assert(i and id == replace)
    else
        assert(not i)
        i = #state.items + 1
        state.positions[id] = i
    end
    local item
    if entry.type == "message" then
        array(entry.content)
        item = visible(entry, id, entry.createdAt)
    end
    state.items[i] = item or false
end

local function append(entries)
    for _, entry in ipairs(array(entries)) do put(entry) end
end

local function reset(entries)
    state.positions, state.items = {}, {}
    append(entries)
end

local function apply(op)
    if op.op == "append_entry" then
        put(op.entry)
    elseif op.op == "replace_entry" then
        put(op.entry, assert(op.id))
    elseif op.op == "remove_entry" then
        local i = assert(state.positions[op.id])
        state.items[i], state.positions[op.id] = false, nil
    elseif op.op == "set_history_entries" then
        reset(op.entries)
    elseif op.op == "set_envelope" then
        assert(#snapshot_entries(op.state) == 0)
    else
        error("unknown Vibe projection operation")
    end
end

local runtime_records = {
    command_reserved = true, core_input = true, action_intent = true, action_result = true,
    process_operation_dispatched = true, process_state_changed = true,
    process_notification_submitted = true, callback_registered = true,
    callback_resolved = true, receipt_succeeded = true, receipt_failed = true
}

local function replay(record)
    state.sequence = counter(state.sequence + 1)
    assert(record.sequence == state.sequence and record.recovery_journal_record_version == 1)
    assert(record.previous_record_sha256 == state.previous)
    state.previous = digest(record.record_sha256)
    local kind, payload = record.type, record.payload
    assert(type(payload) == "table" and payload[1] == nil and next(payload) ~= nil)
    if runtime_records[kind] then return end
    assert(counter(payload.watermark) >= state.watermark)
    state.watermark = payload.watermark
    if kind == "projection_advanced" then
        reset(snapshot_entries(payload.snapshot))
    elseif kind == "projection_delta" or kind == "session_relocated" then
        for _, op in ipairs(array(payload.delta)) do apply(op) end
    else
        error("unknown Vibe journal record")
    end
end

local function request(path, sha256, fields)
    return {complete = true, items = {{id = path, sha256 = sha256, fields = fields}}}
end

local function current(data)
    assert(data.store_format == "mistral.vibe.unified-session-store/v1")
    assert(data.session_id == state.session)
    state.sequence = counter(data.snapshot_sequence)
    local generation = data.generation
    assert(type(generation) == "string" and #generation == 16 and generation:match("^%d+$"))
    state.generation = generation
    state.folder = state.root .. "generations/" .. generation .. "/"
    return request(state.folder .. "manifest.json", digest(data.manifest_sha256))
end

local function manifest(data)
    assert(data.manifest_version == 1 and data.generation == state.generation)
    local runtime = data.runtime_state
    assert(runtime.path == "runtime-state.json")
    -- Only persistent top-level sessions require a projection and journal.
    local projection = data.projection_state or {}
    local segment = data.recovery_journal_segment or {}
    state.projection_ref = {path = projection.path, sha256 = projection.sha256, chunks = projection.chunks}
    state.segment = {path = segment.path, first_sequence = segment.first_sequence}
    return request(state.folder .. runtime.path, digest(runtime.sha256), {
        "runtime_state_version", "session_id", "snapshot_sequence",
        "identity", "session_metadata", "storage_lifetime"
    })
end

local function runtime(data)
    local identity = data.identity
    assert(data.runtime_state_version == 3 and identity.session_id == state.session)
    if identity.kind == "subagent" or data.storage_lifetime == "ephemeral"
        or has_parent(identity.parent_session_id) or has_parent(data.session_metadata.parent_session_id) then
        state.filtered = true
        return
    end
    assert(identity.kind == "root" or identity.kind == "fork")
    assert(data.storage_lifetime == "persistent")
    local projection, segment = state.projection_ref, state.segment
    state.projection_ref, state.segment = nil, nil
    assert(projection.path == "projection-state.json")
    state.projection = state.folder .. projection.path
    local files = {{id = state.projection, sha256 = digest(projection.sha256)}}
    if projection.chunks then
        state.chunked = true
        for _, hash in ipairs(array(projection.chunks)) do
            local path = state.root .. "chunks/" .. digest(hash) .. ".json"
            files[#files + 1] = {id = path, sha256 = hash}
        end
    end
    local first = counter(state.sequence + 1)
    local journal = "journal/" .. string.format("%016d", first) .. ".jsonl"
    assert(segment.first_sequence == first and segment.path == journal)
    state.journal = state.root .. journal
    files[#files + 1] = {id = state.journal, line_hash = "record_sha256"}
    return {complete = true, items = files}
end

function consume(file)
    local id, data = file.id, file.data
    if id == state.pointer then
        if not state.messages then return current(data) end
        if has_parent(data.parent_session_id) or data.storage_lifetime == "ephemeral" then
            state.filtered = true
            return
        end
        assert(type(data.session_id) == "string" and nonblank(data.session_id))
        state.session = data.session_id
        return request(state.messages)
    elseif id == state.messages then
        for _, row in ipairs(file.rows) do
            state.line = state.line + 1
            local item = visible(row, "line:" .. state.line, row.timestamp)
            if item then state.items[#state.items + 1] = item end
        end
        state.done = file.last
    elseif id == state.journal then
        for _, record in ipairs(file.rows) do replay(record) end
        state.done = file.last
    elseif state.watermark then
        -- The host delivers the verified chunks in manifest order.
        append(data)
    else
        assert(data.session_id == state.session and data.snapshot_sequence == state.sequence)
        if id == state.folder .. "manifest.json" then return manifest(data) end
        if id == state.folder .. "runtime-state.json" then return runtime(data) end
        assert(id == state.projection and data.projection_state_version == 1)
        state.watermark = counter(data.watermark)
        local entries = snapshot_entries(data.snapshot)
        assert(not state.chunked or #entries == 0)
        append(entries)
    end
end

function finish()
    local sessions = {}
    if not state.filtered then
        assert(state.done)
        local items = {}
        for _, item in ipairs(state.items) do
            if item then items[#items + 1] = item end
        end
        if #items > 0 then sessions[1] = {id = state.session, items = items} end
    end
    state = nil
    return {complete = true, items = sessions}
end

return {input = "sessions", suffixes = {}, directories = true}
