import { join } from 'node:path';
import type { Context } from 'cordis';
import type { AppServerOptions } from '@fractalsynapse/agent/codex';
import { openScopedAppServer } from '@fractalsynapse/agent/cordis';
import type {} from '../../mcp/src/plugin.js';
import { DesktopAccount, openBrowser } from './account.js';
import { LiveVoice } from './live-voice.js';
import { PipeWireAudio } from './audio.js';
import { RealtimeVoice, type VoiceTranscriptKind } from './realtime-voice.js';
import type { SettingsStore } from './settings.js';
import { serveSettings } from './settings-server.js';
import { DesktopShortcut, ShortcutGate } from './shortcut.js';
import { LocalTaskStore } from './task-store.js';
import { LocalTasks, type DesktopTaskProfile } from './tasks.js';
import { VoiceController } from './voice-controller.js';
import { VoiceMemory } from '../../voice/src/voice-memory.js';
import { VoiceSummarizer } from '../../voice/src/voice-summary.js';
import { CatalogVoiceRouter, classifyCatalogRequest } from './catalog-voice-router.js';
import { VoiceTextModel } from '../../voice/src/voice-text-model.js';

interface DesktopOptions {
  stateDirectory: string;
  workspace: string;
  codex: Omit<AppServerOptions, 'onRequest'>;
  settings: SettingsStore;
  registerShortcut: boolean;
  liveApiKey?: string | undefined;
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
    if (!account.managed && !options.liveApiKey) void controller?.pause().catch(report);
    else controller?.taskChanged();
  });
  context.effect(() => () => account.close());
  const audio = new PipeWireAudio((error) => { current.voice = 'Unavailable'; report(error); }, (state) => { playing = state; });
  const currentSettings = () => settings.current;
  const acceptTranscript = (text: string, kind: VoiceTranscriptKind) => controller?.transcript(text, kind);
  const voiceState = (state: string) => { current.voice = state; };
  const model = options.liveApiKey ? new VoiceTextModel(options.liveApiKey) : undefined;
  const summarizer = model ? new VoiceSummarizer(model) : undefined;
  const memory = summarizer
    ? new VoiceMemory(join(options.stateDirectory, 'voice-memory.sqlite'), (exchange) => summarizer.summarize(exchange))
    : undefined;
  const router = model ? new CatalogVoiceRouter((signal) => context.desktopMcp.task(signal).routingCatalog(),
    classifyCatalogRequest(model), () => context.desktopMcp.list().some((service) => !service.unavailable)) : undefined;
  if (router) context.effect(() => context.desktopMcp.onChange(() => router.invalidate()));
  const voice = options.liveApiKey
    ? new LiveVoice(options.liveApiKey, audio, currentSettings, acceptTranscript, voiceState, fetch, memory, report)
    : new RealtimeVoice(server, audio, currentSettings, acceptTranscript, voiceState);
  const voiceEnabled = () => !settings.current.paused && (Boolean(options.liveApiKey) || account.managed);
  const voiceControl = new VoiceController(local, voice, audio, {
    enabled: voiceEnabled,
    canStartTask: () => account.managed,
    microphone: (state) => { current.microphone = state; },
    failure(error) { current.voice = 'Unavailable'; report(error); },
    openReview: openBrowser,
  }, watches, router);
  controller = voiceControl;
  context.effect(() => async () => {
    try { await voiceControl.pause(); await voice.dispose(); }
    finally { await memory?.close(); }
  });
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
    async signOut() {
      if (!options.liveApiKey) await voiceControl.pause();
      else router?.clear();
      await account.signOut();
    },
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
      if (!voiceEnabled()) throw new Error('Voice is paused or needs an active ChatGPT sign-in');
      await voice.speak(text);
    },
    account: () => account.status,
    appServer: () => server.initialization.userAgent,
    tasks: local,
  } satisfies DesktopService);
}
