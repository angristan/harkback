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

return {
    json_column = "event",
    -- Bound decoding even for long-lived sessions. Fixed sequence ranges
    -- keep existing citations stable as new events arrive. Include each
    -- storage length so a representation change also triggers extraction.
    inventory_sql = [[
        SELECT id, group_concat(token, ';') AS revision FROM (
            SELECT CAST(t.seq / 256 AS INTEGER) || ':' || t.session_id AS id,
                   json_array(t.seq, t.message_role, t.created_at,
                              length(CAST(t.event_json AS BLOB)), length(t.event_zstd)) AS token
            FROM transcript_events t JOIN session_windows w ON w.session_id = t.session_id
            WHERE t.message_role IN ('user', 'assistant')
            ORDER BY t.session_id, t.seq
        ) GROUP BY id ORDER BY id
    ]],
    -- Bind the session ID as a join key. With an expression on the right
    -- of WHERE, bsqlite scans the full event table for each sequence range.
    messages_sql = [[
        SELECT CAST(t.seq AS TEXT) AS id, t.message_role AS role,
               t.event_json AS event, t.event_zstd AS event_zstd
        FROM (SELECT substr(?1, instr(?1, ':') + 1) AS sid) v
        JOIN transcript_events t ON t.session_id = v.sid
        JOIN session_windows w ON w.session_id = t.session_id
        WHERE (CAST(t.seq / 256 AS INTEGER) || ':' || t.session_id) = ?1
          AND t.message_role IN ('user', 'assistant')
        ORDER BY t.seq
    ]]
}
