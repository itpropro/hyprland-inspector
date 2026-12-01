import type { PreviewBind as BindEntry, PreviewBindEvent as BindEvent, PreviewLocation } from './preview-events';
import { canonicalBindCombo, keyComboFromChar, latchedKeyCombo } from './bind-keys';

type Issue = { type: 'duplicate' | 'conflict'; binds: BindEntry[] };
type BindFilter = 'all' | 'conflicts' | 'skipped';
type TimedEvent = { event: BindEvent; at: number };

const keyNames: Readonly<Record<string, string>> = {
  SUPER: 'Super', SHIFT: 'Shift', CTRL: 'Ctrl', CONTROL: 'Ctrl', ALT: 'Alt',
  ESCAPE: 'Esc', PRINT: 'Print', BACKSPACE: 'Backspace', RETURN: 'Enter', ENTER: 'Enter',
  TAB: 'Tab', ISO_LEFT_TAB: 'Shift+Tab', SPACE: 'Space', DELETE: 'Del', INSERT: 'Ins',
  HOME: 'Home', END: 'End', PAGE_UP: 'PgUp', PAGE_DOWN: 'PgDn',
  LEFT: '←', RIGHT: '→', UP: '↑', DOWN: '↓',
  BRACKETLEFT: '[', BRACKETRIGHT: ']', MINUS: '-', EQUAL: '=', PLUS: '+',
  SEMICOLON: ';', APOSTROPHE: "'", GRAVE: '`', COMMA: ',', PERIOD: '.', SLASH: '/', BACKSLASH: '\\',
  KP_ENTER: 'Num Enter',
  XF86MONBRIGHTNESSDOWN: 'Brightness −', XF86MONBRIGHTNESSUP: 'Brightness +',
  XF86AUDIOLOWERVOLUME: 'Volume −', XF86AUDIORAISEVOLUME: 'Volume +',
  XF86AUDIOMUTE: 'Mute', XF86AUDIOMICMUTE: 'Mic mute',
  XF86AUDIOPREV: 'Previous track', XF86AUDIONEXT: 'Next track',
  XF86AUDIOPLAY: 'Play', XF86AUDIOPAUSE: 'Pause', XF86AUDIOSTOP: 'Stop',
  MOUSE_UP: 'Scroll up', MOUSE_DOWN: 'Scroll down',
};

const mouseButtons: Readonly<Record<string, string>> = {
  '272': 'Left button',
  '273': 'Right button',
  '274': 'Middle button',
  '275': 'Side button 1',
  '276': 'Side button 2',
};

const directionNames: Readonly<Record<string, string>> = {
  l: 'left', r: 'right', u: 'up', d: 'down',
  left: 'left', right: 'right', up: 'up', down: 'down',
};

function keyParts(keys: string) {
  return keys.split(/\s*\+\s*/).map(part => part.trim()).filter(Boolean);
}

function keyLabel(key: string) {
  const upper = key.toUpperCase();
  const mouse = /^MOUSE:(\d+)$/.exec(upper);
  return Object.hasOwn(keyNames, upper) ? keyNames[upper]!
    : mouse ? (mouseButtons[mouse[1]!] ?? `Mouse ${mouse[1]}`)
      : key.length === 1 ? upper : key;
}

function formatDirection(raw: string) {
  const lower = raw.toLowerCase();
  return Object.hasOwn(directionNames, lower) ? directionNames[lower]! : raw;
}

function comboId(bind: BindEntry) {
  const scope = bind.flags.includes('submap_universal') ? '' : (bind.submap ?? '');
  const phase = bind.flags.filter(flag => ['release', 'long_press', 'click', 'drag'].includes(flag)).sort();
  return JSON.stringify([scope, canonicalBindCombo(bind.keys).toUpperCase(), phase]);
}

function findIssues(binds: BindEntry[]) {
  const combos = new Map<string, BindEntry[]>();
  for (const bind of binds) {
    const id = comboId(bind);
    const group = combos.get(id) ?? [];
    group.push(bind);
    combos.set(id, group);
  }
  const issues = new Map<string, Issue>();
  for (const [key, group] of combos) {
    if (group.length < 2) continue;
    const actions = new Set(group.map(bind => JSON.stringify([bind.dispatcher, bind.args, bind.callbackId, [...bind.flags].sort()])));
    issues.set(key, { type: actions.size > 1 ? 'conflict' : 'duplicate', binds: group });
  }
  return issues;
}

const bindGroups = ['Apps and commands', 'Windows', 'Workspaces', 'Media and hardware', 'Mouse'] as const;

function bindGroup(bind: BindEntry): string {
  if (bind.submap && !bind.flags.includes('submap_universal')) return `Submap: ${bind.submap}`;
  const submapTarget = bind.dispatcher === 'hl.dsp.submap' ? unquote(bind.args) : '';
  if (submapTarget && submapTarget !== 'reset') return `Submap: ${submapTarget}`;
  if (bind.flags.includes('mouse') || /\bmouse[:_]/i.test(bind.keys)) return 'Mouse';
  if (/\bXF86/i.test(bind.keys) || /^(?:~\/\.nix-profile\/bin\/)?(?:wpctl|brightnessctl|playerctl)\b/.test(bind.args)) return 'Media and hardware';
  if (/\bworkspace\b/.test(bind.dispatcher) || /\bworkspace\s*=|^hyprctl\s+dispatch\s+(?:workspace|movetoworkspace)\b/.test(bind.args)) return 'Workspaces';
  if (/^hl\.dsp\.(?:window\.|focus$|layout$)/.test(bind.dispatcher)) return 'Windows';
  return 'Apps and commands';
}

