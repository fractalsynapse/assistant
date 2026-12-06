# Multi-device Assistant acceptance checklist

Use this checklist with the [phased plan](multi-device-plan.md) and
[architecture](multi-device-architecture.md). The existing [MVP checklist](checklist.md)
covers the earlier artifacts and live platform acceptance.

For each phase, define the expected results, test the gateway and affected
contracts, implement, review against the architecture, and deliver under the
[release policy](releases.md). Check a box when every part is verified. Record the
revision or digest, environment, command or manual steps, result, and any open
limitation. Keep fixture, real service, physical device, and release evidence
distinct.

## Phase 1. Compose server and shared settings

- [x] **MD1.1 Contracts and gateway.** Define the settings, device and provider identity, inbox snapshot, and replayable event contracts. Verify invalid input, unauthorized access, and the normal request path.
- [x] **MD1.2 Compose and persistence.** Start a clean instance through Compose. Verify health, persistent settings and inbox, and recovery after container recreation with the same volume.
- [x] **MD1.3 Shared settings and devices.** Two authenticated clients see the same profile, voice, memory controls, watch cadence, and connection details. An edit propagates across sessions. Revoke one device and verify that reads and its running event stream lose access while the other client continues.
- [x] **MD1.4 Authenticated MCP fixture.** List tools on a connected loopback service using its configured token. Show connection status in shared settings. Verify that responses, the image, SQLite metadata, and logs omit the token and that removal clears its stored credential.
- [x] **MD1.5 Scripted provider and inbox.** A scoped fixture provider registers and publishes task state and a pending question. Reconnect a client after missed events and recover the current inbox. Retry a provider event and verify one resulting transition. Prove a client session cannot publish provider events.
- [x] **MD1.6 Physical desktop and phone.** Open the private HTTPS page on both devices. Sign in separately, change a setting on the desktop, observe it on the phone, and open the same scripted pending question. Record the browser and network used without storing the sign-in secret.
- [x] **MD1.7 Review and local delivery.** Review Cordis lifecycle, configuration and secret ownership, and source limits. Record verification and the Compose runbook with the local candidate identity.

## Phase 2. Workstation Codex and desktop-to-phone handoff

[Workstation and phone handoff](multi-device-handoff.md) defines the gateway contracts and physical test.

- [x] **MD2.1 Ubuntu capacity provider.** Install and pair a provider user service. Verify local workspace mapping, private App Server transport, separate provider credentials, and safe offline and revoked-provider states.
- [ ] **MD2.2 Managed login.** Qualify browser OAuth and device-code sign-in with the pinned Codex and one authorized owner using separate profiles. Check sign-out, account change, wrong completion, cancellation, and expiry.
- [x] **MD2.3 Task lifecycle.** Assign, acknowledge, and complete a real Codex turn. Record exact pending questions and route text replies to the original request. Prove other work progresses while one turn waits.
- [x] **MD2.4 Reconnect and reply safety.** Exercise retry and reconnect during assignment, concurrent answers from two devices, stale revision, revoked device, server restart, and provider loss while a turn waits. Confirm one execution and one accepted answer, with clear status for interrupted work.
- [x] **MD2.5 Shared voice.** Verify server-owned Live sessions, desktop and phone capture, mic-off announcements, shared summary recall, and closure of capture on release or cancellation.
- [x] **MD2.6 Physical handoff.** Start a task via Ubuntu F12, close the desktop client, and answer its exact question by voice from the phone browser. Observe the same turn resume and finish. Run the phone text reply as a diagnostic control.
- [x] **MD2.7 Ubuntu applet.** Verify the status indicator, capture and speech controls, and shared settings link. Close the applet and confirm that the provider service remains available.
- [ ] **MD2.8 Self-update.** Prove signed provider and pinned Codex updates, rejection of tampered or incompatible artifacts, deferral during login or an active or waiting turn, rollback on failed health, and retention of credentials and workspace config.
- [x] **MD2.9 Review and delivery evidence.** Record protocol compatibility, candidate versions and digests, user-service install and recovery, and the physical test results.

## Phase 3. Native Android assistant
[Native Android Assistant](android-assistant.md) covers the device, role and reply contracts.

