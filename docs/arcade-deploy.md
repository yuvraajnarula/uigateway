# Running UI Gateway on Arcade

UI Gateway can be served to an Arcade project two ways, and only one of them is
"Arcade-hosted". This page is the deployment path, the commands, and the
constraint that decides which one applies.

## What Arcade can host

| Path | Who runs the server | Works for UI Gateway |
| --- | --- | --- |
| `arcade deploy` (Arcade Deploy) | Arcade | No |
| Remote MCP server registered in Arcade | You | Yes |

`arcade deploy` packages a **Python** server built with the Arcade MCP framework:
the CLI takes `--entrypoint` pointing at a Python file that runs an `MCPApp`, and
the Engine refuses a bundle without a Python project definition. UI Gateway is a
Node/TypeScript server, so it cannot go through `arcade deploy` — wrapping it in
Python would only add a process that shells back out to Node, which the deploy
build does not ship.

Arcade's other integration point is a **remote MCP server**: an HTTP MCP endpoint
you host, registered once to a project or organization. Its tools join that
scope's catalog, so every gateway, the Playground and the SDKs can call them
alongside Arcade's own. That is the supported path here, and it is what the
`Dockerfile` at the repository root exists for.

## What the container serves

`ui-gateway mcp --http` is the same server as `ui-gateway mcp`, over MCP
Streamable HTTP instead of stdio. One JSON-RPC method table drives both
transports (`packages/transports/src/mcp.ts`), so the 14 tools and 9 resources
are identical.

- `POST /mcp` — JSON-RPC (single object or batch), answered as `application/json`;
  requires the bearer token when `UI_GATEWAY_TOKEN` is set
- `GET /health` — readiness, no MCP state
- `GET /mcp` — `405`; this server is stateless and offers no server-initiated
  SSE stream, which the transport allows. Clients only need POST.
- `DELETE /mcp` — `200`, so a client shutdown is not an error

The transport is stateless on purpose: the gateway keeps no per-client state, and
tool results depend only on `--project` and the request. That is what lets a
container platform put it behind a load balancer.

## Deploy

1. Build the image. The gateway never writes, so the app it maps is mounted read
   only.

   ```bash
   docker build -t ui-gateway:mcp-http .
   docker run --rm -p 3456:3456 \
     -e UI_GATEWAY_TOKEN="$UI_GATEWAY_TOKEN" \
     -v "$PWD/your-app:/workspace:ro" \
     ui-gateway:mcp-http
   ```

   `docker-compose.yml` does the same with the required variables checked up
   front:

   ```bash
   UI_GATEWAY_APP="$PWD/your-app" \
   UI_GATEWAY_TOKEN="$(openssl rand -hex 32)" \
   docker compose up -d
   ```

   `UI_GATEWAY_PROJECT` defaults to `/workspace`, `UI_GATEWAY_HOST` to `0.0.0.0`
   and `UI_GATEWAY_PORT` to `3456`; all three are environment variables on the
   image. The container runs as the non-root `node` user.

2. Set `UI_GATEWAY_TOKEN`. `POST /mcp` then requires
   `Authorization: Bearer <token>` and answers `401` otherwise; `/health` stays
   open so probes work. Without a token the endpoint is open — acceptable on
   loopback, wrong on a public URL, because it exposes detection output for the
   mounted project. Arcade's remote-server connection settings can send the
   header.

3. Check it before registering it anywhere:

   ```bash
   npm run check:hosted -- --url http://localhost:3456 --token "$UI_GATEWAY_TOKEN"
   ```

   That smoke check asserts health, `initialize`, the 14 tools,
   `detect_project` against the mount, and that an anonymous request is refused.
   It prints no secrets. A refusal from `detect_project` (`ok: false` with a
   typed error) is a real failure here: the mount is not a project UI Gateway
   can detect.

4. Put the container behind an HTTPS URL your Arcade project can reach. Arcade
   fetches the server itself, so `localhost` is not enough; use your own reverse
   proxy, ingress, or a tunnel while testing. The MCP endpoint is that URL plus
   `/mcp`.

5. In Arcade, open the Servers dashboard and register a remote MCP server with
   that `/mcp` URL. Choose project or organization scope at registration, not per
   gateway. Then select its tools in an MCP Gateway.

## The constraint that matters

A remote server maps **one** project: whatever is mounted at `/workspace`. That
fits the way UI Gateway is meant to be used — it detects and maps against one
app's real UI stack — and it keeps the "fail closed" behaviour meaningful,
because detection runs against a real checkout rather than a guess.

If you need many projects, run one container per project and register each one
under its own name. Do not add a request field that points the server at an
arbitrary filesystem path: the gateway is read-only by design, but a hosted
instance should still only see the workspace it was given.

## Local Arcade, without hosting

For a local MCP client that Arcade configures, the stdio server is unchanged:
`npx ui-gateway mcp --project <app>`. Nothing on this page changes the local
path, the npm package, or the MCPB bundle.
