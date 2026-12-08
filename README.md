# mcp-server-outline

A [Model Context Protocol](https://modelcontextprotocol.io) server for the [Outline](https://www.getoutline.com/developers) knowledge base. It lets Claude, or any other MCP-capable assistant, search and read a team's wiki, and, when changes are turned on, write and organise documents and comments. Works against any self-hosted or cloud Outline instance.

This is an independent, unofficial project. It is not developed, endorsed or supported by Outline.

- **Reads by default.** Writes run only when you turn them on.
- **Nothing is lost for good.** Deleting a document moves it to the Trash; deleting a collection, emptying the Trash and deleting users are not offered.
- **Built to be run for others.** The token is kept out of errors, logs and results, and a host can embed the tools and act for the person asking.

## What you can ask

The answers below are shortened. The team and documents are made up.

**"What is our travel expense policy?"**
> From *Travel and expenses* (updated in March): book trains for trips under four hours, hotels up to 1,200.00 a night, and submit receipts within 30 days.

Uses `outline_search` and `outline_get_document`.

**"What changed in the onboarding guide this month?"**
> 3 revisions: a new section on laptop setup, an updated list of contacts, and a fixed link to the holiday calendar.

Uses `outline_list_revisions`.

**"Which documents in Engineering have not been updated since last year?"**
> 12 documents, the oldest *Deploy checklist (old)* from January last year.

Uses `outline_get_collection` and `outline_list_documents`.

**"Write up today's meeting notes as a new document under Team meetings."**
> *Team meeting, 8 December* is created in Team meetings with the three decisions and the open questions.

Uses `outline_create_document`.

**"Add a comment on the release notes that the date has moved to Friday."**
> Comment added to *Release notes 4.2*.

Uses `outline_create_comment`.

## What it covers

| Area | What the assistant can do |
|---|---|
| Search | Ranked full-text search with snippets, filtered by collection, status, date or author |
| Documents | Read as Markdown, list recent, drafts, archived and trash; create, update, move, archive, restore and move to the Trash |
| Collections | Read with the document tree; create and update |
| Comments and history | Read comments and revisions; add comments |

Every tool is in [docs/tools.md](docs/tools.md).

## Quick start

Requires Node.js 22.19 or later, the address of your Outline instance and an API token (Outline → Settings → API → Create). Build from source:

```bash
git clone https://github.com/borgels/mcp-server-outline.git
cd mcp-server-outline
npm ci
npm run build
# the stdio server is then: node dist/stdio.js
```

Claude Code:

```bash
claude mcp add outline \
  --env OUTLINE_BASE_URL=<https://your-outline> --env OUTLINE_API_TOKEN=<token> \
  -- node /path/to/mcp-server-outline/dist/stdio.js
```

Claude Desktop (`claude_desktop_config.json`), or any client that launches stdio servers:

```json
{
  "mcpServers": {
    "outline": {
      "command": "node",
      "args": ["/path/to/mcp-server-outline/dist/stdio.js"],
      "env": {
        "OUTLINE_BASE_URL": "<https://your-outline>",
        "OUTLINE_API_TOKEN": "<token>"
      }
    }
  }
}
```

Add `OUTLINE_ENABLE_WRITES=true` to allow changes. All settings, the HTTP transport and the Docker image are in [docs/configuration.md](docs/configuration.md) and [docs/development.md](docs/development.md).

## Security in short

- Every caller acts with the permissions of the user who created the token. Create a dedicated user with access only to the collections callers should see, and put per-user access control in a gateway in front of the server.
- The token is never sent to another host and is kept out of errors, logs and results.
- Documents and comments can contain personal data, which reaches the language model your client uses.

The security model is in [docs/security.md](docs/security.md), and what is guaranteed about the token in [docs/embedding.md](docs/embedding.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Documentation

- [docs/tools.md](docs/tools.md): every tool, and what is deliberately not offered.
- [docs/configuration.md](docs/configuration.md): the API token, settings and the HTTP transport.
- [docs/embedding.md](docs/embedding.md): running the tools inside your own application (`./gateway`), and the guarantees about the token.
- [docs/security.md](docs/security.md): security model.
- [docs/development.md](docs/development.md): running locally, tests and Docker images.
- [CHANGELOG.md](CHANGELOG.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).

In plain words:

- **Allowed:** reading the code, running it, changing it, using it inside your own organisation (also commercially), using it for non-commercial education and research, and contributing changes back.
- **Not allowed:** making it, or something built from it, available to others as a commercial product or service that competes with it, for example a hosted service with the same functionality.
- **Becomes Apache-2.0:** each version is also licensed under the Apache License 2.0 from two years after it is released.
- **Earlier versions:** versions released before 0.5.0 were licensed under Apache-2.0 and remain so.

The terms in [LICENSE](LICENSE) are what apply; this summary does not replace them. See also [NOTICE](NOTICE).
