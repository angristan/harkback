-- Vault-relative paths are stable across edits and distinguish namesakes.
-- Keep raw Markdown intact so citations map back to exact file bytes.
assert(api_version == 1)

function discover(rows)
    local notes = {}
    for _, row in ipairs(rows) do
        if row.id:sub(-3):lower() == ".md" then
            notes[#notes + 1] = row
        end
    end
    return {complete = true, items = notes}
end

function read(file)
    local name = assert(file.id:match("([^/]+)$"))
    local title = name:sub(1, -4)
    local items = {{id = "title", role = "title", text = title}}
    if #file.text > 0 then
        items[2] = {id = "body", role = "note", text = file.text}
    end
    return {complete = true, items = items}
end

return {input = "files"}
