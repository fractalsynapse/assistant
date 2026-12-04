# Hosted worker

The Linux x86-64 worker composes the shared Cordis runner with a versioned
SQLite inbox, a run journal, and Codex App Server. Run the authored
`compose.yaml` from the repository root. The OCI candidate and Compose
acceptance status are tracked in the [checklist](checklist.md#phase-4-worker-and-downstream-adoption).

## Profile

Compose provides a nonsecret profile through
`ASSISTANT_WORKER_PROFILE_JSON` and mounts a named volume at `/data`. The
worker runs as the image's `node` user (UID 1000). The same image can also
read a JSON file when a profile path is passed as its first argument.

```json
{
  "version": 1,
  "scope": "example-team",
  "stateDir": "/data",
  "intervalMs": 5000,
  "agent": {
    "id": "intake",
    "revision": "1",
    "source": "sqlite-inbox",
    "instructions": "Summarize each intake record for its reviewer.",
    "capabilities": []
  },
  "codex": {
    "auth": "chatgpt"
  }
}
```

The scope prefixes the journal and inbox identity. Assign each deployment
its own scope, volume, and managed Codex profile. By default, Codex keeps
its managed sign-in under `<stateDir>/codex`. A trusted operator can supply
absolute `codex.home` and `codex.executable` paths or change the child
arguments with `codex.args`. Use `["app-server"]` with the installed Codex
CLI. The image's standalone App Server uses empty arguments.

The supported source is `sqlite-inbox`. The optional `lookup` capability
can read only the exact key and version approved for its current batch.
The runtime uses ephemeral threads and stages its result through the
inbox's conditional commit. Bump the agent revision when its instructions
or capability selection changes. Resolve any in-flight or waiting work
for the prior revision before replacing the profile.

The profile accepts only these fields. Compose injects the same JSON
that the file-based entry point accepts.

| Fields | Accepted values |
| --- | --- |
| `version`, `scope`, `stateDir` | Version `1`, a nonempty scope, and an absolute state path. |
| `intervalMs` | Optional integer from 50 through 2,147,483,647 milliseconds. Default is 5,000. |
| `agent.id`, `agent.revision`, `agent.instructions` | Nonempty strings. |
| `agent.source`, `agent.capabilities` | `sqlite-inbox` and an array of registered capability names. Use an empty array for no capabilities. |
| `codex.auth`, `codex.executable`, `codex.args`, `codex.home` | Required `chatgpt` auth. The optional executable and home paths must be absolute. Optional arguments are an array of strings. |

### Configure a worker that uses lookup

Select `lookup` in `agent.capabilities` to use the catalog bundled with
worker 0.1.2. The image supplies the model and catalog arguments when
the profile uses its embedded Codex executable and leaves `codex.args`
unset. Profiles with no capabilities keep the standard launch arguments.
An explicit `codex.args` value, including an empty array, or a custom
`codex.executable` gives the profile control over launch configuration.

For worker 0.1.1 or a custom Codex deployment, generate the direct-tool
catalog from this repository and configure it explicitly.

```sh
node scripts/codex-task-catalog.mjs worker-task-models.json
```

Mount `./worker-task-models.json:/direct-models.json:ro` on the worker
service and include `lookup` in the profile's `agent.capabilities`. Set
the existing `codex` field to the following values.

```json
{
  "auth": "chatgpt",
  "args": [
    "-c", "model=\"gpt-6.2-sol\"",
    "-c", "model_catalog_json=\"/direct-models.json\"",
    "-c", "web_search=\"disabled\""
  ]
}
```

The generator verifies the upstream catalog checksum and produces the
same catalog used by the Linux desktop build. Keep the model catalog
pinned to the worker's Codex version when upgrading. The published
worker was exercised with the normal embedded App Server and this
profile, and a trace confirmed the runner's batch restriction.
[Managed capability rehearsal](foundation-evidence.md#managed-lookup-on-the-published-worker)

## Build and operate

Build, sign in to a dedicated managed Codex profile, start the service, and
enqueue a batch from the project root. The one-time command and the service
use the same named volume.

```sh
docker compose build
docker compose run --rm worker --profile-env login
docker compose up -d
docker compose run --rm --no-deps worker --profile-env enqueue example '{"text":"Review the intake queue"}'
docker compose run --rm --no-deps worker --profile-env status
```

Run one worker owner per volume. Compose checks `GET /health` without
publishing a host port. The endpoint returns readiness. Stop the service
with `docker compose stop` to retain state for the next run.

The worker image includes the operating system's CA bundle for the embedded
Codex process. The Compose verifier checks the image's empty state directory
and starts its real App Server. It verifies that an unsupported profile,
an unregistered capability, and an unsigned-in worker admit no queued work.

The verifier then runs a scoped lookup and a workflow that waits for an
answer in two Compose projects. It checks their image and volume identities,
rejects a cross-scope reply, checks a clean shutdown, and counts one durable
commit per scope after restart. This portion uses a scripted App Server.
Separately, qualify managed account routing and work with independent test
accounts before completing the worker identity checks.

Use the same image and mounts for the following commands. Pass the profile
path first, followed by the operation.

| Operation | Result |
| --- | --- |
| `login` | Provisions the managed Codex profile. Use a private operator terminal and enter the device code in the displayed HTTPS page. Stop the running worker first so only one process owns the volume. |
| `enqueue KEY JSON` | Saves a new version for the scoped inbox key. Quote the JSON according to your shell. |
| `once` | Consumes one pass of pending and new work, then stops. Useful for a deployment smoke test. |
| `serve` | Restores recoverable work and keeps polling until stopped. |
| `status` | Prints scoped run records and any waiting request. These records may contain task data. |
| `answer RUN_ID REQUEST_ID REPLY` | Resumes the exact open request when the reply is valid. |

Use SIGTERM to stop the worker. It interrupts active Codex turns and closes
the child if it does not respond within the shutdown grace window. The next
owner recovers queued work. If a commit applied but its acknowledgement was
lost, recovery reuses the same operation ID and checks the inbox receipt.

### Check a managed request across restart

Use a disposable Compose project with the published digest and one
authorized managed profile. Ask the agent to wait for a choice, and save
the run and request IDs from `status`. Stop it while the request is open and
check the process exited cleanly. Start the same project and verify the
full request survived on the same volume. Reject a stale request ID, save
the exact reply, and verify the resumed run consumes it and creates one
receipt. Restart again and check the saved run and receipt remain
identical. This check uses one managed identity. See the
[managed recovery result](foundation-evidence.md#managed-request-recovery-on-the-published-image).

### Check interruption during managed work

Use two disposable projects with distinct profiles and volumes. Start a
live managed turn and observe `running` through `status` before stopping
its service. Verify a clean exit, the same run queued, and no inbox receipt.
Restart the original service and verify the same run commits once. Observe
the second service throughout so its journal and request stay available.
The [mixed-identity rehearsal](foundation-evidence.md#interrupt-a-managed-turn-alongside-a-second-profile)
used one managed account and an offline scripted sibling.

### Verify two independent managed Compose profiles

Use a clean Linux x86-64 checkout and two independently authorized ChatGPT
accounts. Run both profiles from the worker digest in the
[release record](releases.md#worker-image-012). The examples only contain
nonsecret profile settings. Create a fresh pair of Compose projects so their
named volumes start empty.

```sh
export ASSISTANT_WORKER_IMAGE='ghcr.io/fractalsynapse/assistant-worker:0.1.2@sha256:b56e12092b0fe2a866fef3dcba592978fd178d19cb5faaf2320e1dfcf6eac258'
acceptance_dir=$(mktemp -d "${TMPDIR:-/tmp}/assistant-acceptance-XXXXXXXX")
acceptance_name=$(basename "$acceptance_dir" | tr '[:upper:]' '[:lower:]')

cat > "$acceptance_dir/profile.yaml" <<'YAML'
services:
  worker:
    environment:
      ASSISTANT_WORKER_PROFILE_JSON: ${ASSISTANT_ACCEPTANCE_PROFILE:?select an acceptance profile}
YAML

cat > "$acceptance_dir/lookup.json" <<'JSON'
{
  "version": 1, "scope": "acceptance-lookup", "stateDir": "/data",
  "agent": {
    "id": "lookup", "revision": "1", "source": "sqlite-inbox",
    "instructions": "Use lookup on the assigned inbox key and return its marker.",
    "capabilities": ["lookup"]
  },
  "codex": {"auth": "chatgpt"}
}
JSON

cat > "$acceptance_dir/review.json" <<'JSON'
{
  "version": 1, "scope": "acceptance-review", "stateDir": "/data",
  "agent": {
    "id": "review", "revision": "1", "source": "sqlite-inbox",
    "instructions": "Ask the reviewer to choose green or blue and wait for the answer.",
    "capabilities": []
  },
  "codex": {"auth": "chatgpt"}
}
JSON

acceptance_worker() (
  profile=$1
  shift
  ASSISTANT_ACCEPTANCE_PROFILE=$(cat "$acceptance_dir/$profile.json")
  export ASSISTANT_ACCEPTANCE_PROFILE
  docker compose -f compose.yaml -f "$acceptance_dir/profile.yaml" \
    --project-name "$acceptance_name-$profile" "$@"
)

acceptance_worker lookup config
acceptance_worker review config
```

Confirm both resolved services point to the same immutable image and have
different `/data` volume names and scopes. Keep this shell for the rest of
acceptance so the project names and volume bindings stay stable. Pull the image,
then complete each `login` through its own authorized account. Keep device
codes and account credentials in the normal sign-in flow.

```sh
acceptance_worker lookup pull
acceptance_worker lookup run --rm --no-deps worker --profile-env login
acceptance_worker review run --rm --no-deps worker --profile-env login
acceptance_worker lookup up -d --no-build
acceptance_worker review up -d --no-build
acceptance_worker lookup ps
acceptance_worker review ps
```

Use `acceptance_worker lookup` and `acceptance_worker review` in place of
`docker compose` for the [worker operations](#build-and-operate). Seed an inbox
record with the same key and a different marker in each scope. Check the lookup
profile reads its assigned marker and rejects an existing key outside the
batch. Keep the review profile waiting while you stop and recover active lookup
work. Follow the [managed recovery checks](#check-interruption-during-managed-work)
and use the review run and request IDs to verify that the lookup project rejects
the reply. Submit the exact reply through the review project and verify one
commit there. Record both image identities, scopes, volumes, run IDs, and one
receipt per recovered batch
against [P4.1 and P4.2](checklist.md#phase-4-worker-and-downstream-adoption).
Stop both projects and retain their test volumes until the evidence is reviewed.

## GitHub release and Platfolio handoff

The worker-image workflow builds and verifies the image when a reviewed
GitHub release with a tag such as `worker-v0.1.1` is published. It pushes
to `ghcr.io/fractalsynapse/assistant-worker`, pulls the registry digest, and
verifies that image through Compose. The workflow reports an
`image:tag@sha256:…` reference. GHCR credentials come from the repository's
Actions token. The dedicated worker's Codex sign-in stays on its own volume.
[GitHub Container Registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

Use worker 0.1.2 for the bundled direct-tool profile. It includes the
OS trust bundle that Codex needs to discover its workspace route.
[Worker 0.1.2](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.2)

Managed App Server sign-in is used here for local Compose operation.
Platfolio must select a supported authentication integration when it
hosts a deployment. [Codex App Server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints)

To use a verified released digest locally, set `ASSISTANT_WORKER_IMAGE`
to that reference and use `docker compose up -d --no-build`. Give Platfolio
the authored `compose.yaml` and the reported artifact reference for the
`worker` service when hosting is needed. Platfolio supplies its own
platform metadata and deployment settings and owns the hosted environment.
The Compose file declares
both entrypoint and arguments so Platfolio can map them into the provider's
single start command.

## Recover or roll back

Use the same Compose project name and keep its named volume when restarting.
Inspect `status` after startup to find retained holds and committed work.
Answer a retained hold using both of its current IDs. The worker resumes the
held run and checks the existing receipt before repeating a commit.

Before upgrading, record the verified image reference and profile
revision. Stop the worker and archive its named volume. The archive can
contain both work data and managed sign-in credentials. Store it privately.

```sh
umask 077
docker compose stop worker
docker compose run --rm -T --no-deps --pull never --entrypoint tar worker -C /data -cf - . > assistant-worker-data.tar
```

Restore the archive into a fresh Compose project's named volume using the
same Compose files, matching profile, and verified image digest. If the
profile comes from an override file, include it in both sets of commands.
Keep the newer volume available until you reconcile work accepted after
the backup. Reauthenticate the restored profile if needed.

```sh
docker compose --project-name assistant-restored run --rm -T --no-deps --pull never --entrypoint tar worker \
  -C /data --no-same-owner --no-overwrite-dir -xf - < assistant-worker-data.tar
docker compose --project-name assistant-restored up -d --no-build --wait
docker compose --project-name assistant-restored run --rm -T --no-deps worker --profile-env status
```

The restored worker should show the archived request IDs and receipts.
Use one active owner for the scope during recovery. See the
[fresh-volume recovery drill](foundation-evidence.md#worker-011-release).
