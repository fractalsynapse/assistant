# Multi-device Assistant phased plan

Use the [multi-device architecture](multi-device-architecture.md) for boundaries
and the [delivery loop](architecture.md#delivery-loop) for each phase. The first
target is one owner with an Ubuntu workstation and a phone. A Compose server
hosts shared settings and coordination. The workstation runs Codex under its
own managed account. The first native mobile target is Android in the default
assistant role on a phone and tablet. This is a draft plan. The existing
[MVP checklist](checklist.md) tracks its own release acceptance.
Track delivery of these phases in the [multi-device checklist](multi-device-checklist.md).

## Phase 1. Compose server and shared settings

**Outcome.** A user signs in to one responsive settings page from the desktop
and phone and sees the same profile and task inbox.

1. Define the smallest versioned API for shared settings, identity, device and
   provider registration, task snapshots and events. Document command and event
   schemas and the data each caller can access. Design gateway acceptance before
   implementing the endpoints.
2. Compose one server from reusable Cordis plugins. Use SQLite on a persistent
   Compose volume and a test identity adapter for isolated checks. Bring up the
   authenticated web settings page and a basic task inbox. Exercise HTTPS from
   the phone using the approved private-network test endpoint.
3. Reuse the existing persona, voice, watch and MCP configuration models where
   they fit. Attach a loopback MCP fixture and store the credential in the server
   secret store. Use a scripted provider to exercise the task view and event
   reconnection while the workstation provider is under development.

**Acceptance.** An edit made on the desktop appears on the phone and survives a
server restart. A removed device loses access. Reconnecting clients recover the
current inbox after missed events. The gateway denies settings and task reads to
unauthorized clients. The owner can see connection details and whether a
credential is configured. Test that API responses, images, and logs omit secret
values. Preserve the Compose specification and the clean-volume and restart
evidence.

## Phase 2. Workstation Codex and desktop-to-phone handoff

**Outcome.** Start a real Codex task from Ubuntu, close the desktop voice client,
and answer its pending question from the phone browser.

1. Install the Ubuntu capacity provider as a user service. Pair it with the
   server, register an explicit test workspace, and reuse the private App
   Server transport. Support browser OAuth and device-code login using the
   existing adapters. First prove each login with controlled App Server events.
   Qualify both against the pinned Codex binary and an authorized account before
   calling provider sign-in ready.
2. Wire task assignments, provider acknowledgment, progress, exact questions,
   replies, and completion. Use the existing voice task and question logic
   where possible. Exercise reconnect and duplicate delivery using text first
   to separate task lifecycle problems from voice problems.
3. Move Live session creation, routing, and summary recall to the server. Wire
   the existing Ubuntu F12 capture/playback path and the phone browser talk
   control to it. Preserve the mic-off question path. Add a small Ubuntu
   applet for availability, a capture toggle, and the shared settings link.
   Include the applet in this phase without making the tray presentation a
   dependency of the handoff test.
4. Add self-update for the workstation provider and its pinned Codex as a unit.
   Prove a signed upgrade and rollback in an isolated local release channel.
   Qualify an update while a task is waiting as a deferred update. Keep the
   provider's credentials and registration across the switch.

**Acceptance.** From a physical Ubuntu desktop, hold F12 to start a task that
asks a question and waits. Release F12, close the desktop client, and leave the
provider service running. On the physical phone, open the same waiting question
through the web inbox and answer by voice. Observe the same Codex turn resume
and finish. A second independent task can finish while the first waits. Record
the task, attempt, question revision and result with sensitive content redacted.
Exercise the second-device text reply as a diagnostic control.

**Recovery checks.** Submit the same response from two devices and observe one
accepted answer. Reject a stale revision and an answer from a revoked device.
Restart the server while a provider remains active and recover the pending
question. Disconnect the provider during assignment and verify a single turn
across reconnect. Verify safe behavior when the
workstation is offline, when the Codex account changes, and when a provider crash
interrupts a waiting turn. Exercise successful OAuth and device-code login in
separate local profiles, and exercise expiration or cancellation through a
controlled fixture. Verify an invalid update is rejected, an active turn defers
an update, and a failed candidate rolls back.

## Phase 3. Native Android assistant

**Outcome.** The owner can choose Assistant as the default Android assistant and
use the system invocation to start the same voice experience on a phone and tablet.

1. Build a minimal native client for the existing server API. Pair it with the
   same owner, open the shared settings page, and handle the pending-question
   notification. Launch directly into the exact task when the notification is
   tapped.
2. Implement the Android assistant-role integration and voice interaction
   session. Use the supported system invocation and explicitly scoped microphone
   capture. Keep the native client responsible for device audio permissions and
   playback. Use the existing server-side routing and authorization.
3. Test on the target physical phone and tablet. Document the device, OS, gesture
   or button, and which invocation behaviors actually work. Qualify lock-screen
   access and wake-word behavior as separate capabilities after the core default
   assistant flow passes.

**Acceptance.** Select Assistant in Android's default assistant settings and use
the system invocation from another app on both devices. Exercise direct voice
conversation, a workstation Codex task, a notification while the client is
inactive, and an exact spoken follow-up. Verify microphone capture ends when the
session ends and that removing the device or changing the default role stops the
relevant access. Carry forward the same owner profile and conversation summaries
from the server. Record any platform-specific gaps before distribution.

## Phase 4. Firefox extension and Ubuntu distribution

**Outcome.** The browser and desktop surfaces can be installed independently
and use the same settings and task state.

1. Package the Ubuntu applet and provider for the selected release channel.
   Exercise install, login-session startup, repair, rollback, and removal on a
   clean Ubuntu machine. Verify the applet can pause local capture and speech,
   show provider status, and open the shared settings.
2. Package the Firefox extension around the shared browser client with a
   sidebar, a talk control, status, and a settings link. Keep the first version
   permission set scoped to its Assistant endpoint and user-invoked features.
   If tab context is added, pass only the context selected for that interaction.

**Acceptance.** Both clients install from the intended candidate artifacts. A
Firefox request reaches the same server and its task is visible on Android and
Ubuntu. Closing the browser leaves already-started work running. An Ubuntu
provider updates on its channel and reports the installed provider and Codex
versions. A revoked client loses access without interrupting other devices.

## Phase 5. Additional platforms

Add Windows and macOS applets and provider packages after the Ubuntu contract
and update path are proven. Add Chrome, Edge, and Safari after the Firefox
client establishes the shared extension boundaries. Add iPhone after the
Android client and server contracts settle. Qualify each platform's invocation,
permission, sign-in, update, and distribution surfaces independently.

**Acceptance.** Each added client runs the same gateway contract tests and
demonstrates a task handoff with at least one existing client. Qualify native
capabilities against their published support and the target devices. Promote
only the features that meet that platform's acceptance.

## Decisions to settle during implementation

| Decision | Needed for |
| --- | --- |
| Private test hostname, HTTPS setup, and initial Assistant identity provider | Phase 1 physical phone access. Local Compose and fixture acceptance can proceed independently. |
| Ubuntu release and desktop environment, approved test workspace and Codex account | Phase 2 physical and sign-in checks. Confirm that device-code authentication is enabled for the test account. |
| Signing key owner and update channel policy | Phase 2 local updater verification and Phase 4 distribution. Use a dedicated test key for isolated acceptance. |
| Android phone and tablet models and OS versions | Phase 3 physical default-assistant acceptance and the supported invocation record. |
| Live platform credentials and authorized workspace scopes | Before exercising established ArcNexus or Platfolio operations. Use loopback fixtures for the cross-device handoff while the live connectors are pending. |

For each phase, record the expected observations first, then implement and
exercise the actual composition. Review changes against the Cordis boundaries
and existing compatibility rules. Keep test evidence distinct from releases
and verify each published artifact under the project's release authority.
Use the question tool when a decision or access actually blocks an acceptance
check.

## Before tablet rollout

Complete [one-owner Keycloak identity and the Assistant experience redesign](shared-identity-and-experience.md)
before installing on the Galaxy Tab S7+. Finish the Ubuntu graphical-login applet acceptance using
the same account, then resume work on the other interfaces.
