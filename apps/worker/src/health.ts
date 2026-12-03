import { createServer } from 'node:http';
import { once } from 'node:events';

export async function serveHealth(value: string | undefined, ready: () => boolean): Promise<() => Promise<void>> {
  if (!value) return async () => {};
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid worker PORT');
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/health') {
      response.writeHead(404).end();
      return;
    }
    const available = ready();
    response.writeHead(available ? 200 : 503, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ready: available }));
  });
  server.listen(port, '0.0.0.0');
  await once(server, 'listening');
  return () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
