import { record } from './appearance';
import { moduleAliases, type ConfigSource } from './config';
import { hardwareKeys, parseHardwareCommand, readHardwareKey, type HardwareAction, type HardwareBindings, type HardwareKey } from './hardware';
import { initialHardware, type HardwareControl, type HardwareState } from './native-settings';
import { readPreviewBind, readPreviewLocation, readPreviewMonitor, type PreviewLocation, type PreviewMessage, type PreviewNotice, type PreviewReport } from './preview-events';
import { readWorkspaces } from './workspaces';
import { companionFile } from './companion-config';

// Pass uploaded data to the trusted wrapper through literals, never as part of its code.
function luaString(value: string) {
  return '"' + Array.from(new TextEncoder().encode(value), byte => '\\' + String(byte).padStart(3, '0')).join('') + '"';
}

export function preparePreviewSource(home: string, source: ConfigSource | undefined, prelude: string, defaults?: string) {
  const entry = source?.name || 'hyprland.lua';
  const files = source ? [{ name: entry, text: source.text }, ...source.modules ?? []] : [];
  const aliases = source ? moduleAliases(source).flatMap(({ name, selected }) =>
    selected ? ['[' + luaString(name) + ']=' + luaString(selected)] : []) : [];
  const log = home + '/inspector-events.jsonl';
  const invoke = `previewLoad(${luaString(home)}, {${files.map(({ name }) => luaString(name)).join(',')}}, {${aliases.join(',')}}, ${source ? luaString(entry) : 'nil'}, ${luaString(log)}, ${defaults ?? 'nil'})\n`;
  return { log, script: prelude + '\n' + invoke, files: [...files, ...source?.companions ?? []] };
}

export function previewDefaultBindsLua(hasSource: boolean) {
  const nativeBind = (keys: string, path: string, args = '') =>
    `bind("${keys}", "hl.dsp.${path}", ${luaString(args)}, function() return native.dispatch(native.dsp.${path}(${args})) end)`;
  const binds = [
    'bind("SUPER + Q", "Open terminal", "", function() event("preview-terminal", {}) end)',
    nativeBind('SUPER + C', 'window.close'),
    nativeBind('SUPER + V', 'window.float', '{ action = "toggle" }'),
    nativeBind('SUPER + P', 'window.pseudo'),
    nativeBind('SUPER + J', 'layout', '"togglesplit"'),
    ...['left', 'up', 'down', 'right'].map(direction =>
      nativeBind('SUPER + ' + direction, 'focus', `{ direction = "${direction}" }`)),
    ...Array.from({ length: 10 }, (_, index) => index + 1).flatMap(workspace => [
      nativeBind(`SUPER + ${workspace % 10}`, 'focus', `{ workspace = ${workspace} }`),
      nativeBind(`SUPER + SHIFT + ${workspace % 10}`, 'window.move', `{ workspace = ${workspace} }`),
    ]),
    nativeBind('SUPER + S', 'workspace.toggle_special', '"magic"'),
    nativeBind('SUPER + SHIFT + S', 'window.move', '{ workspace = "special:magic" }'),
    nativeBind('SUPER + mouse_down', 'focus', '{ workspace = "e+1" }'),
    nativeBind('SUPER + mouse_up', 'focus', '{ workspace = "e-1" }'),
    ...hasSource ? [] : hardwareKeys.map(key =>
      `bind("${key}", "Simulated hardware", "", function() event("hardware-key", {key = "${key}"}) end, { locked = true })`),
  ];
  return `function(bind, native, event)\n${binds.join('\n')}\nend`;
}

