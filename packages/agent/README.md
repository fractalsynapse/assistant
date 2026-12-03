# @fractalsynapse/agent

The shared framework runs versioned agent work under a host's identity,
capabilities, and lifecycle. The host selects the source, work scope,
runtime, and durable journal. The package supports Node.js 22.13 or newer.

## Exports

| Import | Use |
| --- | --- |
| `@fractalsynapse/agent` | Work contracts, capability registry, journal, and runner. |
| `@fractalsynapse/agent/cordis` | Cordis composition of the runner and Codex App Server. |
| `@fractalsynapse/agent/codex` | App Server transport, correlated Codex turns, and device sign-in. |
| `@fractalsynapse/agent/sqlite` | Durable SQLite journal, inbox, and exclusive worker lease. |

The application's definition sets the agent ID, source name, revision,
instructions, and allowed capabilities. Give each consumer an explicit
scope and register only the capabilities its runtime may use. Use Cordis
`Context.use` with `4.0.0-rc.14` or `Context.plugin` with `4.0.0-rc.12`
and `4.0.0-rc.13` to install `runnerPlugin`. Read the service from the
root context or declare an injection in a consumer plugin.

Recover persisted work once after obtaining exclusive access to a scope.
Call `runOnce` to admit and process available work. An answer must include
the exact current request ID and run ID. Closing the Cordis context aborts
the runner and closes its App Server. An application that opens a journal
or inbox owns that store and closes it after the runner stops.

The source contract requires a commit to check input versions atomically
and to replay the previous result for the same operation ID. This lets the
runner recover from process loss or an ambiguous commit response without
applying a second write. The host owns approval policy, data validation,
and the credentials and permissions used to reach its services.

Both the source and runtime are replaceable. Use the App Server adapter
when the host needs Codex. Keep a project's tool access and execution
policy at the host seam. For the runnable TypeScript consumer and downstream
checks, see the [project evidence](https://github.com/fractalsynapse/assistant/blob/main/docs/foundation-evidence.md).
