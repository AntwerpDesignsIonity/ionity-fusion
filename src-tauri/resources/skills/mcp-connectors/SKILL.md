---
name: mcp-connectors
description: Design, connect and troubleshoot Model Context Protocol (MCP) servers for Ionity Fusion and OpenCode. Use when a task needs external tools, APIs or data sources via MCP.
---

# MCP connectors

Ionity Fusion manages local MCP servers and exports enabled connectors to the OpenCode engine as `mcp.servers.<name>` entries.

## Local MCP entry shape (OpenCode v2 config)

```json
{
  "mcp": {
    "servers": {
      "filesystem": {
        "type": "local",
        "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "C:/work/project"],
        "environment": {},
        "disabled": false
      }
    }
  }
}
```

## Working rules

1. Prefer the built-in catalog in Fusion's Connectors screen. It runs real `initialize` + `tools/list` handshakes and reports the tools each server exposes.
2. Scope filesystem and database connectors to the narrowest useful path. Never expose a whole drive when one workspace is enough.
3. Treat MCP server packages as third-party code. Pin versions for production use and review what a server can read or change.
4. Tokens belong in environment variables managed by Fusion's encrypted vault, never in prompts, notes or source files.
5. After adding or changing a connector, verify it with **Connect** (tools count > 0) and log the change in the workspace `.ionity.ai` note.

## Building a new MCP server

Use the official MCP SDK for your language, speak JSON-RPC 2.0 over stdio (newline-delimited) or Streamable HTTP, implement `initialize`, `tools/list` and `tools/call`, and keep each tool single-purpose with a clear JSON schema. Do not log secrets to stderr; stderr is surfaced in connector diagnostics.
