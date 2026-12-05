import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

interface Controls {
  capture(enabled: boolean): void;
  speech(enabled: boolean): void;
  inbox(): void;
  settings(): void;
  quit(): void;
}

export class UbuntuVoiceApplet {
  readonly #process;
  #closing = false;

  constructor(controls: Controls, unavailable: () => void) {
    const child = this.#process = spawn('gjs', ['-c', appletProgram, logo], { stdio: ['pipe', 'pipe', 'ignore'] });
    child.once('error', unavailable);
    child.once('exit', () => { if (!this.#closing) unavailable(); });
    child.stdin.on('error', () => {});
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (event) => {
      switch (event) {
        case 'capture-on': controls.capture(true); break;
        case 'capture-off': controls.capture(false); break;
        case 'speech-on': controls.speech(true); break;
        case 'speech-off': controls.speech(false); break;
        case 'inbox': controls.inbox(); break;
        case 'settings': controls.settings(); break;
        case 'quit': controls.quit(); break;
      }
    });
  }

  status(value: string): void {
    this.#update({ status: value });
  }

  provider(connected: boolean): void {
    this.#update({ provider: connected });
  }

  #update(value: { status?: string; provider?: boolean }): void {
    if (this.#process.stdin.writable) this.#process.stdin.write(JSON.stringify(value) + '\n');
  }

  close(): void { this.#closing = true; this.#process.kill(); }
}

const logo = fileURLToPath(new URL('../../../../../../assets/assistant-logo.png', import.meta.url));

const appletProgram = String.raw`
imports.gi.versions.Gtk = '3.0';
imports.gi.versions.AyatanaAppIndicator3 = '0.1';
const { Gtk, AyatanaAppIndicator3: Indicator, Gio, GioUnix } = imports.gi;
Gtk.init(null);
const icon = Gio.File.new_for_path(ARGV[0]);
const applet = Indicator.Indicator.new('fractalsynapse-assistant-voice',
  icon.query_exists(null) ? icon.get_path() : 'audio-input-microphone-symbolic',
  Indicator.IndicatorCategory.APPLICATION_STATUS);
const menu = new Gtk.Menu();
const status = Gtk.MenuItem.new_with_label('Starting Assistant voice');
status.set_sensitive(false);
menu.append(status);
function toggle(enabledLabel, disabledLabel, key) {
  let enabled = true;
  const item = Gtk.MenuItem.new_with_label(enabledLabel);
  item.connect('activate', () => {
    enabled = !enabled;
    item.set_label(enabled ? enabledLabel : disabledLabel);
    print(key + (enabled ? '-on' : '-off'));
  });
  menu.append(item);
}
function command(label, event) {
  const item = Gtk.MenuItem.new_with_label(label);
  item.connect('activate', () => print(event));
  menu.append(item);
}
toggle('Pause voice', 'Resume voice', 'capture');
toggle('Mute spoken updates', 'Unmute spoken updates', 'speech');
menu.append(new Gtk.SeparatorMenuItem());
command('Open inbox', 'inbox');
command('Settings', 'settings');
menu.append(new Gtk.SeparatorMenuItem());
const provider = Gtk.MenuItem.new_with_label('Checking Codex workstation');
provider.set_sensitive(false);
menu.append(provider);
command('Quit Assistant', 'quit');
menu.show_all();
applet.set_status(Indicator.IndicatorStatus.ACTIVE);
applet.set_menu(menu);
const input = new Gio.DataInputStream({base_stream: new GioUnix.InputStream({fd: 0, close_fd: false})});
function readStatus() {
  input.read_line_async(0, null, (stream, result) => {
    const [line] = stream.read_line_finish_utf8(result);
    if (line === null) { Gtk.main_quit(); return; }
    const update = JSON.parse(line);
    if (update.status !== undefined) status.set_label(update.status);
    if (update.provider !== undefined) provider.set_label(update.provider ? 'Codex workstation connected' : 'Codex workstation offline');
    readStatus();
  });
}
readStatus();
Gtk.main();
`;
