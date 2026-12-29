import { mock } from "bun:test"

// Capture the real tool registrations without installing the OpenCode host.
export async function manual(options: object, hooks?: Record<string, Function[]>, get = async () => ({}), rpc: Record<string, Function> = {}) {
  const identity = (value: any) => value
  mock.module("@opencode/plugin", () => ({ Plugin: { define: identity } }))
  mock.module("effect", () => ({ Schema: {
    Boolean: { annotate: identity },
    Struct: identity, Array: identity, optionalKey: identity, Literals: identity,
    toStandardSchemaV1: identity, decodeUnknownSync: () => identity,
  } }))
  const plugin = (await import("../plugin/index")).default
  const tools: Record<string, any> = {}
  await plugin.setup({
    options, rpc: { register(_: unknown, methods: object) { Object.assign(rpc, methods) } },
    session: { get, hook(name: string, fn: Function) { hooks?.[name].push(fn) } },
    tool: { hook() {}, transform: (edit: Function) => edit({ add: (tool: any) => tools[tool.name] = tool }) },
  } as any)
  return tools
}
