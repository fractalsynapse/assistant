import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { join } from 'node:path';
import { Context } from 'cordis';
import { assistantStatePlugin } from '../../../plugins/assistant-server/src/plugin.js';
import { acquireWorkerLease } from '../../../plugins/journal/src/database.js';
import { mcpPlugin } from '../../../plugins/mcp/src/plugin.js';
import { FileMcpVault } from '../../../plugins/mcp/src/file-vault.js';
import { mobileVoicePlugin } from '../../../plugins/assistant-server/src/mobile-voice.js';
import { spokenRepliesPlugin } from '../../../plugins/assistant-server/src/voice-reply.js';
import { voiceBrokerPlugin } from '../../../plugins/assistant-server/src/voice-broker.js';
import { identityPlugin } from '../../../plugins/identity/src/plugin.js';
import { KeycloakIdentity } from '../../../plugins/identity/src/keycloak.js';
import { assistantGateway } from './gateway.js';

async function secret(name: string): Promise<string> {
  const path = process.env[name];
  if (!path) throw new Error('Configure ' + name);
  const value = (await readFile(path, 'utf8')).trim();
  if (value.length < 24 || value.length > 256) throw new Error('Use a generated secret in ' + name);
  return value;
}

async function main(): Promise<void> {
  process.umask(0o077);
  const base = new URL(process.env.ASSISTANT_ORIGIN ?? 'https://127.0.0.1:8443');
  if (base.protocol !== 'https:' || base.origin + '/' !== base.href) throw new Error('Use an HTTPS origin');
  const directory = process.env.ASSISTANT_STATE_DIR ?? '/data';
  const { ASSISTANT_OIDC_ISSUER: issuer, ASSISTANT_OIDC_CLIENT_ID: client, ASSISTANT_OIDC_OWNER_SUBJECT: subject,
    ASSISTANT_OIDC_CLIENT_SECRET_FILE: secretFile } = process.env;
  if ((issuer || client || subject || secretFile) && !(issuer && client && subject && secretFile)) {
    throw new Error('Configure the Keycloak issuer, client ID, client secret file and owner subject together');
  }
  const identity = issuer && subject ? { issuer, subject } : undefined;
  const [owner, provider, cert, key] = await Promise.all([
    identity ? undefined : secret('ASSISTANT_OWNER_FILE'), secret('ASSISTANT_PROVIDER_FILE'),
    readFile(process.env.ASSISTANT_CERT_FILE ?? '/run/assistant/tls.crt'),
    readFile(process.env.ASSISTANT_TLS_KEY_FILE ?? '/run/assistant/tls.key'),
  ]);
  if (owner === provider) throw new Error('Configure separate owner and provider credentials');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const release = acquireWorkerLease(join(directory, 'assistant-lock.sqlite'));
  const root = new Context();
  const demo = process.env.ASSISTANT_DEMO === '1';
  try {
    if (identity && client) {
      const adapter = await KeycloakIdentity.discover({
        issuer: identity.issuer, client, secret: await secret('ASSISTANT_OIDC_CLIENT_SECRET_FILE'),
        redirect: new URL('/v1/auth/callback', base).href,
      });
      await root.use(identityPlugin, { adapter, subject: identity.subject });
    }
    await root.use(assistantStatePlugin, { path: join(directory, 'assistant.sqlite'), provider, ...(owner ? { owner } : {}), ...(identity ? { identity } : {}), allowFixture: demo });
    await root.use(mcpPlugin, { path: join(directory, 'mcp.sqlite'), vault: new FileMcpVault(join(directory, 'credentials')) });
    const state = root.assistantState;
    const voiceFile = process.env.ASSISTANT_LIVE_KEY_FILE;
    if (voiceFile) {
      const keyFile = (await readFile(voiceFile, 'utf8')).trim();
      const apiKey = /^(?:OPENAI_API_KEY=)?(sk-[A-Za-z0-9_-]+)$/.exec(keyFile)?.[1];
      if (!apiKey) throw new Error('Configure a valid Live API key file');
      await root.use(voiceBrokerPlugin, { state, key: apiKey, memoryPath: join(directory, 'voice-memory.sqlite'),
        diagnostics: process.env.ASSISTANT_VOICE_DIAGNOSTICS === '1' });
      await root.use(spokenRepliesPlugin, { state, key: apiKey });
      await root.use(mobileVoicePlugin, { state, key: apiKey, memory: root.assistantVoiceMemory });
    }
    if (demo) {
      state.register({ name: 'Scripted provider', version: '1' });
      state.receive({ id: 'demo-question-v1', task: { id: 'demo-handoff', revision: 1, title: 'Desktop-to-phone test task',
        status: 'waiting', question: { id: 'demo-color', text: 'Which color do you prefer, green or blue?' } } });
    } else {
      state.retireDemo();
    }
    const server = createServer({ cert, key }, assistantGateway(state, root.desktopMcp, () => base.origin,
      voiceFile ? root.voiceBroker : undefined, voiceFile ? root.spokenReplies : undefined,
      voiceFile ? root.mobileVoice : undefined, identity ? root.sharedIdentity : undefined));
    server.listen(8443, '0.0.0.0');
    await once(server, 'listening');
    console.log('Assistant ready at ' + base.origin);
    await new Promise<void>((resolve) => {
      const stop = () => {
        server.close(() => resolve());
        server.closeAllConnections();
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  } finally {
    try { await root.fiber.dispose(); } finally { release(); }
  }
}

void main().catch((error: unknown) => {
  console.error('Assistant startup failed' + (error instanceof Error ? '. ' + error.message : '.'));
  process.exitCode = 1;
});
