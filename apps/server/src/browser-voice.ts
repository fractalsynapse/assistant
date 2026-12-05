/** A held recording is sent only for the exact selected task question. */
export const browserVoice = `
let capture;
function voiceSupport() { return Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.MediaRecorder); }
function stopMicrophone(item) { item.media?.getTracks().forEach((track) => track.stop()); }
function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read your voice recording'));
    reader.readAsDataURL(blob);
  });
}
async function record(item) {
  if (!voiceSupport()) throw new Error('Voice needs a trusted HTTPS connection and microphone access. You can type your answer.');
  item.media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  if (item.released) { stopMicrophone(item); return; }
  const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = item.recorder = new MediaRecorder(item.media, { audioBitsPerSecond: 32000, ...(mime ? { mimeType: mime } : {}) });
  const pieces = [];
  item.recorded = new Promise((resolve, reject) => {
    recorder.ondataavailable = ({ data }) => { if (data.size) pieces.push(data); };
    recorder.onstop = () => resolve(new Blob(pieces, { type: recorder.mimeType || pieces[0]?.type }));
    recorder.onerror = () => reject(new Error('The browser could not record your answer'));
  });
  void item.recorded.catch(() => {});
  recorder.start();
  item.button.textContent = 'Speak now · release to send';
}
function startVoice(button, status, question) {
  if (capture) return;
  status.textContent = '';
  const item = capture = { button, status, question };
  button.textContent = 'Opening microphone · keep holding';
  item.limit = setTimeout(() => releaseVoice(true), 15000);
  item.open = record(item).catch((error) => {
    if (!item.released) {
      status.textContent = error.name === 'NotAllowedError' ? 'Allow microphone access to answer by voice, or type your answer.' : error.message;
      releaseVoice(true);
    }
  });
}
function releaseVoice(cancel = false) {
  const item = capture;
  if (!item || item.released) return;
  item.released = true;
  if (item.recorder?.state === 'recording') item.recorder.stop();
  stopMicrophone(item);
  clearTimeout(item.limit);
  item.button.textContent = cancel ? 'Hold to answer' : 'Sending answer…';
  void item.open.then(async () => {
    try {
      if (cancel) return;
      if (!item.recorded) throw new Error('Hold until “Speak now,” then release when you finish.');
      const recording = await item.recorded;
      if (recording.size < 64) throw new Error('No audio was recorded. Try again or type your answer.');
      if (recording.size > 240000) throw new Error('The recording was too long. Try a shorter answer.');
      const format = /^(?:audio|video)\\/(webm|ogg|mp4)\\b/.exec(recording.type)?.[1];
      if (!format) throw new Error('This browser recorded an unsupported format. You can type your answer.');
      const result = await api('/voice/reply', 'POST', {
        ...item.question, id: operationId(), format, audio: await base64(recording),
      });
      item.status.textContent = result.outcome === 'answered' ? 'Voice answer sent to Codex.'
        : 'No speech was detected. Try again or type your answer.';
    } catch (error) { item.status.textContent = error.message; }
    finally {
      item.button.textContent = 'Hold to answer';
      if (capture === item) capture = undefined;
      await refresh();
    }
  });
}
function voiceButton(question) {
  const panel = node('div');
  const status = node('p');
  status.setAttribute('role', 'status');
  const control = node('button', 'Hold to answer');
  panel.append(control, status);
  control.type = 'button';
  control.className = 'hold';
  control.oncontextmenu = (event) => event.preventDefault();
  control.onpointerdown = (event) => {
    if (event.button !== 0 || capture) return;
    event.preventDefault();
    control.setPointerCapture(event.pointerId);
    startVoice(control, status, question);
  };
  control.onpointerup = () => { if (capture?.button === control) releaseVoice(); };
  control.onpointercancel = control.onlostpointercapture = () => { if (capture?.button === control) releaseVoice(true); };
  control.onkeydown = (event) => {
    if (event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) startVoice(control, status, question);
  };
  control.onkeyup = (event) => {
    if (capture?.button === control && (event.code === 'Space' || event.code === 'Enter')) releaseVoice();
  };
  return panel;
}
window.addEventListener('pagehide', () => releaseVoice(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseVoice(true); });
`;
