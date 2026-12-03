/** GJS keeps one native D-Bus connection alive for a portal shortcut session. */
export const shortcutPortalProgram = String.raw`
const { Gio, GLib } = imports.gi;
const [appId, shortcutId, preferred] = ARGV;
const portal = 'org.freedesktop.portal.Desktop';
const desktop = '/org/freedesktop/portal/desktop';
const shortcuts = 'org.freedesktop.portal.GlobalShortcuts';
const sessionInterface = 'org.freedesktop.portal.Session';
const connection = Gio.DBus.session;
const caller = connection.get_unique_name().slice(1).replace(/\./g, '_');
const loop = new GLib.MainLoop(null, false);
let session;

const string = (value) => new GLib.Variant('s', value);
const token = () => 'assistant_' + GLib.uuid_string_random().replace(/-/g, '');
const send = (line) => print(JSON.stringify(line));
const status = (value) => send({ status: value });

function finish(message) {
  status(message);
  loop.quit();
}

function request(method, signature, values, options, responded) {
  const handleToken = token();
  const path = desktop + '/request/' + caller + '/' + handleToken;
  const subscription = connection.signal_subscribe(portal, 'org.freedesktop.portal.Request', 'Response', path,
    null, Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _interface, _signal, parameters) => {
      connection.signal_unsubscribe(subscription);
      const [code, result] = parameters.deepUnpack();
      if (code !== 0) return finish(code === 1 ? 'Shortcut registration cancelled' : 'Shortcut unavailable');
      responded(result);
    });
  const parameters = new GLib.Variant(signature, [...values, { ...options, handle_token: string(handleToken) }]);
  connection.call(portal, desktop, shortcuts, method, parameters, new GLib.VariantType('(o)'),
    Gio.DBusCallFlags.NONE, 10000, null, (bus, result) => {
      try {
        const [handle] = bus.call_finish(result).deepUnpack();
        if (handle === path) return;
        finish('Shortcut unavailable');
      } catch {
        finish('Shortcut unavailable');
      }
    });
}

function observe(name, held) {
  connection.signal_subscribe(portal, shortcuts, name, desktop, null, Gio.DBusSignalFlags.NONE,
    (_bus, _sender, _path, _interface, _signal, parameters) => {
      const [owner, id] = parameters.deepUnpack();
      if (owner === session && id === shortcutId) send({ held });
    });
}

function bind() {
  status('Waiting for desktop shortcut approval');
  request('CreateSession', '(a{sv})', [], { session_handle_token: string(token()) }, (result) => {
    session = result.session_handle?.deepUnpack();
    if (!session) return finish('Shortcut unavailable');
    observe('Activated', true);
    observe('Deactivated', false);
    connection.signal_subscribe(portal, sessionInterface, 'Closed', session, null, Gio.DBusSignalFlags.NONE,
      () => finish('Shortcut session closed'));
    const requested = [[shortcutId, { description: string('Assistant push to talk'), preferred_trigger: string(preferred) }]];
    request('BindShortcuts', '(oa(sa{sv})sa{sv})', [session, requested, ''], {}, (bound) => {
      const selected = bound.shortcuts?.deepUnpack().find(([id]) => id === shortcutId);
      if (!selected) return finish('Shortcut unavailable');
      const description = selected[1].trigger_description?.deepUnpack() || 'Registered shortcut';
      send({ binding: description });
    });
  });
}

connection.call(portal, desktop, 'org.freedesktop.host.portal.Registry', 'Register', new GLib.Variant('(sa{sv})', [appId, {}]),
  null, Gio.DBusCallFlags.NONE, 10000, null, (bus, result) => {
    try {
      bus.call_finish(result);
      bind();
    } catch {
      finish('Shortcut unavailable');
    }
  });
loop.run();
`;