function bindLocation(bind: BindEntry) {
  return bind.location ? `${bind.location.file}:${bind.location.line}` : '';
}

function node<T extends keyof HTMLElementTagNameMap>(tag: T, text: string, className?: string) {
  const result = document.createElement(tag);
  result.textContent = text;
  if (className) result.className = className;
  return result;
}

function keyCombo(keys: string) {
  const group = node('span', '', 'bind-combo');
  group.title = keys;
  for (const part of keyParts(keys)) {
    if (group.childElementCount) group.append(node('span', '+', 'key-plus'));
    group.append(node('kbd', keyLabel(part)));
  }
  return group;
}

function unquote(value: string) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function luaField(args: string, name: string) {
  const match = new RegExp(`(?:^|[{,\\s])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^,}\\s]+))`).exec(args);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : undefined;
}

function formatWorkspaceTarget(raw: string) {
  const value = unquote(raw);
  if (value === 'e+1') return 'Next workspace';
  if (value === 'e-1') return 'Previous workspace';
  if (value.startsWith('special:')) return `Special ${value.slice(8)}`;
  return `Workspace ${value}`;
}

function formatLayoutCommand(raw: string) {
  const clean = unquote(raw).trim();
  const [verb = '', ...rest] = clean.split(/\s+/);
  const arg = rest.join(' ');
  switch (verb) {
    case 'togglesplit': return 'Toggle split';
    case 'swapsplit': return 'Swap split';
    case 'movetoroot': return 'Move to root';
    case 'preselect': return arg ? `Preselect split ${formatDirection(arg)}` : 'Preselect split';
    case 'swapwithmaster': return 'Swap with master';
    case 'focusmaster': return 'Focus master';
    case 'addmaster': return 'Add master window';
    case 'removemaster': return 'Remove master window';
    case 'orientationnext': return 'Next master orientation';
    case 'orientationprev': return 'Previous master orientation';
    case 'orientationcycle': return 'Cycle master orientation';
    case 'orientationleft': return 'Master orientation left';
    case 'orientationright': return 'Master orientation right';
    case 'orientationtop': return 'Master orientation top';
    case 'orientationbottom': return 'Master orientation bottom';
    case 'orientationcenter': return 'Master orientation center';
    case 'rollnext': return 'Roll stack next';
    case 'rollprev': return 'Roll stack previous';
    case 'mfact': return arg ? `Master ratio ${arg}` : 'Adjust master ratio';
    case 'cyclenext': return 'Cycle next window';
    case 'cycleprev': return 'Cycle previous window';
    case 'promote': return 'Promote to own column';
    case 'togglefit': return 'Toggle column fit mode';
    case 'colresize':
      if (arg === '+conf') return 'Next column width';
      if (arg === '-conf') return 'Previous column width';
      return arg ? `Resize column ${arg}` : 'Resize column';
    case 'move':
      if (arg === '+col') return 'Scroll right one column';
      if (arg === '-col') return 'Scroll left one column';
      return arg ? `Scroll tape ${arg}` : 'Scroll tape';
    case 'swapcol': return arg ? `Swap column ${formatDirection(arg)}` : 'Swap column';
    case 'focus': return arg ? `Focus column ${formatDirection(arg)}` : 'Focus column';
    case 'fit':
      if (arg === 'active') return 'Fit active column';
      if (arg === 'visible') return 'Fit visible columns';
      if (arg === 'all') return 'Fit all columns';
      if (arg === 'tobeg') return 'Fit to start';
      if (arg === 'toend') return 'Fit to end';
      return arg ? `Fit ${arg}` : 'Fit columns';
    default: return clean ? `Layout ${clean}` : 'Change layout';
  }
}

