-- Pi v1 logs are linear. Later versions store a tree whose last entry
-- selects the active branch, even when that entry has no visible text.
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

local function message(row, id)
    if row.type ~= "message" or hidden(row) then return end
    local data = row.message
    assert(type(data) == "table" and type(data.role) == "string")
    if (data.role ~= "user" and data.role ~= "assistant") or hidden(data) then return end
    local text = data.content
    if type(text) ~= "string" then
        local parts = {}
        for key in pairs(text) do assert(type(key) == "number") end
        for _, part in ipairs(text) do
            assert(type(part) == "table" and type(part.type) == "string")
            if part.type == "text" and not hidden(part) then
                assert(type(part.text) == "string")
                parts[#parts + 1] = part.text
            end
        end
        text = table.concat(parts, "\n")
    end
    if not first_text(text) then return end
    local stamp = data.timestamp
    if stamp == nil then stamp = row.timestamp end
    return {id = id, role = data.role, text = text, timestamp = stamp or nil}
end

local session, legacy, skip, nodes, order

function begin(id)
    session, legacy, skip, nodes, order = nil, false, false, {}, {}
end

function consume(file)
    if skip then return end
    for _, row in ipairs(file.rows) do
        if not session then
            local version = row.version
            if version == nil then version = 1 end
            assert(row.type == "session" and (version == 1 or version == 2 or version == 3))
            if row.isSubagent or (row.agentId and row.agentId ~= "") then
                skip = true
                return
            end
            assert(type(row.id) == "string" and first_text(row.id))
            session, legacy = row.id, version == 1
        else
            local key, parent = row.id, row.parentId
            if legacy then
                key, parent = "record:" .. (#order + 2), order[#order] or false
            end
            assert(type(key) == "string" and key ~= "" and not nodes[key])
            assert(type(row.type) == "string" and (parent == false or type(parent) == "string"))
            nodes[key] = {parent = parent, message = message(row, key)}
            order[#order + 1] = key
        end
    end
end

local function branch()
    local key, tail, items = order[#order], {}, {}
    while nodes[key] do
        local node = nodes[key]
        assert(not node.seen)
        node.seen = true
        if node.message then tail[#tail + 1] = node.message end
        key = node.parent
    end
    for i = #tail, 1, -1 do items[#items + 1] = tail[i] end
    if #items == 0 then return {} end
    return {{id = session, items = items}}
end

local function transcripts()
    local missing, items, run = {}, {}, {}
    local previous, first = false, order[1]
    for _, key in ipairs(order) do
        local node = nodes[key]
        local parent = node.parent
        if parent ~= previous then
            -- Resets, forks and repeated references to a gap select a branch.
            -- Check against the entire file: a parent may occur later.
            if not parent or nodes[parent] or missing[parent] then return branch() end
            missing[parent] = true
            if #run > 0 then
                items[#items + 1] = {id = session .. ":fragment:" .. first, items = run}
            end
            first, run = key, {}
        end
        if node.message then run[#run + 1] = node.message end
        previous = key
    end
    if #run > 0 then items[#items + 1] = {id = session, items = run} end
    return items
end

function finish()
    assert(session or skip)
    local items = transcripts()
    nodes, order = nil, nil
    return {complete = true, items = items}
end

return {input = "sessions", suffixes = {".jsonl"}}
