# OCI worker deployment

## Verify the image fits the workload

The published Worker 0.1.2 is a Linux AMD64 process with one agent definition
per profile, the `sqlite-inbox` source, optional batch-scoped `lookup`, a
SQLite journal, and the bundled Codex App Server with managed ChatGPT sign-in.
Configuration selects installed code. Use a custom composition built with the
npm package when the workload needs an application database adapter, another
source, other executable tools, or a different runtime or authentication
model. Verify platform architecture and storage support before deploying.
[Worker 0.1.2 release and digest](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.2)

## Configure one profile and one state owner

Run this `compose.yaml` in a disposable Compose project or adapt it to the
host's existing configuration. Pin the published digest.

```yaml
services:
  worker:
    image: ghcr.io/fractalsynapse/assistant-worker:0.1.2@sha256:b56e12092b0fe2a866fef3dcba592978fd178d19cb5faaf2320e1dfcf6eac258
    command: ["--profile-env", "serve"]
    environment:
      PORT: "8080"
      ASSISTANT_WORKER_PROFILE_JSON: >-
        {"version":1,"scope":"intake-test","stateDir":"/data","agent":{"id":"intake","revision":"1","source":"sqlite-inbox","instructions":"Summarize the queued input for its reviewer.","capabilities":[]},"codex":{"auth":"chatgpt"}}
    volumes:
      - worker-state:/data
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
volumes:
  worker-state:
```

The image entrypoint runs `node /opt/assistant/apps/worker/dist/main.js`.
Pass the profile selector and operation as arguments. With `--profile-env`,
it reads `ASSISTANT_WORKER_PROFILE_JSON`. Alternatively mount a JSON file
read-only and pass its absolute container path first, followed by `serve`
or another operation. The image defaults to `/etc/assistant/profile.json`
and `serve` when arguments are omitted.

| Version 1 field | Meaning |
| --- | --- |
| `version`, `scope`, `stateDir` | Integer `1`, nonempty scope, absolute writable state directory |
| `intervalMs` | Optional integer poll interval in milliseconds, default `5000` |
| `agent.id`, `agent.revision`, `agent.instructions` | Nonempty identity, version and instructions |
| `agent.source`, `agent.capabilities` | `sqlite-inbox` and an array containing only installed capability names. Use `[]` or `["lookup"]` for this release. |
| `codex.auth` | `chatgpt` for this release |
| `codex.home`, `codex.executable`, `codex.args` | Optional absolute home, absolute executable, and argument array. The default home is `<stateDir>/codex`. |

The bundled catalog supports `lookup` on the admitted key and version. For the
embedded executable, leave `codex.args` unset to use that catalog. An explicit
argument array, including `[]`, or a custom executable uses the operator's
launch configuration. Version 1 rejects unknown fields and unsupported
sources. [Profile parser](https://github.com/fractalsynapse/assistant/blob/761f7a38cccc608b06854e040807af9cd24905ab/apps/worker/src/profile.ts) · [Worker configuration](https://github.com/fractalsynapse/assistant/blob/761f7a38cccc608b06854e040807af9cd24905ab/docs/worker.md#profile)

Mount the same persistent state volume for the service and its one-time
commands. Make it writable by the image's UID `1000`. Use one active worker
owner per state volume and separate volumes and managed profiles for
independent deployments. Protect the volume and backups because they contain
agent state and the managed Codex login. The JSON profile contains configuration
only. Keep credentials in the authorized account or secret-management flow.

## Provision and operate

Use an approved managed account. Run `login` for a fresh state volume before
starting `serve`, and complete device authorization in the browser. Stop the
owner first when signing in again or running `once` against its state. Use
`enqueue`, `status`, and `answer` against the same profile and volume.

```sh
docker compose config
docker compose pull worker
docker compose run --rm --no-deps worker --profile-env login
docker compose up -d --no-build worker
docker compose run --rm --no-deps worker --profile-env enqueue item-1 '{"text":"Summarize this intake item"}'
docker compose run --rm --no-deps worker --profile-env status
```

| Operation | Outcome |
| --- | --- |
| `login` | Creates or completes the managed session on this deployment's volume. |
| `serve` | Recovers admitted work and polls until stopped. With `PORT` set it exposes `GET /health` for readiness. |
| `once` | Processes one pass and exits. Use it as the sole active execution owner. |
| `enqueue KEY JSON` | Writes a new version of that key to the scoped inbox. Reusing a key creates new input, so verify deduplication by scanning again without enqueueing. |
| `status` | Returns scoped run state, including pending request IDs. Output can include workload data. |
| `answer RUN_ID REQUEST_ID REPLY` | Queues a valid reply for the exact current request. Obtain both IDs from scoped status and quote the reply as one argument. The worker resumes it on a later pass. |

The worker exposes a health endpoint when configured. Use the scoped CLI for
work intake and responses. Set the platform's internal port and health path,
without adding public access for routine worker operation. Automated ingress
can call an existing approved host gateway or use a custom worker adapter
with an explicit authorization contract. To move the composition to any
container platform, preserve the digest, entrypoint and full arguments,
volume mapping, private profile, health probe, and graceful termination.
If the platform accepts a single launch command, combine the executable and
argument list without dropping the profile selector. [Image entrypoint](https://github.com/fractalsynapse/assistant/blob/761f7a38cccc608b06854e040807af9cd24905ab/apps/worker/Dockerfile) · [Worker operations](https://github.com/fractalsynapse/assistant/blob/761f7a38cccc608b06854e040807af9cd24905ab/apps/worker/src/main.ts)

## Verify deployment and recovery

1. Pull by digest and inspect the resolved image identity, architecture, user,
   launch command, and mounted state. Use disposable data and verify an invalid
   profile and an unavailable managed login prevent the execution owner from
   claiming queued work.
2. With a signed-in test profile, wait for readiness and enqueue a representative
   item. Observe a committed run and its exact result. If using `lookup`, verify
   an allowed batch key and denial of an existing key outside the batch.
3. Stop the worker with SIGTERM or the platform's graceful stop. Use the same
   image and volume to confirm interrupted work or a waiting request survives.
   Check that recovery produces one durable effect for that operation. If the
   workflow expects replies, reject a stale request ID and apply the current
   reply once. Restart again and confirm the same input version creates no additional run
   or commit.
4. When qualifying multiple deployments, exercise distinct scopes, volumes, and
   authorized identities. Confirm each profile sees only its own work and that
   one shutdown leaves the other working. A second scripted identity establishes
   isolation under the fixture. A managed claim requires a separately verified
   managed identity.
5. Record the digest, profile revision, storage and identity boundaries, and
   outcomes. Keep the accepted digest and a compatible state backup. Before a
   rollback, stop the current owner and reconcile in-flight work or restore a
   tested binary/state pair. Use the same organization-approved credential
   provisioning method if sign-in must be renewed.
