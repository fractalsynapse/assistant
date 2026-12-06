const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect a device · Assistant</title><link rel="icon" href="/assistant-logo.png"><link rel="stylesheet" href="/assets/assistant-theme.css"><link rel="stylesheet" href="/app.css"><script src="/connect.js" defer></script></head>
<body><header><div><h1 class="wordmark"><img src="/assistant-logo.png" alt=""> Assistant</h1></div></header><main><section>
<h2>Connect a device</h2><p id="device" role="status">Checking your sign-in…</p>
<p><a class="primary-link" id="sign-in" hidden>Sign in with Keycloak</a></p>
<form id="confirm" hidden><p>Enter the code shown on the device you are connecting. Only approve a device you started setting up.</p>
<label>Device code <input name="code" required autocomplete="off" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"></label>
<button>Connect device</button></form><p id="error" role="alert"></p><p><a id="open-assistant" href="/">Open Assistant</a></p></section></main></body></html>`;

const script = `
const id = new URL(location.href).searchParams.get('device');
const device = document.querySelector('#device');
const form = document.querySelector('#confirm');
const error = document.querySelector('#error');
const signIn = document.querySelector('#sign-in');
const openAssistant = document.querySelector('#open-assistant');
async function load() {
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Open the enrollment link from your device.');
  const info = await fetch('/v1/pair/device?id=' + encodeURIComponent(id));
  if (info.status === 401) {
    device.textContent = 'Sign in to confirm this device.';
    signIn.href = '/v1/auth/start?device=' + encodeURIComponent(id);
    signIn.hidden = false;
    return;
  }
  if (!info.ok) throw new Error('Enrollment expired. Start again on your device.');
  device.textContent = (await info.json()).device;
  form.hidden = false;
}
form.onsubmit = async (event) => {
  event.preventDefault();
  error.textContent = '';
  event.submitter.disabled = true;
  try {
    const result = await fetch('/v1/pair/approve', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, code: form.elements.code.value }) });
    if (!result.ok) throw new Error((await result.json()).error);
    form.reset();
    form.hidden = true;
    device.textContent += ' is approved. Return to the device to use Assistant.';
    openAssistant.className = 'primary-link';
    openAssistant.focus();
  } catch (problem) { error.textContent = problem.message; }
  finally { event.submitter.disabled = false; }
};
void load().catch((problem) => { device.textContent = problem.message; });
`;

export const connectAssets = [
  ['/connect', { type: 'text/html; charset=utf-8', text: page }],
  ['/connect.js', { type: 'text/javascript; charset=utf-8', text: script }],
] as const;
