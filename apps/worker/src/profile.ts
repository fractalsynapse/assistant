import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { AgentDefinition } from '@fractalsynapse/agent';

export const bundledCodex = '/opt/assistant/codex-app-server';

export interface WorkerProfile {
  scope: string;
  stateDir: string;
  intervalMs: number;
  agent: AgentDefinition;
  codex: { executable: string; args: readonly string[] | undefined; home: string };
}

export async function readProfile(path: string): Promise<WorkerProfile> {
  const content = path === '--profile-env' ? process.env.ASSISTANT_WORKER_PROFILE_JSON : await readFile(path, 'utf8');
  if (!content) throw new Error('Worker profile is missing');
  const profile = fields(JSON.parse(content), 'profile',
    ['version', 'scope', 'stateDir', 'intervalMs', 'agent', 'codex']);
  if (profile.version !== 1) throw new Error('Invalid worker profile version');
  const intervalMs = profile.intervalMs ?? 5000;
  if (typeof intervalMs !== 'number' || !Number.isSafeInteger(intervalMs) || intervalMs < 50 ||
      intervalMs > 2_147_483_647) throw new Error('Invalid worker intervalMs');
  const stateDir = absolute(profile.stateDir, 'stateDir');
  const codex = fields(profile.codex, 'codex', ['auth', 'executable', 'args', 'home']);
  if (codex.auth !== 'chatgpt') throw new Error('Worker requires explicit managed ChatGPT authentication');
  return {
    scope: text(profile.scope, 'scope'),
    stateDir,
    intervalMs,
    agent: definition(profile.agent),
    codex: {
      executable: absolute(codex.executable ?? bundledCodex, 'codex executable'),
      args: codex.args === undefined ? undefined : strings(codex.args ?? [], 'codex args'),
      home: absolute(codex.home ?? join(stateDir, 'codex'), 'codex home'),
    },
  };
}

function definition(value: unknown): AgentDefinition {
  const agent = fields(value, 'agent', ['id', 'revision', 'instructions', 'source', 'capabilities']);
  if (agent.source !== 'sqlite-inbox') throw new Error('Invalid worker source');
  return {
    id: text(agent.id, 'agent id'),
    revision: text(agent.revision, 'agent revision'),
    instructions: text(agent.instructions, 'agent instructions'),
    source: agent.source,
    capabilities: strings(agent.capabilities, 'agent capabilities'),
  };
}

function fields(input: unknown, label: string, allowed: readonly string[]): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input) ||
      Object.keys(input).some((key) => !allowed.includes(key))) throw new Error('Invalid worker ' + label);
  return input as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid worker ' + label);
  return value;
}

function absolute(value: unknown, label: string): string {
  const path = text(value, label);
  if (!isAbsolute(path)) throw new Error('Worker ' + label + ' must be an absolute path');
  return path;
}

function strings(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error('Invalid worker ' + label);
  }
  return value;
}
