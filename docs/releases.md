# Releases and acceptance candidates

Use the exact version or digest when installing and reviewing a release.
The [MVP checklist](checklist.md) records acceptance and open checks.

## Multi-device staging artifacts

A push to `staging` runs the **Multi-device staging candidate** workflow.
Use the successful run for the exact commit. Its checksummed artifacts contain
the shared server image archive and Compose overlays, the embedded Linux x64
workstation provider, and the Android test APK. The Ubuntu applet and its user
service live in the staged source tree. See the
[workstation install instructions](multi-device-handoff.md#local-installation-and-operation).

Verify `SHA256SUMS` in each download. Load the server archive with
`docker load -i server/assistant-server-linux-x64.tar.gz` and use the supplied
Compose manifest. The normal voice and Keycloak overlays use operator-provided
secret files. [Compose server runbook](multi-device-server.md) · [Identity setup](shared-identity-setup.md)

The Android workflow signs a fresh test APK with an ephemeral key for each
run. Use a fresh test install or sign the staged source with your established
key when upgrading an existing test installation. The public release and
physical-device gates are tracked in the [multi-device checklist](multi-device-checklist.md#pre-tablet-gates).

## Agent adoption skill 0.1.0

The skill covers embedding the published package, reusing the Codex App Server
transport, and operating the published worker image. The release contains
`adopt-fractalsynapse-agent.zip` and `SHA256SUMS`. Extract the skill directory
into a location supported by the consuming agent environment and keep its
references next to `SKILL.md`. [Skill source](../skills/adopt-fractalsynapse-agent/SKILL.md) · [Download and checksum](https://github.com/fractalsynapse/assistant/releases/tag/agent-skill-v0.1.0)

## Resume live acceptance

Live desktop acceptance is the next release priority. The second managed
worker account is a lower-priority follow-up. Record both sets of results in
the [MVP checklist](checklist.md).

- **Desktop, P0.5, P3, and P5**. Resume when the platform owners confirm the
  deployed endpoint revisions, disposable ArcNexus workflow and Platfolio
  report, and approved operator and reporter scopes. Confirm how reporter
  authorization can renew and how the live reply endpoint checks the exact
  active question. Qualify access first, then use the same checksummed Linux
  executable for the browser-closed voice and combined workflow checks. Record
  the server revisions, exact scoped results, and candidate digest. Use the
  [watch setup](desktop.md#configure-a-platform-watch-through-its-adapter)
  and the [combined journey](checklist.md#phase-5-replies-and-combined-workflow).
- **Desktop distribution, P6.1 and P6.5**. Review the accepted source
  revision and preserve the exact executable exercised in live acceptance.
  Stage and verify the executable and checksum, then publish through GitHub
  Releases after desktop acceptance. Verify the downloaded pair against the
  previously recorded digest in a clean environment. Follow the
  [distribution procedure](desktop.md#linux-distribution-and-recovery).
- **Worker follow-up, P4.1–P4.2**. The 0.1.2 digest has managed recovery
  evidence with one account. The independent-account check remains open and
  can run separately when a second authorized managed account is available.
  Use the [two-profile procedure](worker.md#verify-two-independent-managed-compose-profiles).

## Agent framework 0.1.0

`@fractalsynapse/agent@0.1.0` is published on npm. It provides the
versioned runner, capability registry, journal and SQLite adapters, and
Codex App Server transport with Cordis bindings. Hosts retain ownership
of credentials, storage, and tool policy. See the
[package API](../packages/agent/README.md) and
[downstream compatibility results](foundation-evidence.md#downstream-results)
for the tested Cordis releases and reference revisions.

Install with the host's compatible Cordis version. A new standalone
consumer can use `cordis@4.0.0-rc.14`.

```sh
npm install @fractalsynapse/agent@0.1.0 cordis@4.0.0-rc.14
```

A clean public install compiled a TypeScript consumer and committed one
versioned batch on Node.js 22.13.0 and 24.23.0. The
[release evidence](foundation-evidence.md#npm-010-release) records the
source revision, tarball checksum, and registry integrity.
[npm package](https://www.npmjs.com/package/@fractalsynapse/agent/v/0.1.0)

## Worker image 0.1.2

Use this image for the bundled direct-tool profile. Selecting `lookup`
with the embedded Codex automatically uses the pinned catalog. Use the
[worker runbook](worker.md#configure-a-worker-that-uses-lookup) for profile
setup and launch overrides.

```text
ghcr.io/fractalsynapse/assistant-worker:0.1.2@sha256:b56e12092b0fe2a866fef3dcba592978fd178d19cb5faaf2320e1dfcf6eac258
```

GitHub Actions verified the pulled digest through Compose. An independent
pull stopped an active managed lookup, resumed the same run, and retained
one scoped receipt. The concurrent two-account managed qualification
remains open.
[Worker 0.1.2](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.2)
[Release and managed recovery evidence](foundation-evidence.md#worker-012-release)

## Worker image 0.1.1

Worker 0.1.1 is published in GitHub Container Registry. It includes the
Debian trust bundle needed by managed Codex. Use the named volume and profile
in the [worker runbook](worker.md). Platfolio owns hosted deployment.

```text
ghcr.io/fractalsynapse/assistant-worker:0.1.1@sha256:e69207c111be7885ec044c8e9203b92cf3b6f7560be845bfd73f839a84db1d56
```

The released image completed managed work and recovered its receipt on
local Compose with one account. The
[release evidence](foundation-evidence.md#worker-011-release) also covers
two isolated scripted profiles and the fresh-volume recovery drill. With one
managed account, the published image also recovered an open request and
kept one receipt after another restart. A second independent managed
account remains pending.
[Managed request recovery](foundation-evidence.md#managed-request-recovery-on-the-published-image)
[Managed interruption with a second profile](foundation-evidence.md#interrupt-a-managed-turn-alongside-a-second-profile)
[Worker lookup profile](worker.md#configure-a-worker-that-uses-lookup)
[Worker release notes](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.1)

## Linux desktop candidate

The current local candidate has SHA-256
`ae4c1a7364d085374d9cd05ae17e52532ddafbda32ea55c36737869741796210`.
It embeds Codex App Server 0.171.0-alpha.13 as its sole companion executable.
The system browser handles settings and ChatGPT sign-in. Hold F12 to talk.
Task announcements can play with the microphone closed. The candidate runs
local read-only tasks and uses bearer tokens for configured MCP services.

See [desktop setup and permissions](desktop.md#build-and-start-the-local-candidate),
[playback acceptance](desktop.md#playback-and-interruption-acceptance), and
[distribution and recovery](desktop.md#linux-distribution-and-recovery).
The current candidate passed the
[delayed reply after completion regression](desktop.md#keep-a-completed-watch-closed-after-a-delayed-reply).
The preceding candidate passed the
[saved-question and paired-gateway rehearsal](desktop.md#saved-question-in-the-combined-rehearsal).
The preceding candidate passed the
[stateful MCP session cleanup rehearsal](desktop.md#release-stateful-mcp-sessions).
The preceding candidate passed the
[review handoff reconciliation rehearsal](desktop.md#reconcile-during-review-handoff).
The preceding candidate passed the
[ArcNexus exact receipt refusal rehearsal](desktop.md#arcnexus-exact-receipt-refusal-rehearsal).
The preceding candidate passed the
[Platfolio reporter expiry and scoped access rehearsal](desktop.md#platfolio-reporter-expiry-and-scoped-access-rehearsal).
The preceding candidate passed the
[ArcNexus web proxy recovery rehearsal](desktop.md#recover-through-the-arcnexus-web-proxy).
The preceding candidate passed the
[shared ArcNexus web gateway rehearsal](desktop.md#shared-arcnexus-web-gateway-rehearsal).
The preceding candidate passed the
[paired local reference gateways rehearsal](desktop.md#paired-local-reference-gateways)
and the [independent review announcement rehearsal](desktop.md#independent-review-announcements).
The preceding candidate passed the
[replacement review and native browser rehearsal](desktop.md#replacement-review-and-native-browser-rehearsal).
The preceding candidate passed the
[concurrent reply receipt rehearsal](desktop.md#retain-a-receipt-seen-during-submission).
The preceding candidate passed the
[terminal reply recovery rehearsal](desktop.md#confirm-an-uncertain-reply-on-a-terminal-watch).
An earlier candidate passed the
[same-gate question edit rehearsal](desktop.md#edited-question-during-a-voice-hold).
The settings candidate passed the clean launch, browser settings, and
[focused shortcut checks](desktop.md#settings-and-focused-shortcut-acceptance)
and repeated the [combined partner simulation](desktop.md#rehearsal-after-local-desktop-acceptance).
The preceding candidate passed
[physical playback interruption](desktop.md#retire-interrupted-playback).
The operator heard the old report stop and the new result play.
An earlier development run verified
[recovery from missing transcripts](desktop.md#physical-interruption-with-a-missing-command).
Earlier staged builds verified
[exact spoken replies after an independent task](desktop.md#late-final-between-holds),
[refreshing MCP services during a conversation](desktop.md#refresh-services-during-a-conversation)
and [conversation history after restart](desktop.md#continuing-voice-conversation).
The preceding candidate verified
[direct spoken questions](desktop.md#direct-spoken-requests) with managed
Codex in a private PipeWire graph and on the operator's physical audio
devices. An earlier candidate passed
[fresh browser sign-in and a physical F12 test](desktop.md#fresh-sign-in-and-physical-f12-on-the-staged-executable),
including clear playback through the selected headphones. It also verified
[a silent tap followed by an immediate hold](desktop.md#silent-tap-followed-by-a-hold).
The preceding candidate verified
[shortcut recovery and capture safety](desktop.md#shortcut-loss-and-capture-safety).
The previous candidate verified
[pending sign-in and account refresh](desktop.md#account-refresh-at-sign-in-completion).
The prior candidate verified
[reply confirmation from a terminal report](desktop.md#confirm-a-reply-when-the-report-closes)
with managed Codex and loopback Platfolio. The watch access candidate announced a
lost watch connection, restored watch records after upgrade, completed a
sibling watch, and deduplicated the access notice after restart. See
[watch access notices](desktop.md#when-a-watched-service-denies-access).
That staged executable passed
[private PipeWire capture and playback](desktop.md#private-pipewire-capture-and-playback)
with generated speech and real PipeWire streams.
The preceding candidate verified
[reply recovery after restart](desktop.md#recover-a-reply-interrupted-by-restart).
The prior staged candidate verified the
[spoken ArcNexus watch](desktop.md#start-an-arcnexus-watch-by-voice),
[read-only sandbox](desktop.md#staged-candidate-sandbox-check), and
[MCP authorization](desktop.md#staged-candidate-mcp-authorization-checks).
The settings candidate restored a linked watch through the
[operator service form](desktop.md#configured-operator-services).
The [startup capture candidate](desktop.md#capture-during-connection-startup)
passed loopback WebRTC and managed voice tests with delayed signaling.
The previous [incomplete transcript recovery candidate](desktop.md#incomplete-transcript-recovery)
passed managed voice testing with injected transcript loss.
The [concurrent announcement candidate](desktop.md#concurrent-announcement-acceptance)
verified queued speech submission. The [disconnect candidate](desktop.md#disconnect-and-credential-cleanup-acceptance)
qualified simulated token cleanup. The
[audio candidate](desktop.md#playback-and-interruption-acceptance) qualified
generated-speech interruption. The startup capture candidate passed the
[packaged combined simulation](desktop.md#packaged-combined-simulation)
with managed Codex, generated speech, and loopback services. Live ArcNexus
and Platfolio checks and GitHub publication remain pending.
