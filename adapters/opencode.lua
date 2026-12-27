-- OpenCode v2 with session_part. The host gives both functions ordered rows
-- from one read transaction. Only changed sessions reach read().
assert(api_version == 1)

function discover(rows)
    local sources = {}
    local revisions = {}
    local current
    for _, row in ipairs(rows) do
        if not current or row.id ~= current.id then
            if current then current.revision = table.concat(revisions, "\n") end
            current = {id = row.id}
            sources[#sources + 1] = current
            if row.title and row.title ~= "" then current.title = row.title end
            revisions = {row.title or ""}
        end
        if row.updated and (not current.updated or tonumber(row.updated) > tonumber(current.updated)) then
            current.updated = row.updated
        end
        current.checkpoint = assert(row.position)
        revisions[#revisions + 1] = assert(row.revision) .. ":" .. (row.updated or "")
    end
    if current then current.revision = table.concat(revisions, "\n") end
    return {complete = true, items = sources}
end

function read(rows)
    local messages = {}
    for _, row in ipairs(rows) do
        assert(type(row.text) == "string")
        if row.text:find("%S") then
            local last = messages[#messages]
            if last and last.id == row.id then
                last.text = last.text .. "\n" .. row.text
            else
                messages[#messages + 1] = row
            end
        end
    end
    return {complete = true, items = messages}
end

-- Use the same ordered rows to verify a single chat or its indexed prefix.
-- Finishing a tool call can bump the assistant timestamp without changing
-- any readable text. Keep the row and its sequence, but omit that timestamp
-- only while both text representations are provably empty.
local inventory_sql = [[
    SELECT s.id AS id, substr(s.title, 1, 128) AS title,
           CAST(m.seq AS TEXT) AS position,
           CASE WHEN m.type = 'assistant' AND p.message_id IS NULL
                     AND json_type(m.data, '$.content') = 'array'
                     AND json_array_length(m.data, '$.content') = 0
                THEN NULL ELSE CAST(m.time_updated AS TEXT) END AS updated,
           json_array(m.id, m.type, m.seq, p.ordinal, p.time_updated, m.time_created) AS revision
    FROM session_v2 s
    JOIN session_message m ON m.session_id = s.id
    LEFT JOIN session_part p ON p.session_id = s.id AND p.message_id = m.id
                            AND p.type = 'text'
    WHERE s.parent_id IS NULL AND m.type IN ('user', 'assistant')
]]
local order = " ORDER BY s.id, m.seq, p.ordinal"
local single = inventory_sql .. " AND s.id = ?1"
local through = " AND m.seq <= CAST(?2 AS INTEGER)"

-- A single reply can have both representations. Match OpenCode's
-- search order: stored parts first, then inline text. A malformed
-- envelope emits a NULL text row so read() aborts the scan.
local messages = [[
    SELECT id, role, text FROM (
        SELECT id, type AS role, seq, 0 AS section, 0 AS ordinal,
               json_extract(data, '$.text') AS text
        FROM session_message WHERE session_id = ?1 AND type = 'user'
        UNION ALL
        SELECT id, type, seq, 0, 0, NULL FROM session_message
        WHERE session_id = ?1 AND type = 'assistant'
          AND coalesce(json_type(data, '$.content'), '') <> 'array'
        UNION ALL
        SELECT m.id, m.type, m.seq, 0, p.ordinal, json_extract(p.data, '$.text')
        FROM session_message m JOIN session_part p
            ON p.message_id = m.id AND p.session_id = m.session_id
        WHERE m.session_id = ?1 AND m.type = 'assistant' AND p.type = 'text'
        UNION ALL
        SELECT m.id, m.type, m.seq, 1, part.key, json_extract(part.value, '$.text')
        FROM session_message m, json_each(m.data, '$.content') part
        WHERE m.session_id = ?1 AND m.type = 'assistant'
          AND json_extract(part.value, '$.type') = 'text'
    )
]]
local by_message = " ORDER BY seq, section, ordinal"
return {
    inventory_sql = inventory_sql .. order,
    times_sql = [[
        SELECT id, CAST(time_created AS TEXT) AS created_ms FROM session_message
        WHERE session_id = ?1 AND type IN ('user', 'assistant')
    ]],
    verify_sql = single .. order,
    prefix_sql = single .. through .. order,
    messages_sql = messages .. by_message,
    message_sql = messages .. " WHERE id = ?2" .. by_message,
    prefix_messages_sql = messages .. " WHERE seq <= CAST(?2 AS INTEGER)" .. by_message
}