function formatBindCommand(dispatcher: string, args: string) {
  const raw = [dispatcher, args].filter(Boolean).join(' ');
  const clean = unquote(args);
  if (dispatcher === 'Lua function') return 'Custom Lua callback';
  if (dispatcher === 'hl.dsp.exec_cmd' || dispatcher === 'hl.dsp.exec_raw') return clean ? `Run ${clean}` : 'Run command';
  if (dispatcher === 'hl.dsp.submap') return !clean || clean === 'reset' ? 'Exit submap' : `Enter submap ${clean}`;
  if (dispatcher === 'hl.dsp.focus') {
    const ws = luaField(args, 'workspace');
    if (ws) return formatWorkspaceTarget(ws);
    const dir = luaField(args, 'direction');
    if (dir) return `Focus ${formatDirection(dir)}`;
    return clean ? `Focus ${formatDirection(clean)}` : 'Focus';
  }
  if (dispatcher === 'hl.dsp.window.close') return 'Close window';
  if (dispatcher === 'hl.dsp.window.float') return 'Toggle floating';
  if (dispatcher === 'hl.dsp.window.fullscreen') return 'Toggle fullscreen';
  if (dispatcher === 'hl.dsp.window.pseudo') return 'Toggle pseudo-tile';
  if (dispatcher === 'hl.dsp.window.drag') return 'Drag window';
  if (dispatcher === 'hl.dsp.window.pin') return 'Pin window';
  if (dispatcher === 'hl.dsp.window.center') return 'Center window';
  if (dispatcher === 'hl.dsp.window.move') {
    const ws = luaField(args, 'workspace');
    if (ws) return ws.startsWith('special:') ? `Move to special ${ws.slice(8)}` : `Move to workspace ${ws}`;
    const dir = luaField(args, 'direction');
    if (dir) return `Move window ${formatDirection(dir)}`;
    const x = luaField(args, 'x');
    const y = luaField(args, 'y');
    if (x !== undefined && y !== undefined) return `Move window ${x}, ${y}`;
    return clean ? `Move window ${formatDirection(clean)}` : 'Move window';
  }
  if (dispatcher === 'hl.dsp.window.resize') {
    const x = luaField(args, 'x');
    const y = luaField(args, 'y');
    if (x !== undefined && y !== undefined) {
      const nx = Number(x);
      const ny = Number(y);
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        if (nx > 0 && ny === 0) return `Resize wider (+${nx}px)`;
        if (nx < 0 && ny === 0) return `Resize narrower (${nx}px)`;
        if (nx === 0 && ny < 0) return `Resize shorter (${ny}px)`;
        if (nx === 0 && ny > 0) return `Resize taller (+${ny}px)`;
      }
      const signed = (v: string) => (/^\d/.test(v) && v !== '0' ? `+${v}` : v);
      return `Resize window (${signed(x)}, ${signed(y)})`;
    }
    return clean ? `Resize window ${clean}` : 'Resize window';
  }
  if (dispatcher === 'hl.dsp.window.swap') {
    const dir = luaField(args, 'direction');
    return dir ? `Swap window ${formatDirection(dir)}` : clean ? `Swap window ${formatDirection(clean)}` : 'Swap window';
  }
  if (dispatcher === 'hl.dsp.layout') {
    return formatLayoutCommand(args);
  }
  if (dispatcher === 'hl.dsp.workspace.move_to') {
    const ws = luaField(args, 'workspace') ?? clean;
    return ws ? `Move to workspace ${ws}` : 'Move to workspace';
  }
  if (dispatcher === 'hl.dsp.workspace.move_to_silent') {
    const ws = luaField(args, 'workspace') ?? clean;
    return ws ? `Move silently to ${ws}` : 'Move silently';
  }
  if (dispatcher === 'hl.dsp.workspace.toggle_special') {
    const name = luaField(args, 'name') ?? clean;
    return name ? `Toggle special ${name}` : 'Toggle special workspace';
  }
  if (dispatcher.startsWith('hl.dsp.')) {
    const name = dispatcher.slice(7).replaceAll('.', ' ').replaceAll('_', ' ');
    const titled = name.charAt(0).toUpperCase() + name.slice(1);
    return clean ? `${titled} ${clean}` : titled;
  }
  return raw;
}

function commandLine(dispatcher: string, args: string) {
  const raw = [dispatcher, args].filter(Boolean).join(' ');
  const text = formatBindCommand(dispatcher, args);
  const command = node('code', text, 'bind-command');
  command.title = raw;
  return command;
}

function flagText(flags: string[]) {
  return flags.map(flag => flag.replaceAll('_', ' ').replace(/^repeat$/, 'repeating')).join(', ');
}

function relativeTime(at: number, now: number) {
  const age = Math.floor((now - at) / 1000);
  if (age <= 0) return 'now';
  if (age < 60) return `${age} s`;
  if (age < 3600) return `${Math.floor(age / 60)} min`;
  return `${Math.floor(age / 3600)} h`;
}

function need<T extends Element>(selector: string) {
  const result = document.querySelector<T>(selector);
  if (!result) throw new Error(`Missing bind inspector element ${selector}.`);
  return result;
}

