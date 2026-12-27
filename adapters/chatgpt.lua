-- One active branch per conversation, for both ChatGPT export layouts.
assert(api_version == 1)

function discover(rows)
    local single, shards, count = nil, {}, 0
    for _, row in ipairs(rows) do
        if row.id == "conversations.json" then
            single = row
        elseif row.id:match("^conversations%-.*%.json$") then
            local n = tonumber(assert(row.id:match("^conversations%-(%d+)%.json$")))
            assert(n < #rows and not shards[n + 1])
            shards[n + 1], count = row, count + 1
        end
    end
    if single then
        assert(count == 0)
        return {complete = true, items = {single}}
    end
    assert(count > 0)
    for i = 1, count do assert(shards[i]) end
    return {complete = true, items = shards}
end

local function null(value)
    return type(value) == "table" and value[true] == true
end

local function absent(value)
    return value == nil or null(value)
end

local function milliseconds(t)
    if absent(t) then return nil end
    assert(type(t) == "number" and t >= 0 and t < 253402300800)
    return string.format("%d", math.floor(t * 1000))
end

local function visible(m)
    if null(m) then return end
    local role = m.author.role
    assert(type(role) == "string" and role ~= "")
    if role ~= "user" and role ~= "assistant" then return end
    if m.metadata and m.metadata.is_visually_hidden_from_conversation then return end
    -- Some exports omit the delivery fields.
    if not absent(m.recipient) and m.recipient ~= "all" then return end
    if not absent(m.status) and m.status ~= "finished_successfully" then return end
    if not absent(m.channel) and m.channel ~= "final" then return end
    local kind = m.content.content_type
    assert(type(kind) == "string")
    if kind ~= "text" and kind ~= "multimodal_text" then return end
    local lines = {}
    for i in pairs(m.content.parts) do assert(type(i) == "number") end
    for _, part in ipairs(m.content.parts) do
        if type(part) == "table" then
            assert(type(part.content_type) == "string")
            if part.content_type == "audio_transcription" then part = part.text else part = "" end
        end
        assert(type(part) == "string")
        if part:find("%S") then lines[#lines + 1] = part end
    end
    if #lines > 0 then
        return {id = m.id, role = role, text = table.concat(lines, "\n"),
                created_ms = milliseconds(m.create_time)}
    end
end

function read(file)
    local chat = file.data
    local key, seen, branch, items = chat.current_node, {}, {}, {}
    while not null(key) do
        assert(type(key) == "string" and key ~= "" and not seen[key])
        seen[key] = true
        local node = assert(chat.mapping[key])
        assert(node.id == key and node.message ~= nil)
        branch[#branch + 1] = node.message
        key = node.parent
    end
    assert(#branch > 0)
    for i = #branch, 1, -1 do
        local message = visible(branch[i])
        if message then items[#items + 1] = message end
    end
    local title = chat.title
    if absent(title) or title == "" then title = nil end
    return {complete = true, id = chat.id, title = title, updated = milliseconds(chat.update_time), items = items}
end

return {input = "zip", format = "json-array"}
