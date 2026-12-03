# Releases and acceptance candidates

Use the exact version or digest when installing and reviewing a release.
The [MVP checklist](checklist.md) records acceptance and open checks.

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
two isolated scripted profiles and the fresh-volume recovery drill.
A second independent managed account remains pending.
[Worker release notes](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.1)

## Linux desktop candidate

The current local candidate has SHA-256
`045fa0b8ec5553bdc2797ffc334dd34a4ac2280b8e6c4eb3b81ec483c357510b`.
It embeds Codex App Server 0.171.0-alpha.13 as its sole companion executable.
The system browser handles settings and ChatGPT sign-in. Hold F12 to talk.
Task announcements can play with the microphone closed. The candidate runs
local read-only tasks and uses bearer tokens for configured MCP services.

See [desktop setup and permissions](desktop.md#build-and-start-the-local-candidate),
[playback acceptance](desktop.md#playback-and-interruption-acceptance), and
[distribution and recovery](desktop.md#linux-distribution-and-recovery).
The candidate passed offline launch in Debian 13 and restored a linked watch
against a simulated ArcNexus operator endpoint through the normal settings
gateway. See [configured operator services](desktop.md#configured-operator-services).
The previous candidate completed a generated command with its embedded App
Server. Its [startup capture and release behavior](desktop.md#capture-during-connection-startup)
passed over loopback WebRTC and a managed voice test with delayed signaling.
The previous [incomplete transcript recovery candidate](desktop.md#incomplete-transcript-recovery)
passed managed voice testing with injected transcript loss.
The [concurrent announcement candidate](desktop.md#concurrent-announcement-acceptance)
verified queued speech submission. The [disconnect candidate](desktop.md#disconnect-and-credential-cleanup-acceptance)
qualified simulated token cleanup. The
[audio candidate](desktop.md#playback-and-interruption-acceptance) qualified
generated-speech interruption. The startup capture candidate passed the
[packaged combined simulation](desktop.md#packaged-combined-simulation)
with managed Codex, generated speech, and loopback services. Physical playback
clarity, live ArcNexus and Platfolio checks, and GitHub publication remain
pending.
