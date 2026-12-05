# Agent framework, hosted worker, and voice assistant

**Status.** Target architecture. The Linux voice prototype has demonstrated
ChatGPT sign-in, a spoken Codex question, and an answer captured with a side
mouse button. The desktop uses a configurable, system-registered keyboard
shortcut for production push-to-talk. The [checklist](checklist.md) tracks
verification of each deliverable.

The project gives people a single voice assistant for work that happens in
several places. Platfolio and ArcNexus continue to run their own workflows.
The desktop assistant follows work, speaks when it needs the user, and sends
the user's response through the correct account and operation. The same core
agent framework also lets projects embed an agent or deploy a configured worker.

## Deliverables

| Deliverable | Who uses it | Public boundary |
| --- | --- | --- |
| **Core npm package** | Projects embedding agent behavior, including Platfolio and ArcNexus where it fits | Versioned TypeScript contracts, reusable agent classes, and Cordis plugins. A host provides adapters for its data, credentials, execution policy, and persistence. |
| **Published OCI worker image** | Teams running specialized agents through Compose or hosting them through Platfolio | One prebuilt, headless image configured with a profile and a persistent volume. Supported specializations use the same image. |
| **Desktop executable** | A person following and directing work from their own machine | One file per supported OS and architecture. It embeds the Codex binary that provides App Server, serves one local settings page, and runs the voice interface in the user's session. It uses the system browser for settings and sign-in. |

The npm package and image are the internal integration surfaces. Both run the
same framework, and neither needs desktop capabilities. The desktop executable
is the external integration surface. It uses that framework for local work and
talks to remote services through their authenticated APIs and MCP tools.
App Server processes, project databases, and credentials stay with the host that
owns them.

## Architecture rules

1. **Organize by apps and plugins.** Each runnable app owns a thin gateway,
   which validates configuration, selects adapters, assembles one Cordis
   context, and starts and stops it. Behavior goes in plugins. Platform, OS,
   storage, transport, and provider specifics go in adapters behind typed
   contracts. These rules apply to worker, desktop, and embedded compositions.
2. **Eliminate duplicate code and boilerplate.** Reuse contracts, schemas,
   parsing, lifecycle, and policy mechanisms. Extract repeated code or wiring
   into a named class, service, or plugin with a clear owner. Derive boundary
   representations from a canonical schema. Each gateway declares only the
   capabilities and adapters it actually selects.
3. **Write readable TypeScript.** Use strict TypeScript and focused classes
   for stateful services and adapters. Keep functions, methods, classes, and
   files short enough to understand in place. First-party code files have a
   hard limit of **500 physical lines, including comments and blank lines**.
   Write comments where they explain an invariant, a protocol detail, or why a
   decision was made. Split code at a responsibility boundary and enforce the
   line limit during review and CI.
