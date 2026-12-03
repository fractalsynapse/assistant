import type { AgentCapability, CapabilityContext, JsonValue, ToolDescription } from './contracts.js';

export class CapabilityRegistry {
  readonly #registered = new Map<string, AgentCapability>();

  constructor(capabilities: readonly AgentCapability[]) {
    for (const capability of capabilities) {
      if (!capability.name.trim() || this.#registered.has(capability.name)) {
        throw new Error('Capability names must be nonempty and unique');
      }
      this.#registered.set(capability.name, capability);
    }
  }

  bind(names: readonly string[]) {
    const allowed = new Map<string, AgentCapability>();
    for (const name of names) {
      const capability = this.#registered.get(name);
      if (!capability || allowed.has(name)) throw new Error('Invalid capability selection: ' + name);
      allowed.set(name, capability);
    }
    const descriptions: readonly ToolDescription[] = [...allowed.values()].map(
      ({ name, description, inputSchema }) => ({ name, description, inputSchema }),
    );
    return { descriptions, invoke: this.#invoke.bind(this, allowed) };
  }

  async #invoke(
    allowed: ReadonlyMap<string, AgentCapability>,
    context: CapabilityContext,
    name: string,
    input: unknown,
  ): Promise<JsonValue> {
    context.signal.throwIfAborted();
    const capability = allowed.get(name);
    if (!capability) throw new Error('Capability unavailable: ' + name);
    const parsed = capability.parse(input);
    if (!await capability.authorize(context, parsed)) throw new Error('Capability denied: ' + name);
    context.signal.throwIfAborted();
    const result = await capability.invoke(context, parsed);
    return capability.parseResult(result);
  }
}
