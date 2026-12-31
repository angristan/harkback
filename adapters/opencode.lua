-- OpenCode v2 with session_part. The host gives both functions ordered rows
-- from one read transaction. Sync calls read() only for changed sessions.
assert(api_version == 1)

function discover(rows)
    local sources = {}
    local revisions = {}
    local current
    for _, row in ipairs(rows) do
        if not current or row.id ~= current.id then
            if current then current.revision = table.concat(revisions, "\n") end
            current = {id = row.id}
            if row.message_id then current.candidates = {} end
            sources[#sources + 1] = current
            if row.title and row.title ~= "" then current.title = row.title end
            revisions = {row.title or ""}
        end
        if row.updated and (not current.updated or tonumber(row.updated) > tonumber(current.updated)) then
            current.updated = row.updated
        end
        current.checkpoint = assert(row.position)
        revisions[#revisions + 1] = assert(row.revision) .. ":" .. (row.updated or "")
        -- Only targeted reads request the message order. Several stored
        -- parts can contribute to one independently readable ID.
        local candidates = current.candidates
        if candidates and row.updated then
            local last = candidates[#candidates]
            if not last or last.id ~= row.message_id then
                candidates[#candidates + 1] = {
                    id = row.message_id, role = row.role, created_ms = row.created_ms
                }
            end
        end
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
]]
local sessions = [[
    FROM session_v2 s
    JOIN session_message m ON m.session_id = s.id
    LEFT JOIN session_part p ON p.session_id = s.id AND p.message_id = m.id
                            AND p.type = 'text'
    WHERE s.parent_id IS NULL AND m.type IN ('user', 'assistant')
]]
local order = " ORDER BY s.id, m.seq, p.ordinal"
local target = " AND s.id = ?1"
local single = inventory_sql .. sessions .. target
local window = inventory_sql .. [[
         , m.id AS message_id, m.type AS role, CAST(m.time_created AS TEXT) AS created_ms
]] .. sessions .. target
-- seq has integer affinity. Keeping the parameter bare lets bsqlite
-- restrict the join to this session when checking an indexed prefix.
local through = " AND m.seq <= ?2"

-- A single reply can have both representations. Match OpenCode's
-- search order: stored parts first, then inline text. A malformed
-- envelope emits a NULL text row so read() aborts the scan.
local function messages(filter, part_filter)
    -- Restrict the input before expanding inline JSON or joining parts.
    -- Bind the ID on both sides: bsqlite can scan all the session's parts
    -- per message if only the selected CTE has the bound parameter.
    return [[
    WITH selected AS (
        SELECT id, type, seq, data FROM session_message m
        WHERE session_id = ?1 AND type IN ('user', 'assistant')]] .. filter .. [[
    )
    SELECT id, role, text FROM (
        SELECT id, type AS role, seq, 0 AS section, 0 AS ordinal,
               json_extract(data, '$.text') AS text
        FROM selected WHERE type = 'user'
        UNION ALL
        SELECT id, type, seq, 0, 0, NULL FROM selected
        WHERE type = 'assistant'
          AND coalesce(json_type(data, '$.content'), '') <> 'array'
        UNION ALL
        SELECT m.id, m.type, m.seq, 0, p.ordinal, json_extract(p.data, '$.text')
        FROM selected m JOIN session_part p ON p.message_id = m.id
        WHERE p.session_id = ?1 AND m.type = 'assistant' AND p.type = 'text']] .. (part_filter or "") .. [[
        UNION ALL
        SELECT m.id, m.type, m.seq, 1, part.key, json_extract(part.value, '$.text')
        FROM selected m, json_each(m.data, '$.content') part
        WHERE m.type = 'assistant'
          AND json_extract(part.value, '$.type') = 'text'
    ) ORDER BY seq, section, ordinal
]]
end

return {
    inventory_sql = inventory_sql .. sessions .. order,
    times_sql = [[
        SELECT id, CAST(time_created AS TEXT) AS created_ms FROM session_message
        WHERE session_id = ?1 AND type IN ('user', 'assistant')
    ]],
    verify_sql = single .. order,
    window_sql = window .. order,
    prefix_sql = window .. through .. order,
    messages_sql = messages(""),
    message_sql = messages(" AND m.id = ?2", " AND p.message_id = ?2"),
    prefix_messages_sql = messages(through)
}
