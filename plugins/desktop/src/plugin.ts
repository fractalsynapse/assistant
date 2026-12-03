import { join } from 'node:path';
import type { Context } from 'cordis';
import type { AppServerOptions } from '@fractalsynapse/agent/codex';
import { openScopedAppServer } from '@fractalsynapse/agent/cordis';
import type {} from '../../mcp/src/plugin.js';
import { DesktopAccount, openBrowser } from './account.js';
import { PipeWireAudio } from './audio.js';
import { RealtimeVoice } from './realtime-voice.js';
import type { SettingsStore } from './settings.js';
import { serveSettings } from './settings-server.js';
import { DesktopShortcut, ShortcutGate } from './shortcut.js';
import { LocalTaskStore } from './task-store.js';
import { LocalTasks, type DesktopTaskProfile } from './tasks.js';
import { VoiceController } from './voice-controller.js';

interface DesktopOptions {
  stateDirectory: string;
  workspace: string;
  codex: Omit<AppServerOptions, 'onRequest'>;
  settings: SettingsStore;
  registerShortcut: boolean;
  taskProfile?: DesktopTaskProfile | undefined;
  report?: (error: Error) => void;
}

interface DesktopService {
  settingsUrl: string;
  openSettings(): Promise<void>;
  announce(text: string): Promise<void>;
  account(): string;
  appServer(): string;
  tasks: LocalTasks;
}

declare module 'cordis' {
  interface Context {
    readonly desktopAssistant: DesktopService;
  }
}

export const desktopPlugin = { inject: ['desktopWatches', 'desktopMcp'], apply: startDesktop };

async function startDesktop(context: Context, options: DesktopOptions): Promise<void> {
  let tasks: LocalTasks | undefined;
  let controller: VoiceController | undefined;
  const report = options.report ?? (() => {});
  const server = await openScopedAppServer(context, {
    ...options.codex,
    experimentalApi: true,
    onRequest(message, signal) {
      if (!tasks) throw new Error('Local task service is starting');
      return tasks.request(message, signal);
    },
  });
  const settings = options.settings;
  const watches = context.desktopWatches;
  context.effect(() => watches.onChange(() => controller?.taskChanged()));
  const store = new LocalTaskStore(join(options.stateDirectory, 'tasks.sqlite'));
  context.effect(() => () => store.close());
  const local = new LocalTasks(server, store, options.workspace, (task) => controller?.taskChanged(task), {
    mcp: context.desktopMcp, profile: options.taskProfile,
  });
  tasks = local;
  context.effect(() => async () => {
    await Promise.allSettled([local.close(), server.close()]);
  });
  const current = { voice: 'Idle', microphone: 'Off', shortcut: 'Inactive' };
  let playing = false;
  const account = new DesktopAccount(server, () => {
    local.setConversationOwner(account.principal);
    if (!account.managed) void controller?.pause().catch(report);
    else controller?.taskChanged();
  });
  context.effect(() => () => account.close());
  const audio = new PipeWireAudio((error) => { current.voice = 'Unavailable'; report(error); }, (state) => { playing = state; });
  const voice = new RealtimeVoice(
    server, audio, () => settings.current,
    (text, kind) => controller?.transcript(text, kind),
    (state) => { current.voice = state; },
  );
  const voiceControl = new VoiceController(local, voice, audio, {
    enabled: () => account.managed && !settings.current.paused,
    microphone: (state) => { current.microphone = state; },
    failure(error) { current.voice = 'Unavailable'; report(error); },
    openReview: openBrowser,
  }, watches);
  controller = voiceControl;
  context.effect(() => async () => { await voiceControl.pause(); await voice.dispose(); });
  const gate = new ShortcutGate((held, close) => {
    if (held) voiceControl.press();
    else if (close === 'released') voiceControl.release();
    else voiceControl.cancelCapture();
  });
  const shortcut = new DesktopShortcut(gate, (state) => { current.shortcut = state; });
  const register = () => void shortcut.register(settings.current.shortcut).catch((error: Error) => {
    current.shortcut = 'Keyboard shortcut unavailable';
    report(error);
  });
  if (options.registerShortcut) register();
  context.effect(() => () => shortcut.close());
  let previous = settings.current;
  const page = await serveSettings(settings, {
    status: () => ({
      ...current, voice: playing ? 'Speaking' : current.voice, account: account.status,
      ...(account.loginUrl ? { loginUrl: account.loginUrl } : {}),
    }),
    change(next) {
      if (options.registerShortcut && (next.shortcut !== previous.shortcut || shortcut.retryable)) register();
      if (next.paused) watches.pause();
      else if (previous.paused || next.watchMinutes !== previous.watchMinutes) void watches.resume().catch(report);
      if (next.paused || next.voice !== previous.voice || next.persona !== previous.persona) {
        void voiceControl.pause().catch(report).finally(() => { if (!next.paused) voiceControl.taskChanged(); });
      } else voiceControl.taskChanged();
      previous = next;
    },
    signIn: () => account.signIn(),
    async signOut() { await voiceControl.pause(); await account.signOut(); },
    remote: watches,
    mcp: context.desktopMcp,
  });
  context.effect(() => () => page.close());
  await account.refresh().catch(report);
  if (!settings.current.paused) void watches.resume().catch(report);

  context.provide('desktopAssistant', {
    settingsUrl: page.url,
    openSettings: () => openBrowser(page.url),
    async announce(text: string) {
      if (!account.managed || settings.current.paused) throw new Error('Voice needs an active ChatGPT sign-in');
      await voice.speak(text);
    },
    account: () => account.status,
    appServer: () => server.initialization.userAgent,
    tasks: local,
  } satisfies DesktopService);
}