- [ ] **MD3.1 Android client.** Pair the app with the same owner, use the shared settings and task inbox, and open a notification at the exact pending question.
- [ ] **MD3.2 Default assistant role.** Select Assistant as the default on the target physical phone and tablet. Invoke it from another app using the supported system entry points.
- [ ] **MD3.3 Real voice journey.** Exercise ordinary conversation, a workstation task, an inactive-client notification, and a spoken exact reply. Verify shared profile and recall across devices.
- [x] **MD3.4 Capture and revocation.** Verify mic closure at the end of the voice session and the effects of device revocation or removal of the assistant role. Qualify and record lock-screen and wake-word behavior separately.
- [ ] **MD3.5 Review and delivery evidence.** Record device models, OS releases, confirmed invocation behavior, limitations, and installable candidate identity.

## Phase 4. Firefox extension and Ubuntu distribution

- [ ] **MD4.1 Ubuntu install lifecycle.** On a clean Ubuntu machine, install the applet and provider, verify login-session startup, status and voice controls, and test repair, update, rollback and removal.
- [ ] **MD4.2 Firefox extension.** Install the candidate in Firefox. Open the sidebar, talk, inspect task status, and open shared settings. Verify scoped permissions and explicit selection if tab context is included.
- [ ] **MD4.3 Shared operation.** Submit a Firefox task and see it on Ubuntu and Android. Close Firefox and verify the task continues. Revoke the extension without interrupting other clients.
- [ ] **MD4.4 Distribution evidence.** Verify exact packaged downloads and update-channel provenance under release authority. Confirm the Ubuntu provider reports the installed provider and Codex versions.

## Phase 5. Additional platforms

For each client, verify sign-in and revocation, permitted invocation and audio,
the shared gateway contract, an exact task handoff with an existing client, and
the applicable update and distribution procedure. Record native limitations and
artifact identity for each platform.

- [ ] **MD5.1 Windows applet and provider.**
- [ ] **MD5.2 macOS applet and provider.**
- [ ] **MD5.3 Chrome extension.**
- [ ] **MD5.4 Edge extension.**
- [ ] **MD5.5 Safari extension.**
- [ ] **MD5.6 iPhone client.**

## Evidence log

