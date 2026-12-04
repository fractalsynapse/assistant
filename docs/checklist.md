# Assistant MVP acceptance checklist

The [plan](plan.md) defines the MVP and its phase dependencies. The
[architecture](architecture.md) defines the design and release standards.
Every numbered item below is required. Start with empty boxes and check
them only as the evidence is recorded. Within each phase, write the
applicable acceptance cases before implementing the behavior.

## How to check an item

1. Select the next item with satisfied prerequisites. Record what to run or
   observe and the expected result before the implementation under test.
   Reuse an existing test when it covers the same boundary and failure modes.
2. Run the relevant checks in isolated state. Use an actual gateway or
   installed package for assembly, and the target artifacts and authorized
   services for live delivery. Use unit tests and fixtures for controlled
   failure cases. Report which environment established each result.
3. Record the check ID, status, date, source revision or artifact identity,
   test environment and versions, exact command or manual steps, expected and
   observed outcome, and location of logs or test results. Link durable,
   redacted evidence in `docs/` or in the project's work record. Use
   one record for multiple checks only where it directly verifies each result.
4. Mark an item checked only when every condition in that item has passed.
   Leave failed, skipped, blocked, or unverified items unchecked and record
   the reason and remaining evidence. An inapplicable case within an item
   needs a rationale. A required MVP outcome remains open until it passes
   or the maintainer explicitly changes the written scope.
5. Recheck affected items after code, configuration, upstream protocol, host
   permission, build, or release-candidate changes. Preserve prior evidence
   and identify what replaced it. Use the user question tool for a material
   blocker. Continue independent work while awaiting the answer.

