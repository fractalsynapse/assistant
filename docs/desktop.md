# Linux desktop

The desktop gateway composes a settings server, Codex task coordinator,
Linux shortcut input, and a browser-free voice transport. Its intended
boundary is the single Linux executable described in the
[architecture](architecture.md#desktop-runtime-and-single-file-distribution).
The worker retains a separate release cadence and artifact.

## Acceptance design

Use an isolated state directory for protocol and process tests. A production
run owns a private Codex profile within its state directory. Explicit
paths may select a user-authorized profile or an installed Codex binary
during development. A distributed candidate takes Codex from the executable
and verifies its digest before starting it.

| Boundary | Verify |
| --- | --- |
| **Settings** | Bind only to loopback. The settings page can load without a credential and carries no user data. API reads and updates require the session credential supplied in the settings URL fragment. Reject foreign origins and invalid settings. Persist settings across restart. |
| **Managed sign-in** | Open the Codex OAuth URL in the system browser. Track the account state without transmitting credentials to the page or recording them in task state. Reconcile account and pause changes while the browser is closed. |
| **Local work** | Start two real Codex turns with the read-only task policy. A blocking question on one allows the other to complete. A delayed answer can target only the captured question. Reload marks lost local turns interrupted and retains their prior status history. |
| **Audio** | Negotiate App Server WebRTC v3 with the qualified Node peer. PCM playback uses the user's PipeWire session. Starting and releasing the desktop shortcut opens and closes PCM capture. Voice input can interrupt a task announcement. Repeat with settings closed and verify no capture during autonomous alerts. |
| **Artifact** | Launch the SEA from a clean supported host. It includes the pinned App Server executable, its notices, the settings assets, and the Node runtime. It uses the host's PipeWire and input devices. Verify managed sign-in and a real sandboxed task from the packaged entry point. |

Use the registered shortcut on the target desktop for the capture and playback claims.
Protocol fixtures can establish routing, deduplication, cancellation, and
recovery. See [Phase 2 acceptance](checklist.md#phase-2-local-voice-desktop).

### Global keyboard shortcut

The side-button trial opened the microphone and also affected the focused
application. Production push-to-talk registers a shortcut through the XDG
Global Shortcuts portal. The default for new profiles is F12. Edit the
shortcut in settings and approve the binding in the operating system when
prompted. Updates keep an existing saved shortcut. Display the binding the
desktop granted. Keep capture closed
while approval is pending or unavailable. Begin capture on activation and
close it on deactivation, a changed binding, portal loss, or pause.
If the shortcut session ends or registration is canceled, save settings to
register the same binding again. Capture stays off until the portal grants
the shortcut and reports a new press.
For hosts that require application identity, the executable creates a hidden
Assistant desktop entry in the user's XDG applications directory. The portal
uses that entry to label this application's permission prompt.

During the first global-shortcut test, activation opened capture and the
desktop did not deliver a usable release. The test process and its capture
stream were stopped and the operating system microphone indicator cleared.
Bound each capture to 15 seconds. If release is missing or the shortcut
session ends, discard that utterance and close capture. Ignore repeated
activations until the desktop reports release or the shortcut is rebound.
The first hold starts capture once the shortcut is registered and the
assistant is signed in and active. Releasing the key closes capture without
changing the assistant's enabled setting.
Release after a silent tap closes that capture without waiting for a
transcript. The next hold can open capture immediately, including while the
voice connection is still opening. Verify that the silent tap starts no
work and that the next spoken command dispatches once.
The keyboard-only test on GNOME 50.1 saw repeated activation and no release
for Ctrl+Alt+Space. F9 delivered both activation and release in the same
desktop session.

Holding Escape while pressing and releasing F1 produced both F1 events in
a focused GTK 4 diagnostic window on GNOME 50.1. A keyboard-only request
for the same combination returned zero registered shortcuts from the
Global Shortcuts portal. Its trigger format accepts one key with optional
standard modifiers. [XDG shortcut format](https://specifications.freedesktop.org/shortcuts/latest/)

The F12 keyboard-only test verified the initial tap and a second press and
release on GNOME 50.1. The focused GTK test window received neither F12 event.

Exercise the shortcut with another application focused. Verify that ordinary
typing and mouse interaction leave the microphone closed, activation opens
it, and release closes it. Change the binding in settings and verify that
the former binding has stopped activating the assistant. Confirm the separate
speaker path with the microphone closed. [XDG Global Shortcuts](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html)

Exercise pause during capture and a portal session ending without a release.
Verify that capture closes and the canceled utterance starts no work. Save
the current shortcut after session loss and check its next hold and release.

Keydown starts capture directly. Use steady fan-like noise before a spoken
phrase in the interruption test. The active task announcement can keep playing
through the noise and must stop when the operator speaks over it. A low-frequency
filter qualifies local speech onset. Keep a rolling 240 ms of audio locally
until speech starts, then send the unfiltered lead-in and stream through pauses
until release.

### Capture during connection startup

Capture begins while the voice connection opens. Keep accepted frames in
their original order through negotiation, within the shortcut's 15-second
hold limit. Releasing F12 closes the microphone immediately. The transport may
still send already captured frames. Wait for that queue to drain before
dispatching any transcript from the hold. A canceled capture or failed
connection discards the queue and releases the pending turn.

For transport acceptance, queue 90 frames before connecting the WebRTC peer
and verify the remote peer receives all 90. The prior 60-frame queue delivered
only 60 under those conditions. For controller acceptance, release the shortcut
before the media queue drains. Verify the microphone closes on release, an
early final cannot dispatch a task while audio is pending, and cancellation
cannot dispatch that turn when the transport later settles.

On December 3, 2026, the fixed transport delivered all 90 captured frames
to the receiving WebRTC peer. A separate development gateway test delayed
signaling to managed Codex by four seconds. A 2.9-second simulated F12 hold
closed capture before signaling resumed. The generated command then
completed one Codex task and played its response with capture closed.
The controlled delay test used the pinned companion and simulated input
and output adapters. The single-file candidate separately passed a managed
generated-command run using its default embedded App Server.

#### Silent tap followed by a hold

The preceding packaged candidate closed capture after a silent tap but
ignored the immediate second hold while it waited for a transcript. The
controller regression reproduced the sequence while the voice connection
was still pending. It now drops the silent capture and preserves audio
draining for a hold that contained speech.

On December 3, 2026, staged executable
`8fa5110ac749af302ecfc0dbca1c46c61e167d7b63df9e26043c4035ab71c28a`
ran with managed Codex and an isolated PipeWire graph. The simulated
second press opened an actual capture stream in 94 ms, including fixture
delivery and graph observation. Generated speech started exactly one local
task, which completed with `ready`. Release closed the capture stream.
Physical shortcut timing and playback clarity remain open.

### Incomplete transcript recovery

Some App Server v3 turns emit user transcript fragments and a client
handoff without a final transcript. Accept the handoff only when its text
matches the user fragments from the current capture. Use the user words
for routing and give the final transcript the same 5.5-second window as
unfinished fragments. A timely final replaces the fallback. If only the
corroborated handoff is available at the deadline, retire the voice session
before routing it so its late final cannot enter another hold. A conflicting
handoff or an unfinished fragment alone must not start a task or reply to
a request. Allow up to 5.5 seconds for an unfinished fragment, including
after an earlier finalized segment. Use the same wait when the microphone
detects speech but the service returns no words. On timeout, retire the
voice session and ask the user to repeat the request with the microphone
off. A quiet hold needs no reply.

The controller acceptance check supplies a confirmed segment followed
by a partial reply and a late final from the old session. Require the
repeat prompt, no dispatch, and acceptance of a fully transcribed reply
on the next hold. Repeat the check with captured speech and no transcript.
Check that a corroborated handoff waits for a delayed final
and routes once. Check that a fallback retires its session before routing.
For packaged acceptance, start a task that asks a question, complete an
independent task, and answer the first question in the next hold. Require
exactly those two tasks and the answer on the original request.

Repeat at the review gateway. Withhold user transcript events during a
hold for “open the review.” Confirm the attempted capture produces no
review read or browser action, speaks the repeat prompt with capture off,
and accepts the next hold in the same desktop process. The new hold must
still verify the exact acknowledged review before opening its native page.

On December 3, 2026, a generated spoken reply reached managed App Server
v3 as a fragment without a final transcript or corroborating handoff.
The prior controller cleared the capture silently. In a separate controlled
run against the same pinned App Server, a development transport fixture
withheld the first utterance's final event. The controller closed the old
session, asked for a repeat through managed speech with capture off, and
completed exactly one Codex task when the operator command was replayed as
generated audio. The tests also verify that a finalized prefix cannot launch
a task while a later fragment remains open. In a separate launch through the
single-file candidate's default embedded App Server, a generated command
completed one local task and delivered audio with capture closed. These
checks used simulated audio devices and no live partner services.

#### Review retry after missing speech

On December 3, 2026, a development gateway at Assistant `4be70d4` ran
the pinned Codex App Server 0.171.0-alpha.13 with managed ChatGPT,
simulated F12 and audio, and local ArcNexus `ca3070f` backed by
PostgreSQL 18.7. It reproduced a missed second hold during the
replacement review announcement. The local WebRTC peer submitted 145
capture frames. App Server emitted no user transcript for that hold.
Assistant retired the peer, offered a repeat prompt, and made no review
read. The trace covered local packet submission and App Server events.
Audio delivery between those points remains unverified.

In a separate run, a first hold also produced no transcript. A retry
in the same process found and announced the replacement review. A
transport fixture then withheld the user's transcript events on the next
hold. The desktop spoke the repeat prompt with capture off, made no
review read, and left the browser closed. A fresh hold in that same
process used a corroborated user transcript, read the receipt once,
and launched the exact native review URL once. Other traced runs opened
the review on the immediate second hold without a process restart.
The recovery path is verified under simulation. Intermittent missing
transcripts remain possible.

#### Late final between holds

The staged MCP candidate routed a corroborated handoff before the final
transcript arrived. In an instrumented replay, App Server sent the independent
command's final four seconds after its handoff. The final arrived during the
next hold and combined with the spoken answer, creating a third task while
the original question stayed open.

On December 3, 2026, staged executable
`cc0d12083b5648f2478db5709f0cf0c3671125e14feecca2de2f47eb0c0e53a8`
passed the same three-hold sequence with managed Codex, the embedded App
Server, generated speech, private PipeWire, and simulated F12 events. The
question reached voice playback with capture closed. The independent task
completed while the question waited. The next hold delivered “Please use
green” to the original request, and the store recorded exactly two tasks.

### Playback and interruption

Buffer the first 100 ms of audible output before starting PipeWire playback.
Capture keeps its low latency. An interruption discards queued output and
stops the speaker stream immediately. Keep the current voice session long
enough to transcribe the interrupting hold. Use a fresh voice session for
the next announcement so audio from the interrupted report cannot resume.
Consecutive announcements that have not been interrupted share the voice
session. In the playback diagnostic,
the live packet stream had gaps up to 66 ms and the operator heard garbling.
A fully buffered sample from the same voice sounded clear.

When the PipeWire input pipe is temporarily busy, retain up to 500 ms of
decoded PCM in arrival order and drain it as the pipe becomes writable.
Under sustained backpressure, discard the oldest queued audio to keep
playback current. Interruption clears the application queue and closes the
PipeWire stream. Test a stalled output pipe, ordered recovery, the queue
limit, and a new announcement after interruption. At the desktop voice
gateway, verify that speech during the hold still reaches the current
session. Require the next announcement to use a new session while delayed
audio from the interrupted session stays inaudible.

When several tasks change while an announcement is being submitted, keep
the pending outcomes available. After the speech transport accepts one
announcement, check for the next eligible item without requiring another
keypress or poll. Keep the microphone closed and continue to give active
capture priority. A rejected speech submission leaves the local outcome
available for the next trigger. Exercise this with parallel completions
and a remote terminal event in the same burst.

## Remote watch acceptance design

### Configured operator services

An ArcNexus operator endpoint added through **MCP services** is available
in the watch picker under its project scope. Use the exact workflow receipt
ID. The watch adapter verifies the MCP operator identity and receipt before
creating the watch. It borrows the saved token and sends it only to the
configured MCP endpoint. Use `/api/projects/{project}/mcp` when a single
ArcNexus web gateway serves MCP, the existing API feeds under `/api`,
and the native review pages. A scoped receipt read must succeed before
the desktop starts a feed. The existing `/projects/{project}/mcp` setup
polls for changes. Removing the MCP
service disables its watches immediately. Re-adding the same URL creates a
new identity that cannot inherit old watches or pending replies.

Use an authorized settings gateway to add two simulated operator endpoints
and one ordinary MCP service. Verify the original three-field service form
exposes the operator entries in the watch picker. Reject an incorrect
operator identity and an unreadable receipt before creating a watch. Confirm
an exact receipt appears after restart, then remove its service, interrupt
any pending work, and verify the second operator remains available. Re-add
the first URL and require a new watch for it.

For the shared web gateway, add only the MCP URL, token, and instructions.
Verify one feed hint refreshes a previously read receipt, and that an
unverified operator or receipt opens no feed. Require the same-origin
native review link without credentials. On removal verify the feed
closes and the sibling MCP-only watch remains active.

On December 3, 2026, the standalone Linux candidate
`045fa0b8ec5553bdc2797ffc334dd34a4ac2280b8e6c4eb3b81ec483c357510b`
passed this path through the settings gateway, an isolated Secret Service
session, and a loopback operator server. It rejected a foreign MCP server
identity before saving the receipt, restored the watched receipt across
restart, and kept the old watch disabled after service replacement. The
gateway integration tests also canceled an in-flight read on removal and
kept a sibling scope active.

The same binary exposed the three-field configuration form in a disposable
system Chrome profile. Adding the endpoint and receipt showed the running
watch. Removing the service marked it unavailable. A separate run with
managed ChatGPT and generated speech announced a question with capture
closed, accepted one reply against the exact receipt and gate, and restored
the watch after restart without repeating the reply. The first voice attempt
reached the announcement before a shortcut fixture error prevented input.
Correcting the fixture delivered the simulated F12 press and release. Both
checks used loopback services and kept physical audio closed.

#### Shared ArcNexus web gateway rehearsal

On December 3, 2026, the staged Linux executable
`ec6955a1d8ef961210a2be98b97b1eb4225c7de106689045cca7ecf97d444643`
used the protected three-field settings form's API to connect to an
isolated gateway over loopback HTTP. A local reverse proxy mapped
`/api/projects/fixture/mcp` to the ArcNexus MCP server. The same origin
served the reference Web app and its existing API proxy. The gateways
used ArcNexus `ca3070f`, PostgreSQL 18.7, and a scoped fixture operator.

The desktop opened the receipt feed after verifying the saved watch.
A committed review changed the receipt. The feed prompted an exact
MCP refresh, and managed Codex spoke the review announcement through
a simulated speaker with capture closed. A generated “open the review”
command sent the exact project and receipt URL to the browser launcher.
The URL served the reference browser shell without the MCP bearer header.
Removing the service closed the feed and marked its watch unavailable.
A gateway test also rejected a cross-origin feed and verified that a
plain MCP-only connection kept working after removal. Deployed URL
routing and platform sign-in remain pending.

### Start an ArcNexus watch by voice

Say “Watch my current ArcNexus workflow.” If multiple operator connections
are configured, add “in project” and the project scope shown in settings.
When several connections share that scope, choose the specific connection
in settings. The Assistant asks the operator endpoint for its current active
workflow, keeps the exact receipt, and follows that receipt until completion.
A repeat request for the same receipt keeps one watch. A scoped lookup that
returns no active workflow leaves the watch list unchanged.

Exercise the complete transcript at the desktop voice gateway. Verify that
an ambiguous connection choice makes no lookup, an empty or terminal current
result makes no watch, and pause or removal discards an unfinished lookup.
After a successful lookup, change the server's current workflow and verify
the stored receipt remains the one monitored, including after restart.
Complete a pending question from that receipt while another task proceeds.

On December 3, 2026, the standalone Linux candidate
`8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e`
resolved a generated “Watch my current ArcNexus workflow” command through
managed ChatGPT and a loopback operator MCP service. After the service
switched its current workflow, the desktop sent one spoken answer to the
original receipt's exact gate. Restart restored that same watch without
redetermining the current workflow or submitting the answer again.
Companion tests verified an empty or terminal current response, an
ambiguous connection, cancellation on pause, and a simultaneous local task.
Capture and playback used simulated devices.

### Monitor and adapter contracts

The monitor stores connection, scope, and task identities independently of
the gateway. A connector returns the authorized task's current state and
any active input request. A task failure, completion, or new request is
eligible for an announcement. Progress and unchanged reads are silent.
Persist the acknowledgment separately from the outstanding watch so an
undelivered event can be recovered on restart. Keep source text in memory
and rehydrate it from the authorized connector. Suspend polling on pause.
Connected unfinished watches show paused, confirmed terminal outcomes stay
visible, and disconnected watches show unavailable. Reconcile on resume
and stop scheduling terminal tasks. Verify that the settings page shows
the same state while paused after restart and reconciles a result on resume.

| Boundary | Verify |
| --- | --- |
| **Monitor** | Register the same exact watch twice, watch matching IDs on different connections, restart with durable state, and resume with both connectors. One unavailable connection leaves the other current. Verify periodic reads, silent routine progress, and no periodic reads of acknowledged terminal tasks. |
| **ArcNexus read** | Call the scoped operator MCP receipt tool and match its response to the watched receipt. Preserve a structured review as a separate request kind. Reject wrong receipt identities, unsupported states, and redirects. |
| **ArcNexus receipt feed** | With an approved API origin, subscribe to updates for exactly the watched receipt. Confirm each hint by reading current MCP state. Reconcile after a dropped stream, keep periodic reads available throughout, and close the stream on pause, disconnect, or completion. The receipt stream carries snapshots without replay IDs. Timeline cursor qualification is a separate check. |
| **Platfolio read** | Use the reporter session to read the support report list and select the exact report. Surface an active clarification without submitting a reply. The current reporter API has no atomic expected-question guard. |
| **Settings and credentials** | Register a service origin and scope through the authorized local settings API. Store its bearer credential in the user session's Secret Service. Read back only connection metadata and watch status. Reject foreign origins, unknown connections, and invalid task IDs. Persist the watch with an exact receipt or report ID and give a replacement credential a separate connection identity. |
| **Voice** | Announce an actionable watch event with the microphone closed. Include its source and task. Allow routine progress through the existing spoken status request. Record acknowledgment when the speech transport accepts the alert. |

Disconnecting a watch connection disables that connection before clearing
its token. Pending credential reads and network requests for that connection
are canceled, and the other connections remain active. If the keyring
cannot clear the token, settings keeps the connection available for a
disconnect retry after restart. It cannot add watches or send new requests
while cleanup is pending. A request already delivered to the remote service
may still need receipt reconciliation.

In gateway acceptance, pause a guarded reply during credential lookup,
disconnect its connection, then complete the old lookup. Verify the reply
never reaches the service and a second connection still reconciles. Force
a keyring cleanup failure, restart the gateway, and verify the disabled
connection stays inactive until cleanup can be retried.

### When a watched service denies access

An authorization denial from the watch's authoritative endpoint makes
that watch unavailable and invalidates its current question.
A successful ArcNexus MCP exchange can report that the exact receipt read
failed. Treat that response as an unavailable watch and announce that
the receipt could not be checked. A valid Platfolio reporter list that
omits the exact report in the configured site also makes the watch
unavailable. The notice leaves the reason with the platform's access
policy. The Assistant names the watch and asks the user to check the service
connection in settings. A repeated denial produces one notice for that
watch, including across restart. An authorized read clears the condition,
so a separate loss of access can be announced. Transient transport errors
leave routine reconciliation silent.

Verify that a denied watch can announce the problem with capture closed,
that another watch can still finish, and that the denied watch never
offers a stale question. Restart while access is denied and verify that
an acknowledged notice stays silent. Restore access and then deny it
again to check that a new notice is possible. Keep credential renewal
with the service's authorized sign-in or delegated access path.

On December 3, 2026, Linux candidate
`0a56fce9296b475d7fe3468b109c3693efe66ea30c0efebfc4514d3b3685d981`
restored two Platfolio watches from the preceding executable. With managed
Codex, simulated audio, isolated Secret Service, and loopback Platfolio,
one watch received HTTP 401 and became unavailable while its sibling
completed. The Assistant announced both changes with capture closed.
Restart kept the acknowledged denial silent and did not poll the completed
watch. A successful read cleared the denial. A later HTTP 403 produced a
new notice. Connector tests also verified that ArcNexus MCP classifies
HTTP 401 and 403 as access denials and leaves HTTP 503 on the ordinary
transport failure path.

For the local ArcNexus check, keep operator MCP reachable and use a fixture
identity that cannot read the previously watched receipt. Require one
mic-off notice when `read_workflow` returns a tool error, and suppress the
old question. A separate connection should continue to work. Restore the
original scope and verify authoritative reads recover. An HTTP transport
failure should stay on the retry path.

For the local Platfolio reporter check, issue two sessions through the
reference hub and spoke. Verify the author's session can read and watch
the report. Advance the reference clock beyond its 30-minute reporter
session lifetime and require a mic-off access notice. Repeat with a valid
session from an unrelated reporter whose list omits the report. Use a fresh
author handoff and add the exact watch under the new connection. Verify the
author's current question arrives and the outsider's older watch stays
unavailable. An unexpected response shape should stay on the transport
failure path.

#### ArcNexus exact receipt refusal rehearsal

On December 3, 2026, Linux candidate
`63cda510307e8eb61f8526de93af6908199eb138dc4cd8d908b24b94ca543cd7`
used the local ArcNexus Web, API, and operator MCP at reference `ca3070f`
with PostgreSQL 18.7, managed Codex, and simulated audio. The original
fixture principal could read the waiting receipt and Assistant spoke the
exact question. Changing the effective principal in the fixture kept MCP
reachable over HTTP 200, but `read_workflow` returned a tool error for the
same receipt. The desktop closed that receipt feed and announced the
unavailable watch with capture off.

Restart reconciled the same unavailable receipt and kept the acknowledged
notice silent. Restoring the original principal recovered the same waiting
receipt and cleared the saved denial. A later refusal produced a new
mic-off notice. This run used fixture identities and no deployed project.

#### Platfolio reporter expiry and scoped access rehearsal

On December 3, 2026, the staged Linux executable
`ece7d3278e3cd41f4ad78a627156b27e577fa0fabaa5752f4c4a2c5ec4707206`
connected to the real local Platfolio hub and spoke on PostgreSQL 18.7.
The run used reference `60d4564` and the guarded reply worktree recorded
in [Paired local reference gateways](#paired-local-reference-gateways).
The platform's support workflow issued the clarification. Advancing the
fixture clock 31 minutes expired the original reporter session. The spoke
rejected reads and replies from that session, and the desktop announced
the access loss once with capture off. Restart preserved the denied watch
and suppressed the acknowledged notice.

A valid outsider session returned an empty reporter list and received
its own access notice. The spoke denied its reply. A fresh handoff for the
original reporter restored the exact report through a newly configured
watch. Managed Codex spoke the current clarification, and a generated
answer reached the original guarded request under the fresh session.
The spoke retained one reply. The older watches remained unavailable.
This rehearsal used local fixture identities and simulated audio.
Deployed renewal and delegated access remain open.

### Ordinary reply design

When the user begins speaking, capture the selected ordinary request's
connection, scope, task, and gate. Re-read ArcNexus before sending on that
same operator session. Submit only while the exact ordinary gate is still
current. A newer gate and a structured review take a different path. The
ArcNexus receipt store checks the gate and operator together when recording
an answer. Treat acceptance as queued for processing until the workflow's
own result arrives.

The remote question announcement says how to answer. Hold the keyboard shortcut
and say “answer,” followed by the reply. Say “repeat the question” to hear
the current question again. Pause or restart preserves the last offered
remote question if it remains the exact selected request. An older or
changed question requires a fresh offer. Verify that an explicit repeat
becomes the saved selection before testing a second restart. Local Codex
questions retain their direct reply behavior.

Reserve a reply attempt in the local watch journal before submitting. Keep
the gate identity and delivery state there. If transport fails after a
submission, read the current receipt and report whether the gate is still
open or has moved. ArcNexus's reference read surface cannot prove which
ordinary reply changed the state after an ambiguous response. Keep that
delivery unconfirmed and suppress automatic or duplicate submissions of the
same gate across restart. The native UI remains available for follow-up.

Exercise a replacement gate, a structured review, a successful queued
reply, and a dropped response after the server queues the work. During a
spoken reply, refresh the same gate with changed question wording. Verify
that the held reply sends no write, the assistant announces the updated
question, and a new hold can answer it. Bind the offer and its announcement
to a digest of the prompt. Keep the platform gate ID for the write and
receipt journal. Verify that one watch stays responsive while another is
waiting for a response.

An existing profile may hear an unanswered question once when upgrading
from acknowledgments keyed only by gate ID. A more recent profile with an
acknowledged question can say “repeat the question” once to record the
saved offer introduced here. Completed outcomes and the reply journal
retain their existing identities.

For a guarded Platfolio reply, the follow-up read can prove acceptance
even if the report has already closed. Match the original request and
operation before recording acceptance and the terminal outcome. Announce
the queued reply and the report outcome separately. Exercise a dropped
write response and one failed read before the terminal report becomes
visible. Verify that the Assistant sends one write and stops polling the
terminal report after the confirmation.

Also exercise a background refresh that sees the exact receipt while the
write response is outstanding. Drop the response and make the next receipt
read fail. The monitor keeps the proof from the successful refresh,
returns queued for the reply, and makes the terminal outcome eligible
after the submission settles. Match both the original gate and operation
before using the proof.

#### Confirm a reply when the report closes

The gateway regression reproduced a false uncertainty message after the
fixture committed a reply, dropped the response, and returned a 503 on the
next read. With the fix, it spoke the queued reply and the terminal outcome
separately. Restart retained the closed report without sending another read
or write to it.

On December 3, 2026, the staged Linux executable
`a91282541cb9b1d8be1fc71e8162279693b0e5a83aa7b34e96ac276d50bbf157`
repeated the failure sequence with an isolated Secret Service, a loopback
reporter endpoint, and managed Codex with generated speech. It recorded the
exact reply as queued in SQLite from the terminal report, delivered audio
to the simulated speaker with capture closed, and acknowledged the terminal
notice. Restart kept the result with one write and no further report reads.
One harness run timed out waiting for voice idle. A run that used a brief
playback gap as its cue reached no reply write. The passing run waited for
the clarification's voice session to close before the simulated F12 hold.

#### Recover a reply interrupted by restart

A reply attempt remains in the journal if the Assistant closes before its
delivery is known. On the next authorized read, check for the exact remote
receipt using the original report, request and operation IDs. Platfolio
report history can confirm acceptance. ArcNexus's current receipt can show
whether the gate is still open or has moved. Report that as uncertain when
the remote state gives no exact receipt. Reconciliation sends no reply
requests and stores no reply text. Use the native platform for manual
follow-up.

Keep that notice durable until speech accepts it. A later verified receipt
can confirm an earlier uncertain delivery. On startup or resume, a
terminal watch can check an interrupted attempt or an uncertain reply with
a recorded operation ID. Once the exact receipt confirms the reply, later
startups skip that recovery read. Routine polling stays stopped for
terminal watches.

Exercise an accepted guarded reply with its response interrupted before
shutdown. Restart, verify the original receipt, and hear one confirmation
with the microphone closed. Check a case where ArcNexus changes gates
without proving delivery, and one where receipt evidence names the wrong
request. Also close a report during its reply submission, then lose the
response and the immediate receipt reads. Restart with the same terminal
watch and require one confirmation from its matching receipt. Verify that
a poll cannot announce an attempt that is still submitting and that no
recovery path repeats a write.

On December 3, 2026, the single-file Linux candidate
`54ad62f9fbe509ae536739052e73496a548ca0caef1b7ee6f8ecf0a8f97c0197`
ran with managed Codex, generated audio, isolated Secret Service, and a
loopback Platfolio reporter endpoint. The fixture recorded a guarded reply
and held its HTTP response. The test stopped the desktop process and
verified that the local attempt was still pending. Restart read the exact
report and found the matching request and operation IDs. The confirmation
reached the simulated speaker with capture closed and was acknowledged.
A second restart did not repeat the confirmation. The fixture recorded
one write throughout. Gateway tests also exercised an ArcNexus gate change
and a legacy journal with an interrupted attempt on a terminal watch.

#### Confirm an uncertain reply on a terminal watch

In the gateway regression, the Platfolio fixture accepted the guarded
reply and closed the report while the write was still outstanding. It
dropped the response and returned 503 for both immediate receipt reads.
The journal retained the terminal watch and an uncertain operation. The
earlier build skipped the receipt at startup. The fixed gateway found the
matching operation on restart, offered one confirmation with capture off,
and skipped the report on the next restart. The fixture received one write.

On December 3, 2026, packaged executable
`41c087b415301f14156b434b76b84ca01e66f0c328355319f1af3c474cf88977`
configured an exact loopback watch through the settings gateway. The
test seeded the same terminal watch and uncertain journal entry as the
gateway regression. On startup, a managed ChatGPT session delivered the
confirmation to the simulated speaker. The fixture recorded one recovery
read and zero writes across two launches. Earlier generated-speech attempts
stopped before submission, so the packaged check began at the persisted
recovery state. Live reporter acceptance remains open.

#### Retain a receipt seen during submission

On December 3, 2026, packaged executable
`88ce029d9643d6781ce1708cac33fcbdd086adc5c3477d878bb6d9d33f42fdc5`
ran with managed Codex, an isolated keyring, generated microphone input,
and a simulated speaker. A loopback Platfolio endpoint accepted one guarded
reply and held the response while a watch refresh read the closed report
and its receipt. The local reply stayed pending and the terminal notice
waited. The endpoint dropped the write response and failed the next read.
The desktop confirmed the original operation from the observed receipt and
announced completion with capture off. Restart restored the terminal watch
without reading or writing to the endpoint again. Live reporter acceptance
remains open.

### Guarded Platfolio replies

Permit a Platfolio voice reply only when the authorized reporter list
advertises `X-Platfolio-Support-Reply-Guard: question-id-v1`. Bind the
latest active clarification entry, record the reply UUID before submitting,
and send that UUID and `expectedQuestionId` through the support API. The
response or a subsequent scoped read must show the same reply under the
same clarification before reporting acceptance. Verify the older endpoint
stays read-only for voice and that the guarded server rejects a racing
replacement and another reporter's submission.

### Native review handoff

Offer a browser handoff when ArcNexus has a typed review and an approved web
origin. Capture the offered review when the shortcut is pressed. On the
explicit “open the review” command, verify the current gate and its proposal
or objective revision. For an architecture review, fetch the proposal by its
exact execution and proposal ID and verify its baseline. Open the native
workspace pinned to the project and receipt, where ArcNexus shows its
review and records the decision. Keep the browser URL free of credentials.
The native page reads the current review for that receipt, so qualification
must also exercise what the browser shows if its gate changes after launch.

Exercise a replacement proposal or objective revision under the same gate
after the first notice has been acknowledged. Announce the replacement with
capture closed, reject the old review token, and open only the current link
on a new explicit request. Repeat with no feed or poll between the
replacement and the request to open it. The handoff's own read should
update the watch and announce the replacement. If the read discovers a
closed receipt or an access refusal, clear the old selection, keep the
browser closed, and announce the change. Restart should suppress the
acknowledged notices.

Keep two exact reviews waiting at the same time. Both should be announced
with capture closed even while the first remains open in ArcNexus. A hold
for “open the review” captures the most recently acknowledged review
announcement. Restart preserves that selection without repeating the
announcement. If the selected review ends, asking to open it leaves the
browser closed. The earlier review remains available in the platform.

#### Reconcile during review handoff

On December 3, 2026, Linux candidate
`2e4eb2e6e6bebaece764ecae7d800ea604531427ce64799fd615ffea8d1339a5`
used local ArcNexus Web, API, and operator MCP at `ca3070f` with
PostgreSQL 18.7, managed Codex, and simulated audio. The fixture withheld
receipt feed hints. ArcNexus changed the objective review revision under
the same gate. The next “open the review” command made one receipt read,
left the browser closed, and announced the replacement with capture off.
A fresh process restored the acknowledged review and a new hold opened
the native route pinned to the same project and receipt. The local
ArcNexus Web server served that route.

An access refusal during handoff retired the selection and announced the
loss with capture off. Restoring access recovered the review on startup.
A later cancellation discovered by the handoff produced a terminal notice
with capture off, kept the browser closed, and stopped receipt reads after
restart. Assistant sent only MCP reads throughout. An initial back-to-back
spoken retry did not reach MCP. The successful run restarted the desktop
between attempts and reused the same journal.

#### Replacement review and native browser rehearsal

On December 3, 2026, the desktop settings and voice gateway regression
reproduced a missed objective review notice when its revision changed
under the same gate. The fixed gateway rejected a handoff started before
the replacement and announced the revised review with capture closed.
It suppressed the acknowledged revision on restart. Active reviews from an
older local database may be announced once after upgrading because their
old acknowledgments identified only the gate.

Packaged executable
`c5535217bf204e690a8da2b3266419286621f96a92017512020baaf613fc48e1`
repeated the replacement with a loopback operator endpoint, an isolated
keyring, and managed Codex voice with simulated audio. It spoke both
objective revisions, sent the explicit voice handoff to the expected
project and receipt through the browser launcher, and suppressed the
second notice after restart. The fixture received only MCP reads.

A separate Chrome 158.0.8127.36 check ran the actual ArcNexus Web build from
`ca3070ffe586dc52513258b941bef409d7073443` on Node.js 22.23.5, with
fixture API responses. The Assistant adapter supplied the Architect URL.
The native page opened the linked proposal even with a different current
workflow. A receipt event replaced the open gate. The original dialog
closed, and the replacement's native approval sent only its exact receipt,
gate, proposal, and baseline to the fixture. The four existing Architect
browser tests also passed. Reproduce the handoff by serving two waiting
receipts, returning the sibling from the current-command feed, following
the linked receipt and execution timeline, and publishing a higher receipt
version with the replacement proposal. Live authentication and handoff
qualification remain open.

#### Independent review announcements

On December 3, 2026, the combined gateway regression reproduced an
acknowledged review hiding a second review on another receipt. The fixed
gateway announced the second while the first remained waiting, preserved
the last announced selection after restart, and revalidated the captured
receipt before opening it. When that receipt completed, the handoff left
the browser closed while the earlier receipt stayed waiting.

The staged Linux executable
`5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622`
used managed Codex, simulated audio, and a loopback operator endpoint.
It delivered both notices with the microphone closed. It restored both
waiting receipts without repeating either notice. After restart a spoken
“open the review” opened only the URL for the later announcement through
the browser launcher. The fixture exercised no review decisions. Live
handoff qualification remains open.

### Execution timeline replay

Bind a timeline to the execution named by the current ArcNexus receipt.
Store only the latest verified cursor for that connection, project, receipt,
and execution. Resume the authorized feed with `Last-Event-ID` and use the
MCP timeline read when the stream is unavailable. Treat observations as
refresh hints. Test restart and reconnect, a cursor from another execution,
replayed events, and exact receipt reconciliation without an audio session.
The ArcNexus Web proxy can report an upstream failure as a
`gateway-unavailable` event inside a successful HTTP stream. Exercise that
case after a newer observation, then verify the MCP fallback starts from
the newest verified cursor and the next stream resumes at the recovered
position.

#### Recover through the ArcNexus web proxy

On December 3, 2026, the standalone Linux candidate
`2935c4a9dfc1e2a2d54c5a1fb4cbf8cf76528934a0aca66dbc8a4a6adb173697`
followed a retained execution through the local ArcNexus `ca3070f` web,
API and MCP gateways with PostgreSQL 18.7. The desktop used the normal
three-field MCP setup and persisted the initial timeline cursor. The
fixture disconnected the timeline and wrote an observation before the
next connection. The actual Web proxy converted a forced upstream 503
into a `gateway-unavailable` event. The desktop read the missing
observation through MCP from the stored cursor, saved the new cursor,
and sent that value on the next timeline connection. The microphone
and voice session stayed idle. The adapter regression also verified that
an observation arriving before the outage advances the fallback cursor
and that an earlier replay cannot move it backwards. Deployed gateway
acceptance remains open.

## Build and start the local candidate

On Linux x86-64, use Node.js `24.23.0` to build the candidate. The build
verifies the upstream Codex archive and executable, bundles the static
settings page with the application, and includes third-party notices.

```sh
npm ci
npm run build:desktop
apps/desktop/dist/assistant-linux-x64 --doctor
apps/desktop/dist/assistant-linux-x64
```

Use `npm run build:desktop -- --output PATH` for a separate build. The
builder leaves an existing executable at the requested path in place.

The settings page runs on loopback. The default sign-in profile is private
to this app under `$XDG_STATE_HOME/assistant/codex`, falling back to
`~/.local/state/assistant/codex`. Open settings and complete Sign in to
ChatGPT in the system browser, then close the browser. The app continues
in the user session. Set `--workspace` to select where local read-only
Codex work runs.

If the system browser launcher does not display the sign-in page, use
**Open ChatGPT sign-in** in settings. The protected settings page shows
the link only while the managed login is pending and shows **Sign out**
after the account is verified. During sign-out, the assistant disables
managed voice and waits for App Server to finish credential cleanup. If it
cannot confirm sign-out, settings reports the error and reads the current
account status again. Verify sign-out with an isolated profile and a delayed
revocation response. Confirm the page shows Signed out and the profile's
credential is gone, including after restarting the application.

When App Server announces a completed login or an account change, read the
current account again. Keep a read started before that notification from
restoring an older status in settings. Exercise the settings gateway with
an older signed-out read still pending when managed sign-in completes.
If a notification supersedes the startup read, wait for the newer result
before reporting the account state through the desktop readiness check.

Packaged desktop tasks use a model catalog derived from the pinned Codex
release. The catalog selects GPT-6.2-Sol with direct tools so Codex can run
read-only workspace commands through the embedded App Server. The task
thread disables built-in web search. Remote data stays available through
configured MCP services. The realtime voice session uses its own settings.
The generated catalog is non-executable data.

For a packaged command check, use the configured shortcut to ask a managed
task to read a marker file in a disposable workspace. Verify the task
returns the marker, uses the native read-only sandbox, and stays available
with the browser closed. Inspect the bundle for the pinned App Server
and its task model metadata, and test that task-specific settings never
enter the voice-session start request.

The packaged app uses the system's PipeWire tools and the XDG Global
Shortcuts portal through the host's `gjs` runtime. Set the push-to-talk
shortcut in settings if you want to change F12.
Hold it, speak, and release it. Ask a question or give Codex an instruction
directly, such as “What is the capital of New York?” or “Summarize the files
in this directory.” Say “What is running?” for the current task list. When
a task asks for input, the next hold targets the request that was current
at press time. Say “Start a task” before an independent request when an
input prompt is pending. An explicit answer without a captured request
prompts the user to wait for a question.
Pause in settings to close the microphone gate and voice session.

Ordinary requests share one Codex conversation in the current workspace,
so a follow-up can refer to an earlier answer. Say “New conversation” to
begin with fresh context. “Start a task” uses an independent thread, and its
questions stay tied to that work. The desktop resumes the conversation for
the same managed account and workspace when the Assistant restarts. If
App Server cannot verify the account identity, ordinary requests run on
separate task threads.
Starting a fresh conversation updates the active reference. Existing Codex
transcripts remain in the app's private Codex profile.

Verify two consecutive voice turns that use shared context, a follow-up
after restarting App Server, and an independent task that progresses while
the conversation waits for input. Verify a different account and a new
conversation both begin with fresh context. A request arriving while a
conversation turn is running waits for that turn. Background tasks that
need input use the exact task question request.

Each turn receives the currently configured MCP catalog. When a new service
is added during a conversation, the next request can use it and retain the
earlier conversation context. Removing a service prevents further calls to
it. Results already in the conversation are historical. Verify adding and
removing a service on the same conversation without restarting the desktop.

#### Direct spoken requests

In the physical test, the question “What is the capital of New York?”
triggered command help. A gateway regression reproduced the response path.
The current controller sends the transcript directly to the local Codex
task runner when it has no captured question to answer. The regression
also verifies that an explicit answer without a captured question stays out
of the task runner.

Staged executable
`eac512cd3f225333d7094e2a6dd6a05a9a255c10988b77b4b532252c039bd66a`
accepted generated speech without a command prefix, ran one managed Codex
task, and returned `Albany` in a private PipeWire run. Capture was off
during playback. The operator then asked the same question on the staged
executable using physical F12 and confirmed that the reply said “Albany”
clearly through the headphones. That candidate ran each ordinary request
in its own task context.

#### Continuing voice conversation

The pinned Codex App Server probe resumed a persistent conversation after
restart, recalled its original destination, and ran an independent task on
a different thread. A gateway integration test held an exact question
open while a background task completed. It then resumed the conversation
after the matching reply. The test also covered account changes and a new
conversation. The old account's active and queued utterances were retired.

On December 3, 2026, staged Linux executable
`1a6572d40d52bbec146a5a9a1cb1002a9aec2cda6d006be9ea8b62292a24379d`
used managed Codex, a private PipeWire graph, simulated shortcut events,
and generated speech. It saved one conversation reference for the request
to remember “Blue Lantern.” After a desktop restart, a spoken follow-up
recalled “Blue Lantern” from the same thread. The reply reached playback
with capture closed. The physical voice acceptance for this change remains
open.

### Add an MCP service

In **MCP services**, enter the complete Streamable HTTP endpoint URL, the
required bearer token for your account on that server, and instructions
describing when the Assistant should use the service. The server uses the
token to determine which tools and data your account may access. Use HTTPS
for remote servers. Localhost HTTP is available for a disposable simulator.
Removing a service
revokes local access and removes its token from Secret Service.

For example, connect a documentation server with instructions to look up
current product guides when answering support questions. Ask the Assistant
to start a task that looks up a guide. It discovers that server's authorized
tools, validates the arguments to a read-only tool, and uses its result to
complete the task. The completed task's short result is spoken with the
microphone closed.

Check that settings lists the endpoint and instructions, preserves the
service after restart, and never returns its token. Verify a connected test
service can list tools and execute an allowed read-only call. A missing
token, rejected token, or policy-denied call must prevent execution,
including after successful discovery. Invalid arguments, undeclared tools,
and removed services must also prevent execution. Exercise a service response
that echoes the token and verify the result shown to Codex contains no credential.

For MCP work, Codex returns a structured discovery, call, or completion
decision. The desktop checks each requested tool against the scoped catalog,
executes admitted calls, and feeds their results back to the task as data.
This uses ordinary App Server turns with the one embedded executable.

#### Release stateful MCP sessions

Exercise a stateful Streamable HTTP server that issues a session ID.
Verify discovery and calls each end their session at the configured
endpoint with the same bearer and session ID. Verify a stateless sibling
works without a session cleanup request. If the server declines cleanup
or does not respond, the client still closes its local transport with a
bounded wait. Removing a service cancels its active operation, including
while cleanup is pending, so a result from the removed service cannot
reach the task afterward.

The cleanup exchange follows the pinned SDK's
[MCP Streamable HTTP session protocol](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#session-management).

On December 3, 2026, Linux candidate
`ec43ef888651b103b6fd43677e74da1de46f3131f7a741a0e9b2b14e181214a9`
used bundled Codex, managed sign-in, simulated audio, and isolated Secret
Service. A loopback stateful MCP service issued a distinct ID for discovery
and for the authorized call. It received two scoped cleanup requests. The
task reported the verified guide. A second call returned its payload while
the fixture held session cleanup. Removing the MCP entry closed that
request and the task reported the result unavailable. A configured stateless
sibling still returned its own guide. Connector tests also verified an
HTTP 405 response and a stalled cleanup that reached its deadline.

#### Remove a service during an active lookup

Hold a permitted read-only response at a loopback MCP endpoint. Remove
its service through the settings gateway while Codex waits for the tool.
Verify the transport closes, the task receives an unavailable result, and
the held payload stays out of its result. A task using a second MCP endpoint
should still complete. Verify the removed connection ID cannot make another
request, including if the same endpoint is added again with a new token.

The settings gateway test observed the pending socket close on removal.
The other endpoint continued to answer with its own token. Re-adding the
original URL assigned a new ID, and the existing task could send no further
request through the old ID.

On December 3, 2026, the staged Linux executable
`5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622`
passed the same case with real managed Codex, generated audio, an isolated
Secret Service session, and two loopback MCP endpoints. Codex began a
read-only lookup of the primary release guide. Removing the service in
settings closed the pending HTTP connection before the fixture released
its response. The completed task reported the guide unavailable and
recorded none of the held text. A second spoken task returned the backup
guide from the remaining service with its own bearer token. Capture was
closed after each hold.

#### Refresh services during a conversation

The prior staged binary retained the conversation's project nickname after
adding a service, but Codex asked for a link to the newly configured service.
The pinned App Server can rejoin a loaded thread using its existing settings.
The desktop now sends its MCP catalog and instructions with each turn so a
resumed conversation receives the current selection. A gateway regression
verified catalog delivery and omission of a removed endpoint on the next
request. [Pinned Codex resume behavior](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.13/codex-rs/app-server/src/request_processors/thread_processor.rs#L4669-L4718)

On December 3, 2026, staged executable
`9eab23d1f1bfaae312c280365480830ff032a95de9d0f3ac2ff6bf810f8e34c4`
ran with managed Codex, generated speech, private PipeWire, and an isolated
Secret Service. It remembered the project nickname before a loopback MCP
service was connected. The next turn used the new token for an authorized
lookup and recorded the result. After removal, the same conversation
reported the service unavailable and sent no new lookup. Re-adding the
endpoint created a distinct connection. Its replacement token retrieved
the new result using the same conversation thread and remembered nickname.

### Configure a platform watch through its adapter

Service connections use the Linux session's Secret Service through GJS and
the host's libsecret introspection library (`gir1.2-secret-1` on Debian-family
systems). Unlock the system keyring before adding a service. Watch configuration uses the adapter's operator project
or reporter scope and authorized service origins. Existing watch bindings
remain available while the platform identity and discovery contracts are
being developed.
Use the service's scoped bearer credential. The settings page clears the
credential field after submission and the assistant stores the credential
in Secret Service. Existing watch connections can follow an exact ArcNexus
workflow receipt or Platfolio report UUID. The default refresh interval is five minutes. A disconnected
watch stays in the local journal as unavailable.

The assistant reads both services and speaks actionable changes. An
ArcNexus clarification or a clarification from a guard-enabled Platfolio
spoke can be answered by voice. Structured decisions belong in the
originating service.
Platfolio reporter credentials in the reference service expire after
30 minutes. Reconnecting currently creates a new connection record and
requires adding the watch again. Live credential renewal and feed behavior
are still awaiting platform qualification.

The default voice leaves voice selection with Codex. The pinned beta
accepted that path during the transport comparison and returned HTTP 404
when the same test explicitly requested `marin`. Use ChatGPT default
for acceptance until other choices are qualified on the target account.
The spoken settings and internal provider errors stay local to the
application.

Use `--notices` to read the packaged notices and `--no-open` to prevent
launching the settings browser automatically. The diagnostic reports
whether Codex started and a managed account is present without exposing
account credentials. A trusted development run can use `--codex-home`
to select an existing approved Codex profile.

## Linux distribution and recovery

GitHub Releases on `fractalsynapse/assistant` is the approved channel after
acceptance. Use a `desktop-v<version>` tag for the reviewed source revision.
The release contains the single `assistant-linux-x64` executable and a
`SHA256SUMS` file. Record the reviewed revision, Codex asset, supported target,
and acceptance evidence in the release notes. Keep the tested executable
for upload so the checksum describes the exact accepted bytes.

The pinned-source build keeps the temporary directory out of the
embedded script filename. CI builds again into a different directory and
compares the two executables byte for byte. Keep the accepted artifact
and its checksum for distribution.
[Node SEA serializer](https://github.com/nodejs/node/blob/v24.23.0/src/node_sea.cc#L83-L87)

### Stage and verify the release assets

Set `accepted_sha256` to the digest recorded for the reviewed candidate.
Stage the exact executable in a new directory, then verify the checksum
from that directory. Staging prepares local files for the eventual upload.

```sh
npm run verify:desktop -- --sha256 "$accepted_sha256" \
  --stage /path/to/desktop-assets /path/to/tested-executable
cd /path/to/desktop-assets
sha256sum --check --strict SHA256SUMS
```

The verifier checks the digest before launching the copy. It runs as a
regular user in an offline Debian 13 container with an empty state
directory and verifies the embedded Codex identity and notices. Successful
staging creates the executable and a portable `SHA256SUMS`. A mismatch
or startup failure leaves no new bundle. An existing destination stays
intact. The packaging check covers startup. Signed-in, closed-browser
acceptance covers voice and service behavior.

The December 3, 2026 rehearsal staged the Linux candidate with SHA-256
`8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e`.
A separate directory received copies of the two assets. Its checksum
matched and the executable passed the offline launch as a regular user.
The automated check covers a digest mismatch before launch, cleanup after
a failed launch, and preservation of an existing bundle. The staged assets
remain local while live acceptance is open.

After publication, download both assets into a new directory as a regular
user. Set `accepted_sha256` from the reviewed candidate record. The release
verifier requires the published checksum to list exactly that digest and
`assistant-linux-x64`. It verifies the executable separately before running
a private copy in offline Debian 13. The downloaded files keep their
original permissions and contents.

```sh
npm run verify:desktop -- --downloaded --sha256 "$accepted_sha256" /path/to/download
```

From the download directory, you can also verify the files and start the
assistant with standard Linux commands.

```sh
printf '%s  assistant-linux-x64\n' "$accepted_sha256" | cmp - SHA256SUMS &&
  sha256sum --check --strict SHA256SUMS &&
  chmod u+x assistant-linux-x64 &&
  ./assistant-linux-x64 --doctor &&
  ./assistant-linux-x64
```

For release acceptance, exercise the downloaded verifier with a correct
pair, a replaced executable, and a checksum that names another file.
The verifier must reject either replacement before launch.

A local copy of the staged candidate
`5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622`
passed the downloaded-bundle check on December 3, 2026. The verifier
launched a private copy as an unprivileged user with networking disabled
in Debian 13 and preserved the downloaded executable's mode and hash.
The regression also rejected a replaced executable and a manifest that
named a different or additional file before launch. CI exercises the same
path on copies of its staged assets. The GitHub download check remains
open until publication.

Stop the current process before replacing the executable. Keep a copy of the
prior checksummed executable and a private backup of the state directory
before an upgrade. Restore a matching binary and state backup if an upgrade
fails. The system keyring and ChatGPT account own their credentials. Reconnect
services through settings or sign in again if restored state needs credentials.

For unavailable shortcut input, check that `gjs` and a desktop portal with
Global Shortcuts are present in the user session, then reopen settings and
approve the shortcut. For unavailable audio, check the selected PipeWire
devices and `pw-cat`. For an unavailable MCP credential, unlock Secret
Service and check that GJS can load `Secret` before reconnecting the service.

## Simulated service acceptance

Run the assembled executable with its normal settings gateway and a private
state directory. Use a disposable Secret Service session, generated speech,
and loopback simulations of the documented ArcNexus and Platfolio contracts.
Keep the physical audio devices closed. Use a real managed Codex session to
exercise transcription and local work. Verify both watches recover across
restart, one waiting task leaves other work running, ordinary replies target
exactly the offered request, and a lost response is reconciled without a
second write. Exercise pause and resume, ArcNexus cursor replay and read
fallback, and the exact native review URL without submitting a review.

The maintainer deferred live project testing on December 3, 2026. ArcNexus
operator authentication will use Platfolio platform identity. Platfolio's
API, MCP, and UI are being reworked. Treat the current bearer-based adapters
and loopback simulations as integration boundaries. Requalify endpoint
discovery, identity scopes, credential renewal, the guarded reply contract,
and review URLs when the platforms are ready. The live checklist stays open.

The combined simulation configures both adapters through the protected
settings gateway and uses the voice controller's transcript boundary. A
local task starts while the ArcNexus clarification waits. The spoken replies
target each fixture's exact request. Platfolio records one write despite a
lost response. A review command opens the exact fixture review URL without
submitting a decision, and both watches recover from SQLite after restart.
Run `node --test apps/desktop/test/combined-watch.test.mjs` after building the
desktop workspace. Focused adapter tests exercise cursor replay, polling
fallback, stale requests, and wrong scopes separately.

### Paired local reference gateways

For a local rehearsal, start the pinned ArcNexus API and MCP gateways and
the locally guarded Platfolio hub and spoke with separate disposable
PostgreSQL databases and scoped fixture identities. Add the two exact
watches through the standalone Assistant settings gateway. Generate one
ordinary voice reply for each. Verify ArcNexus hands the retained answer
to its hosted workflow on the next claim. Drop the successful Platfolio
HTTP response after the spoke commits the reply. Verify the Assistant
confirms that exact operation from scoped history, sends one write, and
the Platfolio support worker admits the new reporter entry in its next
batch. Keep the physical mic closed. This rehearsal uses no deployed
partner services or production identities.

On December 3, 2026, the staged Linux executable with SHA-256
`5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622`
passed this rehearsal with managed ChatGPT, generated audio, an isolated
Secret Service session, and PostgreSQL 18.7. The reference gateways ran
under Node.js 22.23.5. ArcNexus used `ca3070ffe586dc52513258b941bef409d7073443`.
Platfolio used `60d45642ee49038f3dfd071ef6515f002094734d` and the local
`codex/support-exact-question` worktree. The SHA-256 of that worktree's
`git diff --binary` output was
`396958b364db8ee9249839fdde61b0b753e52556a95a0b4c77f18d3c83000928`.

A local Codex task finished while both reference workflows waited.
ArcNexus admitted the exact spoken answer on the next Host claim.
Platfolio issued the reporter session through a local hub handoff and
rejected a second reporter's attempt. Its support worker generated the
clarification. A loopback fault proxy dropped the reply response after
the spoke committed it. The desktop confirmed the stored operation from
the reporter's history without issuing a second write. A separate replay
against the spoke preserved the same history, and the next support batch
contained the recorded reply. Both exact watches reconciled after the
desktop restart. The final rehearsal exited cleanly.

The fixture used the reference hosted workflow composition to admit and
claim the ArcNexus receipt, and the Platfolio support worker's
`ask_support_question` and `read_support_feedback` tools. Live identity,
deployed partner acceptance, and the distributed desktop download remain
open.

#### Saved question in the combined rehearsal

On December 3, 2026, candidate
`fa9775ac72747bbc4eabe364ec2b8d1c6fc09b9cfdc1589253194444d43f4890`
used the same ArcNexus and guarded Platfolio references as the paired
rehearsal above. It used PostgreSQL 18.7, managed Codex, an isolated
Secret Service session, and simulated F12 and audio. The ArcNexus
connection used the three-field MCP settings and the shared reference Web
gateway. The two watches restored after pause. A local task finished while
both waited. Restart kept the previously spoken ArcNexus question
available without replaying its announcement.

The exact ArcNexus reply reached the next Host claim. Platfolio then
announced its clarification, and its reporter history confirmed the one
write after the fault proxy dropped the response. The ArcNexus receipt
opened a new review through its feed. The browser launcher received the
exact URL, and the reference Web server served it with the review still
pending. A separately configured, token-scoped MCP fixture completed an
allowlisted read and received its session cleanup. A final restart
reconciled both watches and kept acknowledged announcements silent.

The preceding candidate lost the voiced question selection across pause
even though it retained the announcement acknowledgment. The fixed
gateway regression requires the exact reply after pause. The store
regression verifies that only the latest exact offer survives restart and
that an explicit repeat can select an older current question. This
rehearsal used local fixture identities.

### ArcNexus reference gateway acceptance

On December 3, 2026, the compiled Assistant watch adapter from `7d5a2b7`
connected to the actual ArcNexus MCP and REST gateways from `ca3070f`.
The isolated run used Node.js 22.23.5, ArcNexus's Cordis `4.0.0-rc.13`,
the Assistant's Cordis `4.0.0-rc.14`, and PostgreSQL 18.7. It used
ArcNexus's hosted workflow fixture to initialize the database and its
production receipt and journal plugins for durable state and stream events.
The two loopback gateways used fixture bearer tokens and operator identities.

The adapter found the current receipt by MCP and received a committed
change on its exact REST receipt stream. It resumed the execution timeline
from the previous event's cursor after disconnecting. When the REST timeline
returned an injected 503, an MCP read from the same cursor recovered the next
committed observation. A different project could not connect. A second
operator in the same project could neither read nor answer the receipt.
The gate rejected a stale answer, retained one exact ordinary answer for the
host to claim, and rejected a second answer. The adapter observed the
terminal receipt and stopped returning it as a current watch candidate.

Three upstream checks also passed in the isolated environment. They exercised
the shared REST and MCP timeline cursor, REST stream resumption, and the
hosted workflow's exact held request. These checks cover the reference
contract. Deployed authentication, the desktop executable, and voice were
outside this run.

### Packaged combined simulation

The reproducible Linux executable with SHA-256
`871ffa56264843771b90732b51bf7c971340e3c5050a7c2c5eae47cc4e8a7831`
ran the combined simulated journey on December 3, 2026. The original
settings gateway used an isolated Secret Service session for the fixture
tokens. The embedded App Server used an isolated copy of the authorized
managed sign-in for real transcription, local Codex work, and synthesized
voice. A keyboard fixture supplied F12 events and generated speech. A
speaker fixture counted audible PCM while the mic gate was closed.

Both watches stayed active while an independent Codex task returned
`ready`. ArcNexus's simulated timeline stream disconnected. The packaged
adapter used its MCP read fallback and presented the advanced cursor after
reconnect. The ArcNexus clarification received exactly one ordinary reply
against its gate.

Pausing and resuming triggered reconciliation of the Platfolio report.
The guarded reporter fixture recorded the exact reply and closed its
connection before sending the response. The packaged adapter found the
operation in the report history and sent no second write. A later ArcNexus
receipt hint exposed a structured review. The spoken command resolved the
exact native review URL, which a test launcher captured. No review decision
was submitted and no browser process was opened by the fixture.

The managed task then discovered and invoked one read-only tool on a
separate authenticated loopback MCP server. Its result matched the fixture.
Restarting the executable recovered both exact watch IDs and their statuses
with the microphone gate closed. The test left the physical audio devices
closed and used simulated partner endpoints. Live identities and protocols
remain unqualified.

The startup capture candidate
`a203a5809139f85901be3ed734076b9c21ff068f318ea46400d4460e65f12bd8`
repeated this scenario. An initial run reached both restored watches
but failed a combined operation-count assertion. The fixture replayed
press markers on restart and the assertion recorded no individual
counts. On the rerun, the fixture consumed each press marker once and
the MCP service instructions requested a single read. The rerun
confirmed one ArcNexus reply, one guarded Platfolio reply, one
authenticated MCP read, and the exact review URL. Both watches recovered
their IDs and statuses with the microphone gate closed.

#### Rehearsal after local desktop acceptance

The paused-watch executable
`d16d26705566ec5ec1d9c9bf132f1df1128bc9abc50521210c40d140df865c67`
repeated the combined rehearsal on December 3, 2026 with managed Codex,
generated audio, a simulated shortcut, isolated Secret Service, and loopback
partner fixtures. The first run completed a local task but timed out waiting
for the short generated ArcNexus reply. The fixture received no write in
that run. The timeout alone did not identify where the reply was lost.

A fresh run used full spoken answers for the same exact request IDs. The
local Codex task returned Albany while both watches remained active. ArcNexus
recovered the timeline cursor through MCP and its waiting gate received the
exact region answer once. Resume reconciled the Platfolio question. The
fixture dropped the response after accepting the guarded color answer, and
the Assistant confirmed it in the report history without a second write.
The review command opened the exact loopback native URL through the test
launcher. The managed task made one authorized MCP guide lookup and
reported its result. Both exact watch IDs and statuses recovered after
restart with the microphone gate closed. The run used the same packaged
bytes and only simulated partner identities.

#### Edited question during a voice hold

The combined gateway regression edited the ArcNexus question while the
voice controller held an answer. The earlier controller sent that answer
because the fixture retained the gate ID. The revised controller rejected
the held answer, announced the updated wording, and accepted a new hold.

On December 3, 2026, staged executable
`becb029ee466be94afa2c9220d02a1240da263c201df812d5540ab9ca05a99c4`
repeated that sequence with the embedded managed ChatGPT transport, a
simulated F12 shortcut, generated speech, isolated Secret Service, and an
ArcNexus operator fixture. The fixture returned the edit during capture.
Release produced no write. The revised announcement was acknowledged with
capture closed. A separate hold delivered one answer to the same gate.

The first combined run then timed out on the Platfolio reply after using
speaker activity as the signal to begin that hold. A follow-up waited for
acknowledgment of the specific Platfolio question before pressing F12.
The run recovered the guarded reply after a lost response, opened the
exact native review URL in the fixture, completed one authenticated MCP
lookup, and restored both watches. It recorded one accepted write per
platform, including the new answer to the edited ArcNexus question.

### Packaged polling and terminal watches

The same reproducible executable reported the five-minute default on
a fresh profile. For the cadence check, settings shortened the interval
to one minute and connected loopback ArcNexus and Platfolio fixtures.
The next scheduled reads occurred after 60.1 seconds. No voice session
started during routine reads, and the microphone gate stayed closed.
The ArcNexus fixture used periodic MCP reads without a receipt feed for
this check.

The test paused monitoring, completed the ArcNexus fixture, and resumed.
The announcement reached the simulated speaker, and the voice session
returned to idle. At the next interval, only the outstanding Platfolio
watch was read. A restart retained the terminal ArcNexus status from
SQLite without reading its endpoint. Both the five-minute default and
the persisted one-minute override were observed through the settings
gateway. Live connector acceptance remains pending.

## Candidate results

On December 3, 2026, the Linux x86-64 candidate was built with
`npm run build:desktop` using the verified Codex archive. Its SHA-256 is
`fe3c034a79b1d958cbf21e643e4801e0d2d41fb806ebf75014ed4cfe9900d591`.
The candidate's `--doctor` path initialized the embedded Codex
`0.171.0-alpha.13` and exited as an unprivileged user in a network-disabled
Debian 13 container with no separately installed Node.js or Codex.

With an existing managed ChatGPT profile on Ubuntu, the same binary ran
with `--no-open` and an invalid mouse path to prevent capture. An isolated
announcement produced decoded audible PCM and opened the PipeWire
playback stream. The local settings status was Signed in, Speaking, and
Microphone Off. SIGTERM shut down the test process. This was a speaker-path
check. Fresh managed sign-in and physical microphone acceptance remain
open.

A separate signed-in test of the desktop task coordinator started two
read-only Codex turns with the pinned standalone App Server. The first
waited for a native question and the second completed. The coordinator
rejected a stale token, applied the exact question's answer, and recorded
the first task completing. The answer was supplied by the test driver.

Two launch problems were reproduced and corrected. A blocking evdev read
kept the first host diagnostic alive with an idle physical mouse. The
nonblocking input adapter let the process exit without waiting for an
event. App Server can also emit `account/updated` during its first account
read. The desktop now shares an in-flight account refresh so initial
readiness waits for that result.

### Remote watch candidate

The follow-up Linux x86-64 build has SHA-256
`ff3abec6dfcb957b697b5144b5b88c011b9d8e83affe9d9624373bd1135026d3`.
The normal `--doctor` entry point ran on the Ubuntu host and in the
network-disabled Debian 13 container using the embedded App Server.
The test suite exercised the real Cordis and local settings gateway, the
ArcNexus MCP client against scripted protocol responses, and Platfolio
support API fixtures. It verified strict connection and task selection,
pause and resume, durable watches, deduplication after restart, and an
announcement with the capture adapter idle. The local Secret Service helper
was unavailable. Gateway credential tests used an isolated vault adapter.

GitHub Actions passed the workspace and Compose checks on pull request 2,
which merged to `main` as `45fc7469be26868b4d86902ecebf7ab78493d927`.
[Pull request and verification](https://github.com/fractalsynapse/assistant/pull/2)

### ArcNexus receipt and reply candidate

The next Linux x86-64 build has SHA-256
`cb8f208ba8b66077565dbd272bba3bb121d78d0e09cfe7775c52e777febb8099`.
It booted in an unprivileged, network-disabled Debian 13 container using
only its embedded App Server. All 36 local tests passed with
`ASSISTANT_TEST_CODEX` pointing at a real binary and `ASSISTANT_TEST_MOUSE`
at the idle physical input device. Fabricated platform responses exercised
receipt stream disconnection, independent reconciliation, terminal stream
shutdown, exact-gate acceptance, rejected stale and review gates, and a
dropped response after a successful submission. The saved attempt suppressed
a second submission. This evidence covers the protocol and local routing.
Live platform use, execution timeline replay, native review handoff, and
physical microphone acceptance remain open.

### Connector completion candidate

The Linux x86-64 follow-up build has SHA-256
`a66cc3f0a2648c092fef3946fee8ce4d5da87fd6671bde827595505a66f11f4d`.
It initialized the embedded App Server on the network-disabled clean Debian
13 target. All 41 host tests passed. The new fixture cases verify a scoped
execution cursor after restart, fallback through MCP, a current proposal's
baseline before handoff, and a voice gesture that cannot open a replacement
review. They also verify that Platfolio writes require the advertised guard
and that a lost guarded reply can be confirmed from the scoped conversation.

The maintainer authorized a local Platfolio preparation at reference
`60d4564` on branch `codex/support-exact-question`. `expectedQuestionId`
compares the latest clarification history entry and the same revision at
write time. The reporter list advertises support through
`X-Platfolio-Support-Reply-Guard: question-id-v1`. The actual spoke gateway
passed a forced racing update, scoped access, replay, and worker re-admission
with the memory store and a temporary Postgres 18.7 instance. OpenAPI,
generated types, TypeScript, route parity, and the shared declaration
baseline checks passed. The Platfolio change awaits integration by its
maintainer. Live account, platform review, and physical audio checks remain.
In a separate local gateway run, the real desktop adapter submitted the
guarded reply over HTTP as the scoped reporter. The test dropped the
accepted response, and the adapter confirmed the exact reply in the report
history without sending a second write.

### Managed sign-in on the Linux executable

#### Fresh sign-in and physical F12 on the staged executable

On December 3, 2026, the operator used the staged Linux executable
`8fa5110ac749af302ecfc0dbca1c46c61e167d7b63df9e26043c4035ab71c28a`
on Ubuntu with a fresh private Codex profile. The operator opened the
loopback settings link in the system browser, completed ChatGPT sign-in,
and closed the settings tab. The gateway changed from Signed out to Signed
in and the new profile stored a private credential. The embedded App Server
was the only extracted companion and matched the pinned checksum.

The physical F12 tap opened and closed capture. Holding F12 immediately
afterward reopened it and sent one spoken task, which returned `ready`.
A single F12 hold also started a task and release closed capture. The
active default source was the PD200X microphone. The active default output
was the SXFI headphone device. Playback was initially inaudible with the
headphones off. With the headphones on, the operator heard the full reply
clearly and confirmed that the OS microphone indicator went out on release.

A spoken task used native shell execution to read `verification-marker.txt`
and returned its exact value. While the status showed Speaking, another
physical hold stopped playback in the controller while capture stayed
active. Release then closed capture. In a further run the operator started
the workspace report and a task to say `done`, heard both responses, and
reported that `done` finished first. The final playback interruption was
observed through application state. Mid-sentence playback cutoff still
needs a listening check.

A private stdio check reused the same extracted companion without the
managed profile. It read a marker and denied a write in a disposable
workspace under the desktop's read-only sandbox policy.

#### Earlier managed sign-in candidates

The sign-in follow-up build has SHA-256
`13f1b8d505f1a225bb86dca079e39a57061d0e5bd234dd00290e0a604f57b1be`.
The original settings flow reached the pending login state but the system
browser launcher did not show the URL to the operator. The loopback settings
page now exposes the pending authorization link and shows the sign-out
control only after the managed session is active. The new executable
started in an isolated fresh profile, and the operator confirmed browser
sign-in. The status API reported Signed in with the microphone off. The
same bytes also started in a network-disabled Debian 13 container with no
external Node.js or Codex installation.
The operator heard a separate test announcement with microphone capture
disabled. During the global-shortcut trial on GNOME 50.1, the portal
registered Ctrl+Alt+Space and delivered activation. The keyboard-only
follow-up delivered repeated activations and no deactivation on release.
The voice test process was stopped and the operator confirmed the OS
microphone indicator cleared.

The safer test build has SHA-256
`476bd116cadd5c8028496eed52c0c87e50a5b290b6563db32bdcad47bfe39424`.
All 45 tests passed with a real App Server handshake, and the executable
started in the offline Debian 13 container. The local keyboard-only F9
probe showed both press and release while keeping microphone capture closed.

The F12 candidate has SHA-256
`9d4ca75236e0958d7173e91b4ec085fd60b001cf101be4fecc68a45c785e77ec`.
All 45 tests passed, and the executable started in a network-disabled Debian
13 container. The test build still required a tap before the first hold. It
reported the microphone Off for the tap, Listening during the next hold, and
Off on release. The operator heard neither a greeting nor a reply. The spoken
trial created no local task. The test process and capture stream were stopped.

The direct F12 build has SHA-256
`40694baee72a03fc21ff0128eb98f80116ab95ba3ea6e21f5c48705104daffab`.
It passed the first-press gateway regression and started in offline Debian
13. One generated F12 hold, with synthetic microphone audio and a sink
counting playback bytes, completed a real managed Codex task. The physical
devices stayed closed. A separate local input meter received the operator's
speech from the PD200X and then closed on F12 release. With fans running,
the quiet interval measured 1,015 RMS and speech raised the peak above
9,000 on the signed 16-bit scale. The meter retained only sample statistics.

The buffered playback and transcript handoff candidate has SHA-256
`19847f4b5ffc01ad76c74a724848fb37683a963d99c538e3b6d1e3489bb42111`.
All 49 tests passed. The executable started offline as an unprivileged user
in Debian 13 with its embedded Codex server. With fans running, the operator
held F12 once, asked for a task to say ready, and released the key. The task
completed with `ready`. The microphone status reported Off before playback,
and the operator heard the completion.

The browser remained closed while a second task asked the operator to choose
green or blue. The operator heard the question with capture closed, replied
on a new F12 hold, and the task completed with `You chose green.` The voice
session returned to Idle after the exchange and the desktop stayed available.
The operator reported intermittent garbling during the exchange.

The subsequent greeting candidate had SHA-256
`0bd3986a1cb54c0f15cb45024e112c3107afce2c0f48db9e633a8803d73b0c98`.
The operator heard only a fragment of the greeting during a silent hold.
The spoken task still completed. The operator chose to remove the greeting
and keep spoken task questions and outcomes.

The candidate without the intro has SHA-256
`ea0c7dfd0f0174431edbb9dcb00f297e47f94fea89181821247775c68e23bcb2`.
All 50 tests passed. The executable started in offline Debian 13, and a
test using generated audio opened the first F12 hold silently. A real
managed Codex task then asked a question with capture closed, received
the generated answer on a new hold, and finished with the selected color.

### Parallel voice acceptance

On the same executable, generated PCM through the desktop capture adapter
started a task that asked for a color. With that exact question pending, a
second task returned `ready`. A spoken status request produced playback and
left both records intact. The generated reply `green` resumed the first task.
After a process restart, both task IDs and outcomes were unchanged and the
microphone state was Off. The test used the embedded managed App Server,
real SQLite, and simulated shortcut, capture, and playback devices.

### Packaged workspace acceptance

The original one-file candidate could complete spoken tasks that did not
call workspace tools. GPT-6.2-Sol's default tool mode required the separate
Codex Code Mode host for a request to read a local marker. Selecting
GPT-5.5 returned an unsupported-model error on the managed account.
The pinned GPT-6.2-Sol catalog with direct tools allowed the sandboxed read
once the task disabled the built-in web tool, whose alternate schema the
provider rejected.
[Pinned Codex model catalog](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.13/codex-rs/models-manager/models.json)

The executable with SHA-256
`827eb1f94acdc9ef9e739600024e60d6fae93107c8fb37e2545cd32f2fd17882`
passed offline startup in Debian 13 with only the pinned companion
executable. On Ubuntu, from an isolated copy of an authorized managed
profile, the packaged assistant received the generated spoken request
“Start a task to read marker dot text in the workspace.” The completed
task returned the exact random marker, and the syscall trace showed a
successful read-only open of `marker.txt`. The settings browser stayed
closed, the microphone gate closed on release, and no physical audio
device opened. A separate private stdio test against the pinned App
Server read a fixture and denied a write under the read-only policy.
A second generated-audio run let one task wait for a color while another
completed. The exact answer resumed the waiting task, and both completed
task records survived a restart.
The candidate reused an earlier sign-in. Final distribution and live
platform acceptance remain pending.

#### Staged candidate sandbox check

On December 3, 2026, the staged Linux file with SHA-256
`8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e`
ran on Ubuntu 26.04.1 LTS with kernel `7.0.0-44-generic`. The checksum
matched the staged manifest. The Assistant used a private copy of the
authorized managed profile and a disposable workspace containing
`marker.txt`. Generated speech requested the exact value in that file
and a test of opening it for writing without modifying it.

The task returned the random marker. Using
`strace -f -e trace=execve,open,openat,openat2`, the same task process
opened `marker.txt` with `O_RDONLY` successfully and received `EROFS`
when it tried `O_WRONLY`. The file and workspace stayed unchanged.
No settings browser opened, and the microphone gate closed after release.
Both audio devices were simulated.

A private stdio probe verified the sole extracted companion against the
pinned Codex SHA-256, initialized version 0.171.0-alpha.13, and ran
`command/exec` with the read-only policy and network access disabled.
The bundled App Server read a control value and was denied creation of
a new file in the otherwise writable disposable workspace. Fresh managed
sign-in and physical audio on this candidate remain open.

### Playback and interruption acceptance

With an output pipe that did not start reading for 250 ms, the previous
desktop adapter delivered 46 of 68 submitted 20 ms PCM frames. The updated
adapter delivered all 68 in order. The regression test covers brief pressure,
the queue limit, and clearing queued frames on interruption.

Candidate SHA-256
`e4ad0be8986e4efe49c6e8baf045021373f368e83fd409008bf7be0dbbb6dbc7`
passed the offline Linux verifier. With an isolated managed account and the
browser closed, it played a task outcome into a simulated speaker. The
speaker stream continued through fan-like noise during the next F12 hold.
Generated speech stopped that stream 181 ms after the speech samples
began. Capture stayed open, the second task returned ready, and release
left the mic off. The keyboard and audio devices in this run were simulated.
This verifies interruption through the managed voice path. A physical
listening check is still required to judge clarity on the operator's devices.

#### Private PipeWire capture and playback

On December 3, 2026, staged candidate
`0a56fce9296b475d7fe3468b109c3693efe66ea30c0efebfc4514d3b3685d981`
ran with PipeWire 1.6.2 and WirePlumber 0.5.13. The test used a separate
session with hardware monitors disabled, two null sinks, and a loopback
source. The Assistant launched its normal `pw-cat` processes. A monitor
recorded PCM from the virtual speaker. The keyboard events and speech
were generated, the managed profile was reused, and the browser stayed
closed.

The Platfolio fixture's announcement produced audible PCM with no Assistant
capture stream. The hold opened a real PipeWire capture stream. Playback
continued during the initial fan-like noise, then stopped while capture was
still active. That transition occurred 1.45 seconds after starting an
injector whose first 1.15 seconds contained fan-like noise. This elapsed
time includes graph and playback buffering. Release closed the capture
stream. The spoken local task completed, and its response reached the
speaker monitor.

The first fixture looked for the process ID on the stream node. The
corrected detector joined each stream to its owning PipeWire client.
One standalone run then interrupted playback but produced no task.
A separate instrumented development run showed a final transcript, task
dispatch, and playback after release. Repeating the same scenario with
the staged executable completed the full flow. Physical playback clarity,
a physical shortcut press on this candidate, and fresh managed sign-in
remain open. This test measured audio and timing without measuring token
or billing usage.

#### Shortcut loss and capture safety

The account-refresh candidate closed capture when its shortcut session
ended. Saving the unchanged F12 shortcut then left the session closed.
The settings gateway regression reproduced that failure and verified that
saving creates a new registration after session loss.

On December 3, 2026, the staged executable with SHA-256
`8fe96226def2c438aea534096d2167f82b0b54fdcfcc806ca5f7906ecb706f14`
ran with the normal PipeWire processes in an isolated graph with virtual
devices. A private shortcut fixture sent F12 events and ended the session
without sending a release. Pause closed the microphone after generated
speech, and resume while F12 was still held left it closed. A later session
loss closed capture with no task dispatch. Saving the same binding restored
the shortcut. Its first hold opened capture and release closed it.

A separate run gave `pw-cat` an isolated PipeWire socket name with no server.
The executable reported the microphone failure, closed capture, and started
no task. Both runs reused an isolated managed profile. Physical F12 and
microphone checks remain open.

#### Physical interruption with a missing command

On December 3, 2026, the operator used physical F12 with the staged
[transcript boundary candidate](#late-final-between-holds). The operator
confirmed the spoken report stopped mid-sentence. Status polling showed
playback stop while capture remained active, then capture turn off on key
release. The follow-up command produced no task or repeat prompt. Two replays
using managed Codex, generated speech, and private PipeWire completed the
follow-up command. One of those replays used a speech clip without added
silence at the end.

A development run with the same pinned App Server then withheld all user
transcripts and handoffs on the first realtime session. The desktop retired
that session and played a request to repeat with capture off. The next hold
transcribed normally and completed one task. The matching Linux executable
`c3fd180a880c6e5f9e100890bfe1e2155148cee30d5e18f936f361cd2fa280db`
passed the offline launch and checksum check.

#### Physical command after interruption

The same staged executable completed a standalone spoken “done” task.
In a separate two-hold sequence, the desktop completed a spoken report
request, started playback with capture off, then stopped playback during
the next physical F12 hold. Capture remained active until release. The
next hold produced one new task with result `done`. The operator heard the
original report restart after the second hold and then cut out. They did not
hear the new result. Process inspection before playback showed the embedded
Codex companion and the shortcut helper as children.

A separate launch through the packaged settings gateway used a shortcut
portal fixture. It registered F12 on a fresh profile, saved F9, and requested
F9 again after restart. Capture stayed off for the full settings check.

#### Retire interrupted playback

A loopback WebRTC regression reproduced the old report restart. The old
peer's delayed PCM reached playback as soon as the next announcement
reopened the peer. With the fix, that peer still sent the held microphone
audio. Before submitting the new announcement, the adapter stopped the
old session and opened another. Delayed old PCM stayed muted, and the
new peer reached the speaker.

Staged executable
`e7680682897e54cb24e0c2c2abc767bf7560c36a5d676ae452c4db1d17d150ed`
passed offline Debian 13 launch. With managed Codex, private PipeWire,
generated speech, and simulated F12, it stopped playback during the second
hold and completed the separate task returning `done`.

The operator then used that staged executable with a physical F12 shortcut.
The operator confirmed the tides report stayed stopped and the next task
said “done.” Capture stayed active during the interruption and closed on
release. The trace recorded a fresh voice connection before playback
resumed. In that run, playback began about five seconds after the second
release, including transcription and Codex work. The test process stopped
and its isolated sign-in was removed.

### Concurrent announcement acceptance

The Linux candidate with SHA-256
`45708bb060e053178dc59384ae6fbce2f00cb7a017459f6b78894fa5ca9c0db6`
passed the offline verifier. Through the packaged settings gateway, two
loopback watches completed on the same reconciliation. Both terminal
notices were accepted by the managed speech transport in order without
another shortcut press or poll. Audible PCM reached the simulated speaker
with the microphone gate closed.

The controller regressions also cover two parallel local completions
and a remote outcome arriving during one submission, and retention of a
completion after a rejected speech request. The packaged check used
simulated services and audio devices.

### Disconnect and credential cleanup acceptance

A guarded reply held during token lookup previously sent a POST to the
fixture after disconnect. The regression now verifies that disconnect
cancels the lookup's signal, sends no POST, and leaves the sibling watch
active. It also migrates an active watch connection from the prior schema
and checks that failed token deletion stays retryable after restart.

The Linux candidate with SHA-256
`28ffec930cc1d236396160b870446afbf89642190a7702f14dc5aab019c62446`
passed the offline verifier. In a separate packaged settings run, two
loopback report services used an isolated Secret Service session. An
injected credential cleanup failure left one connection inactive across
restart. Retrying Disconnect removed its token and kept the other service
and token available. This check used simulated endpoints.

### Sign-out acceptance

The Linux candidate with SHA-256
`74e065bfb94a4f547d5761d83f4c52bf2e89744ada2a1c552d87a9e5829391d5`
passed the offline verifier. With external networking disabled, the packaged
entry point began with a synthetic signed-in profile. The authorized settings
request removed its credential, reported Signed out with the microphone
off, and preserved Signed out after restarting the executable.

A development gateway using the same pinned App Server sent one synthetic
revocation request to a loopback fixture. With a 7.2-second response delay,
the settings gateway kept the microphone off, waited for cleanup, then
confirmed sign-out. The failure regression verified that settings rejects
overlapping sign-in and returns to the verified state if cleanup fails.
The session and token in these checks were synthetic.

### Account refresh at sign-in completion

The settings gateway regression delayed an account read until after App
Server announced login completion. The older read returned Signed out.
Before the fix, the page kept showing the sign-in link. The current gateway
reads the account on the notification, shows Signed in, and keeps that state
when the older read returns. The regression supplies controlled App Server
notifications and responses.

An intermediate build returned Checking on startup with an existing managed
profile when an account update superseded its first read. A regression
reproduced that ordering. Startup now waits for the newer account read. The
staged build reported Signed in with an isolated copy of the existing profile.

On December 3, 2026, the staged Linux executable
`7781e72d3ad283757e5afc6506ea9b09fd98d3510fd7c8edddf2a98b8dba6a27`
launched as an unprivileged Debian 13 user with external networking
disabled and a fresh profile. The packaged settings gateway rejected a
cross-origin sign-in and received a browser authorization link from the
embedded App Server on the authorized request. Sign-out cleared the link.
A second sign-in generated a distinct link. Restart reported Signed out,
and the profile contained no managed credentials. Capture stayed closed.
Browser consent and fresh managed credentials remain part of live acceptance.
[Pinned App Server logout implementation](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.13/codex-rs/app-server/src/request_processors/account_processor.rs#L984-L991)

### Settings and focused shortcut acceptance

On December 3, 2026, staged executable
`d16d26705566ec5ec1d9c9bf132f1df1128bc9abc50521210c40d140df865c67`
passed `npm run verify:desktop` as a regular user in network-disabled
Debian 13. The clean image had no Node.js, Codex, or browser installed.
Process inspection found the single embedded Codex companion and confirmed
its checksum. In the same container configuration, an authorized sign-out
removed a synthetic credential and the next launch showed Signed out.
The earlier [fresh browser sign-in trial](#fresh-sign-in-and-physical-f12-on-the-staged-executable)
used a live managed account. That trial's exact executable also passed the
offline verifier.

In a separate Chrome 158.0.8127.36 session on Ubuntu, the packaged system
browser page rejected an invalid shortcut and saved an F9 override, Marin,
the speaking instructions, and a three-minute watch interval. The settings
gateway returned 401 for a request without its browser credential and 403
for a write from another origin. A loopback operator fixture accepted only
its test bearer token. Chrome added that service through the three-field
form, created its scoped watch, and showed the connected watch as paused
while monitoring was suspended. The service and settings survived app
restart. Resume fetched the changed outcome immediately. Removing the
service cleared it from settings and showed the watch as unavailable. The
token stayed in the isolated OS Secret Service and out of settings output.

A private PipeWire 1.6.2 run reused an isolated managed profile. Pause closed
the stream after generated speech started. Resume kept capture closed while
the shortcut was still held. Release started no task. A shortcut-session
loss also closed capture, and saving the binding restored the next hold.
A separate replay on the preceding staged executable verified the
[MCP policy cases](#staged-candidate-mcp-authorization-checks) with the
same credential and execution code. The missing and rejected token cases
made no tool call. A post-discovery policy denial blocked the read until
the policy allowed it. The token was absent from settings and task results.

In an independent keyboard-only check on the physical GNOME desktop,
the operator focused a GTK 4 window, tapped F11 as a control, then held and
released F12. GTK received the F11 press and release. The portal reported
F12 activation and deactivation to the packaged assistant while GTK received
neither F12 event. The assistant was signed out and capture stayed closed.
Earlier [physical voice playback](#retire-interrupted-playback) qualified
the spoken interruption on the preceding build.

### Generic MCP acceptance

The assembled Linux MCP candidate has SHA-256
`5f46b3d5330a1910102de7864f6547234460e68a6000a02747c540ef06864ad4`.
It passed the offline desktop verifier. On the Ubuntu host, an isolated
GNOME Secret Service session stored two required fixture tokens. The
settings gateway refused a cross-origin write, stopped capture on pause,
and restored the saved shortcut and both services after restart. With the
browser closed, generated speech started a real managed Codex task that
discovered the selected loopback service and called its read-only lookup.
The result reached the speaker path with capture closed. Removing both
entries cleared their isolated keyring items.

The GJS libsecret build has SHA-256
`57c15db188baf25f2e5eef8e0be960582481008de76d1eb590f7d2d62f24d13a`.
It passed the offline verifier and exercised the same lookup with the host's
keyring through GJS. An isolated compatibility check read an entry written
by `secret-tool`, then stored and removed an entry through GJS. This preserves
existing credentials and uses the host keyring directly.

#### Staged candidate MCP authorization checks

On December 3, 2026, the Linux executable with SHA-256
`8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e`
ran with managed ChatGPT, simulated audio, isolated Secret Service, and
loopback MCP endpoints. The settings request with an empty token was
rejected before any MCP traffic. A registered invalid token received
HTTP 401 during initialization and made no tool call.

The fixture first advertised an allowed read-only tool. The desktop
refreshed its catalog for the invocation, then the server denied the
call with HTTP 403 under its current policy. The completed task reported
the lookup unavailable. An unrelated local task completed while the
restriction remained in place. Restoring the policy allowed a fresh task
to read the exact fixture result with the same service and token. The
fixture included its token in the response and the persisted task result
contained no credential. Both service entries survived restart without
exposing tokens through settings. The capture gate stayed closed between
holds. These checks exercised the packaged settings and execution paths
with simulated services and a reused managed sign-in.

### Keep a completed watch closed after a delayed reply

The watch monitor can receive a terminal observation while an earlier reply
response is still in flight. Record the exact reply outcome when the response
arrives. Keep the terminal state, final label, and stopped subscriptions.
Startup and resume can still look up receipts for unresolved replies.

The watch regression uses the SQLite journal and controls the order of two
adapter responses. It submits one exact reply, reconciles a completed state,
then releases the older response with a running state. On `52db7e2` the older
response opened a second timeline session. The corrected monitor preserves
the queued reply and final label, emits one completion notice, and makes no
further reconciliation reads for that watch. Use Node.js 24.23.0 for the check.

```sh
npm run build --workspace @fractalsynapse/agent --workspace @assistant/desktop
node --test --test-name-pattern='delayed reply response' apps/desktop/test/remote-watch.test.mjs
```

All 88 workspace tests and `npm run check` passed. The Linux candidate with
SHA-256 `ae4c1a7364d085374d9cd05ae17e52532ddafbda32ea55c36737869741796210`
launched and initialized its embedded App Server in offline Debian 13. The
regression controls adapter responses locally. Live partner acceptance remains
open.
