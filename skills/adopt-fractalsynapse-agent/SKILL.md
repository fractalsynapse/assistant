---
name: adopt-fractalsynapse-agent
description: Integrate the Fractal Synapse agent framework into an application using @fractalsynapse/agent, or operate its published OCI worker with a deployment profile. Use when choosing an integration boundary, wiring a host source, capability, journal or runtime, adopting the Codex App Server client, or configuring and verifying a worker deployment.
---

# Adopt the Fractal Synapse agent framework

## Choose the integration boundary

| Need | Approach |
| --- | --- |
| Embed versioned batch work in an existing application with its own sources, policies, or database | Read [npm integration](references/npm-integration.md). Compose the shared runner behind the application's existing entry point. |
| Reuse Codex App Server transport inside an established workflow engine | Read the [transport-only path](references/npm-integration.md#reuse-the-app-server-transport). Keep workflow and approval semantics in the host. |
| Run headless agents with the published worker's installed source and capabilities | Read [OCI worker deployment](references/oci-worker.md). Configure an immutable image with a profile and persistent state. |
| Deploy a headless agent with a custom source, journal, or executable capability | Embed via npm in a worker composed and built for those adapters. Use the OCI reference for deployment mechanics. A profile selects installed features. |

## Apply the chosen path

1. Inspect the host's normal entry points and current workflow. Identify who owns request admission, identity, source versions, permissions, durable state, scheduling, and shutdown. For an existing agent, choose the smallest seam that provides the requested reuse.
2. Confirm the selected artifact and environment against the release contract. Pin compatible npm dependencies in the host lockfile or pin the OCI image by digest. The reference examples use published, verified versions. When adopting a different version, inspect that version's exports, peer ranges, profile schema, and image metadata.
3. Define one representative work item and observable acceptance before changing the composition. For a migration, characterize the old path and preserve the host's current API, policy, and visible status. Run the new behavior through the normal gateway with a disposable scope and a realistic source.
4. Preserve one execution owner for each durable scope before recovery or cutover. Verify same-input deduplication, stale-input rejection, capability scope, exact human replies where used, and restart after a write whose response was lost. Keep host-side authorization and credential custody intact.
5. Record the installed version or image digest, what is wired, the commands and observed outcomes, and any outstanding account or deployment qualification. Report scripted fixtures, assembled local tests, and live verification separately.

Use the host's deployment and review procedures. Local verification with fixtures can proceed independently of a live account or production deployment. [Package release](https://www.npmjs.com/package/@fractalsynapse/agent/v/0.1.0) · [Worker release](https://github.com/fractalsynapse/assistant/releases/tag/worker-v0.1.2)