4. **Follow the delivery loop in order.** Document the intent, design
   acceptance tests at gateways and shared contracts, implement to that
   acceptance with unit and integration tests, review against these standards,
   then release. The [delivery loop](#delivery-loop) defines the evidence for
   each step.
5. **Use `docs/` as the knowledge base.** Keep strategy, standards,
   contracts, operating instructions, and evidence discoverable from the
   [knowledge base index](#knowledge-base-index). Update the canonical guidance
   when behavior changes and link to it from other documents.
6. **Start with the simplest complete solution.** Compose small services
   and adapters to handle larger workflows. Add abstractions when a contract
   needs a boundary or existing behavior can be reused. Favor a direct call,
   a single scheduler, and an existing store while they meet acceptance.

### Code ownership and dependency direction

| Location | Owns | Dependency direction |
| --- | --- | --- |
| `apps/worker/` | Hosted process entry, profile selection, deployment wiring, image build | Assembles the selected plugins and adapters through the package exports. |
| `apps/desktop/` | User-session entry, loopback settings gateway and embedded assets, target binary build | Assembles desktop plugins, a local Codex adapter, and configured connectors. |
| `plugins/` | Composable runner, task monitoring, Codex, MCP, platform, storage, and desktop behavior as those capabilities are introduced | Each plugin declares the services it requires and provides. Put concrete adapters with the capability that owns their contract. |
| `packages/agent/` | npm package entry points, shared contracts, and framework-independent classes | Exports selected reusable plugins and contracts. The shared classes depend on contracts. |

These paths describe the intended source layout. Applications import the
package or plugin interfaces. Plugins depend on shared contract modules,
and package entry points can re-export plugins without creating an import
cycle through the public entry point. Cordis binds service lifetimes,
configuration, and dependencies. A plugin that starts a timer, subscription,
audio device, or process owns its cleanup. Cordis scopes service resolution.
Remote systems apply their own authorization for every operation.

Keep Cordis-specific types out of the portable contracts. Platfolio currently
vendors Cordis `4.0.0-rc.12` behind its kernel, ArcNexus pins `4.0.0-rc.13`,
and the reference checkout is `4.0.0-rc.14`. Use each application's supported
composition boundary and qualify the plugin bindings against each version
before advertising compatibility. Adopt host upgrades independently.

## Internal integration

### npm package

The package gives a host a small set of stable contracts. Publish compiled
JavaScript and TypeScript declarations. Publish supported runtime and Cordis
versions, compatibility policy, and the contract tests that downstream hosts
can run against their adapters.

| Contract | Responsibility |
| --- | --- |
| Agent definition | Configured identity, instructions and constraints, trigger, source, and allowed capabilities. |
| Source and batch | Read versioned input, produce work with stable input identities, and prepare a commit that can verify those inputs are still current. |
| Runtime | Execute with the selected model adapter and capabilities, emit observations, accept cancellation, and surface structured requests for human input. |
| Capability registry and policy | Resolve only host-registered operations, validate inputs and results, and assert scope before execution. Staged changes go through the host's commit policy. |
| Journal | Claim work, record execution and waiting states, retain operation identities and results, and recover after restart. The host supplies its durability and atomicity. |
| Task connector | Discover and read tasks and pending requests, optionally follow changes, and submit a typed response under the configured identity. |

Start with Platfolio's declarative runner, scoped capabilities, durable input
claims, and staged commit. Pair them with ArcNexus's App Server client pattern.
That client correlates request IDs, routes observations by thread and turn,
buffers early events until the turn is identified, and propagates disconnects.
Use one reusable Codex transport adapter with host-specific sign-in, execution
configuration, and approval handlers. Generate or validate protocol bindings
against the pinned Codex build and exercise interleaved turns in contract tests.
Keep Platfolio's support policy and ArcNexus's workflow and profile policy in
their respective projects.

For an embedded installation, the host composes the framework using its own
Cordis gateway. Platfolio adopts the contracts through its kernel and supplies
its existing support source, triage capabilities, and journal. ArcNexus adopts
the App Server adapter behind its execution harness and retains capacity
admission, assignment, profile selection, and workflow gates. Its execution
profiles select the model, reasoning, and permitted operation categories for
assigned work. Migrate one proven seam at a time using existing acceptance
as a compatibility check.

### Published OCI worker image

The image runs the shared framework with an explicit set of installed plugins
and adapters. To specialize it, supply a versioned profile selecting an agent
definition, input source, registered capabilities, runtime and auth mode,
journal, and any cadence or resource limits. Configuration chooses from
installed capabilities. New executable behavior ships as a reviewed plugin in
a new image version, or a host can build a custom composition from npm.

- **Startup.** Validate the complete profile and resolve required secret
  references before admitting work. Profiles that select capabilities use
  the worker image's pinned direct-tool catalog with the embedded App
  Server by default. Explicit executable and argument overrides retain
  host control. Report readiness after required adapters connect.
  Support a host-provided HTTP health endpoint when the deployment
  needs it, with no public application or settings surface by default.
- **Work and recovery.** Start with one replica per configured worker.
  Claim work using stable input identity and version, and make the final
  commit conditional on current inputs. Store holds and outcomes durably.
  On termination, stop claiming work, drain or cancel in-flight operations,
  and leave interrupted jobs recoverable. Require a shared journal with
  atomic claims before supporting multiple replicas for the same queue.
- **Identity and state.** Give each deployment its own runtime identity,
  tool credentials, and scoped workspace. Supply credentials through a
  deployment secret store or a protected managed Codex profile as applicable.
  Persist required state on a mounted volume for a single instance or in
  an external store. Keep secrets and mutable state out of image layers.
- **Release to GitHub and verify with Compose.** Publish the versioned OCI
  artifact to GitHub Container Registry and report its immutable digest.
  Verify two profiles and restart recovery through local Docker Compose.
  Platfolio owns hosting, including any future Railway configuration,
  runner access and deployment observation. Its Compose importer maps
  named volumes, health and environment variables and gets first-party
  image digests from release evidence. Keep this project's service
  declaration portable so Platfolio can plan from it.
  [GitHub Container Registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

Start with one read-only or staged-work profile for the hosted proof and one
additional configuration to demonstrate reuse. Specialized support and
workflow integrations should use their authorized service surfaces and
existing ownership rules.

## External integration

### Desktop runtime and single-file distribution

Start on Linux, the prototype's verified environment. The user's session
owns one assistant process. The desktop gateway starts the local plugins,
loads settings, and manages the embedded App Server child over private
stdio. Local Codex tasks may run in parallel. The task registry keeps their
identities and known outcomes separately from remote watches so the assistant
can recover their status or report an interruption after a process restart.

The executable embeds the assistant, its static settings page, and one
pinned upstream Codex executable for the target. **Codex is the only bundled
companion executable. There is no bundled browser.** Open settings and managed
sign-in in the user's system browser. Voice capture and playback live in an
audio adapter that works with the settings page closed. The prototype's
headless Chrome media bridge is development evidence. Qualify a browser-free
audio path for release.

Evaluate a single-executable TypeScript packaging toolchain on the first
target. Node.js single-executable applications provide an asset mechanism and
are one candidate. If the platform requires a file for child execution,
materialize the verified Codex asset in a private, versioned directory and
spawn that exact path. Record the upstream version, source, integrity digest,
and distribution notices. Exercise the chosen Codex executable's sandbox and
target features without a preinstalled Codex or extra companion executables.
Upstream package variants can include helpers. If the selected executable
requires one for a promised feature, that feature and build combination
has failed this release contract. Qualify another supported build or return
the dependency decision to the maintainer. [Node.js single executables](https://nodejs.org/api/single-executable-applications.html),
[Codex upstream package layout](https://github.com/openai/codex/tree/main/scripts/codex_package),
[Codex source license](https://github.com/openai/codex/blob/main/LICENSE)

Use App Server's managed ChatGPT sign-in for the desktop Codex adapter and
show its connection state under settings. Keep project and MCP credentials
separate and scoped by connection. The prototype used experimental App Server
WebRTC v3. Its availability, audio transport compatibility, and usage accounting
need qualification with the pinned build and supported accounts before release.
If voice is unavailable, task watching remains active and settings show the
degraded state. [Codex App Server protocol and authentication](https://learn.chatgpt.com/docs/app-server)

Later distribution can add user-session startup and an OS status applet.
The applet should read status, enable or pause the assistant, and open the
same settings page through a narrow local control surface. It should reuse
the existing process and settings contract. The initial binary can be run
directly. Background service installation, applets, and additional OS targets
are separate release increments.

### Voice, settings, and task monitoring

- **Wake and interrupt.** A shortcut registered by the desktop arms capture
  on the first hold. The configurable default is F12. Keydown opens the
  microphone for direct input. Speaking over a task announcement stops playback
  while capture and unrelated work continue. Release, shortcut
  session loss, pause, and shutdown close the microphone. Audio output can start
  independently to deliver an alert with the microphone closed. Close the
  speech session after its idle period without stopping the task monitor.
- **Watch and notify.** Keep a durable personal list keyed by connection,
  scope, and remote task ID. Use a supported event feed as a change hint and
  reconcile from the authoritative task on startup, reconnect, or roughly
  every five minutes while work is outstanding. Poll sources without a feed.
  Store replay cursors where supported. Announce input requests, meaningful
  failures, and completion. Announce when ArcNexus refuses the exact
  receipt read or when an authorized reporter list no longer contains the
  watched Platfolio report in its configured scope.
  Summarize ordinary progress on request. Stop
  polling a completed item. Routine reconciliation opens no voice session.
- **Route input.** Speak one pending question at a time, naming its source.
  Bind the utterance to the selected task, request, and the announced
  question wording when capture begins. Keep the last spoken offer across
  pause and restart when it is still the exact selected question. Require
  a new offer before using a different or older question. A wording change on the same gate
  expires that offer and makes the updated question eligible to speak.
  Structured review announcements also bind to the proposal or objective
  revision so a replacement can be announced under the same gate. Reviews
  from different watched workflows can be announced independently. An
  explicit handoff uses the last acknowledged review announcement, even
  after restart, and rechecks its exact request before opening the browser.
  Reconcile a replaced, ended, or inaccessible review when that check
  discovers it, including when no feed update has arrived.
  Validate against the latest remote state before submitting. A hold pauses
  its own workflow or turn. Other workflows and the voice interface stay
  available. Account and permission checks belong to the connector and host.
- **Continue a conversation.** Use one local Codex conversation for ordinary
  requests and follow-ups. Serialize its turns and keep explicitly started
  background tasks on independent threads. Codex owns the conversation
  transcript. The desktop keeps a thread reference scoped to the verified
  managed account and local workspace. Sign-out or an account change retires
  that account's queued conversation work. A fresh conversation replaces
  the active reference. Keep task receipts and exact input routing in the
  existing task journal and handlers.
- **Control and configure.** Serve one page on a loopback-only, locally
  authorized settings gateway. Configure the shortcut, voice and persona,
  monitoring cadence, and connected accounts. Show availability and provide
  connection, pause, and resume controls. Pausing closes capture and stops new
  local dispatch and notifications. Connected unfinished watches report
  paused. Remote work stays with the platforms. Resuming refreshes their
  status. Voice is the everyday interface.

Every MCP connection requires a bearer token issued or accepted by that server.
The server uses the token to identify the user and enforce their access policy
when listing and calling tools. Each entry contains the Streamable HTTP endpoint
URL, that token, and task instructions. The settings page can add and remove
any service without a platform selector. The desktop keeps the token in
Secret Service. MCP requests send it only to the configured endpoint. Codex
receives the service instructions and requests the token-scoped catalog
when a task needs it. A structured Codex decision requests each call and the
desktop returns its result to the same task. The first generic execution
path admits tools marked read-only, validates their arguments, and delegates
authorization to the server. Release any server-issued MCP session after
the scoped operation, using the same endpoint and bearer token. Bound
cleanup and honor the connection's cancellation before returning a result.
Guarded replies and structured reviews use their specific platform adapters.
A generic connection supplies tools for tasks. When its URL
matches the ArcNexus operator route, the watch adapter can derive the project
from that URL. Before monitoring a receipt, verify the operator server
identity and read the exact receipt with the registered service token.
Link the watch to the service identity and reuse its credential lifecycle.
An ArcNexus web gateway can expose the MCP endpoint at
`/api/projects/{project}/mcp`, proxy the existing feed routes under the same
`/api` prefix, and serve the native review pages on that origin. Start
authenticated feeds only after the configured operator endpoint has
verified the exact receipt. Keep browser links on that origin and free of
the token. The bare `/projects/{project}/mcp` endpoint uses periodic MCP
reads. Platfolio's current support API
retains a separate scoped setup until its public MCP and identity contract
is available.

“Watch my current ArcNexus workflow” uses the authorized operator scope to
resolve its current active workflow to an exact receipt. With multiple
connections, the user supplies a project or selects a connection in settings.
The monitor saves the selected receipt and follows it through reconciliation,
even if another workflow becomes current. A separate spoken request can
start local Codex work in parallel. The coordinator sends each task's
questions and outcomes back to the voice adapter.

### Remote connectors

| Platform | Read and follow | Act and confirm |
| --- | --- | --- |
| **ArcNexus** | Authenticate as an operator to `/projects/{project}/mcp`. Use workflow list and read tools, and follow an exact receipt or execution timeline through the authenticated API feed where available. Use MCP timeline reads and reconciliation when a stream is unavailable, including when the web gateway reports the outage inside its stream. Recover from the latest verified cursor. | Submit `answer_workflow` with the exact receipt and gate IDs. ArcNexus owns the workflow transition and capacity provider execution. For a structured review, retain the exact typed proposal and baseline. Report the recorded decision or queued resumption separately from the eventual outcome. |
| **Platfolio** | Start with the authenticated support APIs. Watch reporter conversations or the maintainer queue for the authorized role. Its current agent MCP catalog serves individual worker runs. A future support MCP facade should reuse the same platform operations and schemas. | Reporter replies transition a clarification back into review for a later batch. Reuse the same reply identifier on safe retries. Add a server-side expected question or revision check before automatic voice reply so a racing clarification cannot change the reply target. Treat maintainership and publication approval as separate privileged operations. |
| **Other MCP applications** | Connect using the server's supported transport and authentication. Allow explicitly selected capabilities. A connector declares how to discover tasks, obtain current state, and follow updates if supported. | Convert the user's intent to a scoped, schema-validated tool call. Add application-specific confirmation and recovery where the underlying operations support them. Ordinary MCP tools can be useful without implementing task watching. |

The ArcNexus operator connector uses the deployed operator authentication
surface. The reference composition authenticates a configured bearer
credential and resolves project access. Keep capacity enrollment and launcher
credentials with the capacity provider. Platfolio reporter sessions are
short-lived in the reference checkout. Unattended reporter monitoring requires
a supported renewal or delegated access path. Keep reporter and maintainer
identities distinct. Use MCP OAuth where a connected service supports it and
protect credentials through the OS credential store or the deployment secret
store.

### State and authorization across all deliverables

- Record a task separately from its current human-input request. The request
  includes the connection, scope, task and request identities, and the source
  version or gate. Preserve structured choices and review evidence. A refresh
  can replace a stale request, but cannot retarget an in-progress answer.
- Let the platform decide which transitions are valid. Treat model output and
  tool text as data. A proposed write runs only through an allowlisted action
  with the correct identity, current object, and applicable user confirmation.
  For the pilot, open structured reviews in the originating platform.
  Add spoken approvals only after the exact-target and confirmation tests pass.
- Keep discovery, announcement, submission, and outcome distinct in the
  journal. Resume safely after restart and suppress duplicate announcements
  for the same observed request where delivery is known. After an ambiguous
  write failure, check for a remote receipt or current state before retrying.
  Retain an exact receipt found by concurrent monitoring while its
  submission is active. Announce the terminal outcome after the submission
  settles. Startup and resume can check a terminal watch for the exact
  receipt of an unresolved submission. Routine polling and subscriptions stay
  stopped for terminal watches, even when a delayed reply response returns
  an earlier workflow snapshot.
  Reuse an operation identity only where the platform defines replay behavior.
- Persist the minimum state needed for recovery. Limit diagnostic records to
  scoped identities, transitions, reasons, and artifact versions. Keep raw
  audio, transcript history, and credentials out of routine logs. Revoking
  one connection stops its work and leaves the others available.

## Delivery loop

Apply these steps in this order to every delivery increment. A change found
during review returns to the earliest affected step and refreshes all
dependent evidence.

| Step | Required output |
| --- | --- |
| **1. Documentation** | Record intended behavior, ownership, constraints, affected contracts, and what would constitute release evidence. Update the canonical architectural or operational guidance first. |
| **2. Design acceptance** | Design and record observable acceptance tests at the actual app gateway and shared package contracts. Cover the normal path, failure and recovery, compatibility, and boundaries with credentials or human decisions. |
| **3. Implement to acceptance** | Implement against those cases, with unit tests for focused behavior and integration tests for assembled plugins and real protocols. Exercise the default production wiring and the artifact users will actually install or deploy. |
| **4. Review architecture and evidence** | Review the gateway/plugin split, duplication, class and file focus, line limit, simplicity, trust boundaries, compatibility, and docs. Identify what the tests proved and what still depends on a real environment. |
| **5. Release** | Under maintainer authorization, pin the reviewed revision, build and identify each artifact, and publish the applicable npm version, OCI digest, or target executable. Verify availability and install, pull, or launch the released artifact. Record limitations, configuration compatibility, provenance and checksums, and a recovery or rollback path. |

### Minimum acceptance by surface

| Surface | Acceptance evidence |
| --- | --- |
| **Shared contracts and npm** | A clean downstream fixture installs the candidate package, composes its exported Cordis plugins, and executes a batch to a recorded outcome. Tests cover rejected capabilities, stale input, overlapping claims, cancellation and disposal, interleaved Codex events, and disconnect recovery. Each advertised Cordis version has a host composition test. |
| **Worker image** | Run the candidate image by immutable identity in Docker Compose. Test two profiles, readiness, invalid config, graceful stop, durable restart, and isolated scope. Verify a meaningful managed Codex run and pull the released GHCR digest for the final Compose check. |
| **Desktop binary** | On a clean supported machine, launch the shipped file with no separately installed Node.js or Codex and no bundled browser. Complete managed sign-in. With the settings browser closed, exercise the registered shortcut, interruption of active task playback, two concurrent tasks, and a spoken alert with the microphone off. Restart and recover watched tasks. Verify disconnect, permission loss, and pause. |
| **Platform connectors** | With test identities, watch one ArcNexus receipt and one Platfolio report concurrently. Exercise replay and polling, a valid clarification, stale and wrong-scope rejection, and a lost response after a write. Verify that per-task holds leave other work running. Exercise review approval separately before enabling voice writes for that operation. |

## Adoption sequence

1. **Prove the shared boundary and read-only desktop integrations.** Extract
   the smallest runner and Codex adapter contracts needed by a local gateway.
   Compose Cordis and watch one real task from each platform. Prove restart,
   closed-browser voice, and the embedded Codex binary early.
2. **Prove a deployable worker.** Qualify the npm package, the two-profile
   deployment, and the recoverable journal. Publish and verify the package
   and OCI image through the delivery loop. Pilot adoption of one existing
   App Server or runner seam per host.
3. **Release the desktop executable and grow capabilities.** Release the
   standalone voice assistant after its clean-machine and connection tests.
   Add normal replies once the source-specific stale-input guarantees are met.
   Release structured approvals, distribution services, and applets through
   their own acceptance and review increments.

The shared package is `@fractalsynapse/agent` on npm, and the worker image uses
GitHub Container Registry. The first desktop target is Linux x86-64 with Node.js
single-executable packaging, PipeWire audio, and a pinned embedded Codex build.
GitHub Releases is the approved desktop distribution channel after acceptance.
Live platform identity and endpoint contracts remain open while the platform
owners rework those surfaces.

## Knowledge base index

| Where to start | Canonical material |
| --- | --- |
| Product strategy, boundaries, and architecture standards | This document. Use the deliverables, architecture rules, and delivery loop as the reference for new work. |
| Implementation order and MVP scope | [Phased implementation plan](plan.md). |
| Releases and acceptance | [Release notes and artifact identities](releases.md), [live acceptance handoff](releases.md#resume-live-acceptance), [MVP acceptance checklist](checklist.md). |
| Initial baseline and technical qualification | [Foundation evidence](foundation-evidence.md). |
| Hosted worker configuration and operation | [Worker runbook](worker.md). |
| Desktop operation and local voice verification | [Linux desktop](desktop.md). |
| Opt-in GPT-Live desktop experiment | [Voice, conversation memory, and MCP routing](gpt-live-prototype.md). |
| Shared server, workstation provider, and device clients | [Multi-device architecture](multi-device-architecture.md), [phased plan](multi-device-plan.md), and [acceptance checklist](multi-device-checklist.md). |
| Local shared settings and task inbox server | [Compose server runbook](multi-device-server.md). |
| Shared sign-in, device enrollment, and experience | [Identity and experience](shared-identity-and-experience.md) and [Keycloak setup](shared-identity-setup.md). |
| Repository and decision procedure | [Project instructions](../AGENTS.md), [configuration guide](project-configuration.md), and [scaffold maintenance policy](MAINTAINING.md). |
| Verification and evidence | [Scaffold validation guide](validation.md) and [current scaffold validation results](validation-results.md). Record product acceptance near the gateway and shared contract designs as they are introduced. |
| Agent framework adoption | [Portable skill](../skills/adopt-fractalsynapse-agent/SKILL.md) and [integration guide with platform handoffs](agent-adoption-guide.md). |
| Package, profile, and compatibility reference | [Package API](../packages/agent/README.md), [downstream qualification](foundation-evidence.md#downstream-qualification-design), and [worker profiles](worker.md). Link each published version to its supported adapters and profiles. |
| Shipping and recovery | [Worker registry and Platfolio handoff](worker.md#github-release-and-platfolio-handoff), [worker recovery](worker.md#recover-or-roll-back), [Linux distribution and recovery](desktop.md#linux-distribution-and-recovery). |
| Design decisions | Record decisions in the section or contract they change. Split a decision into its own indexed document if it needs rationale and evidence beyond that section. |

### Reference checkouts

These paths identify the source used for this design. The reference checkouts
and the experimental voice prototype can be present locally outside the
tracked product documentation.

| Reference | Where to look |
| --- | --- |
| **Platfolio `60d4564`** | `examples/platfolio/packages/contracts/src/agent.ts` and `packages/kernel/src/agent-runner.ts` for agent definitions and execution. `apps/control-plane/src/support-worker/` and `apps/control-plane/src/support.ts` for staged support actions and the conversation lifecycle. `apps/control-plane/openapi.yaml` for the integration surface. |
| **ArcNexus `ca3070f`** | `examples/arcnexus/packages/execution/src/app-server-harness.ts` for turn lifecycle, `packages/architecture/src/request.ts` for execution profiles, and `apps/launcher/README.md` for capacity orchestration. `apps/host/src/request-worker.ts` and `packages/commands/src/browser.ts` for holds and answers. `apps/mcp/src/index.ts` and `apps/api/src/project-feed.ts` for operator integration. |
| **Cordis `v4.0.0-rc.14`** | `examples/cordis/packages/core/src/registry.ts`, `context.ts`, and `fiber.ts` for plugin registration, service scope, and disposal. |
| **Voice prototype** | `prototypes/codex-voice/README.md`, `main.mjs`, `runtime.mjs`, and `voice.mjs` for the Linux side-button demo, media prerequisites, and experimental WebRTC session lifecycle. |
