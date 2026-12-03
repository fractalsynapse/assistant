import { constants } from 'node:fs';
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { mouseButtons, type DesktopSettings } from './settings.js';

const devices = '/dev/input/by-id';

/** Linux x86-64 input_event records, with a partial record retained across reads. */
export class MouseGate {
  #partial: Buffer = Buffer.alloc(0);
  #pressed: number | undefined;
  #desynchronized = false;

  constructor(
    private readonly selected: () => DesktopSettings['button'],
    private readonly change: (held: boolean) => void,
  ) {}

  receive(chunk: Buffer): void {
    const data = Buffer.concat([this.#partial, chunk]);
    let offset = 0;
    for (; offset + 24 <= data.length; offset += 24) {
      const type = data.readUInt16LE(offset + 16);
      const code = data.readUInt16LE(offset + 18);
      const value = data.readInt32LE(offset + 20);
      if (type === 0 && code === 3) {
        this.#desynchronized = true;
        this.release();
      } else if (type === 0 && code === 0) {
        this.#desynchronized = false;
      }
      if (type !== 1 || this.#desynchronized) continue;
      if (value === 0 && code === this.#pressed) this.release();
      if (value === 1 && this.#pressed === undefined && code === mouseButtons[this.selected()]) {
        this.#pressed = code;
        this.change(true);
      }
    }
    this.#partial = data.subarray(offset);
  }

  release(): void {
    if (this.#pressed === undefined) return;
    this.#pressed = undefined;
    this.change(false);
  }

  reset(): void {
    this.release();
    this.#partial = Buffer.alloc(0);
    this.#desynchronized = false;
  }
}

export function watchMouse(
  requested: string | undefined,
  gate: MouseGate,
  status: (message: string) => void,
): () => Promise<void> {
  const stop = new AbortController();
  const running = readEvents(requested, gate, status, stop.signal);
  return async () => {
    stop.abort();
    await running.catch(() => undefined);
  };
}

async function readEvents(
  requested: string | undefined, gate: MouseGate, status: (message: string) => void, signal: AbortSignal,
): Promise<void> {
  const frame = Buffer.alloc(24 * 64);
  while (!signal.aborted) {
    let path: string | undefined;
    try {
      path = await resolveMouse(requested);
      signal.throwIfAborted();
      // A blocking evdev read can keep a Node worker alive after the stream is destroyed.
      await using device = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
      status('Ready');
      while (!signal.aborted) {
        let bytesRead = 0;
        try {
          ({ bytesRead } = await device.read(frame, 0, frame.length, null));
          if (!bytesRead) throw new Error('Mouse disconnected');
        } catch (error) {
          if (errorCode(error) !== 'EAGAIN' && errorCode(error) !== 'EWOULDBLOCK') throw error;
          await delay(12, undefined, { signal });
        }
        if (bytesRead && !signal.aborted) gate.receive(frame.subarray(0, bytesRead));
      }
    } catch (error) {
      if (signal.aborted) break;
      const code = errorCode(error);
      status(code === 'EACCES' || code === 'EPERM' ? 'Read permission required for ' + (path ?? '/dev/input') :
        error instanceof Error ? error.message : 'Mouse unavailable');
    } finally {
      gate.reset();
    }
    if (!signal.aborted) await delay(2500, undefined, { signal }).catch(() => undefined);
  }
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

async function resolveMouse(requested: string | undefined): Promise<string> {
  let selected = requested;
  if (!selected) {
    const found = (await readdir(devices)).filter((name) => name.endsWith('-event-mouse'));
    if (found.length !== 1) throw new Error('Select one mouse event device with --mouse');
    selected = join(devices, found[0]!);
  }
  const path = await realpath(selected);
  if (!/^\/dev\/input\/event\d+$/.test(path) || !(await stat(path)).isCharacterDevice()) {
    throw new Error('Select a Linux mouse event device');
  }
  const caps = await readFile('/sys/class/input/' + basename(path) + '/device/capabilities/key', 'utf8');
  const keys = caps.trim().split(/\s+/).reduce((mask, word) => (mask << 64n) | BigInt('0x' + word), 0n);
  const left = 1n << 0x110n;
  if ((keys & (left - 1n)) || !(keys & left)) throw new Error('Select a mouse-only event device');
  return path;
}