export function previewWorkspacesLua(log: string) {
  return String.raw`do
    local previous, pending, bytes = nil, nil, 0
    local function quote(value)
        return '"' .. value:gsub('[%z\1-\31\\"]', function(c)
            if c == '\\' or c == '"' then return '\\' .. c end
            return string.format("\\u%04x", c:byte())
        end) .. '"'
    end
    local function snapshot()
        pending = nil
        local active = hl.get_active_special_workspace() or hl.get_active_workspace()
        local rows = {}
        for _, ws in ipairs(hl.get_workspaces()) do
            local address = ws.addressable_name
            if not ws.special and not ws.id and not address:match("^name:") then address = "name:" .. address end
            rows[#rows + 1] = ('{"selector":%s,"name":%s,"layout":%s,"active":%s}'):format(
                quote(address), quote(ws.name), quote(ws.tiled_layout), tostring(ws == active))
        end
        local line = '{"type":"workspaces","workspaces":[' .. table.concat(rows, ",") .. ']}\n'
        if line == previous or bytes + #line > 2097152 then return end
        local file = io.open(${luaString(log)}, "ab")
        if not file then return end
        file:write(line)
        file:close()
        previous, bytes = line, bytes + #line
    end
    local function refresh()
        if not pending then pending = hl.timer(snapshot, { timeout = 25, type = "oneshot" }) end
    end
    for _, event in ipairs({"workspace.active", "workspace.created", "workspace.removed",
        "workspace.special_active", "config.props_refreshed", "hyprland.start"}) do
        hl.on(event, refresh)
    end
    refresh()
end
`;
}