| Check | Status | Candidate and environment | Evidence |
| --- | --- | --- | --- |
| MD1.1, MD1.3, MD1.5 | Passed in gateway tests | Node.js 24.23.0, isolated SQLite and loopback services, December 5, 2026 | `npm test` passed 95 tests. The server gateway fixture covered independent device sessions, shared settings, revision conflicts, cursor recovery, streamed revocation, and the provider identity and event guards. |
| MD1.2–MD1.5 | Passed in Compose rehearsal | `assistant-server:local` at `sha256:9f9a90da7af12d850135867b21cbd5e6ff78e1cdfdf8c14ba3a4abd4339abdb2`, Docker 29.9.1 and Compose 5.6.0, December 5, 2026 | Started a clean volume, exercised separate sessions over HTTPS, and recreated the container. The profile, sessions and pending task survived. An authenticated fixture returned one tool. The token stayed out of snapshots, startup logs and SQLite metadata, and removal cleared its vault file. A separate launch of the bare image confirmed secret mounts and vault files were absent. |
| MD1.3 | Passed in browser rehearsal | Same Compose candidate, isolated Chromium contexts at desktop and phone widths, December 5, 2026 | Both sessions signed in through the rendered page and displayed the same profile and pending question. Both layouts fit their viewport. |
| MD1.6 | Passed on both physical devices | Same Compose candidate, desktop and Android phone browsers over private Wi-Fi HTTPS, December 5, 2026 | The server recorded separate Desktop and Phone sessions and the desktop settings change. The owner confirmed that the phone displayed the updated Persona and the same waiting color question. |
| MD1.7 | Local candidate verified | Same Compose image, December 5, 2026 | `npm run check` passed. The server gateway and state and vault adapters were reviewed against the app/plugin boundaries. [Compose configuration and runbook](multi-device-server.md) |
| MD3.1–MD3.4 | Emulator flows passed | Android 15 x86-64, signed Android 35 candidate, December 5, 2026 | The default-assistant overlay opened over Settings. A notification opened the exact question while the app was inactive. A native recording completed the fixture task. Revocation and role removal stopped the corresponding access. |
| MD3.1–MD3.3 | Physical install, role selection, invocation, and native voice reply passed | Samsung Galaxy S21 Ultra, Wi-Fi APK `9386efb4…359a8`, December 5, 2026 | The owner paired the phone and chose Assistant as the default. A real launcher reply completed its Codex turn. For a second task the phone displayed a notification, the Side button opened the native system panel, and the spoken “Neptune” reply completed the original Codex turn. The desktop spoke the result. Phone-side spoken playback, direct conversation, and tablet acceptance remain open. [Candidate and acceptance record](android-assistant.md) |
| MD3.3 | Phone conversation and playback fixture passed, revised handset audio pending | Android 15 emulator, signed Wi-Fi APK `38b76818…a89a`, December 5, 2026 | The native system panel started a conversation, used context on a follow-up, and played routed Codex speech. The original S21 Ultra update returned text silently. The revised build played and replayed a response through Android media output in the emulator. Confirm the same playback and Codex handoff on the S21 Ultra before the Galaxy Tab S7+ installation. [Phone voice acceptance](android-assistant.md#phone-conversation-and-playback-acceptance) |

## Pre-tablet gates

- [ ] Verify Keycloak sign-in and individual device enrollment and revocation for the owner at the chosen deployment issuer.
- [x] Select the conversation-first direction in the [Assistant experience concept](mockups/assistant-experience.html).
- [ ] Verify the approved screens in assembled web and Android builds.
- [x] Verify the redesigned S21 Ultra flows with the local Keycloak pilot.
- [x] Verify Ubuntu's persistent status applet across a graphical login.
- [ ] Run Galaxy Tab S7+ default-assistant and cross-device voice acceptance. **On hold.**

See the [design and acceptance instructions](shared-identity-and-experience.md#acceptance-before-tablet-rollout).

### Local evidence for the pre-tablet gates

- [x] The isolated Compose test accepted the configured Keycloak owner, rejected a second
  realm user, reused the browser's Keycloak session, and enrolled and independently revoked
  a device. The external-realm composition ran no local Keycloak service in its specification.
- [x] The redesigned web interface passed the 320 px light and dark browser check.
  Inbox and Settings deep links switched within the authenticated app.
- [x] Android emulator testing exercised the signed 0.3.0 candidate with a stored enrollment,
  its mic-off home, an assigned question, the task list and Settings. It also opened
  the microphone on Talk, returned to mic off on Cancel, and closed the system
  voice panel with Done.
- [x] The Ubuntu status notifier exported the supplied logo in a microphone-free probe.
  The graphical-login unit passed static verification.
- [x] The S21 Ultra confirmed native conversation, phone playback and replay, and a
  scripted task's voice handoff after Keycloak enrollment. The owner confirmed
  the compact Side-button panel on the signed 0.3.1 update.
- [x] The signed 0.3.2 Android emulator build copied the framed device code into
  another app and opened the conversation home automatically after Keycloak
  approval and return.
- [x] Enable Ubuntu's persistent user unit and verify one branded tray item before logout.
- [x] On December 6, 2026, a fresh Ubuntu graphical login started the persistent
  unit. Its first launch exited with the applet unavailable, and systemd's
  automatic retry registered one branded tray item. The owner confirmed it
  appeared on its own and opened Settings with the existing browser sign-in.
- [x] The existing desktop dashboard received the refreshed web UI with its
  settings, tasks, device sessions and voice capabilities preserved.
- [x] The desktop dashboard and local Keycloak pilot stayed signed in together
  in one browser on different ports of the same host.
- [x] The Ubuntu applet and Samsung Galaxy S21 Ultra enrolled as separate devices
  on the same local Keycloak pilot. The owner confirmed that both showed the
  updated Persona and the same inbox task. The owner answered the scripted
  provider's question through Ubuntu voice and saw the result on the phone.
  The temporary Persona was restored after the check.
