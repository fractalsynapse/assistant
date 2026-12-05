import type { Context } from 'cordis';
import type { AssistantClient } from '../../assistant-server/src/client.js';
import { WorkstationVoice } from './desktop-voice.js';

declare module 'cordis' {
  interface Context { readonly workstationVoice: WorkstationVoice; }
}

export function workstationVoicePlugin(context: Context, options: { client: AssistantClient; report: (message: string) => void; provider?: (online: boolean) => void }): void {
  const voice = new WorkstationVoice(options.client, options.report, options.provider);
  context.provide('workstationVoice', voice);
  context.effect(() => () => voice.close());
}
