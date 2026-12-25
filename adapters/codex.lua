-- Codex records both model input/output and UI events. Reading only the
-- latter avoids re-indexing prompts, injected context and tool results.
assert(api_version == 1)

function discover(rows)
    local present, items = {}, {}
    for _, row in ipairs(rows) do present[row.id] = true end
    for _, row in ipairs(rows) do
        local name = row.id:match("([^/]+)$")
        if name:match("^rollout%-.+%.jsonl$") or
            (name:match("^rollout%-.+%.jsonl%.zst$") and not present[row.id:sub(1, -5)]) then
            items[#items + 1] = row
        end
    end
    return {complete = true, items = items}
end

local function completed_text(item, kind)
    assert(type(item.content) == "table")
    assert(type(item.id) == "string" and item.id ~= "")
    local parts = {}
    for key in pairs(item.content) do assert(type(key) == "number") end
    for _, part in ipairs(item.content) do
        assert(type(part) == "table" and type(part.type) == "string")
        if part.type == kind then
            assert(type(part.text) == "string")
            parts[#parts + 1] = part.text
        end
    end
    return table.concat(parts, "\n"), "item:" .. item.id
end

local function message(event)
    if event.type == "user_message" then
        return "user", event.message
    elseif event.type == "agent_message" and not event.moderation then
        return "assistant", event.message
    elseif event.type == "item_completed" then
        local item = event.item
        assert(type(item) == "table" and type(item.type) == "string")
        if item.type == "UserMessage" then
            return "user", completed_text(item, "text")
        elseif item.type == "AgentMessage" and not item.moderation then
            return "assistant", completed_text(item, "Text")
        end
    end
end

function read(file)
    local rows, items, starts = file.rows, {}, {}
    local user_format
    assert(#rows > 0 and rows[1].type == "session_meta")
    for i, row in ipairs(rows) do
        local event = row.payload
        assert(type(row.type) == "string" and row.type ~= "" and type(event) == "table")
        if row.type == "session_meta" then
            assert(type(event.id) == "string" and event.id ~= "")
            local source = event.source
            if (type(source) == "table" and (source.subagent or source.internal)) or
                (event.thread_source and event.thread_source ~= "user") then
                return {complete = true, items = {}}
            end
        elseif row.type == "event_msg" then
            assert(type(event.type) == "string" and event.type ~= "")
            if event.type == "thread_rolled_back" then
                local n = event.num_turns
                assert(type(n) == "number" and n % 1 == 0 and n >= 0 and n <= #starts)
                for _ = 1, n do
                    local first = table.remove(starts)
                    while #items >= first do table.remove(items) end
                end
            else
                local role, text, id = message(event)
                if role then
                    assert(type(text) == "string")
                    if role == "user" then
                        -- Mixed representations make rollback counts ambiguous.
                        assert(not user_format or user_format == event.type)
                        user_format = event.type
                        -- Attachment-only requests still start a rollback boundary.
                        starts[#starts + 1] = #items + 1
                        local _, last = text:find("## My request for Codex:", 1, true)
                        if last then text = text:sub(last + 1):match("^%s*(.-)%s*$") end
                    end
                    if text:find("%S") then
                        items[#items + 1] = {id = id or "record:" .. i, role = role, text = text}
                    end
                end
            end
        end
    end
    return {complete = true, items = items}
end

return {input = "files", format = "jsonl"}
