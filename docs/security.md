# Security

Where the responsibility of the client or host begins. What is guaranteed about the token is in [embedding.md](embedding.md). Report vulnerabilities as described in [SECURITY.md](../SECURITY.md).

## Security model

- The server uses one shared Outline API token for every caller; it acts with
  the permissions of the user that created the token.
- `MCP_HTTP_TOKEN` is a single shared secret that authenticates callers of
  the HTTP endpoint; it does not identify individual users. Per-user
  authentication and authorization belong in an identity-aware gateway or
  proxy in front of this server.
- Access to a tool is access to every document and collection that token can
  reach. Restrict the token's user to the collections callers should see.
- The HTTP server does not terminate TLS. Run it on loopback or a private
  network, behind a TLS-terminating proxy when traffic leaves the host.
