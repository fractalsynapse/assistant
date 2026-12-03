import { voices } from './settings.js';
import { defaultShortcut } from './shortcut-binding.js';

const options = (values: readonly string[]) => values.map((value) =>
  '<option value="' + value + '">' +
  (value === 'default' ? 'ChatGPT default' : value[0]?.toUpperCase() + value.slice(1)) + '</option>').join('');

export const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Assistant settings</title>
<style>
  :root { color-scheme: light dark; font: 17px system-ui, sans-serif; }
  body { margin: 3rem auto; max-width: 36rem; padding: 0 1.25rem; }
  h1 { font-size: 2rem; }
  label { display: block; margin: 1rem 0 .35rem; font-weight: 600; }
  select, textarea, button, input { font: inherit; padding: .5rem; }
  textarea { box-sizing: border-box; width: 100%; resize: vertical; }
  button { margin: .4rem .3rem .4rem 0; cursor: pointer; }
  .check { font-weight: 400; }
  dt { font-weight: 600; } dd { margin: 0 0 .65rem; }
</style>
<main>
  <h1>Assistant settings</h1>
  <dl>
    <dt>ChatGPT</dt><dd id="account">Loading</dd>
    <dt>Global shortcut</dt><dd id="shortcut-state">Checking</dd>
    <dt>Microphone</dt><dd id="microphone">Off</dd>
    <dt>Voice</dt><dd id="voice-state">Idle</dd>
  </dl>
  <button type="button" id="sign-in">Sign in to ChatGPT</button>
  <a id="open-sign-in" target="_blank" rel="noopener noreferrer" hidden>Open ChatGPT sign-in</a>
  <button type="button" id="sign-out" hidden>Sign out</button>
  <form id="settings">
    <label for="shortcut">Push-to-talk shortcut</label><input id="shortcut" maxlength="64" placeholder="${defaultShortcut}" required>
    <label for="voice">Voice</label><select id="voice">${options(voices)}</select>
    <label for="persona">Speaking style</label><textarea id="persona" rows="3" maxlength="500"></textarea>
    <label for="watch-minutes">Watch refresh interval in minutes</label><input id="watch-minutes" type="number" min="1" max="60">
    <label class="check"><input type="checkbox" id="paused"> Pause the assistant</label>
    <button type="submit">Save settings</button>
  </form>
  <section id="mcp-services" hidden>
    <h2>MCP services</h2>
    <form id="connect">
      <label for="mcp-url">MCP server URL</label><input id="mcp-url" type="url" maxlength="2048" required>
      <label for="mcp-token">Authentication token</label><input id="mcp-token" type="password" autocomplete="off" maxlength="4096" required>
      <label for="mcp-instructions">Agent instructions</label><textarea id="mcp-instructions" rows="3" maxlength="2000"></textarea>
      <button type="submit">Add service</button>
    </form>
    <ul id="mcp-list"></ul>
  </section>
  <section id="connections" hidden>
    <h2>Watches</h2>
    <form id="watch">
      <label for="connection">Connection</label><select id="connection" required></select>
      <label for="watched-task">Workflow or report ID</label><input id="watched-task" required>
      <button type="submit">Add watch</button><button id="disconnect" type="button">Disconnect</button>
    </form>
    <ul id="watches"></ul>
  </section>
  <p id="message" role="status"></p>
