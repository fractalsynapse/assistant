import { lstat, readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { parseArgs } from 'node:util';
import { Context } from 'cordis';
import { AssistantClient } from '../../../plugins/assistant-server/src/client.js';
import { openBrowser } from '../../../plugins/desktop/src/account.js';
import { UbuntuVoiceApplet } from '../../../plugins/workstation/src/applet.js';
import { enrollWorkstation } from '../../../plugins/workstation/src/enrollment.js';
import { UbuntuEnrollmentPrompt } from '../../../plugins/workstation/src/enrollment-prompt.js';
import { workstationVoicePlugin } from '../../../plugins/workstation/src/voice-plugin.js';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { origin: { type: 'string' }, session: { type: 'string' },
    pair: { type: 'boolean' }, name: { type: 'string' }, shortcut: { type: 'string', default: 'F12' }, 'no-applet': { type: 'boolean' } } });
  if (!values.origin || !values.session) throw new Error('Use --origin and --session with a private device-session file');
  if (values.pair) {
    const existing = await lstat(values.session).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing) throw new Error('Choose a new session file for pairing');
    const prompt = new UbuntuEnrollmentPrompt();
    try {
      await enrollWorkstation({ origin: values.origin, name: values.name ?? ('Ubuntu · ' + hostname()).slice(0, 80),
        sessionFile: values.session,
        openBrowser: (url) => openBrowser(url).catch(() => console.error('Open the approval link manually.')),
        report(details) {
          console.log('Device code ' + details.code + '\nApproval link ' + details.url);
          prompt.show(details);
        } });
    } finally { prompt.close(); }
    console.log('Ubuntu device connected. Start desktop voice with this session file.');
    return;
  }
  const token = (await readFile(values.session, 'utf8')).trim();
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) throw new Error('Invalid Assistant device session');
  const client = new AssistantClient(values.origin, { cookie: '__Host-assistant=' + token });
  const context = new Context();
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  let applet: UbuntuVoiceApplet | undefined;
  try {
    await context.use(workstationVoicePlugin, { client, report: (message) => { console.log(message); applet?.status(message); },
      provider: (online) => applet?.provider(online) });
    const voice = context.workstationVoice;
    if (!values['no-applet']) applet = new UbuntuVoiceApplet({
      capture: (enabled) => voice.setCapture(enabled),
      speech: (enabled) => voice.setSpeech(enabled),
      inbox: () => { void openBrowser(client.origin + '/#inbox').catch(() => console.error('Could not open Assistant inbox')); },
      settings: () => { void openBrowser(client.origin + '/#settings').catch(() => console.error('Could not open Assistant settings')); },
      quit: interrupt,
    }, () => {
      console.error('Ubuntu status applet unavailable');
      process.exitCode = 1;
      interrupt();
    });
    await voice.run(values.shortcut, stop.signal);
  } finally {
    applet?.close();
    try { await context.fiber.dispose(); }
    finally {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  }
}

void main().catch((error: unknown) => {
  console.error('Assistant desktop voice: ' + (error instanceof Error ? error.message : 'Startup failed'));
  process.exitCode = 1;
});
