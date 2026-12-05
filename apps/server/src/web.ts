import { readFileSync } from 'node:fs';
import { css } from './web-style.js';
import { connectAssets } from './connect-web.js';
import { browserVoice } from './browser-voice.js';
import { voices } from '../../../plugins/voice/src/preferences.js';

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fractal Synapse Assistant</title><link rel="icon" href="/assistant-logo.png"><link rel="stylesheet" href="/assets/assistant-theme.css"><link rel="stylesheet" href="/app.css"><script src="/app.js" defer></script></head>
<body><header><div><h1 class="wordmark"><img src="/assistant-logo.png" alt=""> Assistant</h1><p id="status" aria-live="polite"></p></div></header>
<main>
<section id="login" hidden><h2>Sign in</h2><p><a class="sign-in-link" id="keycloak" href="/v1/auth/start" hidden>Sign in with Keycloak</a></p><form id="sign-in" hidden>
<label>Device name <input name="device" autocomplete="off" maxlength="80" required></label>
<label>Owner passcode <input name="passcode" type="password" autocomplete="current-password" maxlength="256" required></label>
<button>Sign in</button></form></section>
<div id="shared" hidden>
<nav aria-label="Assistant"><a href="#inbox" data-pane="inbox" aria-current="page">Inbox</a><a href="#settings" data-pane="settings-pane">Settings</a><a href="#connections" data-pane="connections-pane">Connections</a><a href="#devices" data-pane="devices-pane">Devices</a></nav>
<div class="panes">
<section id="inbox"><h2>Task inbox</h2><div id="tasks"></div><p id="voice-status" role="status"></p></section>
<section id="settings-pane" hidden><h2>Shared settings</h2><form id="settings">
<label>Persona <textarea name="persona" rows="3" maxlength="500"></textarea></label>
<label>Voice <select name="voice">${voices.map((voice) => '<option>' + voice + '</option>').join('')}</select></label>
<label>Watch interval in minutes <input name="watchMinutes" type="number" min="1" max="60" required></label>
<label class="check"><input name="memoryEnabled" type="checkbox"> Remember conversations</label>
<div class="actions"><button>Save settings</button><button id="reload" type="button" class="quiet">Reload</button></div></form></section>
<section id="connections-pane" hidden><h2>Connections</h2><h3>MCP services</h3><div id="connections"></div><form id="connection">
<label>Server URL <input name="url" type="url" required></label>
<label>Access token <input name="token" type="password" autocomplete="off" required></label>
<label>Agent instructions <textarea name="instructions" rows="2" maxlength="2000"></textarea></label>
<button>Add service</button></form><h3>Codex providers</h3><div id="providers"></div></section>
<section id="devices-pane" hidden><h2>Devices</h2><div id="devices"></div></section>
</div></div><p id="error" role="alert"></p></main></body></html>`;

const script = `
const byId = (id) => document.getElementById(id);
const form = byId('settings');
let profile;
let dirty = false;
let stream;
let loading;
function message(text = '') { byId('error').textContent = text; }
async function api(path, method = 'GET', body) {
  const response = await fetch('/v1' + path, { method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  if (!response.ok) {
    const data = await response.json();
    throw Object.assign(new Error(data.error), { status: response.status });
  }
  if (response.status === 200) return response.json();
}
function node(tag, text) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  return item;
}
function button(label, action) {
  const item = node('button', label);
  item.type = 'button';
  item.className = 'quiet';
  item.onclick = () => run(action, item);
  return item;
}
function list(id, items, empty, render) {
  byId(id).replaceChildren(...(items.length ? items.map(render) : [node('p', empty)]));
}
function row(label, ...actions) {
  const item = node('div');
  item.className = 'item';
  item.append(node('strong', label), ...actions);
  return item;
}
let taskSignature = '';
function showTasks(snapshot) {
  if (capture || byId('tasks').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const signature = JSON.stringify([snapshot.tasks, snapshot.assignedTaskIds, snapshot.voiceAvailable]);
  if (signature === taskSignature) return;
  taskSignature = signature;
  list('tasks', snapshot.tasks, 'No tasks yet.', (task) => {
    const item = node('article');
    const status = node('p', task.status === 'waiting' ? 'Needs you' : task.status);
    status.className = 'task-state';
    item.className = task.status;
    item.append(status, node('strong', task.title));
    if (task.question) {
      item.append(node('p', task.question.text));
      if (snapshot.assignedTaskIds.includes(task.id)) item.append(replyControls(task, snapshot.voiceAvailable));
    }
    if (task.result) item.append(node('p', task.result));
    return item;
  });
  byId('voice-status').textContent = snapshot.voiceAvailable && !voiceSupport()
    ? 'This browser requires trusted HTTPS for microphone access. You can type task answers.' : '';
}
function operationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('');
}
function replyControls(task, voiceAvailable) {
  const question = { taskId: task.id, questionId: task.question.id, revision: task.revision };
  const panel = node('div');
  panel.className = 'reply';
  const label = node('label', 'Answer');
  const input = node('input');
  input.maxLength = 1500;
  input.placeholder = 'Type an answer';
  label.append(input);
  const send = button('Send answer', async () => {
    const text = input.value.trim();
    if (!text) throw new Error('Enter your answer first');
    await api('/tasks/answer', 'POST', { ...question, id: operationId(), text });
    input.value = '';
  });
  input.addEventListener('blur', () => setTimeout(() => refresh(), 0));
  panel.append(label, send);
  if (voiceAvailable && voiceSupport()) panel.append(voiceButton(question));
  return panel;
}
function show(snapshot, force) {
  byId('login').hidden = true;
  byId('shared').hidden = false;
  byId('status').textContent = 'Connected · ' + (snapshot.devices.find((device) => device.id === snapshot.sessionId)?.name || 'This device');
  if (!dirty || force) {
    profile = snapshot.profile;
    for (const name of ['persona', 'voice', 'watchMinutes']) form.elements[name].value = profile[name];
    form.elements.memoryEnabled.checked = profile.memoryEnabled;
    dirty = false;
  }
  showTasks(snapshot);
  list('providers', snapshot.providers, 'No providers registered.', ({id, name, version, status}) => row(name + ' · ' + (status || version),
    ...(status === 'revoked' ? [] : [button('Revoke provider', () => api('/providers/revoke', 'POST', { id }))])));
  list('devices', snapshot.devices, 'No active devices.', ({id, name}) =>
    row(name + (id === snapshot.sessionId ? ' (this device)' : ''), button(id === snapshot.sessionId ? 'Sign out' : 'Revoke',
      () => api('/devices/revoke', 'POST', { id }))));
  list('connections', snapshot.connections, 'No MCP services configured.', ({id, url, status, toolCount}) =>
    row(url + ' · ' + (toolCount === undefined ? status : toolCount + ' tools'),
      button('Check', () => api('/mcp/check', 'POST', {id})), button('Remove', () => api('/mcp/remove', 'POST', {id}))));
  if (!stream) {
    stream = new EventSource('/v1/events?after=' + snapshot.cursor);
    stream.addEventListener('changed', () => refresh());
    stream.addEventListener('revoked', () => signedOut());
    stream.onerror = () => refresh();
  }
}
function signedOut() {
  releaseVoice(true);
  stream?.close(); stream = undefined;
  dirty = false; profile = undefined;
  byId('login').hidden = false;
  byId('shared').hidden = true;
  byId('status').textContent = 'Sign in to see shared settings and tasks.';
}
async function refresh(force = false) {
  while (loading) await loading;
  loading = api('/snapshot').then((view) => show(view, force), (error) => {
    if (error.status === 401) signedOut(); else message(error.message);
  });
  try { await loading; } finally { loading = undefined; }
}
async function run(action, control) {
  message();
  if (control) control.disabled = true;
  try { await action(); await refresh(true); }
  catch (error) { message(error.message); }
  finally { if (control) control.disabled = false; }
}
byId('sign-in').onsubmit = (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  void run(async () => { await api('/sessions', 'POST', body); event.target.reset(); }, event.submitter);
};
form.oninput = () => { dirty = true; };
form.onsubmit = (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(form));
  void run(() => api('/settings', 'PUT', { ...body, watchMinutes: Number(body.watchMinutes),
    memoryEnabled: form.elements.memoryEnabled.checked, revision: profile.revision }), event.submitter);
};
byId('reload').onclick = () => refresh(true);
byId('connection').onsubmit = (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  void run(async () => { await api('/mcp', 'POST', body); event.target.reset(); }, event.submitter);
};
${browserVoice}
function navigate() {
  const links = [...document.querySelectorAll('[data-pane]')];
  const current = links.find((link) => link.hash === location.hash) || links[0];
  for (const link of links) {
    byId(link.dataset.pane).hidden = link !== current;
    if (link === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (current.dataset.pane !== 'inbox') releaseVoice(true);
}
window.addEventListener('hashchange', navigate);
async function start() {
  navigate();
  const { mode } = await api('/auth');
  byId('keycloak').hidden = mode !== 'keycloak';
  byId('sign-in').hidden = mode !== 'passcode';
  await refresh();
}
void start().catch((error) => message(error.message));`;

const branded = new URL('../../../../../../assets/', import.meta.url);
const asset = (file: string, type: string) => ({ type, text: readFileSync(new URL(file, branded)) });

export const assets = new Map<string, { type: string; text: string | Buffer }>([
  ['/assistant-logo.png', asset('assistant-logo.png', 'image/png')],
  ['/assets/assistant-theme.css', asset('assistant-theme.css', 'text/css; charset=utf-8')],
  ['/assets/fonts/instrument_sans.ttf', asset('fonts/instrument_sans.ttf', 'font/ttf')],
  ['/assets/fonts/ibm_plex_mono.ttf', asset('fonts/ibm_plex_mono.ttf', 'font/ttf')],
  ...connectAssets,
  ['/', { type: 'text/html; charset=utf-8', text: page }],
  ['/app.css', { type: 'text/css; charset=utf-8', text: css }],
  ['/app.js', { type: 'text/javascript; charset=utf-8', text: script }],
]);
