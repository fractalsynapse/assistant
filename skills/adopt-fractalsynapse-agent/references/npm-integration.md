# npm integration

## Resolve the package and the host peer

`@fractalsynapse/agent@0.1.0` ships ESM and TypeScript declarations. It requires
Node.js 22.13 or newer and declares Cordis `4.0.0-rc.12`, `4.0.0-rc.13`, or
`4.0.0-rc.14` as a peer. Use the host's compatible Cordis instance and its
normal package manager and lockfile. Verify the resolved peer in the host's
actual runtime and check that the composition uses the same `Context` as its
other plugins. This npm command shows the verified versions for a clean
standalone consumer.

```sh
npm install @fractalsynapse/agent@0.1.0 cordis@4.0.0-rc.14
```

| Entry point | Public surface |
| --- | --- |
| `@fractalsynapse/agent` | `AgentRunner`, `AgentJournal`, `CapabilityRegistry`, and work, storage, runtime, and capability types |
| `@fractalsynapse/agent/cordis` | `runnerPlugin`, `codexPlugin`, `codexRuntimePlugin`, and `openScopedAppServer` |
| `@fractalsynapse/agent/codex` | `AppServer`, `CodexTurns`, and managed device sign-in helpers |
| `@fractalsynapse/agent/sqlite` | `SqliteInbox`, `SqliteJournalStorage`, and `acquireWorkerLease` |

