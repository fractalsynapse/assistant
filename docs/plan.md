# Assistant MVP implementation plan

Use the [architecture](architecture.md) for design standards and identifiers.
Use the [acceptance checklist](checklist.md) to run and record the checks.
This plan orders the work and defines what ships in the MVP.

The [multi-device plan](multi-device-plan.md) covers the shared server,
workstation provider, and additional clients as a separate delivery sequence.

## What ships

- A **published npm package** with the shared TypeScript framework, public
  contracts, reusable Cordis plugins, and documented host integration. Prove a
  Platfolio-style runner composition and an ArcNexus-style App Server
  composition against their supported boundaries.
- A **published OCI worker image** that runs at least two specialized profiles
  from the same image with separate identities and durable, recoverable work.
  Verify the candidate and released image through Docker Compose. Publish
  through GitHub Container Registry. Platfolio owns any later hosted deployment.
- A **released Linux desktop executable** with one embedded Codex binary. It
  runs in the user's session, uses managed ChatGPT sign-in, and works with the
  settings browser closed. From voice, the user can start and check local
  Codex tasks, follow work on ArcNexus and Platfolio concurrently, hear
  questions or outcomes with the mic off, and send ordinary clarification
  replies when the source still accepts that exact request. Structured reviews
  are announced with a path to the originating review.

The MVP also proves an authenticated, explicitly enabled MCP capability
through a real gateway. ArcNexus can provide this proof. A dedicated
Platfolio MCP facade, spoken structured approvals, automatic login-session
installation, OS applets, additional operating systems, and horizontal
scaling are subsequent increments. Partner projects can keep their existing
execution engines. The MVP integration validates the reusable seams and
exercises each platform through its authorized surface.

## How to work through the phases

