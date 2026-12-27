assert(api_version == 1)

function discover(rows)
    return {complete = true, items = rows}
end

-- Strip inline thinking after joining parts. Nested tags stay hidden and
-- an unclosed tag hides the rest of the message.
local function visible(content)
    local text = content
    if type(content) == "table" then
        assert(next(content) == nil or content[1] ~= nil)
        local parts = {}
        for _, part in ipairs(content) do
            assert(type(part) == "table" and type(part.type) == "string")
            if part.type == "text" then
                assert(type(part.text) == "string")
                parts[#parts + 1] = part.text
            end
        end
        text = table.concat(parts, "\n")
    end
    assert(type(text) == "string")
    local depth, first, out = 0, 1, {}
    for start, slash, tag, after in text:lower():gmatch("()<(/?)(think%a*)%s*>()") do
        if tag == "think" or tag == "thinking" then
            if depth == 0 then out[#out + 1] = text:sub(first, start - 1) end
            if slash == "" then depth = depth + 1
            elseif depth > 0 then depth = depth - 1 end
            first = after
        end
    end
    if depth == 0 then out[#out + 1] = text:sub(first) end
    return table.concat(out)
end

-- Set this in a copy of the adapter to include preserved originals.
local include_compacted = false
local join = ""
local selection = "m.active = 1"
if include_compacted then
    -- Never revive a UID that has a live or withdrawn copy, even if the
    -- copy has no displayable content. Prefer the earliest preserved ID.
    join = [[
        LEFT JOIN messages b ON m.active = 0 AND b.session_id = m.session_id
            AND b.message_uid = m.message_uid
            AND (b.active = 1 OR b.compacted = 0 OR b.id < m.id)
    ]]
    selection = [[
        (m.active = 1 OR (m.active = 0 AND m.compacted = 1
                         AND m.message_uid <> '' AND b.id IS NULL))
    ]]
end
local eligible = [[
    FROM messages m JOIN sessions s ON s.id = m.session_id
]] .. join .. [[
    WHERE s.hidden = 0 AND m.role IN ('user', 'assistant')
      AND m._compressed_summary = 0 AND m.content IS NOT NULL AND
]] .. selection .. "\n"

function read(rows)
    local messages = {}
    for _, row in ipairs(rows) do
        local text = visible(row.event.content)
        if text:find("%S") then
            messages[#messages + 1] = {id = row.id, role = row.role, text = text}
        end
    end
    return {complete = true, items = messages}
end

local function inventory(filter)
    return [[
        SELECT id, group_concat(token, ';') AS revision FROM (
            SELECT s.id AS id,
                   json_array(s.transcript_revision, s.rewind_count, m.id, m.timestamp,
                              m.role, m.active, m.message_uid) AS token
    ]] .. eligible .. filter .. [[
            ORDER BY s.id, m.id
        ) GROUP BY id ORDER BY id
    ]]
end

return {
    json_column = "event",
    inventory_sql = inventory(""),
    verify_sql = inventory(" AND m.session_id = ?1"),
    times_sql = [[
        SELECT CAST(m.id AS TEXT) AS id,
               CAST(CAST(m.timestamp * 1000 AS INTEGER) AS TEXT) AS created_ms
    ]] .. eligible .. " AND m.session_id = ?1",
    -- Hermes prefixes structured content with NUL + "json:". Slice as
    -- bytes: SQLite text functions can stop at the leading NUL.
    messages_sql = [[
        SELECT CAST(m.id AS TEXT) AS id, m.role AS role,
               CASE WHEN substr(CAST(m.content AS BLOB), 1, 6) = X'006A736F6E3A'
                    THEN '{"content":' || json(CAST(substr(CAST(m.content AS BLOB), 7) AS TEXT)) || '}'
                    ELSE json_object('content', m.content) END AS event
    ]] .. eligible .. [[
          AND m.session_id = ?1
        ORDER BY m.timestamp, m.id
    ]]
}