| Check | Status | Revision or artifact | Environment and date | Action and observed result | Evidence or blocker |
| --- | --- | --- | --- | --- | --- |
| P0.1 | Passed | `c9ce16a` plus existing local work | Linux x86-64, December 3, 2026 | Prototype suite passed five tests. User's physical-button observation is recorded separately. | [Foundation baseline](foundation-evidence.md#baseline-and-intended-checks) |
| P0.2 | Passed | Phase 0 acceptance design | December 3, 2026 | Identified observable behavior and the environment needed for each surface and failure case. | [Acceptance before implementation](foundation-evidence.md#acceptance-before-implementation) |
| P0.3 | Partial | Upstream Codex `0.171.0-alpha.13` and local SEA experiment | Clean Debian 13 container and Ubuntu Linux host, December 3, 2026 | Single-file handshake passed in container. Standalone binary enforced read-only sandbox on host. Fresh managed sign-in and prescribed sandbox work in the packaged target remain open. | [Embedded App Server](foundation-evidence.md#embedded-app-server) |
| P0.3, P2.1 | Partial | Linux native-tools candidate `sha256:827eb1f94acdc9ef9e739600024e60d6fae93107c8fb37e2545cd32f2fd17882` | Debian 13 offline launch and Ubuntu managed run with generated audio, December 3, 2026 | The executable returned a local marker through native Codex shell execution. The real sandbox separately denied a write. The candidate used the existing isolated sign-in. | [Packaged workspace acceptance](desktop.md#packaged-workspace-acceptance) |
| P0.3, P2.1 | Partial | Staged Linux candidate `sha256:8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e` | Ubuntu 26.04.1 LTS, managed Codex with generated speech, December 3, 2026 | A managed native task returned the exact workspace marker. Its successful read and denied write-only open were observed in the same trace. The sole bundled App Server also blocked file creation over private stdio. Fresh managed sign-in remains open. | [Staged candidate sandbox check](desktop.md#staged-candidate-sandbox-check) |
| P0.4 | Partial | Codex `0.171.0-alpha.13`, Werift `0.29.3` | Signed-in Ubuntu Linux host, December 3, 2026 | The packaged app delivered non-silent decoded audio to PipeWire with capture closed. Physical capture and live interruption remain open. | [Desktop candidate results](desktop.md#candidate-results) |
| P0.4, P2.2 | Partial | Linux audio candidate `sha256:e4ad0be8986e4efe49c6e8baf045021373f368e83fd409008bf7be0dbbb6dbc7` | Real managed Codex and WebRTC, generated speech, and a simulated audio device, December 3, 2026 | Retained ordered PCM across a paused output pipe. Speech interrupted an active managed announcement in 181 ms after the generated speech began. Capture continued, the next task completed, and capture was off after release. | [Playback acceptance](desktop.md#playback-and-interruption-acceptance) |
| P0.4, P2.2 | Partial | Staged Linux candidate `sha256:0a56fce9296b475d7fe3468b109c3693efe66ea30c0efebfc4514d3b3685d981` | Private PipeWire 1.6.2 and WirePlumber 0.5.13, managed Codex and WebRTC v3 with generated audio, December 3, 2026 | Real PCM playback with capture closed, interruption during capture, release closing the capture stream, and task playback after release. The shortcut and devices were virtual. | [Private PipeWire capture and playback](desktop.md#private-pipewire-capture-and-playback) |
| P2.2, P2.5 | Partial | Staged Linux candidate `sha256:8fe96226def2c438aea534096d2167f82b0b54fdcfcc806ca5f7906ecb706f14` | Private PipeWire, managed Codex, and simulated shortcut events, December 3, 2026 | Pause and session loss closed actual capture without dispatch. Saving the existing F12 binding recovered it. An unavailable PipeWire source also left capture closed. | [Shortcut loss and capture safety](desktop.md#shortcut-loss-and-capture-safety) |
| P2.2 | Partial | Staged Linux candidate `sha256:8fa5110ac749af302ecfc0dbca1c46c61e167d7b63df9e26043c4035ab71c28a` | Private PipeWire, managed Codex, simulated shortcut events, and generated speech, December 3, 2026 | A silent tap closed capture and started no work. The immediate second hold reopened capture, accepted the generated command once, and closed capture on release. | [Silent tap followed by a hold](desktop.md#silent-tap-followed-by-a-hold) |
| P0.3, P0.4, P2.1, P2.2 | Physical desktop exercised | Staged Linux candidate `sha256:8fa5110ac749af302ecfc0dbca1c46c61e167d7b63df9e26043c4035ab71c28a` | Ubuntu, physical F12, PD200X microphone, and SXFI headphones, December 3, 2026 | Fresh browser sign-in succeeded. The operator closed settings, started a task by voice, heard the reply clearly, and confirmed capture closed on release. A later spoken task read the exact workspace marker. The bundled App Server also denied a private sandbox probe's write. | [Fresh sign-in and physical F12](desktop.md#fresh-sign-in-and-physical-f12-on-the-staged-executable) |
| P0.4, P2.2 | Physical desktop exercised | Staged Linux candidate `sha256:eac512cd3f225333d7094e2a6dd6a05a9a255c10988b77b4b532252c039bd66a` | Ubuntu, physical F12, PD200X microphone, and SXFI headphones, December 3, 2026 | An unprefixed spoken question started one local task. The operator heard “Albany” clearly and the application reported capture off before playback. This run reused the sign-in from the preceding physical test. | [Direct spoken requests](desktop.md#direct-spoken-requests) |
| P2.6 | Packaged and gateway checks passed | Staged Linux candidate `sha256:1a6572d40d52bbec146a5a9a1cb1002a9aec2cda6d006be9ea8b62292a24379d` | Managed Codex, generated speech, and a private PipeWire graph, December 3, 2026 | A follow-up recalled the earlier request after restarting the desktop. The gateway tests verified a concurrent background task, exact reply, account isolation for resumed conversations, and starting fresh. | [Continuing voice conversation](desktop.md#continuing-voice-conversation) |
| P0.5 | Live testing deferred | ArcNexus and Platfolio reference revisions | Source review, December 3, 2026 | The maintainer asked to use simulations while Platfolio's API, MCP, UI, and identity work is in progress. ArcNexus operator authentication will use Platfolio platform identity. | [Simulation boundary](desktop.md#simulated-service-acceptance) |
| P0.5, P3.1, P5.1 | Local reference gateway exercised | Assistant `7d5a2b7`, ArcNexus `ca3070f` | Node.js 22.23.5, PostgreSQL 18.7, and scoped fixture identities, December 3, 2026 | The desktop adapter consumed the exact receipt feed, resumed the execution timeline, used MCP during a REST outage, and delivered one exact reply. The gateway denied a different project and operator and rejected stale and duplicate answers. | [ArcNexus reference gateway acceptance](desktop.md#arcnexus-reference-gateway-acceptance) |
| P1.3 | Passed | Workspace transport and turn runner candidate | Ubuntu Linux, Node.js `24.23.0`, December 3, 2026 | Real child initialization and disposal. Scripted protocol covered correlation, early/interleaved events, interrupt, and disconnect. | [Shared App Server transport](foundation-evidence.md#shared-app-server-transport) |
| P1.1–P1.2, P1.4 | Passed | Private package candidate | Linux and clean npm consumer, December 3, 2026 | Verified source boundaries, a durable versioned run, scoped capability checks, exact replies, recovery, and a complete batch through installed public exports. | [Runner and worker results](foundation-evidence.md#runner-and-worker-results) |
| P2.1–P2.5 | Partial | Local Linux desktop candidate `sha256:fe3c034a79b1d958cbf21e643e4801e0d2d41fb806ebf75014ed4cfe9900d591` | Clean Debian container and Ubuntu desktop, December 3, 2026 | Booted with embedded App Server, played a signed-in announcement with capture off, verified exact parallel Codex task handling, and tested settings and mouse-gate logic. Fresh browser sign-in, physical capture, and the combined journey remain open. | [Desktop candidate results](desktop.md#candidate-results) |
| P2.1–P2.3 | Partial | Linux F12 candidate `sha256:19847f4b5ffc01ad76c74a724848fb37683a963d99c538e3b6d1e3489bb42111` | Ubuntu GNOME 50.1 and offline Debian 13, December 3, 2026 | The first F12 hold dispatched a task. With the mic off, the operator heard its completion and a later background question. A spoken reply resumed the waiting task and Codex recorded the selected color. The operator reported intermittent garbling. | [Shortcut evidence](desktop.md#managed-sign-in-on-the-linux-executable) |
| P2.3, P3.4 | Packaged speech transport passed | Linux candidate `sha256:45708bb060e053178dc59384ae6fbce2f00cb7a017459f6b78894fa5ca9c0db6` | Managed Codex, loopback watches, and simulated audio, December 3, 2026 | Two terminal notices submitted in order after the same reconciliation, with no intervening press or poll. The controller kept a local completion available after failed speech submission. | [Concurrent announcement acceptance](desktop.md#concurrent-announcement-acceptance) |
| P2.2 | Partial | Transcript recovery controller increment | Managed pinned App Server with a transport fixture and generated audio, December 3, 2026 | Withheld the final user transcript after delivering real fragments. Retired the old session, sent a repeat prompt with capture closed, and completed exactly one task after the next hold. | [Incomplete transcript recovery](desktop.md#incomplete-transcript-recovery) |
| P2.2, P2.4 | Packaged simulation | Staged Linux candidate `sha256:cc0d12083b5648f2478db5709f0cf0c3671125e14feecca2de2f47eb0c0e53a8` | Managed Codex, private PipeWire, generated speech, and simulated F12, December 3, 2026 | The question played with capture closed. The independent task completed while the first waited, and the next reply answered the original request. Only the two intended tasks ran. | [Late final between holds](desktop.md#late-final-between-holds) |
| P0.4, P2.2 | Physical interruption verified, follow-up command open | Staged Linux candidate `sha256:cc0d12083b5648f2478db5709f0cf0c3671125e14feecca2de2f47eb0c0e53a8` | Managed App Server v3 and physical F12, December 3, 2026 | The operator heard the report stop mid-sentence. Capture remained active through the interruption and closed on release. The next spoken command produced no task or recovery prompt. Generated speech passed a replay of the same scenario. | [Physical interruption](desktop.md#physical-interruption-with-a-missing-command) |
| P2.2 | Transcript recovery verified with a transport fixture | Development gateway and pinned App Server, matching staged Linux candidate `sha256:c3fd180a880c6e5f9e100890bfe1e2155148cee30d5e18f936f361cd2fa280db` | Managed Codex, private PipeWire, generated speech, and simulated F12, December 3, 2026 | Withheld all user transcript notifications from one voice session. The controller retired the session, spoke a repeat prompt with capture off, and completed one task on the retry. | [Physical interruption and transcript recovery](desktop.md#physical-interruption-with-a-missing-command) |
| P2.2 | Physical dispatch verified, playback failed | Staged Linux candidate `sha256:c3fd180a880c6e5f9e100890bfe1e2155148cee30d5e18f936f361cd2fa280db` | Managed Codex, physical audio and F12, December 3, 2026 | Playback stopped during the second hold while capture continued. Codex recorded `done`, but the operator heard the old report restart and missed the new result. The same executable separately restored F9 after a settings change and restart using a shortcut portal fixture. | [Physical command after interruption](desktop.md#physical-command-after-interruption) |
| P2.2 | Physical playback and dispatch passed | Staged Linux candidate `sha256:e7680682897e54cb24e0c2c2abc767bf7560c36a5d676ae452c4db1d17d150ed` | Loopback WebRTC, managed Codex with generated speech, and a separate physical F12 trial, December 3, 2026 | The operator heard the report stop and stay stopped, then heard `done`. Capture stayed active through the interruption and closed on release. A fresh voice session announced the new outcome. | [Retire interrupted playback](desktop.md#retire-interrupted-playback) |
| P2.1, P2.2, P2.5 | Local desktop acceptance passed | Staged Linux candidate `sha256:d16d26705566ec5ec1d9c9bf132f1df1128bc9abc50521210c40d140df865c67` | Offline Debian 13, system Chrome, private PipeWire, local Secret Service, loopback MCP, and the physical GNOME desktop, December 3, 2026 | The clean launch and synthetic sign-out used the embedded companion. Browser settings and a token-scoped watch survived restart. Pause stopped capture and reads, resume reconciled the watch, and the portal consumed physical F12 while the focused window received the F11 control. | [Settings and focused shortcut acceptance](desktop.md#settings-and-focused-shortcut-acceptance) |
| P2.2 | Partial | Linux candidate `sha256:a203a5809139f85901be3ed734076b9c21ff068f318ea46400d4460e65f12bd8` and matching development gateway | Loopback WebRTC and managed Codex with simulated audio, December 3, 2026 | Received all 90 audio frames queued before WebRTC connected. With a four-second injected signaling delay, capture closed before connection and the generated command completed one task. | [Capture during connection startup](desktop.md#capture-during-connection-startup) |
| P2.4 | Passed | Linux F12 candidate `sha256:ea0c7dfd0f0174431edbb9dcb00f297e47f94fea89181821247775c68e23bcb2` | Generated PCM and simulated shortcut; real managed Codex and desktop gateway, December 3, 2026 | The independent task completed while the first awaited input. A spoken status check left both tasks intact. A reply resumed the waiting task and both exact outcomes survived restart. | [Parallel voice acceptance](desktop.md#parallel-voice-acceptance) |
| P2.5, P5.4 | Partial | Linux MCP candidate `sha256:5f46b3d5330a1910102de7864f6547234460e68a6000a02747c540ef06864ad4` | Managed Codex, actual isolated Secret Service, generated speech, and loopback MCP, December 3, 2026 | Two entries survived restart. Pause closed capture, an authorized lookup returned a spoken result with capture off, removal cleared both tokens, and the saved shortcut recovered. | [Generic MCP acceptance](desktop.md#generic-mcp-acceptance) |
| P2.5 | Partial | Staged Linux candidate `sha256:8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e` | Managed Codex, simulated audio, isolated Secret Service, and loopback MCP, December 3, 2026 | Verified missing and invalid tokens and a denied call after discovery. Unrelated work completed, restored access returned the exact guide, and service metadata survived restart without exposing tokens. | [Staged candidate MCP authorization checks](desktop.md#staged-candidate-mcp-authorization-checks) |
| P2.5 | Simulated on the packaged binary | Staged Linux candidate `sha256:5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622` | Managed Codex, generated audio, isolated Secret Service, and two loopback MCP endpoints, December 3, 2026 | Removal closed an active tool connection before its response. The task recorded the guide unavailable, and the sibling endpoint still returned an authenticated result. A gateway test also rejected further calls through the old connection ID after re-adding the endpoint. | [Remove a service during an active lookup](desktop.md#remove-a-service-during-an-active-lookup) |
| P2.5, P5.4 | Packaged stateful MCP simulation | Linux candidate `sha256:ec43ef888651b103b6fd43677e74da1de46f3131f7a741a0e9b2b14e181214a9` | Managed Codex, generated audio, isolated Secret Service, and two loopback MCP endpoints, December 3, 2026 | Discovery and a permitted read ended their scoped sessions. Removing the service during a later cleanup closed the request and withheld its result. A stateless sibling completed its own lookup. | [Release stateful MCP sessions](desktop.md#release-stateful-mcp-sessions) |
| P2.5, P2.6 | Packaged simulation | Staged Linux candidate `sha256:9eab23d1f1bfaae312c280365480830ff032a95de9d0f3ac2ff6bf810f8e34c4` | Managed Codex, private PipeWire, generated speech, isolated Secret Service, and loopback MCP, December 3, 2026 | One conversation kept its context when a service was added, removed, and re-added. It made no new lookup while disconnected and used the replacement token for a new result. | [Refresh services during a conversation](desktop.md#refresh-services-during-a-conversation) |
| P2.5 sign-out | Passed with synthetic credentials | Linux sign-out candidate `sha256:74e065bfb94a4f547d5761d83f4c52bf2e89744ada2a1c552d87a9e5829391d5` | Packaged entry point and pinned App Server revocation fixture in separate network-isolated runs, December 3, 2026 | The authorized settings request removed the local credential and remained signed out on restart. The delayed fixture confirmed cleanup after 7.2 seconds. | [Sign-out acceptance](desktop.md#sign-out-acceptance) |
| P0.3, P2.1, P2.5 | Partial | Linux candidate `sha256:7781e72d3ad283757e5afc6506ea9b09fd98d3510fd7c8edddf2a98b8dba6a27` | Offline Debian 13, Ubuntu with an existing managed profile, and settings gateway regressions, December 3, 2026 | The packaged app started, cleared, and retried pending browser sign-in. It reported Signed in with the existing profile. The regressions verified that startup waits for the current read and an older result cannot replace it. Fresh browser consent remains open. | [Account refresh at sign-in completion](desktop.md#account-refresh-at-sign-in-completion) |
| P3.4, P5.3 | Simulated | Linux watch disconnect candidate `sha256:28ffec930cc1d236396160b870446afbf89642190a7702f14dc5aab019c62446` | Loopback endpoints and isolated Secret Service, December 3, 2026 | Disconnect canceled an in-flight credential lookup before reply submission. Failed cleanup stayed inactive after restart and succeeded on retry while a second connection kept running. | [Disconnect acceptance](desktop.md#disconnect-and-credential-cleanup-acceptance) |
| P3.3–P3.4, P5.1–P5.4 | Local reference gateway rehearsal | Linux candidate `sha256:5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622`, ArcNexus `ca3070f`, locally guarded Platfolio `60d4564` | Managed ChatGPT, simulated audio, scoped fixture credentials and PostgreSQL 18.7, December 3, 2026 | One local task finished while both workflows waited. ArcNexus claimed its exact reply, and the Platfolio worker admitted its recorded reply after the desktop recovered a dropped response without a second write. Both watches recovered after restart. | [Paired local reference gateways](desktop.md#paired-local-reference-gateways) |
| P3.3–P3.4, P5.1–P5.4 | Packaged local reference gateway rehearsal | Linux candidate `sha256:fa9775ac72747bbc4eabe364ec2b8d1c6fc09b9cfdc1589253194444d43f4890`, ArcNexus `ca3070f`, guarded Platfolio `60d4564` | Managed Codex, local PostgreSQL 18.7, simulated audio and scoped fixture identities, December 3, 2026 | Both watches paused and resumed. The exact previously voiced question accepted its reply after restart. One guarded Platfolio write survived a dropped response. Voice handed off the exact native review and completed one separate allowlisted MCP read. | [Saved question in the combined rehearsal](desktop.md#saved-question-in-the-combined-rehearsal) |
| P3.3, P5.3 | Local race regression | Linux candidate `sha256:ae4c1a7364d085374d9cd05ae17e52532ddafbda32ea55c36737869741796210` | Node.js 24.23.0 and SQLite, December 3, 2026 | Delayed reply success preserved the exact reply and terminal label without reopening the timeline or polling the completed watch. | [Delayed reply after completion](desktop.md#keep-a-completed-watch-closed-after-a-delayed-reply) |
| P3.4, P5.4 | Simulated on the packaged binary | Linux candidate `sha256:5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622` | Managed Codex, loopback MCP, and simulated audio, December 3, 2026 | Announced two waiting reviews with capture off. After restart, the voice handoff opened the last announced receipt without repeating either notice. The gateway regression also verified that closing the selected review does not open the older one. | [Independent review announcements](desktop.md#independent-review-announcements) |
| P3.4, P5.4 | Packaged local reference gateway | Linux candidate `sha256:2e4eb2e6e6bebaece764ecae7d800ea604531427ce64799fd615ffea8d1339a5`, ArcNexus `ca3070f` | Actual local ArcNexus Web, MCP, and PostgreSQL 18.7, managed Codex and simulated audio, December 3, 2026 | With feed hints withheld, voice handoff found a replacement, access refusal, and cancellation on the exact receipt and announced each with capture off. A fresh hold after restart opened the replacement. Terminal restart made no further receipt read. | [Reconcile during review handoff](desktop.md#reconcile-during-review-handoff) |
| P2.2, P3.4, P5.4 | Development gateway recovery | Assistant `4be70d4`, pinned App Server 0.171.0-alpha.13, ArcNexus `ca3070f` | Managed ChatGPT, local PostgreSQL 18.7, simulated F12 and audio, December 3, 2026 | A second hold produced no user transcript after the local peer sent 145 frames. A controlled drop verified a mic-off repeat prompt and one exact review read and browser handoff on retry in the same process. | [Review retry after missing speech](desktop.md#review-retry-after-missing-speech) |
| P3.4, P5.4 | Packaged simulation and local reference Web | Linux candidate `sha256:c5535217bf204e690a8da2b3266419286621f96a92017512020baaf613fc48e1`, ArcNexus `ca3070f` | Managed Codex, simulated audio and loopback MCP, plus native Chrome with fixture API, December 3, 2026 | Announced both revisions under one gate, rejected a stale voice handoff, and suppressed an acknowledged revision after restart. The real ArcNexus browser pinned the chosen receipt and posted the replacement decision only to its exact fixture gate. | [Replacement review and native browser rehearsal](desktop.md#replacement-review-and-native-browser-rehearsal) |
| P3, P5 | Simulated | Combined WatchService, settings, and voice gateway test | Local protocol fixtures, December 3, 2026 | Both adapters progressed independently. The ordinary replies reached their exact targets, a lost Platfolio response produced one write, both watches recovered, and the structured review opened the exact native URL. | [Simulated service acceptance](desktop.md#simulated-service-acceptance) |
| P3, P5.1–P5.4 | Simulated on the packaged binary | Linux candidate `sha256:871ffa56264843771b90732b51bf7c971340e3c5050a7c2c5eae47cc4e8a7831` | Managed Codex and WebRTC, generated speech, isolated Secret Service, and loopback partner fixtures, December 3, 2026 | Verified independent local work, replay and fallback, two exact replies with lost-response recovery, a native review URL, an authenticated lookup, and both watches after restart. | [Packaged combined simulation](desktop.md#packaged-combined-simulation) |
| P3, P5.1–P5.4 | Simulated on the packaged binary | Linux startup capture candidate `sha256:a203a5809139f85901be3ed734076b9c21ff068f318ea46400d4460e65f12bd8` | Managed Codex and WebRTC, generated speech, isolated Secret Service, and loopback partner fixtures, December 3, 2026 | Recovered both exact watches after restart. Recorded one reply per fixture, one authenticated read, and the exact review URL with no physical audio. | [Packaged combined simulation](desktop.md#packaged-combined-simulation) |
| P3, P5.1–P5.4 | Refreshed packaged simulation | Staged Linux candidate `sha256:d16d26705566ec5ec1d9c9bf132f1df1128bc9abc50521210c40d140df865c67` | Managed Codex and WebRTC, generated speech, isolated Secret Service, and loopback fixtures, December 3, 2026 | The successful run recovered both watches, recorded one exact reply per fixture despite a dropped response, opened the exact native review URL, and made one authorized MCP read. An initial short spoken reply timed out before any write. | [Rehearsal after local desktop acceptance](desktop.md#rehearsal-after-local-desktop-acceptance) |
| P5.1 | Same-gate edit verified in simulation | Staged Linux candidate `sha256:becb029ee466be94afa2c9220d02a1240da263c201df812d5540ab9ca05a99c4` | Managed ChatGPT, simulated F12 and speech, isolated Secret Service, and loopback ArcNexus, December 3, 2026 | An edited prompt kept its gate ID. The held answer sent no write, the revised question was announced, and a new hold delivered one answer to that gate. The combined rerun recovered two watches after one accepted write per fixture. | [Edited question during a voice hold](desktop.md#edited-question-during-a-voice-hold) |
| P3.1, P3.3 | Local reference gateway and packaged recovery | Linux candidate `sha256:2935c4a9dfc1e2a2d54c5a1fb4cbf8cf76528934a0aca66dbc8a4a6adb173697`, ArcNexus `ca3070f` | Actual ArcNexus Web, API and MCP with PostgreSQL 18.7, December 3, 2026 | The Web proxy reported an upstream outage inside the stream. The desktop recovered the missing event through MCP, reopened the feed from its saved cursor, and kept capture and voice idle. | [Recover through the ArcNexus web proxy](desktop.md#recover-through-the-arcnexus-web-proxy) |
| P3.1, P3.3, P3.4 | Packaged local reference gateway | Linux candidate `sha256:63cda510307e8eb61f8526de93af6908199eb138dc4cd8d908b24b94ca543cd7`, ArcNexus `ca3070f` | Actual local ArcNexus Web, API, and MCP, PostgreSQL 18.7, managed Codex and simulated audio, December 3, 2026 | The exact receipt returned a tool error over HTTP 200. Assistant closed its feed, announced the loss with capture off, suppressed the same notice after restart, and recovered the receipt when access returned. | [ArcNexus exact receipt refusal rehearsal](desktop.md#arcnexus-exact-receipt-refusal-rehearsal) |
| P2.5, P3.1, P3.4 | Packaged local reference gateway | Linux candidate `sha256:ec6955a1d8ef961210a2be98b97b1eb4225c7de106689045cca7ecf97d444643`, ArcNexus `ca3070f` | Managed Codex, simulated audio, loopback Web, MCP and API with PostgreSQL 18.7, December 3, 2026 | The three-field connection opened the scoped feed and produced a mic-off review announcement after a receipt update. It opened the expected native URL and stopped the feed on removal. | [Shared ArcNexus web gateway rehearsal](desktop.md#shared-arcnexus-web-gateway-rehearsal) |
| P2.5, P3.1, P5.1 | Simulated on the packaged binary | Browser and voice checks on Linux candidate `sha256:045fa0b8ec5553bdc2797ffc334dd34a4ac2280b8e6c4eb3b81ec483c357510b` | System Chrome, managed Codex with generated speech, isolated Secret Service, and loopback operator MCP, December 3, 2026 | Added and removed the scoped service from the three-field form. Verified exact-receipt admission, restart, and a distinct identity after re-addition. Spoke one guarded reply to the exact receipt and gate, with no replay on restart. | [Configured operator services](desktop.md#configured-operator-services) |
| P3.1, P5.1 | Simulated on the packaged binary | Linux candidate `sha256:8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e` | Managed Codex, generated speech, isolated Secret Service, and loopback operator MCP, December 3, 2026 | Created a watch by voice without a receipt ID. After the current workflow changed, one exact reply reached the original gate. Restart kept the original watch and did not resubmit the reply. | [Start an ArcNexus watch by voice](desktop.md#start-an-arcnexus-watch-by-voice) |
| P3.2, P3.4, P5.2 | Packaged local reference gateway | Linux candidate `sha256:ece7d3278e3cd41f4ad78a627156b27e577fa0fabaa5752f4c4a2c5ec4707206`, locally guarded Platfolio `60d4564` | Actual local Platfolio hub and spoke with PostgreSQL 18.7, managed Codex and simulated audio, December 3, 2026 | Expiry and a valid outsider’s empty list each produced a mic-off access notice. A fresh author handoff restored access through a new watch and accepted one guarded reply. | [Platfolio reporter expiry and scoped access rehearsal](desktop.md#platfolio-reporter-expiry-and-scoped-access-rehearsal) |
| P3.2–P3.4 | Simulated on the packaged binary | Linux candidate `sha256:0a56fce9296b475d7fe3468b109c3693efe66ea30c0efebfc4514d3b3685d981` | Managed Codex with simulated audio and loopback Platfolio, December 3, 2026 | Restored both watches after upgrade. An authorization denial and a sibling completion both reached voice. Restart suppressed the acknowledged alert. Restored access followed by a separate denial produced a new alert. | [When a watched service denies access](desktop.md#when-a-watched-service-denies-access) |
| P3.3 | Simulated on the packaged binary | Linux candidate `sha256:871ffa56264843771b90732b51bf7c971340e3c5050a7c2c5eae47cc4e8a7831` | Managed account, loopback services and simulated output, December 3, 2026 | Verified the five-minute default, a quiet scheduled read after 60.1 seconds with the one-minute override, voice idle after the terminal alert, and no terminal reads while a second watch continued or after restart. | [Packaged polling](desktop.md#packaged-polling-and-terminal-watches) |
| P3.1–P3.4 | Partial | Local Linux watch candidate `sha256:ff3abec6dfcb957b697b5144b5b88c011b9d8e83affe9d9624373bd1135026d3` | Linux desktop and protocol fixtures, December 3, 2026 | Verified that both watch adapters can read an exact resource, survive restart, suppress duplicate and routine announcements, and leave capture closed. Live accounts, ArcNexus feed replay, credential renewal, and native review handoff remain open. | [Remote watch candidate](desktop.md#remote-watch-candidate) |
| P4.1–P4.2 | Partial | Published worker 0.1.1 digest | Docker Compose v5.6.0 and one authorized managed account, December 3, 2026 | The digest rejected invalid and unsigned-in runs. Two scripted profiles passed readiness, volume and reply isolation, clean shutdown, and exact recovery with one commit per scope. Managed work passed with one account. A second independent test account is unavailable. | [Worker release evidence](foundation-evidence.md#worker-011-release) |
| P4.2 | Managed request recovery verified with one identity | Worker 0.1.1 `sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56` | Docker Compose 5.6.0 and one managed ChatGPT account, December 3, 2026 | Stopped with an open request, restored the same run and request, rejected stale and disallowed replies, and committed one exact answer. Another restart preserved the exact receipt. Independent managed identity verification remains open. | [Managed request recovery](foundation-evidence.md#managed-request-recovery-on-the-published-image) |
| P4.1–P4.2 | Concurrent mixed-identity rehearsal | Worker 0.1.1 `sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56` | Docker Compose 5.6.0, one managed ChatGPT account, and a separate offline scripted identity, December 3, 2026 | Both profiles became healthy on separate volumes. SIGTERM left the active managed turn queued with no receipt and preserved the other profile’s hold. Both restarted on their original volumes and committed one distinct scoped result. | [Interrupt a managed turn alongside a second profile](foundation-evidence.md#interrupt-a-managed-turn-alongside-a-second-profile) |
| P4.1 | Managed lookup configuration verified | Published worker 0.1.1 digest | Docker Compose 5.6.0 and one managed ChatGPT account, December 3, 2026 | Default GPT-6.2-Sol declared lookup without sending a call. The pinned direct-tool profile made an admitted read and rejected an existing out-of-batch record. The normal embedded worker then committed the expected result using that profile. | [Managed lookup](foundation-evidence.md#managed-lookup-on-the-published-worker) |
| P4.1–P4.2 | Bundled catalog candidate | Local worker `sha256:bf12f9721a920a333866676a7c90855266949d970f4a50b41a072f7cfb1c6781` | Docker Compose 5.6.0, offline fixtures and one managed ChatGPT account, December 3, 2026 | The image verified default and explicit launch configurations. Managed lookup used the bundled catalog with the embedded executable and no argument override. The trace verified accepted and denied keys. Both scripted profiles passed restart recovery. | [Bundled lookup catalog candidate](foundation-evidence.md#bundled-lookup-catalog-candidate) |
| P4.1–P4.3, P6.4 | Released digest verified | Worker 0.1.2 `sha256:b56e12092b0fe2a866fef3dcba592978fd178d19cb5faaf2320e1dfcf6eac258` | GitHub Actions, local Docker Compose 5.6.0 and one managed ChatGPT account, December 3, 2026 | The published digest passed offline admission, isolated profile recovery, and a live default lookup. SIGTERM left the live run queued with no receipt. Restart preserved its run ID and committed once. A second managed identity remains open. | [Worker 0.1.2 release](foundation-evidence.md#worker-012-release) |
| P4.3 | Passed | Local image `sha256:c14be3375c9922ac10c574ac47c340abc90d1c3f9bfe4cd8261d8622424d2b71` | Docker Compose v5.6.0, December 3, 2026 | Ran two profiles through the actual Compose gateway with a scripted App Server; verified named volume persistence, a matching answer and image identity after restart. | [Runner and worker results](foundation-evidence.md#runner-and-worker-results) |
| P4.4 | Passed | `@fractalsynapse/agent@0.1.0` candidate, Platfolio `60d4564`, ArcNexus `ca3070f` | Isolated downstream environments with pinned Cordis, December 3, 2026 | Installed with strict peers. Exercised the Platfolio runner/kernel and ArcNexus harness at their actual entry points with scoped fixtures. | [Downstream results](foundation-evidence.md#downstream-results) |
| P3.1, P5.1, P5.3 | Partial | Linux candidate `sha256:cb8f208ba8b66077565dbd272bba3bb121d78d0e09cfe7775c52e777febb8099` | Protocol fixtures and Debian 13, December 3, 2026 | Exercised exact ArcNexus receipt hints, reconnect reconciliation, scoped ordinary-gate replies, and ambiguous write recovery with replay suppression. Deployed service and hardware acceptance remain open. | [ArcNexus receipt and reply candidate](desktop.md#arcnexus-receipt-and-reply-candidate) |
| P5.3 | Simulated on the packaged binary | Linux candidate `sha256:88ce029d9643d6781ce1708cac33fcbdd086adc5c3477d878bb6d9d33f42fdc5` | Managed Codex, generated audio, isolated Secret Service, and loopback Platfolio, December 3, 2026 | A background refresh read the exact receipt before the write response was lost. The reply was confirmed despite a failed follow-up read, completion was announced with capture off, and restart sent no further request. | [Retain a receipt seen during submission](desktop.md#retain-a-receipt-seen-during-submission) |
| P5.3 | Terminal recovery verified with fixtures | Staged Linux candidate `sha256:41c087b415301f14156b434b76b84ca01e66f0c328355319f1af3c474cf88977` | Assembled gateway test and separate packaged startup with managed Codex, loopback reporter, and simulated speaker, December 3, 2026 | After a report closed during a dropped write, restart confirmed the uncertain operation from its exact receipt. The packaged test started from the resulting journal state and verified one recovery read, a mic-off announcement, and zero writes across two launches. | [Confirm an uncertain reply on a terminal watch](desktop.md#confirm-an-uncertain-reply-on-a-terminal-watch) |
| P3.1, P3.4, P5.2–P5.4 | Partial | Linux candidate `sha256:a66cc3f0a2648c092fef3946fee8ce4d5da87fd6671bde827595505a66f11f4d` and Platfolio `codex/support-exact-question` | Protocol fixtures, isolated Platfolio gateway, Debian 13, and Postgres 18.7, December 3, 2026 | Verified timeline cursors and the review URL at the gateway. The Platfolio guard rejected a racing change and replayed the accepted reply in both supported stores. Live combined acceptance remains open. | [Connector completion candidate](desktop.md#connector-completion-candidate) |
| P5.3 | Simulated on the packaged binary | Linux candidate `sha256:54ad62f9fbe509ae536739052e73496a548ca0caef1b7ee6f8ecf0a8f97c0197` | Managed Codex, generated audio, isolated Secret Service, and loopback Platfolio, December 3, 2026 | Stopped the desktop after the fixture accepted a guarded reply and before it returned a response. Restart confirmed the exact receipt and spoke once with the mic closed. A second restart produced no replay. | [Recover a reply interrupted by restart](desktop.md#recover-a-reply-interrupted-by-restart) |
| P5.3 | Simulated on the packaged binary | Linux candidate `sha256:a91282541cb9b1d8be1fc71e8162279693b0e5a83aa7b34e96ac276d50bbf157` | Managed Codex, generated audio, isolated Secret Service, and loopback Platfolio, December 3, 2026 | Recovered the exact reply from a terminal report after a dropped write response and one failed read. The terminal notice reached the simulated speaker with capture closed. Restart made no further read or write. | [Confirm a reply when the report closes](desktop.md#confirm-a-reply-when-the-report-closes) |
| P6.1 | Partial | Linux candidate `sha256:871ffa56264843771b90732b51bf7c971340e3c5050a7c2c5eae47cc4e8a7831` | Independent Linux source builds and offline Debian 13, December 3, 2026 | Matching candidate bytes and an offline launch verified. Live desktop acceptance remains open. | [Linux release candidate](releases.md#linux-desktop-candidate) |
| P6.2 | Passed | Release notes, architecture index and runbooks | Public npm on Node.js 22.13.0 and 24.23.0, published worker on Compose v5.6.0, offline Debian 13 desktop candidate, December 3, 2026 | Verified the linked package and worker identities, sample profile, exact worker backup and restore, offline candidate check, and documentation links. | [Release and candidate notes](releases.md) |
| P6.3 | Passed | `@fractalsynapse/agent@0.1.0`, source `b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9` | Public npm and clean consumer, December 3, 2026 | Verified the registry integrity against the reviewed tarball and installed without registry credentials. The strict TypeScript consumer processed versioned work. | [npm release](foundation-evidence.md#npm-010-release) |
| P6.4 | Passed | `worker-v0.1.1`, GHCR digest `sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56` | GitHub Actions, GHCR, and local Docker Compose, December 3, 2026 | Verified the trust bundle, embedded App Server, and two fixture profiles on the pulled image. Independently ran a managed Codex task and verified the exact receipt after a local Compose restart. | [Worker release evidence](foundation-evidence.md#worker-011-release) |
| P6.5 | Local copied bundle verified | Linux candidate `sha256:5b35c720a75e24ee50397acea1c7bb8f8b4cf19bab73134561e0137d50b8c622` | Network-disabled Debian 13, December 3, 2026 | Verified the release-format checksum against the recorded digest, launched the accepted bytes offline, and preserved the source copy. The regression rejects a binary or manifest replacement before launch. GitHub publication and download remain open. | [Stage and verify the release assets](desktop.md#stage-and-verify-the-release-assets) |
| P6.5 | Partial | Linux candidate `sha256:8b4ed18fecd36833480715244695e42de00242bb9f7153760f6f940e65755f5e` | Local staging and clean Debian 13 container, December 3, 2026 | Staged the verified executable and SHA256SUMS, verified copies in a separate directory, and launched the copied file offline. Rejected a mismatch before launch in the verifier test. Live acceptance and published download remain open. | [Stage and verify the release assets](desktop.md#stage-and-verify-the-release-assets) |

## Phase 0. Baseline and qualification

- [x] **P0.1. Baseline recorded.** Identify the project revision, reference
  revisions, runtime and Cordis versions, local Codex build, working-tree
  changes, and applicable policy. Run the existing prototype suite using
  its documented entry point if available. Record the physical-button result
  as a separate observation and any unavailable baseline checks as limits.
- [x] **P0.2. Test design recorded.** Document observable acceptance for the
  npm consumer, worker gateway, desktop gateway, and both external
  connectors. Include normal and failure cases and identify which cases need
  a real service, physical hardware, or an installed artifact.
- [x] **P0.3. Embedded Codex qualified.** On the supported Linux target, run
  a qualification build from a single distributed file with no Node.js or
  Codex on the test machine. Verify the sole companion executable is the
  pinned upstream Codex binary. Record integrity, provenance and notices.
  Launch that binary over private stdio and perform representative work
  under the intended sandbox with fresh managed sign-in. Record OS
  prerequisites and required or unavailable upstream capabilities. The
  offline launch and physical qualification used the same staged file.
  [Fresh sign-in and physical F12](desktop.md#fresh-sign-in-and-physical-f12-on-the-staged-executable)
- [x] **P0.4. Browser-free audio qualified.** With the OS browser closed
  after sign-in, capture and play audio through the proposed adapter. Record
  a signed-in spoken response with the mic closed, then verify user speech
  can cut output while capture continues. Record voice transport version,
  available usage evidence, and remaining limits.
  [Physical interruption](desktop.md#physical-interruption-with-a-missing-command)
  confirmed playback cutoff and capture release. Dispatch after interruption
  remains part of P2.2. These checks did not measure metered usage.
- [ ] **P0.5. Platform access qualified.** Using authorized scoped identities,
  discover the relevant ArcNexus MCP tools and exact-receipt feed, and read
  a Platfolio test report with the intended role. Identify the real reporter
  renewal and stale-reply contract or record the specific owner action needed
  and resolve it in the dependent phase. Record which endpoints and account
  types were actually exercised.

## Phase 1. Shared foundation

- [x] **P1.1. Build and boundaries.** Run the strict TypeScript checks and
  verify dependency direction, gateway-only composition, and the first-party
  500-line limit. A real Cordis composition starts and disposes its selected
  plugins. Review focused classes, direct dependencies, comments and reuse.
- [x] **P1.2. Versioned work and scope.** Run an input through the shared
  public contracts to a recorded outcome. Exercise two claims for the same
  inputs, stale inputs at commit, a right-scope action, a rejected action,
  and a waiting run that survives a reload. Verify refused or stale work
  leaves no side effect and unrelated input can proceed.
- [x] **P1.3. Protocol and lifecycle.** Assert App Server initialization,
  response correlation, events before the turn-start response, interleaved
  turns, cancellation, disconnect, and subscription disposal. Verify the
  adapter through a real pinned App Server child and mark which error cases
  were exercised by fixtures.
- [x] **P1.4. Package consumer.** Pack the candidate and install it into a
  clean downstream workspace that uses only public exports. Type-check its
  consumer source, compose exported Cordis plugins, and execute a real
  batch without workspace-relative imports. Record the artifact and
  compatibility demonstrated.

## Phase 2. Local voice desktop

- [x] **P2.1. Start the desktop candidate.** Launch the actual executable
  as a regular user on a clean supported Linux machine. Verify embedded
  asset integrity and the absence of separately installed Node.js or Codex
  requirements. Complete managed ChatGPT sign-in, verify the connection
  state, then close the system browser. Inspect the bundle and running
  processes for browser dependencies.
  [Fresh browser sign-in](desktop.md#fresh-sign-in-and-physical-f12-on-the-staged-executable)
  and the [clean launch check](desktop.md#settings-and-focused-shortcut-acceptance)
  establish the platform and account paths.
- [x] **P2.2. Wake, talk, and interrupt.** Exercise the registered keyboard
  shortcut while another application is focused. Verify F12 does not trigger
  an action in that application.
  Confirm F12 is selected in a fresh profile. Change the binding in settings,
  restart, and verify the saved override remains selected.
  Verify the first hold after startup starts capture without an announcement
  and release closes capture. Interrupt an active task announcement with a
  spoken command and verify playback stops while capture continues.
  Verify that the next result is audible and the interrupted audio stays
  stopped. Repeat with typical room noise present. Check rapid press and release,
  unavailable microphone, and shortcut session loss during capture.
  Reconcile an App Server client handoff against the captured transcript.
  Verify that a delayed final replaces a corroborated handoff, a fallback
  retires its voice session before dispatch, and a conflicting handoff
  cannot dispatch a command.
  Verify that detected speech with an unfinished or missing transcript
  prompts for a repeat with capture closed, and that a complete reply on
  the next hold can reach its request.
  Hold the shortcut during voice connection startup, then release it before
  connection completes. Verify that capture closes immediately and the voice
  session receives the whole buffered utterance before command dispatch.
  See the [focused shortcut](desktop.md#settings-and-focused-shortcut-acceptance),
  [physical interruption](desktop.md#retire-interrupted-playback), and
  [connection startup](desktop.md#capture-during-connection-startup) evidence.
- [x] **P2.3. Speak independently.** Trigger a Codex question and a task
  outcome with the mic off and the browser closed. Verify speech is audible
  and capture stays closed. Let voice go idle and verify the session closes
  while the task monitor keeps running.
- [x] **P2.4. Run local tasks in parallel.** Use voice to start and check two
  local Codex tasks. Put one into a question hold and verify the other
  still progresses. Answer the held question and verify it reaches the
  matching turn. Restart and verify restored status or an explicit
  interruption for each task.
- [x] **P2.5. Use the settings gateway.** Open the single local settings
  page in the system browser. Verify controls for the shortcut, voice, persona,
  cadence, MCP services, account status, pause, and resume. Add and remove a
  service using its URL, required bearer token, and service instructions. Verify
  the saved service after restart and exercise one token-scoped tool. Verify a
  missing token, a rejected token, and a server policy denial prevent execution
  even after tool discovery. Remove a service during an admitted MCP call.
  The removed operation should end without returning its held payload,
  and a separate endpoint should remain available. Exercise an endpoint
  that assigns a session ID, including removal while the session cleanup is
  pending. Verify the result stays out of the task. Exercise invalid changes,
  unauthorized access or cross-origin writes, credential protection, and
  sign-out. Pause during
  activity and verify capture and new dispatch stop. Check the paused watch
  status in settings, then resume and verify reconciliation. The
  [assembled settings checks](desktop.md#settings-and-focused-shortcut-acceptance)
  used loopback services. Live partner access remains in Phases 3 and 5.
- [x] **P2.6. Continue the voice conversation.** Send an ordinary request and
  follow up using its earlier context after restarting. Confirm explicitly
  started work continues independently and its replies still target the exact
  request. Check that an account switch or a request for a new conversation
  starts with new context. Verify pending conversation work is retired on
  account change without executing under the next account.

## Phase 3. Remote watch and status

- [ ] **P3.1. Follow ArcNexus with an operator identity.** Add the operator
  endpoint in the MCP service form, select its project scope, and watch an
  exact receipt. For a shared web gateway use the same three MCP fields to
  reach its exact feed and native review. Verify removing the service disables
  its watches and adding it again creates a new identity. Use voice to watch the current workflow
  in the intended project and confirm later updates target its exact receipt.
  Read the execution timeline through the deployed surfaces.
  Exercise a live update, a disconnected stream, cursor replay and a
  read-based fallback. Verify fallback also works when the web proxy
  reports failure in the stream after an observation. Verify a project
  outside the account's scope is rejected and ArcNexus continues to own
  workflow execution. Exercise a tool-level refusal of an existing watch's
  receipt with the MCP transport still available.
- [ ] **P3.2. Follow Platfolio with the intended role.** Watch a scoped
  support report or authorized team queue through the support API. Observe
  a real clarification and exercise expiration, renewal or delegated
  access, and a different reporter or team scope. Receive a voice notice
  if access is denied or the exact report disappears from the scoped list,
  and verify that restoration clears the condition.
  Verify an invalid scope cannot see the other conversation.
- [ ] **P3.3. Monitor both independently.** Watch both platforms through the
  desktop gateway. Record durable task identities and supported cursors
  across restart, startup and reconnect reconciliation, and the default
  cadence of roughly five minutes while work is outstanding. An accelerated
  clock can verify cadence. Use real services for connector behavior.
  Verify routine checks open no voice session and terminal tasks stop polling.
  Verify a delayed reply response cannot restart a terminal subscription.
- [ ] **P3.4. Announce useful changes.** Receive a question, failure, and
  completion with capture closed. Include the product and task in the
  announcement. Verify a replayed known announcement is suppressed,
  routine progress is available on request, and reconnect recovers missed
  requests. Open an exact native structured review from a test
  announcement. Replace a previously announced review under the same gate
  and verify a mic-off alert for the new revision and rejection of the old
  handoff. Suppress feed and poll updates to exercise replacement, closure,
  and access refusal discovered by the handoff itself. Keep the browser
  closed and verify the resulting watch state and mic-off notice.
  Keep two reviews waiting and verify both are announced,
  the most recently announced one stays selected after restart, and its
  closure leaves the browser unopened. Check that a missing or revoked
  connection leaves the other connection working.

## Phase 4. Worker and downstream adoption

The independent managed account portion of P4.1 and P4.2 is a lower-priority
worker follow-up. Desktop release review uses desktop acceptance and can proceed
on its own schedule.

- [ ] **P4.1. Worker gateway and profiles.** Pull or load one candidate OCI
  image by immutable identity. Run two meaningfully different profiles
  with separate credentials and state. Each reaches readiness and processes
  expected work. Reject an invalid profile, unregistered capability, or
  missing required secret before admitting work. Verify the image contains
  no runtime secrets or persisted user state. Run managed lookup on the
  embedded App Server with the bundled catalog, without a catalog bind
  mount or launch-argument override. Confirm the current batch key is
  allowed and an existing out-of-batch key is denied. Verify custom launch
  configuration and profiles that select no capabilities keep their
  existing behavior.
- [ ] **P4.2. Persistence and shutdown.** Stop the worker during work or a
  durable hold. Verify it stops admitting work, and its replacement recovers
  work with the same durable store without a second commit. Verify scoped
  identities and separate journals do not leak between deployments.
- [x] **P4.3. Docker Compose acceptance.** Run the tested image through the
  project's Compose service. Record its immutable identity, resolved
  profiles, and named volume bindings. Process scoped work through the
  Compose gateway, restart it, and observe recovered status or continued
  work. Keep hosted deployment with Platfolio.
- [x] **P4.4. Downstream composition.** Install the candidate package into the
  Platfolio and ArcNexus integration environments. Exercise shared runner
  contracts at Platfolio's kernel seam and the shared App Server adapter at
  ArcNexus's harness seam. Verify the host's permissions, state ownership,
  and existing behavior. Record the tested Cordis versions and host test
  commands for every claimed compatibility entry.

## Phase 5. Replies and combined workflow

- [ ] **P5.1. Answer ArcNexus.** Speak an ordinary clarification reply
  through the real gateway. Verify it is recorded against the exact receipt
  and gate, resumes only the intended work, and is announced as accepted
  or queued separately from completion. Reject an obsolete gate, wrong
  project scope, and a reply whose active prompt changed during capture
  even when the gate ID stayed the same.
- [ ] **P5.2. Answer Platfolio.** Submit a spoken ordinary reply under the
  intended reporter identity. Verify the server atomically checks the
  expected question entry or revision, accepts the matching question,
  rejects a racing replacement, transitions the report under review, and
  makes it eligible for the next batch. Verify replay of the same operation
  under the platform's reply-ID contract.
- [ ] **P5.3. Handle uncertain writes.** Lose the response after a test
  service accepts a reply. Verify reconciliation uses remote receipt or
  current state, tells the user what is known, and avoids a duplicate
  write. Restart during a guarded reply and verify that a matching receipt
  produces one durable confirmation, including when an uncertain write
  already has a terminal watch. Verify routine polling stays stopped.
  When a background refresh finds the exact receipt before the write
  response arrives, verify that a failed later read preserves confirmation.
  A changed gate alone leaves delivery unconfirmed. Verify rejected,
  expired, revoked and unscoped requests cannot
  be submitted by a model transcript or a stale local state.
- [ ] **P5.4. Exercise the combined journey.** On the clean Linux candidate
  under managed sign-in, start local work, watch an ArcNexus workflow and
  Platfolio report together, and answer ordinary questions on both. Verify
  that one wait leaves the others running. Exercise a useful allowlisted
  operation from the authenticated MCP surface and show its real result.
  Pause or restart after a voiced clarification. Verify that the same
  selected question can take an exact reply without a duplicate alert and
  that an older question requires a fresh spoken offer.
  Verify review decisions open the exact native review in this MVP.

## Phase 6. Review, release, and verify

- [ ] **P6.1. Review the pinned candidate.** Check the ordered delivery loop,
  architecture and code standards, first-party line limit, gateway wiring,
  shared contracts, cross-scope safeguards, and the evidence for Phases
  0–5 applicable to the artifact under review. Record review disposition
  and rerun applicable checks after changes.
- [x] **P6.2. Complete the knowledge base.** Link the package API and
  compatibility reference, profile schema, hosted deployment runbook,
  desktop install and permissions guidance, troubleshooting, rollback or
  recovery instructions, release notes, and evidence from the architecture
  index. Verify sample settings and links against the candidate.
- [x] **P6.3. Publish and install npm.** With maintainer authorization,
  publish the reviewed package version. Verify registry availability and
  install and run it from a clean workspace by its published version.
  Record the source revision and package identity.
- [x] **P6.4. Publish and verify OCI.** With maintainer authorization,
  publish the worker image to GitHub Container Registry and record its
  release digest and provenance. Pull from the registry by digest and
  verify through Compose that the worker runs work and can recover. Confirm the two
  specialization checks still apply to the released bytes.
- [ ] **P6.5. Distribute and launch Linux.** With maintainer authorization,
  stage the accepted executable and checksum, then make both files available
  through the agreed channel. Verify a mismatched digest blocks staging
  before launch. Verify both downloaded files using the digest recorded
  before publication. A replaced executable or a checksum naming another
  file must fail before launch. Verify the accepted download in the clean
  environment. Confirm it matches the artifact covered
  by the managed sign-in, closed-browser, and combined workflow evidence.
- [ ] **P6.6. Confirm MVP completion.** Verify all required checks against
  delivered artifacts. Record artifact locations and versions, hosted and
  local evidence, any known limitations, and the deferred work listed in
  the plan. Mark the Codex goal complete only when the delivery requirements
  are met.
