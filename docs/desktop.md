# Linux desktop

The desktop gateway composes a settings server, Codex task coordinator,
Linux mouse input, and a browser-free voice transport. Its intended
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
| **Audio** | Negotiate App Server WebRTC v3 with the qualified Node peer. PCM playback uses the user's PipeWire session. Starting and releasing a non-primary mouse button opens and closes PCM capture. Voice input can cut the greeting on the speaker. Repeat with settings closed and verify no capture during autonomous alerts. |
| **Artifact** | Launch the SEA from a clean supported host. It includes the pinned App Server executable, its notices, the settings assets, and the Node runtime. It uses the host's PipeWire and input devices. Verify managed sign-in and a real sandboxed task from the packaged entry point. |

Use the physical side-button test for the capture and playback claims.
Protocol fixtures can establish routing, deduplication, cancellation, and
recovery. See [Phase 2 acceptance](checklist.md#phase-2-local-voice-desktop).

## Remote watch acceptance design

The monitor stores connection, scope, and task identities independently of
the gateway. A connector returns the authorized task's current state and
any active input request. A task failure, completion, or new request is
eligible for an announcement. Progress and unchanged reads are silent.
Persist the acknowledgment separately from the outstanding watch so an
undelivered event can be recovered on restart. Keep source text in memory
and rehydrate it from the authorized connector. Suspend polling on pause,
reconcile on resume, and stop scheduling terminal tasks.

| Boundary | Verify |
| --- | --- |
| **Monitor** | Register the same exact watch twice, watch matching IDs on different connections, restart with durable state, and resume with both connectors. One unavailable connection leaves the other current. Verify periodic reads, silent routine progress, and no periodic reads of acknowledged terminal tasks. |
| **ArcNexus read** | Call the scoped operator MCP receipt tool and match its response to the watched receipt. Preserve a structured review as a separate request kind. Reject wrong receipt identities, unsupported states, and redirects. |
| **ArcNexus receipt feed** | With an approved API origin, subscribe to updates for exactly the watched receipt. Confirm each hint by reading current MCP state. Reconcile after a dropped stream, keep periodic reads available throughout, and close the stream on pause, disconnect, or completion. The receipt stream carries snapshots without replay IDs. Timeline cursor qualification is a separate check. |
| **Platfolio read** | Use the reporter session to read the support report list and select the exact report. Surface an active clarification without submitting a reply. The current reporter API has no atomic expected-question guard. |
| **Settings and credentials** | Register a service origin and scope through the authorized local settings API. Store its bearer credential in the user session's Secret Service. Read back only connection metadata and watch status. Reject foreign origins, unknown connections, and invalid task IDs. Persist the watch with an exact receipt or report ID and give a replacement credential a separate connection identity. |
| **Voice** | Announce an actionable watch event with the microphone closed. Include its source and task. Allow routine progress through the existing spoken status request. Record acknowledgment when the speech transport accepts the alert. |

### Ordinary reply design

When the user begins speaking, capture the selected ordinary request's
connection, scope, task, and gate. Re-read ArcNexus before sending on that
same operator session. Submit only while the exact ordinary gate is still
current. A newer gate and a structured review take a different path. The
ArcNexus receipt store checks the gate and operator together when recording
an answer. Treat acceptance as queued for processing until the workflow's
own result arrives.

The remote question announcement says how to answer. Hold the side button
and say “answer,” followed by the reply. Say “repeat the question” to hear
the current question again. Local Codex questions retain their direct reply
behavior.

Reserve a reply attempt in the local watch journal before submitting. Keep
the gate identity and delivery state there. If transport fails after a
submission, read the current receipt and report whether the gate is still
open or has moved. ArcNexus's reference read surface cannot prove which
ordinary reply changed the state after an ambiguous response. Keep that
delivery unconfirmed and suppress automatic or duplicate submissions of the
same gate across restart. The native UI remains available for follow-up.

Exercise a replacement gate, a structured review, a successful queued
reply, and a dropped response after the server queues the work. Verify the
same utterance never targets a different request and one watch stays
responsive while another is waiting for a response.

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

The packaged app uses the system's PipeWire tools and mouse event device.
If more than one mouse device is available, pass its mouse-only event
path with `--mouse`. Choose a non-primary push-to-talk button in settings.
Press it, speak, and release it. For example, say “Start a task to summarize
the files in this directory,” or “What is running?” When a task asks for
input, the next hold targets the request that was current at press time.
Pause in settings to close the microphone gate and voice session.

### Connect a service

Service connections use the Linux session's Secret Service through
`secret-tool`. Open the system keyring and make that helper available before
adding a service. Enter the ArcNexus MCP service origin and operator project
ID, or the Platfolio support API origin and the exact reporter spoke origin.
For ArcNexus you can also enter its authorized API origin for live receipt
updates. The assistant sends the supplied operator credential to those two
configured ArcNexus origins.
Use the service's scoped bearer credential. The settings page clears the
credential field after submission and the assistant stores the credential
in Secret Service. Add the exact ArcNexus workflow receipt or Platfolio report
UUID to watch. The default refresh interval is five minutes. A disconnected
watch stays in the local journal as unavailable.

The assistant reads both services and speaks actionable changes. An ArcNexus
clarification can be answered by voice. Use the originating service for
Platfolio replies and structured reviews.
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