Use `Context.use` with Cordis `4.0.0-rc.14` or `Context.plugin` with
`4.0.0-rc.12` and `4.0.0-rc.13` for these bindings. `runnerPlugin` provides
`assistantRunner`. Declare that service as an injection in a consumer plugin
where the host uses plugin injection. Use the class directly if the application
already owns lifecycle and scheduling outside Cordis. [Package API](https://github.com/fractalsynapse/assistant/blob/b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9/packages/agent/README.md)

## Bind the application contracts

| Contract | Implement and verify |
| --- | --- |
| `AgentDefinition` | Supply `id`, `revision`, `source`, `instructions`, and capability names. Use a separate `scope` for each isolation boundary, such as a tenant or deployment. Change the definition revision when its effective behavior changes, and resolve any recoverable work still owned by the previous revision. |
| `AgentSource.scan(signal)` | Return `AgentBatch` values containing stable `{key, version}` pairs and JSON `data`. Keys identify work and versions identify snapshots. Keep stored batch data minimal and reconstruct sensitive views under host policy when needed. Use source names consistently when coordinating overlapping keys. |
| `AgentSource.commit({operationId, batch, result}, signal)` | Under the source's durable write boundary, first resolve an existing receipt for the same scope and operation ID, then verify the current input versions. Apply the result and record a receipt together. Return `committed` for an applied or already-confirmed operation and `stale` for a verified precondition mismatch. If a network write's outcome is unknown, reconcile its authoritative receipt before attempting another effect. |
| `AgentCapability` | Register only intended tools. Implement input parsing, authorization against `scope`, `runId`, and admitted input versions, invocation, and result validation. Bind only `definition.capabilities`. Stage model-proposed writes as structured data and enforce host approval and commit rules before applying them. |
| `JournalStorage.transaction(scope, apply)` | Apply the callback's reads and writes atomically in that scope. Use SQLite for a single owner when local disk fits. A host database adapter needs matching transaction, concurrency, and fencing guarantees. Journal run state and source effects have distinct responsibilities. |
| `AgentRuntime.run(work)` | Use `work.invoke` for granted capabilities and return a `ready` result or `waiting` question. Treat batch and tool content as data. The host controls scheduling, concurrency, output and approval policy, and runtime credentials. |

Run `recover()` only after obtaining exclusive ownership of the relevant
scope. With SQLite, take `acquireWorkerLease(lockPath)` on a lock database
shared by every candidate owner of that state, and retain its release callback
until shutdown. The runner recovers interrupted turns and retries prepared commits
using the same operation identity. Call `runOnce(signal)` from the host's
existing loop or queue trigger. It processes a pass of recoverable and
available work. A durable waiting run remains visible through `list()`.
Use `runner.answer({ runId, requestId, value })` for the exact current
request and authorize the actor at the gateway first. Dispose the Cordis
context or close the runner before closing stores and releasing ownership.

During migration, preserve the existing API and status projection while
switching one source at a time. A definition revision, source name, scope,
or input version change affects run identity. Determine how periodic
reprocessing should be represented before mapping a time-based job to a
runner that deduplicates the same input versions. Drain and reconcile old
claims before switching a lane, or keep a common admission boundary that
prevents concurrent writers. [Work contracts](https://github.com/fractalsynapse/assistant/blob/b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9/packages/agent/src/work/contracts.ts) · [Journal and runner](https://github.com/fractalsynapse/assistant/tree/b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9/packages/agent/src/work)

## Verify a clean composition

This isolated `consumer.mts` uses the installed public exports and a
scripted runtime. Compile with the host's strict TypeScript settings or
use `tsc --strict --module NodeNext --target ES2022 consumer.mts` with
TypeScript and Node types installed. Run `node consumer.mjs` after compiling.

```ts
import assert from 'node:assert/strict';
import { Context } from 'cordis';
import { AgentJournal, CapabilityRegistry } from '@fractalsynapse/agent';
import { runnerPlugin } from '@fractalsynapse/agent/cordis';
import { SqliteInbox, SqliteJournalStorage } from '@fractalsynapse/agent/sqlite';

const scope = 'consumer-smoke';
const context = new Context();
const inbox = new SqliteInbox(':memory:', scope);
const journal = new SqliteJournalStorage(':memory:');
const data = { text: 'Verify the consumer composition' };
try {
  inbox.put('item-1', data);
  await context.use(runnerPlugin, {
    scope,
    definition: {
      id: 'intake', revision: '1', source: inbox.name,
      instructions: 'Summarize the input', capabilities: [],
    },
    source: inbox,
    journal: new AgentJournal(journal),
    capabilities: new CapabilityRegistry([]),
    runtime: { async run({ batch }) { return { kind: 'ready', result: batch.data }; } },
  });
  const runner = context.assistantRunner;
  await runner.recover();
  const [completed] = await runner.runOnce();
  assert.equal(completed?.state, 'committed');
  assert.deepEqual(completed?.result, data);
  assert.deepEqual(await runner.runOnce(), []);
} finally {
  await context.fiber.dispose();
  inbox.close();
  journal.close();
}
```

Repeat the relevant evidence through the host's assembled entry point with a
real source and durable store. Before cutover, verify an unlisted or
out-of-scope capability stops before invocation, inputs changed after admission
reject the intended write, and one receipt survives restart after an ambiguous
commit. If the agent pauses for human input, exercise a stale request refusal and
recovery of the exact valid reply.

## Reuse the App Server transport

For transport-only adoption, keep the host's workflow, account policy, thread
configuration, tool catalog, and execution rules. `AppServer.open(options,
signal?)` owns and initializes a spawned JSON-lines child. Use `codexPlugin`
or `openScopedAppServer` to tie the child to a Cordis context. Map the host's
port to `request`, `onNotification`, and `signal`, preserving thread/turn
routing, allowed server requests, cancellation, and disconnect cleanup. If the
host already speaks through a broker or an existing socket, check its handshake
and lifetime requirements. Version 0.1.0 supplies a child transport; keep the
native socket path until a compatible stream integration is available.

Use `codexRuntimePlugin` only if its ephemeral threads, dynamic tools, and
`ready`/`waiting` output match the host's runtime contract. It provides
`assistantCodex` and `assistantCodexRuntime`. A host that uses a different
tool protocol or has its own structured output can use the public transport
with a host runtime adapter. Qualify the exact supported Codex executable,
arguments, environment, and sign-in flow. Inspect ordering of early events,
turn interrupt behavior, and managed credential ownership in the normal host
composition. [Transport source](https://github.com/fractalsynapse/assistant/blob/b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9/plugins/codex/src/app-server.ts) · [Cordis bindings](https://github.com/fractalsynapse/assistant/blob/b43bcb7613b9d1eb2e7652fd4a2cd734a81811e9/packages/agent/src/cordis.ts)
