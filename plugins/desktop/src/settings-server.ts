import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { InvalidWatchSettings, type WatchService } from '../../watch/src/plugin.js';
import { InvalidMcpSettings, type McpService } from '../../mcp/src/plugin.js';
import { InvalidDesktopSettings, type DesktopSettings, type SettingsStore } from './settings.js';
import { page, script } from './settings-page.js';

interface SettingsActions {
  status(): { account: string; microphone: string; voice: string; shortcut?: string; loginUrl?: string };
  change(settings: DesktopSettings): void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  remote?: Pick<WatchService, 'status' | 'connect' | 'disconnect' | 'watch'>;
  mcp?: Pick<McpService, 'list' | 'add' | 'remove'>;
}

export async function serveSettings(store: SettingsStore, actions: SettingsActions) {
  const token = randomBytes(32).toString('base64url');
  const expected = Buffer.from('Bearer ' + token);
  let origin = '';
  let host = '';
  const server = createServer((request, response) => {
    void route(request, response).catch((error: unknown) => {
      if (response.headersSent) response.destroy();
      else if (error instanceof InvalidWatchSettings || error instanceof InvalidMcpSettings) {
        json(response, 400, { error: error.message });
      }
      else if (error instanceof InvalidDesktopSettings || error instanceof SyntaxError) {
        json(response, 400, { error: 'Invalid settings' });
      } else json(response, 503, { error: 'The local assistant could not complete that action' });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Settings server has no address');
  host = '127.0.0.1:' + address.port;
  origin = 'http://' + host;
  return {
    url: origin + '/#' + token,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('cache-control', 'no-store');
    response.setHeader('content-security-policy',
      "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    if (request.headers.host !== host) return json(response, 403, { error: 'Invalid host' });
    if (request.method === 'GET' && (request.url === '/' || request.url === '/settings.js')) {
      response.writeHead(200, { 'content-type': request.url === '/' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' });
      response.end(request.url === '/' ? page : script);
      return;
    }
    const credential = Buffer.from(request.headers.authorization ?? '');
    if (credential.length !== expected.length || !timingSafeEqual(credential, expected)) {
      return json(response, 401, { error: 'Open settings from the desktop assistant' });
    }
    if (request.method === 'GET' && request.url === '/api/settings') {
      return json(response, 200, state());
    }
    if (request.headers.origin !== origin) return json(response, 403, { error: 'Invalid origin' });
    if (request.method === 'PUT' && request.url === '/api/settings') {
      const settings = await store.update(JSON.parse(await readBody(request)));
      actions.change(settings);
      return json(response, 200, state());
    }
    if (request.method === 'POST' && request.url === '/api/sign-in') await actions.signIn();
    else if (request.method === 'POST' && request.url === '/api/sign-out') await actions.signOut();
    else if (request.method === 'POST' && request.url === '/api/mcp-services' && actions.mcp) {
      await actions.mcp.add(JSON.parse(await readBody(request)));
    } else if (request.method === 'POST' && request.url === '/api/mcp-services/remove' && actions.mcp) {
      await actions.mcp.remove(JSON.parse(await readBody(request)));
    } else if (request.method === 'POST' && request.url === '/api/connections' && actions.remote) {
      await actions.remote.connect(JSON.parse(await readBody(request)));
    } else if (request.method === 'POST' && request.url === '/api/disconnect' && actions.remote) {
      await actions.remote.disconnect(JSON.parse(await readBody(request)));
    } else if (request.method === 'POST' && request.url === '/api/watches' && actions.remote) {
      await actions.remote.watch(JSON.parse(await readBody(request)));
    }
    else return json(response, 404, { error: 'Unknown settings route' });
    json(response, 200, state());
  }

  function state() {
    return { settings: store.current, status: actions.status(), mcp: actions.mcp?.list(), remote: actions.remote?.status() };
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new SyntaxError();
  let length = 0;
  const body: Buffer[] = [];
  for await (const data of request) {
    const chunk = Buffer.from(data as Buffer);
    length += chunk.length;
    if (length > 8192) throw new SyntaxError('Settings are too large');
    body.push(chunk);
  }
  return Buffer.concat(body).toString('utf8');
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}
