const byId = (id) => document.getElementById(id);
byId('appearance').onchange = (event) => {
  const value = event.target.value;
  document.documentElement.style.colorScheme = value === 'system' ? 'light dark' : value;
};
const buttons = (selector) => [...document.querySelectorAll(selector)];
const phoneHome = document.querySelector('.phone-home');
const question = byId('question-dialog');
const revoke = byId('revoke-dialog');
let revoking;
const pendingTitle = 'Which report should I send?';
const initial = 'Talk to Assistant';
let completed = false;

function choose(name) {
  buttons('.preview').forEach((panel) => { panel.hidden = panel.id !== name; });
  buttons('[data-show]').forEach((button) => button.setAttribute('aria-pressed', button.dataset.show === name));
}
buttons('[data-show]').forEach((button) => { button.onclick = () => choose(button.dataset.show); });
buttons('[data-direction]').forEach((button) => {
  button.onclick = () => {
    buttons('[data-direction]').forEach((item) => item.setAttribute('aria-pressed', item === button));
    phoneHome.classList.toggle('inbox-first', button.dataset.direction === 'inbox');
  };
});
buttons('[data-phone-page]').forEach((button) => {
  button.onclick = () => {
    document.querySelector('.voice [data-voice]').reset();
    for (const link of buttons('[data-phone-page]')) {
      document.querySelector('.phone-' + link.dataset.phonePage).hidden = link !== button;
      if (link === button) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  };
});
buttons('[data-web]').forEach((button) => {
  button.onclick = () => {
    choose('web');
    const name = button.dataset.web;
    ['inbox', 'settings', 'devices'].forEach((id) => { byId(id).hidden = id !== name; });
    buttons('.web-layout nav button').forEach((item) => {
      if (item.dataset.web === name) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  };
});

const phases = {
  idle: { status: 'MIC OFF', label: initial, note: '' },
  listening: { status: 'LISTENING', label: 'Send message', note: '“What’s on my list today?”' },
  sending: { status: 'MIC OFF · SENDING', label: 'Sending…', note: '' },
  speaking: { status: 'MIC OFF · SPEAKING', label: 'Stop playback', note: 'You have one task waiting for an answer.' },
};
function voice(button, phase) {
  const surface = button.closest('.voice, .sheet');
  const status = surface.querySelector('.mic-status');
  const state = phases[phase];
  status.dataset.phase = phase;
  status.querySelector('span').textContent = state.status;
  button.lastElementChild.textContent = state.label;
  button.disabled = phase === 'sending';
  surface.querySelector('.voice-result').textContent = state.note;
}
buttons('[data-voice]').forEach((button) => {
  let timer;
  button.reset = () => { clearTimeout(timer); voice(button, 'idle'); };
  button.onclick = () => {
    const phase = button.closest('.voice, .sheet').querySelector('.mic-status').dataset.phase;
    if (!phase || phase === 'idle') voice(button, 'listening');
    else if (phase === 'listening') {
      voice(button, 'sending');
      timer = setTimeout(() => voice(button, 'speaking'), 500);
    } else button.reset();
  };
});
const sheet = document.querySelector('.sheet');
const openOverlay = document.querySelector('.open-overlay');
document.querySelector('[data-close]').onclick = () => {
  sheet.querySelector('[data-voice]').reset();
  sheet.hidden = true;
  openOverlay.hidden = false;
  openOverlay.focus();
};
openOverlay.onclick = () => {
  openOverlay.hidden = true;
  sheet.hidden = false;
  sheet.querySelector('[data-close]').focus();
};

buttons('[data-question]').forEach((button) => { button.onclick = () => {
  if (!completed) question.showModal();
}; });
byId('answer').onsubmit = (event) => {
  event.preventDefault();
  const selection = event.target.querySelector('select').value;
  completed = true;
  document.querySelectorAll('article.question').forEach((card) => {
    card.querySelector('.eyebrow').textContent = 'ANSWER SENT';
    if (card.querySelector('h3').textContent === pendingTitle) card.querySelector('h3').textContent = selection;
    const button = card.querySelector('[data-question]');
    button.replaceWith(Object.assign(document.createElement('p'), { textContent: 'Codex is continuing.' }));
  });
  question.close();
};
document.querySelector('[data-save]').onclick = () => { document.querySelector('.saved').textContent = 'Saved in this preview.'; };
buttons('[data-revoke]').forEach((button) => { button.onclick = () => {
  revoking = button;
  revoke.returnValue = 'cancel';
  revoke.querySelector('.revoke-detail').textContent = button.dataset.revoke + ' will need to sign in again.';
  revoke.showModal();
}; });
revoke.addEventListener('close', () => {
  if (revoke.returnValue === 'revoke' && revoking) {
    revoking.replaceWith(Object.assign(document.createElement('span'), { textContent: 'Revoked', className: 'pill' }));
  }
});

const trayButton = document.querySelector('.tray-icon');
trayButton.onclick = () => {
  const tray = byId('tray');
  tray.hidden = !tray.hidden;
  trayButton.setAttribute('aria-expanded', String(!tray.hidden));
};
const pause = document.querySelector('[data-pause]');
const mute = document.querySelector('[data-mute]');
pause.onclick = () => {
  const paused = pause.textContent === 'Pause voice';
  pause.textContent = paused ? 'Resume voice' : 'Pause voice';
  document.querySelector('.tray-status').textContent = paused ? 'Voice paused · Mic off' : 'Ready · Mic off';
};
mute.onclick = () => {
  const muted = mute.textContent === 'Mute spoken updates';
  mute.textContent = muted ? 'Unmute spoken updates' : 'Mute spoken updates';
};

byId('copy-code').onclick = async () => {
  const code = byId('demo-code');
  try {
    await navigator.clipboard.writeText(code.value);
    byId('pair-status').textContent = 'Device code copied.';
  } catch {
    code.focus();
    code.select();
    byId('pair-status').textContent = 'Use your device’s Copy command.';
  }
};
