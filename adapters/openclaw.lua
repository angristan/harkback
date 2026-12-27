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

function read(rows)
    local messages = {}
    for _, row in ipairs(rows) do
        local message = row.event.message
        assert(type(message) == "table" and message.role == row.role)
        local text = visible(message.content)
        if text:find("%S") then
            messages[#messages + 1] = {id = row.id, role = row.role, text = text}
        end
    end
    return {complete = true, items = messages}
end

-- Restrict verification to the requested range without changing the
-- revision tokens or their order. Bind the session as a join key so
-- bsqlite can use the (session_id, seq) index.
local target = [[
    (SELECT substr(?1, instr(?1, ':') + 1) AS sid) v
    JOIN transcript_events t ON t.session_id = v.sid
]]
local range = " AND (CAST(t.seq / 256 AS INTEGER) || ':' || t.session_id) = ?1"
local function inventory(events, filter)
    return [[
        SELECT id, group_concat(token, ';') AS revision FROM (
            SELECT CAST(t.seq / 256 AS INTEGER) || ':' || t.session_id AS id,
                   json_array(t.seq, t.message_role, t.created_at,
                              length(CAST(t.event_json AS BLOB)), length(t.event_zstd)) AS token
            FROM ]] .. events .. [[ JOIN session_windows w ON w.session_id = t.session_id
            WHERE t.message_role IN ('user', 'assistant') ]] .. filter .. [[
            ORDER BY t.session_id, t.seq
        ) GROUP BY id ORDER BY id
    ]]
end
local messages = [[
    SELECT CAST(t.seq AS TEXT) AS id, t.message_role AS role,
           t.event_json AS event, t.event_zstd AS event_zstd
    FROM ]] .. target .. [[ JOIN session_windows w ON w.session_id = t.session_id
    WHERE t.message_role IN ('user', 'assistant') ]] .. range

return {
    json_column = "event",
    inventory_sql = inventory("transcript_events t", ""),
    times_sql = [[
        SELECT CAST(t.seq AS TEXT) AS id, CAST(t.created_at AS TEXT) AS created_ms
        FROM ]] .. target .. [[ JOIN session_windows w ON w.session_id = t.session_id
        WHERE t.message_role IN ('user', 'assistant') ]] .. range,
    verify_sql = inventory(target, range),
    messages_sql = messages .. " ORDER BY t.seq",
    -- Each event stands alone. Avoid decoding up to 255 unrelated
    -- compressed events when opening one exact citation.
    message_sql = messages .. " AND CAST(t.seq AS TEXT) = ?2 ORDER BY t.seq"
}
