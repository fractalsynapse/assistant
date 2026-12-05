import type { Context } from 'cordis';
import { AssistantState, type StateOptions } from './state.js';

declare module 'cordis' {
  interface Context { readonly assistantState: AssistantState; }
}

export function assistantStatePlugin(context: Context, options: StateOptions): void {
  const state = new AssistantState(options);
  context.provide('assistantState', state);
  context.effect(() => () => state.close());
}
