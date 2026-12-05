import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

process.umask(0o077);
const base = join(homedir(), '.cache');
await mkdir(base, { recursive: true });
const directory = await mkdtemp(join(base, 'assistant-identity-test.'));
const [port = '8843', keycloakPort = '9443'] = process.argv.slice(2);
for (const value of [port, keycloakPort]) {
  if (!/^\d{4,5}$/.test(value) || Number(value) > 65535) throw new Error('Specify valid HTTPS test ports');
}
const origin = 'https://127.0.0.1:' + port;
const nonce = () => randomBytes(32).toString('base64url');
const subject = randomUUID();
const password = nonce();
const otherPassword = nonce();
const clientSecret = nonce();
const path = (name) => join(directory, name);
const run = (...args) => execFileSync('openssl', args, { cwd: directory, stdio: 'ignore' });
await mkdir(path('keycloak'));
await mkdir(path('realm'));
run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '7', '-subj', '/CN=Assistant local test root',
  '-keyout', 'ca.key', '-out', 'ca.crt');
for (const [folder, host, san] of [['.', '127.0.0.1', 'IP:127.0.0.1'], ['keycloak', 'assistant-keycloak.test', 'DNS:assistant-keycloak.test']]) {
  await writeFile(path(folder + '/extensions'), 'subjectAltName=' + san + '\nextendedKeyUsage=serverAuth\n');
  run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=' + host, '-keyout', folder + '/tls.key', '-out', folder + '/tls.csr');
  run('x509', '-req', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-in', folder + '/tls.csr',
    '-extfile', folder + '/extensions', '-days', '7', '-out', folder + '/tls.crt');
}
await writeFile(path('realm/pilot-realm.json'), JSON.stringify({
  realm: 'pilot', enabled: true, sslRequired: 'all', registrationAllowed: false,
  users: [
    { id: subject, username: 'pilot-owner', email: 'owner@example.test', firstName: 'Test', lastName: 'Owner', enabled: true, credentials: [{ type: 'password', value: password }] },
    { username: 'other-user', email: 'other@example.test', firstName: 'Test', lastName: 'Other', enabled: true, credentials: [{ type: 'password', value: otherPassword }] },
  ],
  clients: [{
    clientId: 'assistant-test', enabled: true, protocol: 'openid-connect', secret: clientSecret,
    publicClient: false, standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false,
    redirectUris: [origin + '/v1/auth/callback'], attributes: { 'pkce.code.challenge.method': 'S256' },
  }],
}));
await writeFile(path('client-secret'), clientSecret);
await writeFile(path('provider-secret'), nonce());
await writeFile(path('browser-test.json'), JSON.stringify({ origin, password, otherPassword }));
const config = {
  ASSISTANT_ORIGIN: origin,
  ASSISTANT_PORT: port,
  ASSISTANT_DEMO: '1',
  ASSISTANT_PROVIDER_SECRET: path('provider-secret'),
  ASSISTANT_TLS_CERT: path('tls.crt'),
  ASSISTANT_TLS_KEY: path('tls.key'),
  ASSISTANT_OIDC_ISSUER: 'https://assistant-keycloak.test:' + keycloakPort + '/realms/pilot',
  ASSISTANT_OIDC_CLIENT_ID: 'assistant-test',
  ASSISTANT_OIDC_OWNER_SUBJECT: subject,
  ASSISTANT_OIDC_CLIENT_SECRET: path('client-secret'),
  ASSISTANT_TEST_KEYCLOAK_FIXTURE: directory,
  ASSISTANT_TEST_KEYCLOAK_PORT: keycloakPort,
};
await writeFile(path('compose.env'), Object.entries(config).map(([key, value]) => key + '=' + JSON.stringify(value)).join('\n') + '\n');
console.log(directory);
