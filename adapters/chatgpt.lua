-- Read immutable snapshots made by import-chatgpt. The ZIP importer
-- preserves the selected branch in parent order, including original IDs.
assert(api_version == 1)

function discover(rows)
    return {complete = true, items = rows}
end

function read(rows)
    return {complete = true, items = rows}
end

local inventory = [[
    SELECT id, title, CAST(updated AS TEXT) AS updated, revision FROM chats
]]
local messages = "SELECT id, role, text FROM messages WHERE chat = ?1"
return {
    inventory_sql = inventory .. " ORDER BY id",
    verify_sql = inventory .. " WHERE id = ?1",
    times_sql = "SELECT id, CAST(created_ms AS TEXT) AS created_ms FROM messages WHERE chat = ?1",
    messages_sql = messages .. " ORDER BY seq",
    message_sql = messages .. " AND id = ?2"
}
