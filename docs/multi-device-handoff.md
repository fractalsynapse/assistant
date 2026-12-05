# Workstation and phone handoff

This increment connects the existing Compose server to one Ubuntu workstation
provider. The desktop uses F12 to capture speech. The phone uses the existing
authenticated browser inbox to answer a particular Codex question. The
provider keeps the App Server turn alive independently of either device.
The workspace stays on the workstation and is selected at provider install
time. The initial proof uses a dedicated read-only workspace.

## Gateway and shared contract acceptance

- A device submits a text task with a stable operation ID. Repeating the same
  submission returns success and creates one queued task. The provider uses
  that task ID as the durable local receipt before starting a Codex turn.
- An authenticated workstation polls assigned work, reports task changes, and
  delivers accepted answers to the original App Server request. Provider
  credentials are specific to the server and independent of Codex sign-in.
  A restarted provider reports interrupted work from its receipt store.
- The answer carries the task ID, question ID, expected revision and operation
  ID. The first matching reply wins. An identical retry succeeds. A different
  reply for the same revision is rejected. If Codex can't use the answer, the
  provider republishes the pending question at a new revision.
- The Compose server owns API credentials and Live session control. Desktop
  devices negotiate audio over WebRTC. The desktop submits a task from the received
  transcript when the owner explicitly delegates to Codex. The browser binds
  a short recording to the selected question before it captures a reply. Text
  and voice answers share the same write path.
- Verify these contracts over the gateway with separate desktop, phone, and
  provider sessions. Test the real provider with a text task and text answer,
  then repeat with physical F12 and a spoken phone reply. Verify microphone
  closure on release and keep operational evidence separate from automated
  tests. Track login qualification, applet, and update acceptance individually
  in the Phase 2 checklist.

## Ubuntu controls

The optional Ubuntu AppIndicator runs with the voice client. Its menu shows
the current voice status, toggles capture and speech independently, and opens
the shared Assistant page in the system browser. Select **Quit voice client**
while a task is waiting to verify the workstation provider continues to run.
Disabling capture during an F12 hold closes the microphone and cancels that
utterance. Speech already playing stops when speech is disabled.

## Recovery and account changes

Provider heartbeats are private to the workstation credential. The status
shown in the shared page expires when that credential stops polling. An
owner can revoke the credential without revoking their browser sessions.
Re-pair by configuring a newly generated provider secret at both ends.
On provider restart, durable local receipts mark active or waiting turns
interrupted and keep a previously accepted task from running a second time.

## Update candidate acceptance

The local release channel uses an Ed25519-signed manifest. The signed payload
pins the complete provider executable, which contains the pinned Codex App
Server and task model catalog. The supervisor verifies the signed platform,
protocol range, release sequence and SHA-256 before making the executable
eligible. The installed trust key and private account state live outside the
replaceable artifact directory. A provider checks for updates only at an idle
poll, returns control to the supervisor, and keeps waiting turns active.
The supervisor promotes a staged executable after it connects to the server.
A failed candidate is recorded and the supervisor restarts the prior executable.
A local smoke check covers signature and digest rejection, version selection,
deferral, and rollback before enabling a release channel.

## Local installation and operation