export function safeLockStyle(base: string, source?: ConfigSource) {
  const files = source?.companions ?? [];
  const lock = companionFile(source, 'hyprlock');
  const paper = companionFile(source, 'hyprpaper');
  const skipped: Omit<PreviewNotice, 'type'>[] = files.filter(file => file !== lock && file !== paper).map(({ name }) => ({
    detail: 'No preview component uses this file.', location: { file: name, line: 1 },
  }));
  if (!lock) return { config: base, skipped };
  const background = /^\s*background\s*\{([^{}]*)\}/m.exec(lock.text)?.[1] ?? '';
  const labels = [...lock.text.matchAll(/^\s*label\s*\{([^{}]*)\}/gm)];
  const clock = labels.find(label => label[1]?.includes('%H:%M'))?.[1] ?? '';
  function number(block: string, key: string, min: number, max: number) {
    const value = Number(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*([0-9.]+)[ \\t]*$`, 'm').exec(block)?.[1]);
    return Number.isFinite(value) && value >= min && value <= max ? value : undefined;
  }
  const blur = number(background, 'blur_passes', 0, 5);
  const blurSize = number(background, 'blur_size', 1, 12);
  const brightness = number(background, 'brightness', 0, 1);
  const fontSize = number(clock, 'font_size', 12, 160);
  let config = base;
  if (blur !== undefined && Number.isInteger(blur)) config = config.replace('blur_passes = 2', 'blur_passes = ' + blur);
  if (blurSize !== undefined && Number.isInteger(blurSize)) config = config.replace('blur_size = 6', 'blur_size = ' + blurSize);
  if (brightness !== undefined) config = config.replace('brightness = 0.55', 'brightness = ' + brightness);
  if (fontSize !== undefined) config = config.replace('font_size = 64', 'font_size = ' + Math.round(fontSize));
  const skippedLine = lock.text.split(/\r?\n/).findIndex(line => /^[ \t]*(?:path\s*=|text\s*=\s*cmd\[|fail_timeout\s*=)/.test(line));
  skipped.push({
    detail: 'The preview uses the configured clock size, blur and brightness with its own wallpaper and authentication settings.',
    location: { file: lock.name, line: skippedLine < 0 ? 1 : skippedLine + 1 },
  });
  return { config, skipped };
}

function commandDispatcher(command: string) {
  const match = /^hyprctl[ \t]+dispatch[ \t]+(workspace|movetoworkspace|movefocus)[ \t]+([a-zA-Z0-9+-]+)$/.exec(command);
  if (!match) return;
  const [, dispatcher, arg] = match;
  if (!arg) return;
  if (dispatcher === 'movefocus') {
    const direction = ({ l: 'left', r: 'right', u: 'up', d: 'down' } as const);
    if (arg === 'l' || arg === 'r' || arg === 'u' || arg === 'd') {
      return `hl.dsp.focus({ direction = "${direction[arg]}" })`;
    }
    return;
  }
  if (!/^(?:[1-9]\d{0,3}|e[+-][1-9]\d{0,2})$/.test(arg)) return;
  const target = `{ workspace = "${arg}" }`;
  return dispatcher === 'workspace' ? `hl.dsp.focus(${target})` : `hl.dsp.window.move(${target})`;
}

function previewCommand(raw: string) {
  const command = raw.trim().replace(/^\~\/\.nix-profile\/bin\//, '');
  const hardware = parseHardwareCommand(command);
  if (hardware) return { kind: 'hardware' as const, hardware };
  const player = /^playerctl[ \t]+(play-pause|play|pause|next|previous)$/.exec(command)?.[1];
  if (player) return { kind: 'player' as const, player };
  if (command === 'hyprlock') return { kind: 'lock' as const };
  const dispatcher = commandDispatcher(command);
  if (dispatcher) return { kind: 'dispatch' as const, dispatcher };
  const binary = command.split(/\s/, 1)[0]?.split('/').at(-1);
  return { kind: 'skipped' as const, reason: binary ? `${binary} isn't available in the preview` : 'empty command' };
}

const defaults: Required<HardwareBindings> = {
  XF86MonBrightnessUp: { kind: 'adjust-brightness', value: 5 },
  XF86MonBrightnessDown: { kind: 'adjust-brightness', value: -5 },
  XF86AudioRaiseVolume: { kind: 'adjust-volume', value: 5 },
  XF86AudioLowerVolume: { kind: 'adjust-volume', value: -5 },
  XF86AudioMute: { kind: 'mute', value: 'toggle' },
  XF86AudioMicMute: { kind: 'mic-mute', value: 'toggle' },
};

export function createPreviewHardware() {
  let state: HardwareState = { ...initialHardware };
  let bindings: HardwareBindings = {};
  let publish: ((state: HardwareState, control: HardwareControl) => void) | undefined;

  function apply(action: HardwareAction) {
    let control: HardwareControl;
    switch (action.kind) {
      case 'set-brightness':
      case 'adjust-brightness':
        state.brightness = Math.max(0, Math.min(100, (action.kind === 'adjust-brightness' ? state.brightness : 0) + action.value));
        control = 'brightness';
        break;
      case 'set-volume':
      case 'adjust-volume':
        state.volume = Math.max(0, Math.min(action.limit ?? 100, (action.kind === 'adjust-volume' ? state.volume : 0) + action.value));
        control = 'volume';
        break;
      case 'mute':
      case 'mic-mute':
        control = action.kind === 'mute' ? 'muted' : 'micMuted';
        state[control] = action.value === 'toggle' ? !state[control] : action.value;
        break;
    }
    publish?.(state, control);
    return { state: { ...state }, control };
  }

  return {
    reset(next: HardwareBindings, notify: typeof publish) {
      state = { ...initialHardware };
      bindings = next;
      publish = notify;
    },
    setBindings(next: HardwareBindings) { bindings = next; },
    apply,
    applyKey(key: HardwareKey) {
      const action = Object.hasOwn(bindings, key) ? bindings[key] : defaults[key];
      if (action) apply(action);
    },
  };
}

export function createPreviewEvents(home: string, hardware: ReturnType<typeof createPreviewHardware>,
  dispatch: (dispatcher: string) => Promise<boolean>, publish: (message: PreviewMessage) => void) {
  const report: PreviewReport = { loaded: 0, skipped: 0, unsupported: 0, notices: [], monitors: [], binds: [] };
  const decoder = new TextDecoder();
  let line = '';
  let ready = false;
  let playing = false;
  let track = 1;
  let stopped = false;

  const note = (type: PreviewNotice['type'], detail: string, location?: PreviewLocation) => {
    if (!detail.trim()) return;
    if (type !== 'error') report[type]++;
    const uploads = home + '/.config/hypr/';
    const message = detail.replaceAll(uploads, '').replace(/\.\.\.[^\r\n:]*\/\.config\/hypr\//g, '');
    if (report.notices.length < 200) report.notices.push({ type, detail: message.slice(0, 3000), location });
  };
  const send = (message: PreviewMessage) => { if (!stopped) publish(message); };

  async function simulate(raw: string) {
    const command = previewCommand(raw);
    if (command.kind === 'hardware') {
      const { state, control } = hardware.apply(command.hardware);
      if (control === 'brightness') return 'brightness ' + Math.round(state.brightness) + '%';
      if (control === 'volume') return 'volume ' + Math.round(state.volume) + '%';
      if (control === 'muted') return state.muted ? 'speaker muted' : 'speaker unmuted';
      return state.micMuted ? 'microphone muted' : 'microphone unmuted';
    }
    if (command.kind === 'player') {
      const { player } = command;
      if (player === 'play-pause') playing = !playing;
      if (player === 'play' || player === 'pause') playing = player === 'play';
      if (player === 'next') track++;
      if (player === 'previous') track = Math.max(1, track - 1);
      return (playing ? 'playing' : 'paused') + ', track ' + track;
    }
    if (command.kind === 'lock') {
      send({ type: 'preview-lock' });
      return 'open lock screen';
    }
    if (command.kind === 'dispatch') {
      const done = await dispatch(command.dispatcher).catch(() => false);
      return done ? 'dispatched in nested Hyprland' : 'skipped: nested dispatcher did not accept the request';
    }
    return 'skipped: ' + command.reason;
  }

  async function accept(value: unknown) {
    const data = record(value);
    if (!data) return;
    if (data.type === 'ready') ready = true;
    if (data.type === 'preview-terminal') send({ type: 'preview-terminal' });
    if (data.type === 'workspaces') {
      const workspaces = readWorkspaces(data.workspaces);
      if (workspaces) send({ type: 'workspaces', workspaces });
    }
    if (data.type === 'hardware-key') {
      const key = readHardwareKey(data.key);
      if (key) hardware.applyKey(key);
    }
    if (data.type === 'loaded') report.loaded++;
    if ((data.type === 'skipped' || data.type === 'unsupported') && typeof data.detail === 'string') {
      note(data.type, data.detail, readPreviewLocation(data));
    }
    if (data.type === 'error' && typeof data.message === 'string') note('error', data.message, readPreviewLocation(data));
    if (data.type === 'monitor') {
      const monitor = readPreviewMonitor(data);
      if (monitor && report.monitors.length < 32) report.monitors.push(monitor);
    }
    if (data.type === 'bind') {
      const bind = readPreviewBind(data);
      if (bind && report.binds.length < 1000) {
        if (!bind.skipReason && /^hl\.dsp\.exec_(?:cmd|raw)$/.test(bind.dispatcher)) {
          const command = previewCommand(bind.args);
          if (command.kind === 'skipped') bind.skipReason = command.reason;
        }
        report.binds.push(bind);
      }
    }
    if (data.type !== 'hit' && data.type !== 'action') return;
    const bind = report.binds.find(({ id }) => id === data.id);
    if (data.type === 'hit') {
      if (bind) send({ type: 'bind-hit', keys: bind.keys });
      return;
    }
    if (typeof data.dispatcher !== 'string' || typeof data.args !== 'string' || typeof data.detail !== 'string') return;
    const workspace = /(?:focus|workspace)/.test(data.dispatcher)
      ? /(?:^|[,{] *)"?workspace"? *[:=] *"?([\w+-]+)/.exec(data.args)?.[1] : undefined;
    const outcome = data.status === 'command'
      ? bind ? await simulate(data.detail) : 'skipped: startup command'
      : data.status === 'dispatched' ? workspace ? 'focused workspace ' + workspace : 'dispatched'
        : (data.status === 'error' ? 'error: ' : 'skipped: ') + data.detail;
    if (bind) send({ type: 'bind-fired', event: { keys: bind.keys, flags: bind.flags, dispatcher: data.dispatcher, args: data.args, outcome } });
    else if (outcome.startsWith('skipped:')) {
      const detail = data.status === 'command' ? `Startup commands are inactive in the preview (${data.detail}).` : data.detail;
      note('skipped', detail, readPreviewLocation(data));
    }
  }

  return {
    get ready() { return ready; },
    async acceptChunk(chunk: Uint8Array) {
      const records = (line + decoder.decode(chunk, { stream: true })).split('\n');
      line = records.pop() ?? '';
      for (const item of records) {
        if (stopped) break;
        try { await accept(JSON.parse(item)); } catch { /* A malformed record cannot trigger an action. */ }
      }
    },
    publishReport(hasSource = true) { send({ type: 'source-report', report, hasSource }); },
    note,
    stop() { stopped = true; },
  };
}
