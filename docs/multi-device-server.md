# Compose Assistant server

Phase 1 serves shared settings and the task inbox over HTTPS. It uses a single
owner and separate revocable browser sessions. A configured fixture provider
can populate the inbox before the workstation Codex provider is connected.
See the [acceptance checklist](multi-device-checklist.md#phase-1-compose-server-and-shared-settings).

## Phase 1 gateway contract

| Method and path | Caller and behavior |
| --- | --- |
| `GET /healthz` | Reports whether the server is ready. |
| `POST /v1/sessions` | A browser submits the configured owner passcode and a device name. The server returns a secure, HTTP-only session cookie scoped to that device. |
| `GET /v1/snapshot` | Returns shared settings, registered devices and providers, MCP connection status, the task inbox, and the current event cursor to an authenticated client. |
| `PUT /v1/settings` | Updates the profile against a supplied revision. A stale revision receives a conflict and the client can reload. |
| `POST /v1/devices/revoke` | Revokes the selected device session and closes its event stream. |
| `POST /v1/mcp` | Adds a server URL, token, and instructions to the owner's connections. |
| `POST /v1/mcp/check` | Discovers tools using the saved credential and records availability and tool count. |
| `POST /v1/mcp/remove` | Removes the connection and stored credential. |
| `GET /v1/events` | Streams durable change notifications after a cursor or the last event ID. A client refreshes its authenticated snapshot when it receives a change. |
| `POST /v1/provider/register` | Registers the configured fixture provider using its separately mounted credential. |
| `POST /v1/provider/events` | Updates a fixture task by provider event ID and task revision. Repeating an existing event has one effect. |
| `GET /v1/openapi.json` | Describes Phase 1 operations and schemas for an authenticated client. |

The event stream coalesces changes into the newest durable cursor. The snapshot
is authoritative for task, profile, and device state. A browser reconnecting
after several changes can recover the latest view in one request.

The desktop and phone checks use independent browser sessions connected to the
same state volume. On a clean Compose instance, save a profile, open one
scripted question from both sessions, reconnect from an older cursor, recreate
the container, and verify state. Revoke one client during an open stream. Test
an unauthorized call to each private route, malformed inputs, scoped provider
access, stale settings, and credential redaction with a loopback MCP fixture.

## Run on a private network

Use the private address or hostname that both browsers can reach. Use an HTTPS
certificate that covers that address. For a temporary private test, a
self-signed certificate works in browsers that allow a site-specific exception.
Use a trusted certificate for continued use. Put the TLS files and generated
owner and provider secrets outside the project and mount them read-only.
The server runs as the image's `node` user, so the mounted files must be
readable by that user.

Create a private Compose environment file with the following variables.
Use an independently generated value of at least 24 characters in each secret
file. `openssl rand -hex 16` is one way to generate a value.

| Variable | Value |
| --- | --- |
| `ASSISTANT_ORIGIN` | The exact browser origin, including `https://` and the port if applicable. |
| `ASSISTANT_BIND` and `ASSISTANT_PORT` | The host interface and port Compose publishes. The default binds to `127.0.0.1:8443`. |
| `ASSISTANT_TLS_CERT` and `ASSISTANT_TLS_KEY` | Absolute paths to the certificate chain and private key. |
| `ASSISTANT_OWNER_SECRET` and `ASSISTANT_PROVIDER_SECRET` | Absolute paths to the separate owner passcode and provider bearer credential. |
| `ASSISTANT_DEMO` | Set to `1` to seed a scripted provider and one pending question for the handoff preview. |

Run from the project root with the environment file selected.

```sh
docker compose --env-file /path/to/private/compose.env -p assistant-phase1 \
  -f compose.server.yaml up --build -d --wait
```

Open the configured HTTPS origin on the desktop and phone. Enter the owner
passcode under a different device name on each browser. In **Shared settings**,
change **Persona** on the desktop and save. Keep the phone page open to observe
the saved value change. In **Task inbox**, check the same scripted task and
question on both devices. Phase 2 connects its live provider and accepts replies.
Use **Devices** to revoke one session independently. Recreate the container
with the same Compose project and named volume to verify persistent settings
and inbox state.

Use `npm run check` and `npm test` for workspace verification. The server
gateway test covers separate sign-ins, settings conflicts, replay on reconnect,
scoped provider events, credential redaction, and live stream revocation.
The [multi-device checklist](multi-device-checklist.md) records which checks
have been observed on the installed Compose candidate.

## Connect the workstation and enable browser voice

See [workstation installation and acceptance](multi-device-handoff.md).
Add the optional `compose.server.voice.yaml` overlay when the server should
enable GPT-Live. Set `ASSISTANT_LIVE_KEY_SECRET` to a private file containing
the API key. The same overlay also accepts a file with one
`OPENAI_API_KEY=...` line. Use a certificate that the phone browser trusts
for microphone access. A site exception can permit loading the settings page
while the browser still withholds its microphone API.

Run the base server with both Compose manifests and the existing volume.
Disable the demo when using the workstation provider. The inbox receives
assigned tasks via `POST /v1/tasks`. The workstation uses
`GET /v1/provider/work` with its pairing credential. Devices answer the
exact question through `POST /v1/tasks/answer` or the voice session routes.
See the authenticated OpenAPI reference for the deployed contract.
