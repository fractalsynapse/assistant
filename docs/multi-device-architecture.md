# Multi-device Assistant architecture

This draft extends the [staged GPT-Live desktop prototype](gpt-live-prototype.md)
to a shared Assistant that works across devices. The [phased plan](multi-device-plan.md)
starts with a Compose server and a desktop-to-phone handoff. The first native
targets are Ubuntu for the applet and Codex provider, Android for the phone and
tablet app, and Firefox for the browser extension. Windows, macOS, Chrome, Edge,
Safari, and iPhone follow their corresponding first targets.

## Runtime boundaries

```mermaid
flowchart LR
    Device[Ubuntu desktop · mobile web · Android · Firefox]
    Server[Cordis Assistant server]
    Live[OpenAI GPT-Live]
    Provider[Workstation capacity provider]
    Codex[Local Codex App Server]
    MCP[Connected MCP services]
    Device <-->|Settings, control, tasks and events| Server
    Device <-->|WebRTC speech| Live
    Server <-->|Session creation, transcripts and announcements| Live
    Provider <-->|Outbound connection, work and replies| Server
    Provider <-->|Private stdio| Codex
    Server <-->|Token-scoped operations| MCP
```

| Runtime | Responsibility |
| --- | --- |
| Assistant server | Owns identity, shared settings, device registration, conversation summaries, catalog-aware routing, watches, durable task state and pending questions. It decides where work runs and where alerts go. |
| Voice provider | The server-side GPT-Live adapter negotiates sessions, reads transcript and delegation events, and submits announcements. GPT-Live inference runs at OpenAI. |
| Workstation capacity provider | Owns its local Codex installation, managed ChatGPT sign-in, registered workspaces, and App Server child processes. It obtains assignments through an outbound connection and reports progress, questions, and outcomes. |
| Device clients | Own the talk button or system shortcut, microphone permissions, audio playback, status display, and device notification preferences. Each opens the same settings page. |
| Connected platforms | Own their underlying tasks, policy, and data. The server uses their authenticated MCP and watch adapters under the connected user's scope. |

