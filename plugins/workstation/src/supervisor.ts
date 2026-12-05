import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { switchProviderExit, type WorkstationChannel } from './release-channel.js';

interface Run {
  ready: Promise<boolean>;
  done: Promise<number | null>;
  stop(): void;
}

export class ProviderSupervisor {
  constructor(
    private readonly channel: WorkstationChannel,
    private readonly initial: string,
    private readonly config: string,
    private readonly log: (message: string) => void,
    private readonly healthTimeoutMs = 25_000,
  ) {}

  async run(signal: AbortSignal): Promise<void> {
    let { active, rejected } = await this.channel.select();
    let running = this.#start(active, signal);
    while (!signal.aborted) {
      const exit = await running.done;
      if (signal.aborted) return;
      if (exit !== switchProviderExit) throw new Error('Workstation provider exited');
      let sequence: number | undefined;
      try {
        const candidate = await this.channel.candidate(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
        if (!candidate) throw new Error('No eligible workstation update');
        sequence = candidate.sequence;
        await this.channel.stage(candidate, AbortSignal.any([signal, AbortSignal.timeout(90_000)]));
        const trial = this.#start(sequence, signal);
        const deadline = new AbortController();
        const healthy = await Promise.race([
          trial.ready, delay(this.healthTimeoutMs, false, { signal: deadline.signal }),
        ]);
        deadline.abort();
        if (healthy && !signal.aborted) {
          try { await this.channel.save({ active: sequence, rejected }); }
          catch (error) { trial.stop(); await trial.done; throw error; }
          active = sequence;
          running = trial;
          this.log('Workstation update accepted');
          continue;
        }
        trial.stop();
        await trial.done;
        throw new Error('Workstation update failed its connection check');
      } catch {
        if (signal.aborted) return;
        if (sequence) {
          rejected = sequence;
          await this.channel.save({ active, rejected });
        }
        this.log('Resuming the previous workstation release');
        await delay(2500, undefined, { signal }).catch(() => {});
        if (signal.aborted) return;
        running = this.#start(active, signal);
      }
    }
    await running.done;
  }

  #start(sequence: number, signal: AbortSignal): Run {
    const path = sequence ? this.channel.executable(sequence) : this.initial;
    const child = spawn(path, ['--config', this.config, '--supervised', '--release-sequence', String(sequence)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const stop = () => { child.kill(); };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    const lines = createInterface({ input: child.stdout });
    let settled: (ready: boolean) => void = () => {};
    const ready = new Promise<boolean>((resolve) => { settled = resolve; });
    lines.on('line', (line) => {
      this.log(line);
      if (line === 'Workstation connected') settled(true);
    });
    const done = new Promise<number | null>((resolve) => {
      child.once('error', () => { settled(false); resolve(null); });
      child.once('close', (code) => {
        signal.removeEventListener('abort', stop);
        settled(false);
        resolve(code);
      });
    });
    return { ready, done, stop };
  }
}
