export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;
export interface JsonObject { readonly [name: string]: JsonValue }

export interface AgentDefinition {
  id: string;
  revision: string;
  source: string;
  instructions: string;
  capabilities: readonly string[];
}

export interface AgentInput {
  key: string;
  version: string;
}

export interface AgentBatch {
  inputs: readonly AgentInput[];
  data: JsonValue;
}

export interface AgentCommit {
  operationId: string;
  batch: AgentBatch;
  result: JsonValue;
}

export interface AgentSource {
  readonly name: string;
  scan(signal: AbortSignal): Promise<readonly AgentBatch[]>;
  /** Check the saved inputs atomically and replay prior receipts by operation ID. */
  commit(work: AgentCommit, signal: AbortSignal): Promise<'committed' | 'stale'>;
}

export interface HumanRequest {
  id: string;
  question: string;
  choices?: readonly string[];
}

export interface HumanReply {
  requestId: string;
  value: string;
}

export interface ToolDescription {
  name: string;
  description: string;
  inputSchema: JsonObject;
}

export interface AgentWork {
  runId: string;
  instructions: string;
  batch: AgentBatch;
  reply?: HumanReply;
  capabilities: readonly ToolDescription[];
  invoke(name: string, input: unknown): Promise<JsonValue>;
  signal: AbortSignal;
}

export type AgentDecision =
  | { kind: 'ready'; result: JsonValue }
  | { kind: 'waiting'; question: string; choices?: readonly string[] };

export interface AgentRuntime {
  run(work: AgentWork): Promise<AgentDecision>;
}

export interface CapabilityContext {
  scope: string;
  runId: string;
  inputs: readonly AgentInput[];
  signal: AbortSignal;
}

export interface AgentCapability extends ToolDescription {
  parse(input: unknown): JsonValue;
  authorize(context: CapabilityContext, input: JsonValue): boolean | Promise<boolean>;
  invoke(context: CapabilityContext, input: JsonValue): unknown | Promise<unknown>;
  parseResult(value: unknown): JsonValue;
}