Apply the [five-step delivery loop](architecture.md#delivery-loop) to every
increment. Define acceptance before implementing. Review qualification work
before using it as product evidence. Each public artifact can complete its
applicable review and Phase 6 release checks independently. The overall
MVP stays open until all three artifacts and integration gates are verified.

Implement one small vertical slice using real composition before generalizing.
Phase 0 exposes the two highest risks early, browser-free voice in a
single-file bundle and authorized access to the platform workflows. Phase 1
provides the seams both apps need. The hosted lane in Phase 4 can proceed once
Phase 1's contracts are stable while desktop and connector work continues.
Keep the existing prototype runnable as a comparison. Adopt only demonstrated
reusable behavior from the reference checkouts.

| Phase | Depends on | Handoff |
| --- | --- | --- |
| **0. Baseline and qualification** | This plan and its acceptance design | Verified entry points, constrained packaging experiment, scoped integration path, and recorded open decisions. |
| **1. Shared foundation** | Phase 0 baseline and recorded boundary decisions | Installable package candidate and one real Cordis composition through the Codex transport. |
| **2. Local voice desktop** | Phase 1 and successful packaging and voice qualification | Candidate executable that runs local Codex tasks and voice on a clean Linux machine. |
| **3. Remote watch and status** | Phase 2 voice and task service. Access qualification for each connector. | Live read or watch path for both services, with durable recovery and source-labelled alerts. |
| **4. Worker and downstream adoption** | Phase 1 | Worker candidate, two qualified profiles, and evidence from downstream-compatible compositions. |
| **5. Replies and combined workflow** | Phases 2 and 3. Exact-input and authentication guarantees for writes. | The live ask, answer, resume, and announce loop across local work and both platforms. |
| **6. Review, release, and verify** | Acceptance for the artifact under review and applicable release authorization | Published artifact identities, verified consumer entry points, and operating guidance. |

## Phase 0. Baseline and qualification

1. Check the working tree, ownership and release policy, relevant project
   instructions, and pinned source evidence in the [reference checkouts](architecture.md#reference-checkouts).
   Record actual runtime, Cordis, and Codex versions. Run the existing local
   voice prototype suite if available. Keep the user's physical-mouse result
   distinct from automated evidence and the new package.
2. Design acceptance for the worker and desktop gateways, shared contracts,
   and the external integration boundaries. Record a minimal workspace,
   runtime, TypeScript build, test runner, and check strategy using existing
   tools where they suffice. Record the first supported Linux target based on
   the user's environment and clean-test availability.
3. Qualify a pinned upstream Codex executable on that target. Prove a
   single-file shell can launch it over private stdio without ambient Codex,
   Node.js, or companion executables. Prove managed sign-in and representative
   sandboxed work. Spike browser-free microphone and speaker I/O with the
   selected voice adapter and supported sign-in, including playback with
   capture closed. Record what can be measured about usage and any gaps.
   Retain an experiment only where it helps an acceptance case.
4. Identify authorized test identities, project and report scopes, and
   whether each source can be watched and answered unattended. Inspect
   ArcNexus's operator MCP and feed, and Platfolio's supported reporter access
   and exact-question reply guard. Confirm any needed Platfolio change with
   its owner against the source that will actually be deployed. Choose the
   publication destinations and Compose smoke-test entry when they first
   become necessary.

Acceptance evidence and blockers are defined in
[Phase 0 acceptance](checklist.md#phase-0-baseline-and-qualification).
Missing service access can leave that connector's live qualification open
while shared or isolated work continues.

## Phase 1. Shared foundation

1. Establish the workspace and strict TypeScript checks. Introduce only the
   app, plugin, and package boundaries needed for the first slice. Set up the
   line-count and dependency-boundary checks. Put shared classes and contract
   validation in one place and compose through Cordis.
2. Build one versioned input-to-outcome path with a scoped capability,
   journal claim, cancellation, and a conditional staged commit. Add the
   contract and integration cases for overlap, stale inputs, refused
   operations, waiting states, and failure recovery. Use the same contracts
   from isolated and persistent implementations as those are introduced.
3. Implement the reusable App Server transport and typed turn handling.
   Exercise initialization, early and interleaved events, request
   correlation, cancellation, disconnect, and disposal. Verify the same
   adapter with a real pinned App Server child through normal construction.
4. Assemble the smallest downstream consumer through public package exports.
   Create and install a package candidate, define its API and compatibility
   evidence, and identify which Cordis bindings each project can adopt.

See [Phase 1 acceptance](checklist.md#phase-1-shared-foundation).

## Phase 2. Local voice desktop

1. Compose the Linux desktop gateway with local task state, App Server,
   global shortcut input, audio, voice, and settings plugins. Build the package
   around the qualified Codex asset. Route model output through the
   coordinator and typed capabilities for starting, checking, and answering
   local tasks.
2. Deliver hold-to-talk, interruption of active task playback, mic-off
   announcements, and release and idle behavior. Run two local tasks and
   handle a question on one while the other continues. Show task or voice
   connection failures and recover or report Interrupted after restart.
3. Deliver the local settings page and use the system browser for settings
   and authentication. Store secrets through the OS credential adapter.
   Verify pause, resume, invalid settings, shortcut session loss, and sign-out. Ship
   a direct user-session run path and record OS permissions and dependencies.
4. Route ordinary voice requests through a continuing Codex conversation
   and keep explicit background tasks on their own threads. Bind the saved
   conversation to the managed account and workspace. Verify a follow-up
   after restart, a concurrent task and its exact reply, and a fresh
   conversation without the previous thread context.

See [Phase 2 acceptance](checklist.md#phase-2-local-voice-desktop).

## Phase 3. Remote watch and status

1. Compose one durable task monitor and notification queue. Recover watched
   resources on restart. Reconcile on connection changes and about every
   five minutes while work remains outstanding. Distinguish task state from
   each pending question or review.
2. Build the ArcNexus operator connector through MCP and authenticated
   receipts and timeline feeds. Exercise exact-receipt subscriptions, replay,
   and polling fallback. Keep capacity provider administration with ArcNexus.
3. Build the Platfolio connector through its support APIs. Exercise the
   appropriate reporter or maintainer identity, poll current resources, and
   surface expired or revoked sessions. Use the supported renewal or delegated
   access path that is qualified in Phase 0.
4. Run both watches concurrently through the real desktop gateway. Speak only
   actionable notifications and requested summaries. Verify terminal tasks
   stop being watched, normal polls open no voice connection, and a review
   announcement identifies and opens the exact native review when requested.

See [Phase 3 acceptance](checklist.md#phase-3-remote-watch-and-status).

## Phase 4. Worker and downstream adoption

1. Compose the same runner through a headless worker gateway. Validate a
   versioned profile from declared capabilities and secret references.
   Provide readiness, durable admission and journal recovery, configurable
   identity, and shutdown. Start with one replica per configured worker.
2. Build the OCI image and qualify it with two profiles and independent test
   identities. Verify startup, scoped work, and restart recovery with Docker
   Compose. Keep the Compose service declaration suitable for Platfolio's
   import. Platfolio owns any future hosted environment deployment.
3. Prove npm use cases from clean downstream installs. Exercise Platfolio's
   kernel adapter boundary for the runner and ArcNexus's harness boundary
   for the App Server client using actual host compositions or approved
   integration checkouts. Run the hosts' applicable checks and record
   supported Cordis versions. Keep project-specific rules and credentials
   in the consuming application.

See [Phase 4 acceptance](checklist.md#phase-4-worker-and-downstream-adoption).

## Phase 5. Replies and combined workflow

1. Bind every reply to the exact spoken request at capture start. Use
   ArcNexus's receipt and gate IDs. For Platfolio, require a verified
   server-side expected-question or revision precondition and safe replay
   behavior. If it is missing, implement it in the authorized integration
   source or coordinate owner delivery and verify the deployed contract
   before enabling voice writes. Reuse a reply ID where the platform
   guarantees it.
2. Exercise ambiguous writes, stale and wrong-scope requests, identity loss,
   and missing authorization. Reconcile remote receipts before retrying.
   Speak the recorded result of a reply and follow the workflow to its separate
   eventual outcome. Open an exact native review for structured decisions.
3. Run the complete user journey on a signed-in, clean-machine executable
   with authorized test accounts. Start local work and watch both platforms,
   answer ordinary questions across the systems, and verify work continues
   while another task waits. Exercise one useful allowlisted MCP operation
   through the user-facing route. Preserve evidence with no sensitive content.

See [Phase 5 acceptance](checklist.md#phase-5-replies-and-combined-workflow).

## Phase 6. Review, release, and verify

1. Review architecture and acceptance against a pinned candidate, including
   any evidence affected by changes since earlier phases. Prepare configuration
   and compatibility reference, release notes, operator runbooks, artifact
   provenance and checksums, and recovery or rollback instructions. Link them
   from the architecture's knowledge-base index.
2. With publication authority, release the npm package, publish the OCI image
   and immutable digest to GitHub Container Registry, and distribute the signed or checksummed Linux
   executable through the agreed channel. Verify each delivered artifact by
   installing, pulling and running, or downloading and launching it through
   its normal consumer entry point.
   GitHub Releases on `fractalsynapse/assistant` is the Linux channel approved
   after live desktop acceptance. The second managed worker account check
   remains a lower-priority follow-up in Phase 4.
3. Record released versions and observed availability, and complete the MVP
   checklist from evidence. Record residual limitations and keep future
   increments in the knowledge base. Shared contract test coverage, local
   builds, and release candidates are supporting evidence. The goal is
   complete when required product and publication evidence is present.

See [Phase 6 acceptance](checklist.md#phase-6-review-release-and-verify).

Prepare `@fractalsynapse/agent@0.1.0` as the first shared npm candidate. The clean
consumer must install it by that name, compile the strict TypeScript
example, and run it through the public package exports. Verify the published
version separately from the locally packed candidate. Record the reviewed
source revision, tarball digest, npm integrity, and public npm install result.

## Decisions that can block an increment

| Decision or dependency | When to resolve it |
| --- | --- |
| Which first Linux target, packager, voice transport, and upstream Codex build meet the single-file requirement | During Phase 0. If there is no qualifying option, record the failed configurations and ask before changing the product constraints. |
| Which ArcNexus and Platfolio accounts, URLs, and test scopes are authorized, and who owns any platform change | Before live access or changes in the affected lane. Ask for access through the product's supported sign-in or credential setup flow. |
| How Platfolio renews reporter access and enforces the exact clarification on submission | Qualify access for Phase 3 and require substantive server-side evidence before the Phase 5 write path is enabled. |
| Where to publish, deploy, and distribute, and who authorizes each action | Before the affected external action. Continue local packaging and documented acceptance independently when possible. |

Use the user question tool when material information or authorization is
needed. Name the blocked check, say why the answer is needed, and keep work
moving on independent items. Record the answer in the relevant plan or
contract and keep credentials out of the record.
