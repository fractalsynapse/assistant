import type { Context } from 'cordis';
import { AgentRunner, type AgentRunnerOptions } from '../../../packages/agent/src/work/runner.js';

declare module 'cordis' {
  interface Context {
    readonly assistantRunner: AgentRunner;
  }
}

export function runnerPlugin(context: Context, options: AgentRunnerOptions): void {
  const runner = new AgentRunner(options);
  context.effect(() => () => runner.close());
  context.provide('assistantRunner', runner);
}
