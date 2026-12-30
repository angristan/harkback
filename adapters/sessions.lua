-- Read immutable snapshots produced by tools/sessions/export.py.
assert(api_version == 1)

function discover(rows)
    return {complete = true, items = rows}
end

function read(rows)
    return {complete = true, items = rows}
end

local inventory = "SELECT id, revision, updated FROM sessions"
return {
    inventory_sql = inventory .. " ORDER BY id",
    verify_sql = inventory .. " WHERE id = ?1",
    times_sql = "SELECT id, created_ms FROM messages WHERE session_id = ?1",
    messages_sql = [[
        SELECT id, role, text FROM messages
        WHERE session_id = ?1 ORDER BY position
    ]],
    message_sql = [[
        SELECT id, role, text FROM messages
        WHERE session_id = ?1 AND id = ?2
    ]]
}