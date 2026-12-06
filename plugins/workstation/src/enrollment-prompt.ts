import { spawn, type ChildProcess } from 'node:child_process';
import type { EnrollmentDetails } from './enrollment.js';

/** Keeps the approval link usable even when the browser does not come forward. */
export class UbuntuEnrollmentPrompt {
  #child: ChildProcess | undefined;

  show(details: EnrollmentDetails): void {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
    const child = this.#child = spawn('gjs', ['-c', pairingDialog], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => { /* The terminal prints the same approval details. */ });
    child.stdin?.on('error', () => {});
    child.stdin?.write(JSON.stringify(details) + '\n');
  }

  close(): void { this.#child?.stdin?.end(); }
}

const pairingDialog = String.raw`
imports.gi.versions.Gdk = '3.0';
imports.gi.versions.Gtk = '3.0';
const { Gdk, Gio, GioUnix, Gtk } = imports.gi;
Gtk.init(null);
const input = new Gio.DataInputStream({base_stream: new GioUnix.InputStream({fd: 0, close_fd: false})});
const [line] = input.read_line_utf8(null);
if (line === null) imports.system.exit(0);

const { code, url } = JSON.parse(line);
const dialog = new Gtk.Dialog({title: 'Pair Ubuntu with Assistant', default_width: 550});
const content = dialog.get_content_area();
content.set_border_width(16);
content.set_spacing(8);
content.add(new Gtk.Label({label: 'Enter this device code on the approval page.', xalign: 0, wrap: true}));
content.add(new Gtk.Label({label: code, xalign: 0, selectable: true}));
const address = new Gtk.Entry({text: url, editable: false});
address.set_tooltip_text('Approval link');
content.add(address);

const actions = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 8});
const open = Gtk.LinkButton.new_with_label(url, 'Open approval page');
const copy = new Gtk.Button({label: 'Copy link'});
copy.connect('clicked', () => {
  const clipboard = Gtk.Clipboard.get(Gdk.Atom.intern('CLIPBOARD', false));
  clipboard.set_text(url, -1);
  clipboard.store();
  copy.set_label('Link copied');
});
actions.add(open);
actions.add(copy);
content.add(actions);
dialog.add_button('Close', Gtk.ResponseType.CLOSE);
dialog.connect('response', () => Gtk.main_quit());
input.read_line_async(0, null, (stream, result) => {
  stream.read_line_finish_utf8(result);
  Gtk.main_quit();
});
dialog.show_all();
dialog.present();
Gtk.main();
`;