</main>
<script type="module" src="/settings.js"></script>
</html>`;

export const script = `
const field = (id) => document.getElementById(id);
const fragment = location.hash.slice(1);
if (fragment) {
  sessionStorage.setItem('assistant-settings', fragment);
  history.replaceState(null, '', '/');
}
const token = sessionStorage.getItem('assistant-settings') || '';
const valueFields = ['shortcut', 'voice', 'persona'];
let renderedServices;
async function request(path, method, body) {
  const response = await fetch(path, {
    method,
    headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const state = await response.json();
  if (!response.ok) throw new Error(state.error);
  for (const [key, id] of [['account','account'], ['shortcut','shortcut-state'], ['microphone','microphone'], ['voice','voice-state']]) {
    field(id).textContent = state.status[key] || 'Unavailable';
  }
  const signedIn = state.status.account === 'Signed in';
  const link = field('open-sign-in');
  field('sign-out').hidden = !signedIn;
  field('sign-in').hidden = signedIn || state.status.account === 'Signing out' || Boolean(state.status.loginUrl);
  link.hidden = !state.status.loginUrl;
  if (state.status.loginUrl) link.href = state.status.loginUrl;
  else link.removeAttribute('href');
  if (state.mcp) updateServices(state.mcp);
  if (state.remote) updateConnections(state.remote);
  return state.settings;
}
function updateServices(services) {
  field('mcp-services').hidden = false;
  const snapshot = JSON.stringify(services);
  if (snapshot === renderedServices) return;
  renderedServices = snapshot;
  field('mcp-list').replaceChildren(...services.map(({ id, url, instructions, unavailable }) => {
    const item = document.createElement('li');
    const name = document.createElement('div');
    name.textContent = url + (unavailable ? ' · Unavailable' : '');
    const context = document.createElement('p');
    context.textContent = instructions;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + url);
    remove.onclick = () => request('/api/mcp-services/remove', 'POST', { id })
      .then(() => { field('message').textContent = 'Removed'; }, report);
    item.append(name);
    if (instructions) item.append(context);
    item.append(remove);
    return item;
  }));
}
function updateConnections(remote) {
  field('connections').hidden = !remote.connections.length && !remote.watches.length;
  const connections = field('connection');
  const selected = connections.value;
  connections.replaceChildren(...remote.connections.map(({ id, scope, origin, mcp, unavailable }) => {
    const label = mcp ? scope + ' · ' + new URL(origin).host : scope;
    const option = new Option(unavailable ? label + ' (inactive)' : label, id);
    option.dataset.mcp = mcp ? 'true' : 'false';
    return option;
  }));
  if (remote.connections.some(({ id }) => id === selected)) connections.value = selected;
  updateDisconnect();
  field('watch').hidden = !remote.connections.length;
  field('watches').replaceChildren(...remote.watches.map(({ source, label, status }) => {
    const item = document.createElement('li');
    item.textContent = source + ' · ' + label + ' · ' + status;
    return item;
  }));
}
function updateDisconnect() {
  field('disconnect').hidden = field('connection').selectedOptions[0]?.dataset.mcp === 'true';
}
field('connection').addEventListener('change', updateDisconnect);
function report(error) { field('message').textContent = error.message; }
async function load() {
  const settings = await request('/api/settings', 'GET');
  for (const id of valueFields) field(id).value = settings[id];
  field('paused').checked = settings.paused;
  field('watch-minutes').value = settings.watchMinutes;
  setInterval(() => request('/api/settings', 'GET').catch(report), 2000);
}
field('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  const settings = Object.fromEntries([
    ...valueFields.map((id) => [id, field(id).value]),
    ['paused', field('paused').checked],
    ['watchMinutes', Number(field('watch-minutes').value)],
  ]);
  request('/api/settings', 'PUT', settings).then(() => { field('message').textContent = 'Saved'; }, report);
});
for (const action of ['sign-in', 'sign-out']) {
  field(action).addEventListener('click', () => request('/api/' + action, 'POST').catch(report));
}
field('connect').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = {
    url: field('mcp-url').value, token: field('mcp-token').value,
    instructions: field('mcp-instructions').value,
  };
  field('mcp-token').value = '';
  request('/api/mcp-services', 'POST', input).then(() => {
    field('connect').reset();
    field('message').textContent = 'Service added';
  }, report);
});
field('watch').addEventListener('submit', (event) => {
  event.preventDefault();
  request('/api/watches', 'POST', { connection: field('connection').value, task: field('watched-task').value })
    .then(() => { field('message').textContent = 'Watch added'; }, report);
});
field('disconnect').addEventListener('click', () => {
  request('/api/disconnect', 'POST', { connection: field('connection').value })
    .then(() => { field('message').textContent = 'Disconnected'; }, report);
});
load().catch(report);
`;
