# Foundation evidence

This record supports [Phase 0 and Phase 1 acceptance](checklist.md). A
qualification result applies to the exact build and environment exercised.
An unsigned local experiment does not qualify a released artifact.

## Baseline and intended checks

- **P0.1. Baseline observed on December 3, 2026.** The working revision
  was `c9ce16a` on `main` with local architecture, checklist, plan, and
  prototype work present. The reference revisions were Platfolio `60d4564`,
  ArcNexus `ca3070f`, and Cordis `54cbf0f` (`v4.0.0-rc.14`). The local
  target was Linux x86-64 with glibc, Node.js `24.23.0`, npm `11.21.3`, and
  the installed Codex `0.171.0-alpha.13`. Platfolio vendors Cordis
  `4.0.0-rc.12` and ArcNexus pins `4.0.0-rc.13`. The scaffold policy
  governs its own instruction package. Product work follows the
  [architecture delivery loop](architecture.md#delivery-loop).
- **Prototype result.** `node --test prototypes/codex-voice/prototype.test.mjs`
  passed all five unit tests. The user separately observed the physical
  side button capture “green” after the spoken color question. The current
  prototype uses an installed Codex and a Chrome media bridge.
- **Workspace decision.** Start with npm workspaces, strict TypeScript
  `5.9.3`, the Node test runner, and Cordis `4.0.0-rc.14` for the first
  in-process composition. Target the common Node.js 22.13+ API surface for
  the shared package and qualify each supported runtime before advertising
  it. Use the installed Node.js 24 build for the separate Linux
  single-executable experiment. Test reuse in Platfolio and ArcNexus at
  their existing integration boundaries before expanding the compatibility
  claim.

### Acceptance before implementation

| Check | Action and expected observation | Required environment |
| --- | --- | --- |
| **P0.3** | Build one executable with a pinned upstream Codex asset. Invoke that asset over stdio with an empty path and an isolated Codex profile. Expect a valid initialize reply, safe cleanup, and the pinned binary identity. Separately qualify fresh managed sign-in and sandboxed work. | Clean glibc Linux x86-64 environment with no installed Node.js or Codex. Sign-in and real work need an authorized account. |
| **P0.4** | Try browser-free WebRTC on the voice lane. Expect speaker audio while capture is closed and capture and interruption during a hold. Compare the generated App Server protocol with the actual negotiated session, and record audio evidence and limits. | Browser-free audio transport experiment first. A signed-in service and physical devices establish the rest. |
| **P0.5** | List ArcNexus operator tools, read an exact workflow receipt, observe its feed, and read a specific Platfolio support report with the intended role. Record credential renewal and the supported target guard or the required platform change. | Authorized scoped platform identities and test resources. |
| **P1.1, P1.2, P1.4** | Compile and install the package in a clean consumer. Compose through Cordis and run one versioned batch. Exercise denied scope before the adapter runs, duplicate claims, stale input before committing, cancellation, a retained input request, and plugin disposal. | Installed tarball and assembled package. Use focused test adapters to force failure cases. |
| **P1.3** | Initialize a real Codex child over stdio. Inject early, interleaved, canceled, and disconnected turns with a deterministic protocol fixture. Verify observations reach only their originating turn and all callers settle on close. | Pinned Codex child for the handshake and scripted subprocess for failure cases. |
| **P2, P3, P5** | Launch the desktop binary, complete managed sign-in, close the system browser, and exercise a registered keyboard shortcut, task announcements, and work running in parallel. Observe both platform watches and wrong-scope, stale and ambiguous ordinary replies. | Clean Linux with physical audio and a desktop keyboard portal, plus signed-in Codex and scoped service accounts. |
| **P4, P6** | Pull one OCI digest, run two profiles with separate credentials and persisted state, and verify hosted restart recovery. Install the published npm package and launch the released desktop executable. | Actual registries and distribution channel, hosted deployment and clean downstream and desktop environments. |

### Source observations

Codex `0.171.0-alpha.13` emitted its experimental App Server JSON schemas
through `codex app-server generate-json-schema --experimental --out <dir>`.
Its `thread/realtime/start` schema exposes WebSocket and SDP-based WebRTC
transports. The prototype's working path uses WebRTC v3 and an audio track
with the realtime events data channel. The schemas establish available
request shapes, not account entitlement or the behavior of another build.
[Pinned upstream release](https://github.com/openai/codex/releases/tag/rust-v0.171.0-alpha.13)

ArcNexus's reference MCP service scopes a bearer credential to a project.
Its API provides an exact-receipt stream. Platfolio's checked-in reporter
session has a 30-minute lifetime and its reply body is scoped to a report
and reply ID. The checked-in reply handler has no atomic expected-question
guard. Keep live qualification open until the deployed source, credentials,
and intended test resources are known. See the
[platform reference paths](architecture.md#reference-checkouts).

## Embedded App Server

On December 3, 2026, verified the upstream Linux x86-64 musl App Server
archive against its release digest
`628681dd3826a32705e4ccbc79523a2f356e598f88b3080e1144fcb779c2db9f`.
The archive contained a single standalone `codex-app-server` executable
with SHA-256
`372d3a9396ad7bbceff0cbfdf1cf364d4fd1cf878d02239143a12d929efc8800`.
The standalone variant starts directly over stdio. The installed Codex CLI
uses the `app-server` subcommand instead.
[Upstream App Server archive](https://github.com/openai/codex/releases/download/rust-v0.171.0-alpha.13/codex-app-server-x86_64-unknown-linux-musl.tar.gz)

Generated a Node.js `24.23.0` SEA blob with `node --experimental-sea-config`
and injected it into the runtime using `postject@1.0.0-alpha.6`. The initial
354 MiB experiment embedded only the Codex executable and its digest as
assets. At startup the probe compared the digest, materialized the asset in
a private directory, and sent `initialize` over stdio. It received the
expected `0.171.0-alpha.13` identification. Docker ran the executable
as an unprivileged user in Debian 13 (`postgres:18.7-trixie`, image ID
`sha256:eece53c7c4410fb9c6556a19b8e0f2d61708a5893e2aa0a1e3c716661374ab18`)
with network disabled, no Node.js or Codex on its path, and only the
qualification file mounted. The child received an empty path and temporary
profile. The experiment's SHA-256 was
`42a702412c4f1d1082732d57034d969f518030a98e8fdcce1048fca1e32a8d68`.
[Node.js single executables](https://nodejs.org/api/single-executable-applications.html)

The clean container reported that system bubblewrap was absent. In a
separate host-side check, the extracted standalone binary ran an isolated
`command/exec` with the explicit read-only sandbox and network disabled.
The command read a test marker, could not create a second file, and exited
with code 2. Two separate signed-in model turns completed but produced no
command-execution item, so they establish model turn completion only.
The [staged candidate sandbox check](desktop.md#staged-candidate-sandbox-check)
later verified a managed shell read and a denied write-only open through the
packaged desktop. Fresh managed sign-in on that candidate remains open.

## Browser-free speech transport

On the signed-in Linux host, negotiated App Server WebRTC v3 using
`werift@0.29.3` and decoded the received Opus packets with
`opusscript@0.1.1`. The peer added an audio track carrying only synthetic
silence and an `oai-events` data channel. The first probe connected and
received 353 packets but did not decode non-silent speech after its
announcement request. The follow-up waited for the events channel to
open, supplied the prototype-style spoken-interface prompt, and then sent a
controlled `thread/realtime/appendSpeech` request. The channel reported a
turn and output-transcript events. The first 54 received packets yielded
PCM with a peak magnitude of 6,318 and 3,836 samples above 900. No browser
process was launched by either probe and no physical device was opened.
[Werift project](https://github.com/shinyoshiaki/werift-webrtc)

Use the browser-free peer and codec as the next adapter candidate. Prove
speaker output, physical capture gated by the side button, interruption,
and idle teardown through the desktop gateway. The experiment did not
establish usage accounting or qualify the embedded executable's voice path.

## Downstream qualification design

Install the packed framework in a clean npm workspace for each host's
pinned Cordis version. Record whether npm accepts the peer dependency and
whether the installed declarations and runner execute under that version.
In an isolated copy of the Platfolio kernel, pass work through its existing
`createAgentWorker` entry point and the installed runner. Observe the host's
scope, capability decision and commit. Adapt the installed App Server
transport to the ArcNexus `AppServerPort` and exercise its actual harness.
Check that the native activation still selects its assigned environment,
scoped MCP binding, and read-only policy. Version or fixture changes require
fresh evidence before claiming downstream support.

### Downstream results

On December 3, 2026, `node scripts/verify-downstream.mjs` installed the
`@fractalsynapse/agent@0.1.0` tarball with strict peer resolution in two
isolated npm workspaces. SHA-256 was
`c1ec74d4faee39e6538c157fc6961704a5759fefd54f162c0a89ee4bdb5b076e`.
Both workspaces compiled a strict TypeScript consumer and committed a
versioned batch. The initial `Context.use` probe failed against Platfolio's
Cordis version. The host's `Context.plugin` entry point compiled and ran
under both pinned host versions.

| Host | Cordis | Observed at the reference seam |
| --- | --- | --- |
| Platfolio `60d4564` | `4.0.0-rc.12` | Executed the actual kernel's `createAgentWorker`. The installed runner rejected an unlisted tool, used the admitted report capability under the project scope, and let the host record one commit. |
| ArcNexus `ca3070f` | `4.0.0-rc.13` | Executed the actual `appServerHarnessPlugin` with the installed App Server transport. The captured activation used ArcNexus's assigned environment, exact MCP binding, read-only filesystem, disabled network, and native thread detach. |
| Standalone consumer | `4.0.0-rc.14` | `node scripts/verify-consumer.mjs` installed the same tarball, compiled the public TypeScript declarations, processed one versioned input, and verified that a repeated scan performed no work. |

Both host tests use isolated fixtures at the integration seams. They leave
the reference checkouts and deployed services untouched.

### npm 0.1.0 release

On December 3, 2026, the reviewed package configuration merged in pull
request 4 as `b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9`. The packed
tarball contained the four public entry points, compiled TypeScript
declarations, README, and package metadata. Its SHA-256 was
`bb97542c563b66a929d756d8d5152e0b7b62b8952ebf404080723b235ba1eab3`.

The maintainer completed npm's two-factor publication confirmation. The
public registry returned version `0.1.0` with matching integrity
`sha512-RQIEMvc7tmLhse8prRgyHlPvVCJ5BFfSqBMGD/xWVHvqzhfy5IdAwCXb0GEERYIupM+e7AgRw0uIX4/v94Q/MQ==`.
The public install took several minutes to become available after npm
accepted the publish. Once it was available, `node scripts/verify-consumer.mjs
--published 0.1.0` installed from the public registry with a fresh cache and
without a user npm configuration. The strict TypeScript consumer completed
and committed its versioned work. The release used the reviewed tarball
and an interactive publish, so the source commit is recorded here.

The release audit repeated the clean registry check on Node.js 24.23.0
and Node.js 22.13.0. Both installed the pinned version, compiled the
strict TypeScript consumer, and committed one batch. The minimum-runtime
test used the official `node:22.13.0-bookworm-slim` image by digest
`sha256:f5a0871ab03b035c58bdb3007c3d177b001c2145c18e81817b71624dcf7d8bff`.
[npm package](https://www.npmjs.com/package/@fractalsynapse/agent/v/0.1.0) ·
[Release preparation](https://github.com/fractalsynapse/assistant/pull/4)

## Shared App Server transport

- `npm run check` passed with strict TypeScript and the first-party
  line-count and app dependency checks. The starter package uses
  `@assistant/agent@0.0.0` as a provisional private workspace name. The
  maintainer selected `@fractalsynapse/agent` for npm. Keep that package
  private in the workspace until release qualification.
- `ASSISTANT_TEST_CODEX=/usr/lib/chatgpt/resources/codex npm test` passed
  nine tests under Node.js `24.23.0`. Eight use a scripted child process.
  The real child case started unsigned-in with an isolated profile and
  disposed that child using the exported Cordis plugin. Fixture tests
  verified response order, exact server-request replies, early and unrelated
  turn events, turn interruption, disconnect, and disposal.
- The same nine tests also passed at the Node.js `22.13.0` minimum using
  `npm exec --yes --package=node@22.13.0 -- node --test packages/agent/test/codex.test.mjs`
  with the same `ASSISTANT_TEST_CODEX` path.
- A clean consumer installed the `npm pack --workspace @assistant/agent`
  tarball (SHA-256
  `8f3d9faaa1fd86c37691ce73ed273776b5533f2ed6ece75e1cc48c107cb68fff`)
  with `cordis@4.0.0-rc.14`. The consumer type-checked under TypeScript
  `5.9.3`, composed the exported Cordis plugin, initialized the standalone
  upstream App Server, and constructed the turn runner. The work journal
  and full batch path need their own clean consumer proof.

## Runner and journal acceptance design

The shared runner uses a host source, host capability registry, runtime,
and transactional journal. A run belongs to an explicit deployment scope and
definition. The journal identifies new work by the definition revision,
source, and sorted key–version pairs. Overlapping active inputs in the same
scope and source are serialized. A waiting run retains its inputs and the
exact request ID while unrelated work proceeds.

The runtime can read scoped capabilities and propose a result. The source
adapter owns the conditional commit against the saved input versions. It
receives a stable operation ID and must handle receipt replay, including when
a prior attempt applied the result but lost its response. The journal records
the proposal before committing. A restart can retry that proposal without
running the model or replacing the operation ID. Initial recovery assumes one
gateway owns the scope and its predecessor has stopped.

Use the portable transaction contract for host storage. A local SQLite
adapter provides durable transactions for a single worker and a temporary
database for tests. Application scope and source storage remain separate from
credential storage. [Node.js SQLite API](https://nodejs.org/api/sqlite.html)

| Boundary | Acceptance |
| --- | --- |
| **Composition** | Install the private npm tarball in a clean workspace and compose real Cordis, the runner, and SQLite. Process a versioned input through to an outcome using the public exports. |
| **Admission** | Two claims for overlapping inputs admit one run. A fresh input version or a different scope can proceed when appropriate. A stale commit causes no side effect. |
| **Capability** | The allowed call passes input parsing, host authorization, and result validation. An unregistered, malformed, or wrong-scope call never invokes its adapter. |
| **Human input** | Restart while waiting. Reject a wrong-scope, wrong-request, or invalid-choice reply. Resume only the matching request and allow unrelated work to proceed. |
| **Recovery** | Simulate losing the response after the commit was applied. Reopen SQLite, retry the same operation ID, and record the outcome with one application and one runtime execution. Cancellation and disposal leave reclaimable work. |

## Hosted worker acceptance design

The first worker composition uses a versioned profile, the shared runner and
SQLite journal, and a SQLite inbox with versioned items and commit receipts.
The inbox writes a receipt and marks its input version consumed in the same
transaction. This gives the worker a real host-owned conditional commit
boundary and a way to exercise the same image with separate state directories
and profiles. A process lock guards recovery against two workers using the
same state directory. The worker uses the Codex App Server adapter as its
runtime and receives credentials only at deployment.

Qualify the pinned App Server worker adapter against the generated protocol.
Use an ephemeral thread, structured final output, and only the capabilities
bound to that run. Verify ready and waiting responses, rejection of unsolicited
tools, exact-thread tool delivery, and cancellation. For the gateway, validate
every profile before readiness, enqueue distinct versioned inputs in separate
state directories, observe committed receipts, restart one worker, and verify
the receipt survives without a second execution. Repeat the operational
path from the eligible OCI digest when the image is built. Hosted deployment
remains a separate check.

The gateway also needs a way to prepare a dedicated managed profile on a
volume. Test the device sign-in command against a scripted App Server
completion and verify that it waits for the matching login ID. Treat the
actual device flow as a human-operated hosted acceptance step. Verify that
SIGTERM can recover a claimed batch even when App Server stalls before
returning the native turn ID.

### Compose and OCI release direction

On December 3, 2026, the maintainer approved local Docker Compose as the
worker environment and GitHub as the image release location. Platfolio owns
hosting. Its `packages/manifest/src/compose.ts` imports service and volume
declarations into a shared manifest. It refuses bind mounts and Compose
configs for hosted mapping, and resolves first-party `build` services from
a release-provided image digest. The Assistant's authored service therefore
uses a named volume and an environment-supplied, nonsecret profile.
See `examples/platfolio/docs/design/13-compose-first-and-execution.md` and
`examples/platfolio/packages/contracts/src/railway-changeset.ts`.

Acceptance for this increment is to validate the declared Compose service
and run two profiles from one immutable candidate, with separate named
volumes. Verify health, an exact persisted answer after restart, and absence
of cross-scope writes. For GitHub release, require a version tag, pass the
same Compose acceptance with the built image, publish through the
repository's registry credentials, then pull the returned digest and run
the Compose acceptance again. Include the image reference in the workflow
output for use by Platfolio.

## Runner and worker results

On December 3, 2026, `npm run check` enforced source boundaries and
compiled the strict TypeScript workspace. With the installed Codex CLI
selected through `ASSISTANT_TEST_CODEX`, `npm test` passed 20 tests.
The worker tests cover scoped input, exact requests, device sign-in
routing, and recovering a run when App Server stalls at shutdown. They
use a scripted App Server for controlled failures and a real unsigned-in
App Server for the process handshake.

`npm run verify:consumer` installed the private `@assistant/agent@0.0.0`
tarball, type-checked its public declarations, and composed a fresh
Cordis root and SQLite stores. It committed one versioned batch and
confirmed it was not run again. The tarball SHA-256 was
`76e7aedda951d7e21c3bfa2921ec63a090328bcc0042285ae22c4d667a1c7e86`.

`npm run verify:compose` exercised the declared worker service from the
local image
`sha256:c14be3375c9922ac10c574ac47c340abc90d1c3f9bfe4cd8261d8622424d2b71`
on Docker Compose `v5.6.0`. It ran two isolated project scopes with distinct
named state volumes, checked both container image identities and health,
rejected a second owner, and stopped and restarted the waiting worker. The
answer resumed the same run and the other profile's receipt stayed intact.
The Compose verification binds a local protocol fixture and disables its
network. Separately, the host worker used the pinned standalone App Server
with managed ChatGPT sign-in and committed the expected result of a real
model turn. Fresh managed sign-in for two container profiles remains open.

An isolated copy of the Platfolio importer at `60d4564` parsed the
Assistant Compose document with Platform settings and a supplied test
artifact. The parsed service retained its port 8080, `/health` path,
`/data` named-volume mount, and full `node … --profile-env serve`
start command. The importer consumes a service-name-to-image resolver.
Its generated handoff uses a tag plus digest because the provider has
required both. This was a parser check. Platfolio hosting stays deferred.

GitHub workflow YAML and Bash blocks parsed successfully. The release
workflow publishes from a reviewed `worker-v` GitHub Release and uses
the Compose check both before publication and after pulling the returned
digest. GitHub Actions built and passed the workspace and Compose checks
for the draft review head `81c11f7b3651ce8b508ee75a8ec86873b703dde3`.
The publication job did not run on the pull request event and waited for
the maintainer's review and release.
[Draft pull request](https://github.com/fractalsynapse/assistant/pull/1),
[Passing GitHub run](https://github.com/fractalsynapse/assistant/actions/runs/47120914961)

### Worker 0.1.0 release

After maintainer approval, GitHub merged PR 1 as
`23ca852dd59617d52f5d0133c4181f1a81b6c2c2`. The `worker-v0.1.0` release
workflow published and pulled
`ghcr.io/fractalsynapse/assistant-worker:0.1.0@sha256:5253525d76da808d759b71746d07dc8f7ccd469bdbaddcf3d58a8bb72cfaa01c`.
The release job ran the Compose acceptance on the pulled image with the
same two isolated profiles and exact persisted reply. The fixture
remained offline and used a scripted App Server. The image is the worker
release and Platfolio owns future deployment.
[GitHub release](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.0),
[Passing release run](https://github.com/fractalsynapse/assistant/actions/runs/47123435381)

### Worker 0.1.1 release

A local managed-account run of 0.1.0 failed at workspace routing. The slim
image lacked `/etc/ssl/certs/ca-certificates.crt`. The same binary recognized
the test ChatGPT profile when a trust bundle was supplied in a disposable
container. The Compose check now verifies the OS trust bundle and initializes
the embedded App Server before exercising its two scripted profiles.

GitHub merged the fix as `3da2ead330d80362473d2afe2c85005628fe7eb0` and
published `worker-v0.1.1` with digest
`sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56`.
The release job pulled and tested that digest. An independent local pull
also processed a real Codex batch with an authorized managed sign-in through
the authored Compose gateway. After stopping and starting the worker, the
scope retained one committed receipt with the expected result. The two
simultaneous profiles used fixture identities. Platfolio remains responsible
for any future hosted deployment.
[GitHub release](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.1) ·
[Passing release run](https://github.com/fractalsynapse/assistant/actions/runs/47140109162)

The expanded `npm run verify:compose -- <published-image-reference>` check
passed against the same digest on Docker Compose v5.6.0. The image probe
found an empty `/data`, no default account file or deployment profile, and
an unsigned-in real App Server. A queued item produced no journal record
or receipt after three rejected startup attempts covering profile version,
capability selection, and missing sign-in.

Two separate Compose projects used the same image digest with different
named volumes. The first profile used the scoped lookup capability and
committed its isolated record. The second waited for input. The first
profile could not answer the second profile's request. A second worker
instance could not take ownership of the second profile's volume while it
was running. The second worker exited with code zero, recovered its exact
request, accepted the answer, and restarted with one durable commit. Both
profiles retained exactly one receipt under their own scope and stopped cleanly.
These two workloads used a local scripted App Server with external network
access disabled. The maintainer confirmed one managed ChatGPT test account
is available, leaving the two-account qualification open.

The same published image accepted the runbook's sample profile through
Compose and declined to run its queued batch while signed out. A scripted
App Server then put that batch into a durable hold. After stopping the
worker, a tar archive of the named volume was restored into a fresh
Compose project's volume. The restored worker reported the exact run and
request IDs, committed the answer once, and performed no work on a second
pass. The original volume still contained the unanswered hold.

#### Managed request recovery on the published image

On December 3, 2026, Docker Compose 5.6.0 pulled
`ghcr.io/fractalsynapse/assistant-worker:0.1.1@sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56`.
An isolated Compose project used the authored service with a
`managed-clarification` profile, a fresh named volume, and one authorized
ChatGPT identity. The offline image probe started the embedded Codex with
the OS trust bundle and an empty signed-out profile.

Use the Compose `enqueue` entry point with a profile that asks for a
green-or-blue choice before returning a result. A live managed turn put
the batch into a wait with both choices and no inbox receipt. Stopping
the worker exited with code zero. Starting it on the same volume returned
the identical run ID, request ID, and choices through `status`. The
`answer` entry point rejected a stale request ID and an unlisted reply.
The exact request accepted green. Managed Codex returned
`Recovered choice: green`, and a read-only SQLite query found one scoped
inbox receipt for that run. Another clean stop and start preserved the
committed run and the exact receipt without another commit. The final
worker stop exited cleanly, and the disposable project and volume were
removed.

This qualifies durable request recovery with one managed identity.
The separate two-identity Compose acceptance remains open.

#### Interrupt a managed turn alongside a second profile

On December 3, 2026, Docker Compose 5.6.0 pulled the published worker
0.1.1 digest
`sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56`.
Two disposable Compose projects used the authored worker service and
different named volumes. The managed intake profile used the image's
embedded Codex and one authorized ChatGPT account. An offline clarification
profile used the existing scripted App Server fixture with no real account
file and no network. Both became healthy on the same image.

Each profile received an inbox entry with key `one`. The offline profile
retained a choice request. The managed profile could neither list nor
answer that request. The managed worker began billing triage, and the
host observed its journal in `running` before issuing `docker compose stop`.
It exited with code zero. The journal retained the same run as `queued`,
with no inbox receipt. The offline request stayed available throughout.

Restarting on the original volume resumed the same managed run and
committed `billing/normal: SUP-17` once. The offline profile then restarted,
resumed its own choice, and committed `green` once. The two receipts had
different operation IDs and the expected scope. Both workers exited
cleanly and retained their own result. The rehearsal removed both projects
and volumes. The second managed identity check remains open.


#### Managed lookup on the published worker

On December 3, 2026, a scoped lookup profile ran against the worker
0.1.1 digest above. The unmodified default configuration selected
`gpt-6.2-sol`. Its trace showed the declared `lookup` tool and no tool
request. A separate run used the pinned direct-tool catalog and disabled
the built-in web search tool through the profile's existing Codex
arguments. The managed App Server invoked the admitted key `one` and
tried an existing `neighbor` record outside the batch. The runner
accepted the first call, denied the second, and committed one result.

The final run used the authored Compose service with the same profile
arguments and the unwrapped embedded App Server. It committed the
expected result and exited cleanly. The diagnostic trace used a
pass-through wrapper bound into a disposable container. The final run
used the normal embedded path. Both used one authorized managed account.
The standalone generator reproduced the catalog used in these runs with
SHA-256 `2bd71e4856ee5c5170c995be2134c5d485729c1e86e6bae9e8f5adfa9bacd455`. It rejected a digest mismatch before writing output.


#### Bundled lookup catalog candidate

On December 3, 2026, the locally built worker image
`sha256:bf12f9721a920a333866676a7c90855266949d970f4a50b41a072f7cfb1c6781`
passed the offline Compose probe. The probe opened the embedded App
Server with its bundled direct-tool profile and an unsigned-in home.
It also verified the no-capability default, explicit arguments, and
custom executable path. The same image passed two scripted profiles
with separate volumes, scoped receipts, and restart recovery.

A managed Compose run selected `lookup` and supplied no catalog mount or
Codex argument overrides. It used the embedded executable and committed
one scoped result. A separate pass-through trace of the same image
confirmed automatic catalog selection, an admitted lookup of the batch
record, and denial of an existing record outside the batch. Both managed
runs used the same authorized test account.


### Worker 0.1.2 release

GitHub merged the bundled catalog change as
`761f7a38cccc608b06854e040807af9cd24905ab`. The release workflow
published `worker-v0.1.2` and ran the offline probe and two isolated
Compose profiles against the pulled registry digest `sha256:b56e12092b0fe2a866fef3dcba592978fd178d19cb5faaf2320e1dfcf6eac258`.
The image includes the pinned catalog with SHA-256
`2bd71e4856ee5c5170c995be2134c5d485729c1e86e6bae9e8f5adfa9bacd455`.

An independent local pull verified the source and version labels. On
Docker Compose 5.6.0, a managed profile selected `lookup` and used the
embedded executable and its default arguments. The worker's only
service mount was its named data volume. While the run was active,
SIGTERM exited cleanly and left the same run queued with no receipt.
Restarting on that volume completed the scoped lookup and committed one
receipt for the original run. The final stop exited cleanly and the
fixture removed the project and volume.

This release used one managed account. The local trace above verifies the
batch restriction. The published image passed scripted isolation and
recovery, and a second managed identity remains unverified.
[GitHub release](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.2)
[Passing release run](https://github.com/fractalsynapse/assistant/actions/runs/47231399194)
