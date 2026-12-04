import { isRecord } from '../../codex/src/protocol.js';

/** Small stateless text requests used by the Live desktop adapter. */
export class VoiceTextModel {
  constructor(private readonly key: string, private readonly request: typeof fetch = fetch) {}

  async evaluate(name: string, instructions: string, input: unknown,
                 properties: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const response = await this.request('https://api.openai.com/v1/responses', {
      method: 'POST', signal, redirect: 'error',
      headers: { authorization: 'Bearer ' + this.key, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.6-luna', store: false, max_output_tokens: 180, instructions, input: JSON.stringify(input),
        text: { format: { type: 'json_schema', name, strict: true, schema: {
          type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
        } } },
      }),
    });
    if (!response.ok) throw new Error('Voice text request returned HTTP ' + response.status);
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.output)) return;
    for (const item of body.output) {
      if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue;
      const text = item.content.find((part: unknown) => isRecord(part) && part.type === 'output_text');
      if (!isRecord(text) || typeof text.text !== 'string') continue;
      try { return JSON.parse(text.text) as unknown; } catch { /* Ignore malformed model payloads. */ }
    }
  }
}
