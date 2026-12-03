import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { requireServiceAccess } from './http-access.js';

export async function useMcpClient<T>(endpoint: URL, authorization: string, signal: AbortSignal,
                                      http: typeof fetch, action: (client: Client) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { authorization } },
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== endpoint.href) throw new Error('MCP endpoint changed');
      const active = init?.signal ? AbortSignal.any([signal, init.signal]) : signal;
      return requireServiceAccess(await http(input, { ...init, signal: active, redirect: 'error' }));
    },
  });
  const client = new Client({ name: 'assistant-desktop', version: '0.1.0' });
  try {
    await client.connect(transport, { signal });
    return await action(client);
  } finally {
    await client.close();
  }
}

export function mcpUrl(value: string): URL {
  const url = new URL(value);
  const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS MCP endpoint URL');
  }
  return url;
}