1. Run the [Compose server with voice enabled](multi-device-server.md#connect-the-workstation-and-enable-browser-voice).
2. Build the embedded Linux x86-64 provider with
   `npm run build --workspace @fractalsynapse/agent` and
   `node scripts/build-desktop.mjs --provider`.
3. In a private configuration file, set `state` to a private provider state
   directory, `workspace` to the local read-only task workspace, `origin` to
   the server's HTTPS origin, and `providerFile` to the separate pairing
   secret file. Run the provider with `--config /path/to/workstation.json`.
   Source development builds also take `codex` and `catalog` in that
   configuration. For a private test certificate, set `NODE_EXTRA_CA_CERTS`
   to the certificate at provider launch.
4. Run that command as an Ubuntu systemd user service. Stop the service
   before running `--browser-login`, `--device-login`, `--logout`, or
   `--doctor` against the same private provider state.
5. Provision a desktop Assistant device session through `POST /v1/sessions`
   using the owner passcode. Save only the issued session token in a private
   file. Run the desktop workspace entry
   `apps/desktop/dist/apps/desktop/src/server-voice.js` with
   `--origin` and `--session` pointing to that file. The phone signs in
   separately in its own browser. The default shortcut is F12.
6. For a qualified signed update channel, configure `update.manifest`,
   `update.trustKeyFile`, and `update.directory` in the workstation config.
   Run the `provider-launcher.js` gateway with `--config` and
   `--initial` in the user service. Start from a trusted, installed binary.
   A local development channel can use a private file URL.

The first physical test uses an explicit “Ask Codex to…” or “Start a task
to…” phrase. Ordinary conversation stays in the voice session. In the phone
inbox, hold **Hold to answer** until it shows **Speak now**, say the answer,
then release. Typing through the same form is a control for testing the
question route. The server uses the same precondition for both input methods.

## Local evidence on December 5, 2026

- The Ubuntu workstation provider connected over HTTPS with a private pairing
  credential and the existing authorized managed account. Its pinned Codex
  ran the test workspace read-only through the private App Server transport.
- A real Codex question accepted a reply from a separate phone test session.
  A second real turn completed before the first received that answer.
- An isolated live provider resumed a waiting Codex turn after the server
  restarted. Restarting the provider marked a different waiting turn
  interrupted and kept one execution receipt per task. Revoking its pairing
  credential stopped the isolated provider. Gateway tests exercise competing,
  stale and revoked-device replies.
- A simulated microphone fed real Live WebRTC audio through a phone-width
  Chromium browser and resumed the corresponding real Codex turn. The
  physical F12 hold also started its own Codex task and released the desktop
  microphone. The desktop voice client was then closed for the phone test.
- Two embedded provider builds verified a signed local upgrade with the
  authorized managed profile. A fixture verified tamper and compatibility
  rejection, deferral during a waiting turn, and rollback on failed health.
  Both builds carried Codex `0.171.0-alpha.13`. Changing the Codex pin
  and qualifying a configured external update channel remain separate.
  The workstation has no update channel enabled.

- The physical desktop task receipt begins with `1df32162`. The test voice
  client was closed while this task still needed the user's answer. The physical
  phone recording supplied one accepted answer to question revision 2.
  The same task completed at revision 4 with “You prefer purple.” The owner
  saw both browser interfaces update in real time.

The first physical phone attempt reached **Speak now** and **Sending answer**
but the server recorded no reply. A silent media tail was tested as a
possible remedy. The pending question remained available at its original
revision.

The touch-browser retest found that initializing Web Audio while the phone
button was held could prevent the ready state. The phone's task reply
therefore uses a bounded in-memory recording, transcribed by the shared
server after release. Desktop conversation and announcements still use
direct GPT-Live media. The browser closes its microphone immediately, the
server sends the short recording to OpenAI's transcription API, and the
result enters the same guarded text answer path.

The record-and-transcribe path passed a mobile-width Chromium touch test with
a simulated microphone, the real OpenAI transcription API, and an isolated
real Codex provider. The original task resumed with the recorded choice.
`npm run check` and all 103 workspace tests passed. The original standalone
desktop executable also passed its cold Linux container check.

The installed Compose candidate uses image ID
`sha256:eede913d37e0c480f5e78ca8e9c08db6ec7a4272ee4ead9ae556eea3f494a090`.
The local embedded provider candidate has SHA-256
`c5b856da8ec3ad1d7ce1d6f7a4b536bfca8e492c8a0ee833990c857b3e04a666`.
The workstation protocol is generation 2 over the version 1 HTTPS API.
The Ubuntu tray registered through AppIndicator and dispatched its capture,
speech, settings and quit controls in a desktop-bus smoke check. The installed
applet accepted capture and speech toggles, quit cleanly, and left the provider
available. The installed user service was switched to the embedded binary and
reconnected with its account, workspace, and physical handoff receipt intact.
A fresh pinned Codex profile also started device-code authorization and
remained signed out after cancellation. Completing both login methods in fresh
profiles and qualifying an update with a different Codex pin remain open.

## Ubuntu status applet at login

Start one desktop voice client per graphical login. The packaged
[`assistant-voice.service`](../apps/desktop/packaging/assistant-voice.service) starts
with Ubuntu's graphical session, stops on logout and restarts a failed launcher.
The separate Codex workstation provider keeps its own service and account.

Create an executable `~/.local/bin/assistant-server-voice` wrapper with absolute
paths for Node and the built `apps/desktop/dist/apps/desktop/src/server-voice.js`.
Pass `--origin` and the private `--session` file from [device enrollment](shared-identity-setup.md).
If the server uses a private CA, set `NODE_EXTRA_CA_CERTS` in the wrapper.
Use the current graphical session's existing AppIndicator support.

Enable the user unit from the checkout after ending any transient desktop
voice test. Use `systemctl --user enable --now /absolute/path/to/assistant-voice.service`.
The tray offers separate controls for pausing F12 capture and muting spoken task
updates. Conversation replies still play while spoken updates are muted.
Opening Inbox or Settings uses the server's browser session.