The existing [agent framework](architecture.md#code-ownership-and-dependency-direction)
continues to supply shared execution contracts and Cordis bindings. Reuse the
App Server transport, task and input-request logic, catalog router, MCP discovery
and tool policy, and watch adapters. Extract coordination from the current
desktop plugin into reusable plugins. Device capture, shortcut registration,
playback, credential storage and platform-specific notifications use adapters.
The server, workstation provider, and desktop gateway assemble those components
and own their process entry points. The published worker image remains a
composition for platform workers. [Current desktop composition](../plugins/desktop/src/plugin.ts)

Use strict TypeScript classes for the server, provider, and shared browser
client. Use native platform code where the OS integration requires it. Plug the
native clients into the same wire contracts, and generate or derive their data
types from those contracts. Keep each client focused on presentation and its
platform capabilities. Place routing, task transitions, and authorization in
one implementation on the server and enforce local workspace policy on the
provider. The [project standards](architecture.md) govern file size, dependency
direction, and review.

## Voice and cross-device handoff

1. The active device requests a Live session from the server. The server uses
   the OpenAI project key to exchange the device's WebRTC offer for an answer
   and attaches a control connection to that session. The device sends and
   receives speech over WebRTC. The server receives transcript and delegation
   events through the Live sideband. [Live session creation](https://developers.openai.com/api/reference/resources/live/methods/create) · [Live server-side controls](https://developers.openai.com/api/docs/guides/voice-server-controls)
2. F12 or a mobile control starts capture under the device's permission. The
   device ends capture on release, cancellation, or loss of the interaction
   surface. The server binds transcript processing to the authenticated capture
   and session. It applies the current explicit commands, exact question replies,
   and catalog-aware routing after the utterance settles. One capture can
   produce at most one dispatched task.
3. GPT-Live answers ordinary conversation directly. For work, the server sends
   text and authorized context to the selected executor. A connected service lookup
   uses the server's MCP policy. A repository task goes to its registered
   workstation workspace. The provider resolves the local path from its own
   workspace mapping and enforces its sandbox policy there. If a workstation
   task needs MCP, the server can perform a scoped call for that assignment and
   return the tool result. The existing generic MCP path admits read-only tools.
4. A Codex input request becomes a durable pending question. If a client is
   available for speech, the server can ask GPT-Live to announce it while the
   client's microphone is closed. With no available voice client, retain the
   question for the shared inbox. The native mobile client can later receive a
   notification that opens that exact question when the user taps it.
5. A second device can answer in text or voice. The server binds the interaction
   to the same task, attempt and question revision, accepts an answer once, and
   forwards it to the original provider request. Other devices see the question
   resolve. Other tasks can continue while that turn waits.

The first phone browser uses a short recording for replies to a selected
question. It stops the microphone on release and sends the recording to the
Assistant server. The server transcribes it through the OpenAI project and
runs the exact question check before accepting the resulting text. Desktop
conversation and spoken announcements use GPT-Live over WebRTC.
[Phase 2 handoff and acceptance](multi-device-handoff.md)

Keep the active voice session short-lived and independent of task execution.
Store bounded text summaries for cross-device recall using the current prototype
as the starting policy. Keep the separate task journal authoritative for task
state. Use the active device or the user's chosen device for a spoken alert and
use the inbox as the durable record. Closing a client or losing its voice session
leaves the server and the workstation provider available for the running task.

## Shared settings and identity

Serve one responsive, authenticated settings page from the server. It owns the
assistant's persona, voice, memory controls, watch cadence, MCP connection list,
device registration, workspace labels, provider status, and alert preferences.
The desktop applet, mobile client, and extension open that same page.
The native Android voice session uses the shared task API and short recording
reply adapter through a separate revocable device pairing.
[Native Android Assistant](android-assistant.md)

The first
web client also provides a task inbox and a talk control for the handoff test.
Shortcut bindings, OS permissions, output device, and per-device speech controls
belong to the client. Host-specific workspace paths and Codex configuration
belong to the workstation provider.

| Identity or secret | Owner and handling |
| --- | --- |
| Assistant account and client session | The server authenticates the owner and issues scoped, revocable device sessions. Start with one owner and the existing deployment's authentication integration where available. Verify ownership on every command and event subscription. |
| Workstation provider registration | The local operator pairs the workstation with the owner. A separate provider credential permits only its assigned work and follow-up events. Revoke it independently of the desktop applet or phone. |
| OpenAI voice project key and MCP tokens | The server stores these in its configured secret store. Clients receive session negotiation responses and application results. Connectors send a token only to its configured endpoint. |
| Managed Codex account | The provider uses a private, persistent `CODEX_HOME`. App Server owns the credential refresh. The shared settings page shows status and the action needed to complete login on that workstation. |

Support both **browser OAuth** and **device-code login** in the provider. The
browser path uses App Server's `account/login/start` with `type: "chatgpt"` and
the workstation's system browser. The device-code path uses
`type: "chatgptDeviceCode"`, shows its verification URL and one-time code in a
local user-initiated view, and accepts completion for that login attempt only.
It can be completed in a browser on another device if the account or workspace
permits device-code authentication. The server receives provider readiness and
an account-change event. Codex tokens, one-time codes, and callback data stay
within the local sign-in flow. [App Server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints) · [Device-code availability](https://learn.chatgpt.com/docs/auth) · [Existing OAuth adapter](../plugins/desktop/src/account.ts) · [Existing device-code helper](../plugins/codex/src/device-login.ts)

Scope the first managed Codex integration to the owner's local provider.
OpenAI directs commercial or hosted integrations that use ChatGPT accounts to
its separate Sign in with ChatGPT integration. Confirm the supported account
path before offering hosted Codex execution or extending this design to a
commercial service. [OpenAI's App Server authentication policy](https://learn.chatgpt.com/docs/app-server#auth-endpoints)

## Maintainable server API

Start with a versioned HTTPS JSON API and a replayable Server-Sent Events
stream. A small gateway validates input and identity, delegates to a Cordis
service, and returns the result. Define request, response, and event shapes
once and use them for runtime validation. Derive the OpenAPI reference for HTTP
operations and client types from the same definitions. Keep UI views,
transport-specific details, App Server JSON-RPC, and MCP server behavior behind
their adapters.

| Boundary | Minimum operations |
| --- | --- |
| Settings and enrollment | Read and update the shared profile, manage connections, enroll or revoke devices and providers, and read provider readiness and workspace labels. |
| Task interaction | Start scoped work, read task status, and answer an exact pending request. Read a snapshot on first connect and resume events from a saved cursor. |
| Voice session | Negotiate a session for an authenticated device, associate an interaction with an optional pending question, and start or end the capture window and session. |
| Provider execution | Receive and acknowledge assigned work, report ordered status and question events, and receive a reply for an active request. The provider initiates its connection over HTTPS. |

Persist the task transition and event together so a reconnect can recover the
latest view. Use client-generated operation IDs to deduplicate retried task
starts and answers. A question carries its task ID, execution attempt, request
ID, and revision. Accept a reply against the current request and report a stale
or completed request clearly. The provider records the relationship between the
assignment and its local Codex turn, so reconnecting reuses the same turn.
If a lost process cannot recover the turn, surface `interrupted` instead of
silently replaying uncertain work. Keep a task for an offline workstation queued
for that provider. Apply deadlines to stale sessions and disconnected providers.

The first Compose deployment uses one server process and SQLite on a persistent
volume, with HTTPS in front of the gateway. Test local and private-network
operation first. Keep the Compose manifest portable for the existing Platfolio
hosting path. [Deployment ownership](architecture.md#published-oci-worker-image)

## Workstation installation and updates

Install the Ubuntu provider as a user service that can keep running when the
assistant window or tray menu is closed. Package the provider with the pinned
Codex App Server binary as one update unit. Reuse the existing verified embedded
asset approach. The provider materializes the exact Codex binary into its
private versioned directory and owns the child lifecycle. The applet controls
voice and status through a narrow local adapter. [Embedded asset loader](../apps/desktop/src/asset.ts)

The provider checks its configured release channel automatically. An update
manifest identifies the provider and Codex versions, OS and architecture,
compatible server protocol range, and artifact digest. Verify the manifest's
signature against an installed trust key, check the digest, and stage the
candidate alongside the running version. A compatibility check verifies the
App Server handshake before a switch. Drain at a safe boundary and defer the
switch while a login or turn is active, including a turn waiting on human input.
After switching, check that the provider reconnects, reports its versions, and
can initialize Codex. Roll back to the last healthy version if startup or
reconnection fails. Keep pairing, login, workspace configuration, and task
receipts outside the replaceable installation directory.

Qualify the updater with two local signed builds before enabling a release
channel. Use the existing delivery procedure for distribution and publish the
provider and manifest only after their acceptance. [Release and acceptance guide](releases.md)

## Client adapters

- **Ubuntu applet.** Reuse F12, the desktop shortcut portal, and PipeWire. Use a
  tray indicator on the supported Ubuntu desktop to show availability, toggle
  capture and spoken alerts, and open shared settings in the system browser.
  Keep the provider service independent of the applet process. [Ubuntu AppIndicator support](https://documentation.ubuntu.com/release-notes/24.04/1/)
- **Android phone and tablet.** Build an app that can be chosen for
  `ROLE_ASSISTANT`, with `VoiceInteractionService` and a voice interaction
  session for the system invocation. The session owns the active microphone
  interaction and the app handles notifications for pending questions. Prove the
  supported invocation on the actual phone and tablet. Qualify lock-screen and
  wake-word behavior separately against each device and OS. [Android assistant role](https://developer.android.com/reference/androidx/core/role/RoleManagerCompat#ROLE_ASSISTANT) · [Voice interaction service](https://developer.android.com/reference/android/service/voice/VoiceInteractionService) · [Microphone service rules](https://developer.android.com/develop/background-work/services/fgs/service-types#microphone)
- **Firefox extension.** Reuse the browser client for an extension sidebar and
  explicit talk control. Use Firefox's extension-specific APIs for invocation
  and for any user-selected tab context added later. Settings and task state
  come from the same server. [Firefox sidebar](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/sidebar_action) · [Firefox active-tab permission](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/activeTab_permission)

The [phased plan](multi-device-plan.md) defines when to add each platform and
which observable results establish that the shared boundaries work.

## Pre-tablet identity and experience

See the [shared identity and experience design](shared-identity-and-experience.md) for
one-owner Keycloak identity, device enrollment, the redesign concept and tablet acceptance.