export function wireBindsPanel(
  desktop: HTMLElement,
  trigger: (keys: string) => boolean,
  showBinds: () => void,
  stopCapture: () => void,
  openLocation: (location: PreviewLocation) => void,
  exitSubmap: () => void,
) {
  const stage = need<HTMLElement>('#stage');
  const stageColumn = need<HTMLElement>('#preview-column');
  const bindsPanelEl = need<HTMLElement>('#binds-panel');
  const bindsPane = need<HTMLElement>('#binds-panel .binds-pane');
  const stageActions = need<HTMLElement>('#bind-stage-actions');
  const stagePanels = need<HTMLElement>('#stage-panels');
  const eventsToggle = need<HTMLButtonElement>('#bind-overlay-toggle');
  const eventsPanel = need<HTMLElement>('#bind-overlay');
  const eventsHeader = need<HTMLElement>('#bind-overlay .bind-events-header');
  const eventsSection = need<HTMLElement>('#binds-events-section');
  const eventsSectionToggle = need<HTMLButtonElement>('#binds-events-toggle');
  const eventsInlineActions = need<HTMLElement>('#binds-events-inline-actions');
  const eventsHost = need<HTMLElement>('#binds-events-host');
  const eventsEmpty = need<HTMLElement>('#bind-events-empty');
  const eventsClear = need<HTMLButtonElement>('#bind-events-clear');
  const eventsPause = need<HTMLButtonElement>('#bind-events-pause');
  const eventList = need<HTMLOListElement>('#bind-events');
  const submapBanner = need<HTMLElement>('#binds-submap-banner');
  const submapLabel = need<HTMLElement>('#binds-submap-label');
  const submapExit = need<HTMLButtonElement>('#binds-submap-exit');
  const paletteToggle = need<HTMLButtonElement>('#key-palette-toggle');
  const palette = need<HTMLElement>('#key-palette');
  const paletteNavToggle = need<HTMLButtonElement>('#palette-nav-toggle');
  const paletteNav = need<HTMLElement>('#palette-nav');
  const paletteMoreKeys = need<HTMLButtonElement>('#palette-more-keys');
  const paletteKeys = need<HTMLElement>('#palette-keys');
  const keyboardInput = need<HTMLInputElement>('#palette-keyboard');
  const keyboardHint = need<HTMLElement>('#palette-keyboard-hint');
  const allBinds = need<HTMLElement>('#show-all-binds');
  const paletteStatus = need<HTMLElement>('#palette-status');
  const keyboardStatus = need<HTMLElement>('#keyboard-capture-status');
  const search = need<HTMLInputElement>('#binds-search');
  const filters = [...document.querySelectorAll<HTMLButtonElement>('[data-bind-filter]')];
  const list = need<HTMLElement>('#binds-list');
  const count = need<HTMLElement>('#binds-count');
  const triggerStatus = need<HTMLElement>('#binds-trigger-status');
  const modifierButtons = [...palette.querySelectorAll<HTMLButtonElement>('[data-modifier]')];
  const mediaButtons = [...palette.querySelectorAll<HTMLButtonElement>('[data-preview-key]')];
  const keyboardSentinel = '\u200B';
  let available = false;
  let inFullscreen = false;
  let eventsOpenInline = false;
  let activeSubmap = '';
  let binds: BindEntry[] = [];
  let issues = new Map<string, Issue>();
  let filter: BindFilter = 'all';
  const events: TimedEvent[] = [];
  let capture: 'idle' | 'running' | 'paused' = 'idle';
  let pausedByClose = false;
  let eventClock: ReturnType<typeof setInterval> | undefined;
  let announcedFallback = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let triggerStatusTimer: ReturnType<typeof setTimeout> | undefined;
  const coarsePointer = matchMedia('(pointer: coarse)');
  let keepKeyboardFocus = false;
  let composing = false;
  let keydownHandled = false;
  let beforeInputHandled = false;
  let inputGuardTimer: ReturnType<typeof setTimeout> | undefined;

  function clearInputGuards() {
    clearTimeout(inputGuardTimer);
    inputGuardTimer = undefined;
    keydownHandled = false;
    beforeInputHandled = false;
  }

  function armInputGuard(phase: 'keydown' | 'beforeinput') {
    if (phase === 'keydown') keydownHandled = true;
    else beforeInputHandled = true;
    clearTimeout(inputGuardTimer);
    inputGuardTimer = setTimeout(clearInputGuards, 0);
  }

  function togglePanel(button: HTMLButtonElement, panel: HTMLElement, open: boolean) {
    button.setAttribute('aria-pressed', String(open));
    panel.hidden = !open;
  }

  function send(keys: string, status: HTMLElement) {
    const ok = trigger(keys);
    status.textContent = ok
      ? `Sent ${keyParts(keys).map(keyLabel).join(' + ')}`
      : 'Cannot send key combo';
    status.dataset.error = String(!ok);
    if (status === triggerStatus) {
      clearTimeout(triggerStatusTimer);
      if (ok) triggerStatusTimer = setTimeout(() => { triggerStatus.textContent = ''; }, 2400);
    }
  }

  function sendFromKeyboard(keys: string) {
    paletteStatus.textContent = trigger(keys)
      ? `Sent ${keyParts(keys).map(keyLabel).join(' + ')}`
      : 'This key combo cannot be sent to the preview.';
  }

  function sendTextFromKeyboard(text: string) {
    const mods = latchedModifiers();
    for (const char of text) {
      const combo = keyComboFromChar(char, mods);
      if (combo) sendFromKeyboard(combo);
      else paletteStatus.textContent = `Cannot send "${char}" to the preview.`;
    }
  }

  function latchedModifiers() {
    return modifierButtons.flatMap(button => button.getAttribute('aria-pressed') === 'true' && button.dataset.modifier
      ? [button.dataset.modifier] : []);
  }

  function resetKeyboardInput() {
    if (document.activeElement === keyboardInput) {
      keyboardInput.value = keyboardSentinel;
      keyboardInput.setSelectionRange(1, 1);
    } else {
      keyboardInput.value = '';
    }
  }

  function updateKeyboardHint() {
    const mods = latchedModifiers().map(keyLabel);
    const active = document.activeElement === keyboardInput;
    if (mods.length) {
      keyboardHint.textContent = active ? `${mods.join(' + ')} + type a key` : `Keyboard (${mods.join(' + ')} + …)`;
    } else {
      keyboardHint.textContent = active ? 'Type to send keys' : coarsePointer.matches ? 'Tap for keyboard' : 'Type keys here';
    }
  }

  function setPaletteOpen(open: boolean) {
    togglePanel(paletteToggle, palette, open);
    if (open) {
      updateKeyboardHint();
      return;
    }
    if (document.activeElement === keyboardInput) keyboardInput.blur();
    keyboardInput.value = '';
    paletteStatus.textContent = '';
    paletteNav.hidden = paletteKeys.hidden = true;
    paletteNavToggle.setAttribute('aria-expanded', 'false');
    paletteMoreKeys.setAttribute('aria-expanded', 'false');
    for (const button of modifierButtons) button.setAttribute('aria-pressed', 'false');
    updateKeyboardHint();
  }

  function filteredBinds() {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return binds.filter(bind => {
      const issue = issues.get(comboId(bind));
      if (filter === 'conflicts' && issue?.type !== 'conflict') return false;
      if (filter === 'skipped' && !bind.skipReason) return false;
      const haystack = [bind.keys, ...keyParts(bind.keys).map(keyLabel), bind.dispatcher, bind.args,
        formatBindCommand(bind.dispatcher, bind.args), ...bind.flags, bind.submap, issue?.type,
        bindLocation(bind), bind.skipReason].join(' ').toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }

  function bindRow(bind: BindEntry) {
    const row = node('li', '', 'bind-row');
    const button = node('button', '', 'icon-btn bind-trigger');
    const universal = bind.flags.includes('submap_universal');
    const bindSubmap = bind.submap ?? '';
    const reachable = universal || bindSubmap === activeSubmap;
    const comboName = keyParts(bind.keys).map(keyLabel).join(' + ');
    const label = !reachable
      ? bindSubmap ? `Enter the "${bindSubmap}" submap first` : `Exit the "${activeSubmap}" submap first`
      : `Trigger ${comboName}`;
    button.type = 'button';
    button.disabled = !available || !reachable;
    button.setAttribute('aria-label', label);
    button.title = label;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const icon = document.createElementNS(svg.namespaceURI, 'use');
    svg.setAttribute('aria-hidden', 'true');
    icon.setAttribute('href', '#icon-play');
    svg.append(icon);
    button.append(svg);
    button.addEventListener('click', () => send(bind.keys, triggerStatus));

    let locationEl: HTMLElement;
    if (bind.location) {
      const loc = bind.location;
      const jump = node('button', bindLocation(bind), 'text-link bind-location');
      jump.type = 'button';
      jump.title = `Go to ${loc.file}, line ${loc.line}`;
      jump.setAttribute('aria-label', `Go to ${loc.file}, line ${loc.line}`);
      jump.addEventListener('click', () => openLocation(loc));
      locationEl = jump;
    } else {
      locationEl = node('span', '', 'bind-location');
    }
    const command = commandLine(bind.dispatcher, bind.args);
    if (bind.flags.length) command.title += ` (${flagText(bind.flags)})`;
    row.append(keyCombo(bind.keys), locationEl, command, button);

    const issue = issues.get(comboId(bind));
    if (issue || bind.skipReason) {
      const notes = node('div', '', 'bind-row-notes');
      if (issue) {
        row.dataset.issue = issue.type;
        const others = [...new Set(issue.binds.filter(other => other !== bind).map(bindLocation).filter(Boolean))];
        const detail = others.length ? `Also bound at ${others.join(', ')}` : 'Also bound elsewhere';
        const note = node('span', issue.type === 'duplicate' ? `Duplicate. ${detail}` : detail, 'bind-issue');
        notes.append(note);
      }
      if (bind.skipReason) {
        const note = node('span', bind.skipReason, 'bind-skip');
        note.title = bind.skipReason;
        notes.append(note);
      }
      row.append(notes);
    }
    return row;
  }

  function renderInspector() {
    submapBanner.hidden = !available || !activeSubmap;
    if (activeSubmap) submapLabel.textContent = `In submap: ${activeSubmap}`;

    const conflictCount = binds.filter(bind => issues.get(comboId(bind))?.type === 'conflict').length;
    const skippedCount = binds.filter(bind => Boolean(bind.skipReason)).length;
    if ((filter === 'conflicts' && !conflictCount) || (filter === 'skipped' && !skippedCount)) {
      filter = 'all';
    }
    const counts: Record<BindFilter, { label: string; n: number }> = {
      all: { label: 'All', n: binds.length },
      conflicts: { label: 'Conflicts', n: conflictCount },
      skipped: { label: 'Not runnable', n: skippedCount },
    };
    for (const button of filters) {
      const kind = button.dataset.bindFilter as BindFilter | undefined;
      if (!kind || !Object.hasOwn(counts, kind)) continue;
      const info = counts[kind];
      button.textContent = `${info.label} ${info.n}`;
      button.disabled = kind !== 'all' && info.n === 0;
      button.setAttribute('aria-pressed', String(filter === kind));
    }

    const shown = filteredBinds();
    const submapGroups: string[] = [];
    for (const bind of shown) {
      const name = bindGroup(bind);
      if (!(bindGroups as readonly string[]).includes(name) && !submapGroups.includes(name)) {
        submapGroups.push(name);
      }
    }
    const activeGroup = activeSubmap ? `Submap: ${activeSubmap}` : '';
    const orderedGroups = activeGroup && submapGroups.includes(activeGroup)
      ? [activeGroup, ...bindGroups, ...submapGroups.filter(name => name !== activeGroup)]
      : [...bindGroups, ...submapGroups];
    const groups = orderedGroups.flatMap(name => {
      const members = shown.filter(bind => bindGroup(bind) === name);
      if (!members.length) return [];
      if (name.startsWith('Submap: ')) {
        const isActive = name === activeGroup;
        members.sort((a, b) => {
          const isExit = (item: BindEntry) => item.dispatcher === 'hl.dsp.submap' && (!unquote(item.args) || unquote(item.args) === 'reset');
          const rank = (item: BindEntry) => isActive
            ? (isExit(item) ? 0 : item.submap ? 1 : 2)
            : (!item.submap ? 0 : isExit(item) ? 2 : 1);
          return rank(a) - rank(b);
        });
      } else {
        members.sort((a, b) => Number(Boolean(a.skipReason)) - Number(Boolean(b.skipReason)));
      }
      const group = node('section', '', 'bind-group');
      const rows = node('ul', '', 'bind-group-rows');
      rows.replaceChildren(...members.map(bindRow));
      group.append(node('h3', name), rows);
      return [group];
    });
    list.replaceChildren(...groups);

    if (!binds.length) {
      count.hidden = false;
      count.textContent = available
        ? 'The preview has no config binds to show.'
        : 'Start a native preview to inspect its binds.';
    } else {
      count.hidden = true;
      count.textContent = '';
      if (!shown.length) list.append(node('p', 'No binds match your search or filter.', 'note'));
    }
  }

  function scrollBindsToTop(target: HTMLElement = list) {
    list.scrollTop = 0;
    const paneScrolls = getComputedStyle(bindsPane).overflowY !== 'visible';
    if (paneScrolls) {
      if (target === submapBanner) {
        const bannerHeight = submapBanner.getBoundingClientRect().height;
        const delta = list.getBoundingClientRect().top - bindsPane.getBoundingClientRect().top - bannerHeight - 4;
        bindsPane.scrollTop = Math.max(0, bindsPane.scrollTop + delta);
      } else {
        bindsPane.scrollTop = 0;
      }
      return;
    }
    bindsPane.scrollTop = 0;
    if (bindsPanelEl.hidden || getComputedStyle(list).overflowY !== 'visible') return;
    const stickyBottom = Math.max(0, stageColumn.getBoundingClientRect().bottom);
    const targetTop = target.getBoundingClientRect().top;
    if (targetTop < stickyBottom + 8 || targetTop > window.innerHeight - 80) {
      window.scrollBy(0, targetTop - stickyBottom - 10);
    }
  }

  function setFilter(next: BindFilter) {
    filter = next;
    for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.bindFilter === next));
    triggerStatus.textContent = '';
    renderInspector();
    scrollBindsToTop(bindsPane);
  }

  function eventRow({ event, at }: TimedEvent) {
    const row = document.createElement('li');
    const headline = node('div', '', 'bind-event-headline');
    const result = node('div', '', 'bind-event-result');
    const noBind = /^(?:no (?:match|bind)|unmatched)/i.test(event.outcome);
    const skipped = /^(?:skip|error|unsupported)/i.test(event.outcome);
    const outcome = node('span', noBind ? 'No bind' : event.outcome, 'bind-outcome');
    outcome.dataset.result = noBind ? 'unmatched' : skipped ? 'skipped' : 'done';
    outcome.title = event.outcome;
    const time = node('time', relativeTime(at, Date.now()), 'bind-time');
    time.dateTime = new Date(at).toISOString();
    result.append(outcome, time);
    headline.append(keyCombo(event.keys), result);
    row.append(headline);
    if (event.dispatcher || event.args || event.flags.length) {
      const detail = node('div', '', 'bind-event-detail');
      if (event.dispatcher || event.args) detail.append(commandLine(event.dispatcher, event.args));
      if (event.flags.length) {
        const flags = node('span', flagText(event.flags), 'bind-flags');
        flags.title = flags.textContent ?? '';
        detail.append(flags);
      }
      row.append(detail);
    }
    return row;
  }

  function updateEventTimes() {
    const now = Date.now();
    for (const time of eventList.querySelectorAll('time')) {
      const label = relativeTime(Date.parse(time.dateTime), now);
      if (time.textContent !== label) time.textContent = label;
    }
  }

  function renderEvents() {
    eventList.replaceChildren(...events.map(eventRow));
    eventsEmpty.hidden = events.length > 0;
    eventsClear.disabled = events.length === 0;
  }

  function setCapture(next: typeof capture) {
    capture = next;
    eventsPause.textContent = next === 'idle' ? 'Start' : next === 'running' ? 'Pause' : 'Resume';
    eventsPause.toggleAttribute('data-paused', next !== 'running');
    eventsEmpty.textContent = next === 'idle' ? 'Start recording to see which binds fire.'
      : next === 'paused' ? 'Recording paused.' : 'Press a key in the preview to see what fired.';
    if (next !== 'running') stopCapture();
  }

  function setKeyboardCaptured(captured: boolean) {
    clearTimeout(fallbackTimer);
    keyboardStatus.toggleAttribute('data-captured', captured);
    if (captured && !coarsePointer.matches) {
      keyboardStatus.textContent = 'Keyboard lock on. Hold Esc to release.';
      keyboardStatus.hidden = false;
      fallbackTimer = setTimeout(() => { keyboardStatus.hidden = true; }, 3500);
    } else if (!captured && available && stage.hasAttribute('data-fullscreen') && !announcedFallback) {
      announcedFallback = true;
      keyboardStatus.textContent = 'Keyboard lock unavailable. Use Keys for shortcuts.';
      keyboardStatus.hidden = false;
      fallbackTimer = setTimeout(() => { keyboardStatus.hidden = true; }, 5500);
    } else {
      keyboardStatus.hidden = true;
    }
  }

  function syncEventsHost() {
    if (inFullscreen) {
      if (eventsPanel.parentElement !== stagePanels) stagePanels.prepend(eventsPanel);
      if (eventsClear.parentElement !== eventsHeader) eventsHeader.append(eventsClear, eventsPause);
      eventsPanel.hidden = eventsToggle.getAttribute('aria-pressed') !== 'true';
    } else {
      if (eventsPanel.parentElement !== eventsHost) eventsHost.append(eventsPanel);
      if (eventsClear.parentElement !== eventsInlineActions) eventsInlineActions.append(eventsClear, eventsPause);
      eventsPanel.hidden = false;
      eventsHost.hidden = !eventsOpenInline;
      eventsInlineActions.hidden = !eventsOpenInline;
      eventsSectionToggle.setAttribute('aria-expanded', String(eventsOpenInline));
    }
    syncEventsVisibility();
  }

  function startEventClock(active: boolean) {
    clearInterval(eventClock);
    if (active) {
      updateEventTimes();
      eventClock = setInterval(updateEventTimes, 1000);
    }
  }

  function syncEventsVisibility() {
    const visible = inFullscreen ? !eventsPanel.hidden : eventsOpenInline;
    if (visible) {
      if (capture === 'idle' || (capture === 'paused' && pausedByClose)) {
        pausedByClose = false;
        setCapture('running');
      }
    } else if (capture === 'running') {
      pausedByClose = true;
      setCapture('paused');
    }
    startEventClock(visible);
  }

  eventsSectionToggle.addEventListener('click', () => {
    eventsOpenInline = !eventsOpenInline;
    syncEventsHost();
  });

  submapExit.addEventListener('click', () => exitSubmap());

  eventsToggle.addEventListener('click', () => {
    const open = eventsPanel.hasAttribute('hidden');
    togglePanel(eventsToggle, eventsPanel, open);
    syncEventsVisibility();
  });
  eventsClear.addEventListener('click', () => {
    events.length = 0;
    renderEvents();
  });
  eventsPause.addEventListener('click', () => {
    pausedByClose = false;
    setCapture(capture === 'running' ? 'paused' : 'running');
  });
  paletteToggle.addEventListener('click', () => setPaletteOpen(palette.hasAttribute('hidden')));
  function togglePaletteDrawer(kind: 'nav' | 'media') {
    const showNav = kind === 'nav' ? paletteNav.hidden : false;
    const showMedia = kind === 'media' ? paletteKeys.hidden : false;
    paletteNav.hidden = !showNav;
    paletteKeys.hidden = !showMedia;
    paletteNavToggle.setAttribute('aria-expanded', String(showNav));
    paletteMoreKeys.setAttribute('aria-expanded', String(showMedia));
  }
  paletteNavToggle.addEventListener('click', () => togglePaletteDrawer('nav'));
  paletteMoreKeys.addEventListener('click', () => togglePaletteDrawer('media'));
  allBinds.addEventListener('click', event => {
    event.preventDefault();
    setPaletteOpen(false);
    search.value = '';
    setFilter('all');
    showBinds();
  });
  search.addEventListener('input', () => { triggerStatus.textContent = ''; renderInspector(); });
  for (const button of filters) {
    button.addEventListener('click', () => {
      const next = button.dataset.bindFilter;
      if (next === 'all' || next === 'conflicts' || next === 'skipped') setFilter(next);
    });
  }
  for (const button of modifierButtons) {
    button.addEventListener('pointerdown', () => {
      keepKeyboardFocus = document.activeElement === keyboardInput;
    });
    button.addEventListener('mousedown', event => {
      if (document.activeElement === keyboardInput) event.preventDefault();
    });
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
      if (keepKeyboardFocus) {
        keepKeyboardFocus = false;
        keyboardInput.focus({ preventScroll: true });
      }
      updateKeyboardHint();
    });
  }
  for (const button of mediaButtons) {
    button.addEventListener('click', () => {
      const key = button.dataset.previewKey;
      if (key) send([...latchedModifiers(), key].join(' + '), paletteStatus);
    });
  }
  keyboardInput.addEventListener('focus', () => {
    clearInputGuards();
    composing = false;
    resetKeyboardInput();
    updateKeyboardHint();
  });
  keyboardInput.addEventListener('blur', () => {
    clearInputGuards();
    composing = false;
    keyboardInput.value = '';
    updateKeyboardHint();
  });
  keyboardInput.addEventListener('compositionstart', () => { composing = true; });
  keyboardInput.addEventListener('compositionend', event => {
    composing = false;
    if (event.data) {
      armInputGuard('beforeinput');
      sendTextFromKeyboard(event.data);
    }
    resetKeyboardInput();
  });
  keyboardInput.addEventListener('keydown', event => {
    clearInputGuards();
    if (event.isComposing || composing) return;
    const mods = latchedModifiers();
    const combo = latchedKeyCombo(event, mods);
    if (!combo) return;
    event.preventDefault();
    event.stopPropagation();
    armInputGuard('keydown');
    if (!event.repeat || !mods.length) sendFromKeyboard(combo);
  });
  keyboardInput.addEventListener('keyup', () => { keydownHandled = false; });
  keyboardInput.addEventListener('beforeinput', event => {
    if (composing || event.inputType === 'insertCompositionText') return;
    if (keydownHandled) {
      event.preventDefault();
      resetKeyboardInput();
      return;
    }
    const mods = latchedModifiers();
    if (event.inputType === 'deleteContentBackward') {
      event.preventDefault();
      armInputGuard('beforeinput');
      sendFromKeyboard([...mods, 'BackSpace'].join(' + '));
      resetKeyboardInput();
    } else if (event.inputType === 'deleteContentForward') {
      event.preventDefault();
      armInputGuard('beforeinput');
      sendFromKeyboard([...mods, 'Delete'].join(' + '));
      resetKeyboardInput();
    } else if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') {
      event.preventDefault();
      armInputGuard('beforeinput');
      sendFromKeyboard([...mods, 'Return'].join(' + '));
      resetKeyboardInput();
    } else if ((event.inputType === 'insertText' || event.inputType === 'insertReplacementText' || event.inputType === 'insertFromPaste') && event.data) {
      event.preventDefault();
      armInputGuard('beforeinput');
      sendTextFromKeyboard(event.data);
      resetKeyboardInput();
    }
  });
  keyboardInput.addEventListener('input', () => {
    if (composing) return;
    if (keydownHandled || beforeInputHandled) {
      clearInputGuards();
      resetKeyboardInput();
      return;
    }
    const raw = keyboardInput.value;
    if (!raw) {
      sendFromKeyboard([...latchedModifiers(), 'BackSpace'].join(' + '));
    } else {
      const inserted = raw.replaceAll(keyboardSentinel, '');
      if (inserted) sendTextFromKeyboard(inserted);
    }
    resetKeyboardInput();
  });
  document.addEventListener('keydown', event => {
    if (palette.hidden || event.defaultPrevented || event.isComposing || !(event.target instanceof Element)) return;
    if (event.target === keyboardInput) return;
    const inPalette = palette.contains(event.target);
    if (!inPalette && !desktop.contains(event.target)) return;
    // Keep Tab, Enter and Space available for navigating and activating palette controls.
    if (inPalette && ['Tab', 'Enter', 'Space'].includes(event.code)) return;
    const modifiers = latchedModifiers();
    if (!modifiers.length) return;
    const combo = latchedKeyCombo(event, modifiers);
    if (!combo) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) send(combo, paletteStatus);
  }, { capture: true });

  coarsePointer.addEventListener('change', updateKeyboardHint);
  updateKeyboardHint();
  syncEventsHost();
  renderInspector();
  return {
    get recordingEvents() { return capture === 'running'; },
    get activeSubmap() { return activeSubmap; },
    setActiveSubmap(next: string) {
      if (activeSubmap === next) return;
      const hadFocus = list.contains(document.activeElement) || submapBanner.contains(document.activeElement);
      activeSubmap = next;
      renderInspector();
      if (next) scrollBindsToTop(submapBanner);
      const keepCurrent = palette.contains(document.activeElement) || desktop.contains(document.activeElement);
      if (next && !keepCurrent && (!bindsPanelEl.hidden || hadFocus || document.activeElement === document.body)) {
        const target = coarsePointer.matches ? submapExit : (desktop.querySelector<HTMLElement>('canvas') ?? submapExit);
        target.focus({ preventScroll: true });
      } else if (!next && hadFocus) {
        document.getElementById('binds-tab')?.focus({ preventScroll: true });
      }
    },
    setFullscreen(next: boolean) {
      if (inFullscreen === next) return;
      inFullscreen = next;
      syncEventsHost();
    },
    setBinds(next: BindEntry[]) {
      binds = next;
      issues = findIssues(binds);
      triggerStatus.textContent = '';
      renderInspector();
    },
    addEvent(event: BindEvent) {
      if (capture !== 'running') return;
      const item = { event, at: Date.now() };
      events.unshift(item);
      if (events.length > 50) events.pop();
      eventList.prepend(eventRow(item));
      if (eventList.childElementCount > 50) eventList.lastElementChild?.remove();
      eventsEmpty.hidden = true;
      eventsClear.disabled = false;
    },
    setAvailable(next: boolean) {
      if (available === next) return;
      available = next;
      stageActions.hidden = !next;
      paletteToggle.hidden = !next;
      eventsSection.hidden = !next;
      if (!next) {
        activeSubmap = '';
        eventsOpenInline = false;
        syncEventsHost();
        setKeyboardCaptured(false);
        togglePanel(eventsToggle, eventsPanel, false);
        setPaletteOpen(false);
        clearInterval(eventClock);
        events.length = 0;
        pausedByClose = false;
        setCapture('idle');
        renderEvents();
      }
      renderInspector();
    },
    setKeyboardCaptured,
  };
}
