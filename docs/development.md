# Development

See also [CONTRIBUTING.md](../CONTRIBUTING.md).

## Run

```bash
npm install
npm run dev          # stdio
npm run dev:http     # streamable HTTP on :3000/mcp (stateless)
npm test
```

Docker images: `ghcr.io/borgels/mcp-server-outline` (published from `main` after CI passes, and for `v*` tags). Containers bind to `0.0.0.0` only with `MCP_HTTP_HOST`/`HOST` set, which requires `MCP_HTTP_TOKEN`.
