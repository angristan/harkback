-- Claude Code project transcripts. Keep ancestry through compactions and
-- tool calls without retaining the contents of those entries.
assert(api_version == 1)

function discover(rows)
    local items = {}
    for _, row in ipairs(rows) do
        local project, name = row.id:match("^([^/]+)/([^/]+)$")
        name = name or row.id:match("^([^/]+)$")
        if project ~= "subagents" and name and name:match("^.+%.jsonl$") and not name:match("^agent%-") then
            items[#items + 1] = {id = row.id}
        end
    end
    return {complete = true, items = items}
end

local injected = {
    "<command-", "<local-command-", "<bash-", "<task-notification>",
    "<system-reminder>", "[Request interrupted by user",
    "This session is being continued from a previous conversation"
}

-- Lua's %s omits Unicode spaces and the four ASCII separators. Find the
-- first non-space without stripping any bytes from the returned message.
local function first_text(text)
    local pos = 1
    while true do
        local i = text:find("[^%s\028-\031]", pos)
        if not i then return nil end
        local lead = text:byte(i)
        if lead == 0xC2 and (text:byte(i + 1) == 0x85 or text:byte(i + 1) == 0xA0) then
            pos = i + 2
        elseif lead >= 0xE1 and lead <= 0xE3 then
            local code = (lead - 0xE0) * 4096 + (text:byte(i + 1) - 128) * 64 + text:byte(i + 2) - 128
            if code ~= 0x1680 and (code < 0x2000 or code > 0x200A) and code ~= 0x2028 and
                code ~= 0x2029 and code ~= 0x202F and code ~= 0x205F and code ~= 0x3000 then return i end
            pos = i + 3
        else
            return i
        end
    end
end

local function hidden(item)
    return item.hidden or item.display == false
end

local function message(row)
    if hidden(row) or row.isMeta or row.isCompactSummary or row.isApiErrorMessage then return end
    local data = row.message
    assert(type(data) == "table" and type(data.role) == "string")
    if data.role ~= row.type or data.model == "<synthetic>" or hidden(data) then return end
    local user = row.type == "user"
    if user and (row.toolUseResult ~= nil or row.sourceToolAssistantUUID ~= nil or
        row.sourceToolUseID ~= nil or row.promptSource == "system") then return end
    local text = data.content
    if type(text) ~= "string" then
        local parts = {}
        for key in pairs(text) do assert(type(key) == "number") end
        for _, part in ipairs(text) do
            assert(type(part) == "table" and type(part.type) == "string")
            -- Sibling text alongside a tool result is injected too.
            if user and part.type == "tool_result" then return end
            if part.type == "text" and not hidden(part) then
                assert(type(part.text) == "string")
                parts[#parts + 1] = part.text
            end
        end
        text = table.concat(parts, "\n")
    end
    local first = first_text(text)
    if not first then return end
    if user then
        local origin = row.origin and row.origin.kind
        if origin and origin ~= "human" then return end
        if not origin then
            for _, prefix in ipairs(injected) do
                if text:sub(first, first + #prefix - 1) == prefix then return end
            end
        end
    end
    return {id = row.uuid, role = row.type, text = text, timestamp = row.timestamp or nil}
end

local session, nodes, leaf

function begin(id)
    session, nodes, leaf = nil, {}, nil
end

local function append(row)
    local key = row.uuid
    if key == nil or row.isSidechain or (row.agentId and row.agentId ~= "") then return end
    assert(type(row.type) == "string")
    local visible
    if row.type == "user" or row.type == "assistant" then
        assert(type(row.sessionId) == "string" and first_text(row.sessionId))
        assert(not session or session == row.sessionId)
        session = row.sessionId
        visible = message(row)
    elseif row.parentUuid == nil and row.logicalParentUuid == nil then
        return
    end
    assert(type(key) == "string" and key ~= "" and not nodes[key])
    -- A compact boundary starts a fresh context with a logical link back.
    local parent = row.parentUuid
    if not parent or parent == "" then parent = row.logicalParentUuid end
    assert(not parent or type(parent) == "string")
    nodes[key] = {parent = parent, message = visible}
    leaf = key
end

function consume(file)
    for _, row in ipairs(file.rows) do append(row) end
end

function finish()
    local tail, messages, items = {}, {}, {}
    -- A broken link stops the walk; never guess across a gap.
    while leaf and nodes[leaf] do
        local node = nodes[leaf]
        assert(not node.seen)
        node.seen = true
        if node.message then tail[#tail + 1] = node.message end
        leaf = node.parent
    end
    nodes = nil
    for i = #tail, 1, -1 do messages[#messages + 1] = tail[i] end
    if #messages > 0 then items[1] = {id = session, items = messages} end
    return {complete = true, items = items}
end

return {input = "sessions", suffixes = {".jsonl"}}
