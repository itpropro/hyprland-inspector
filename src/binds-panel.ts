import type { PreviewBind as BindEntry, PreviewBindEvent as BindEvent } from './preview-events';
import { latchedKeyCombo } from './bind-keys';

type Issue = { type: 'duplicate' | 'conflict'; binds: BindEntry[] };
type BindFilter = 'all' | 'conflicts' | 'skipped';
type TimedEvent = { event: BindEvent; at: number };

const keyNames: Readonly<Record<string, string>> = {
  SUPER: 'Super', SHIFT: 'Shift', CTRL: 'Ctrl', CONTROL: 'Ctrl', ALT: 'Alt',
  ESCAPE: 'Esc', PRINT: 'Print', BACKSPACE: 'Backspace',
  XF86MONBRIGHTNESSDOWN: 'Brightness −', XF86MONBRIGHTNESSUP: 'Brightness +',
  XF86AUDIOLOWERVOLUME: 'Volume −', XF86AUDIORAISEVOLUME: 'Volume +',
  XF86AUDIOMUTE: 'Mute', XF86AUDIOMICMUTE: 'Mic mute',
  XF86AUDIOPREV: 'Previous track', XF86AUDIONEXT: 'Next track',
  XF86AUDIOPLAY: 'Play', XF86AUDIOPAUSE: 'Pause',
  MOUSE_UP: 'Scroll up', MOUSE_DOWN: 'Scroll down',
};

function keyParts(keys: string) {
  return keys.split(/\s*\+\s*/).map(part => part.trim()).filter(Boolean);
}

function keyLabel(key: string) {
  const upper = key.toUpperCase();
  const mouse = /^MOUSE:(\d+)$/.exec(upper);
  return Object.hasOwn(keyNames, upper) ? keyNames[upper]!
    : mouse ? `Mouse ${mouse[1]}`
      : key.length === 1 ? upper : key;
}

function comboId(bind: BindEntry) {
  const keys = keyParts(bind.keys).map(key => key.toUpperCase());
  const button = keys.pop();
  const modifiers = keys.map(key => {
    if (key === 'CONTROL') return 'CTRL';
    if (key === 'MOD4' || key === 'WIN') return 'SUPER';
    if (key === 'MOD1') return 'ALT';
    return key;
  }).sort();
  const phase = bind.flags.filter(flag => ['release', 'long_press', 'click', 'drag'].includes(flag)).sort();
  return JSON.stringify([modifiers, button, phase]);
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

function bindGroup(bind: BindEntry): typeof bindGroups[number] {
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

function commandLine(dispatcher: string, args: string) {
  const text = [dispatcher, args].filter(Boolean).join(' ');
  const command = node('code', text, 'bind-command');
  command.title = text;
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

export function wireBindsPanel(desktop: HTMLElement, trigger: (keys: string) => boolean, showBinds: () => void, stopCapture: () => void) {
  const stage = need<HTMLElement>('#stage');
  const stageActions = need<HTMLElement>('#bind-stage-actions');
  const eventsToggle = need<HTMLButtonElement>('#bind-overlay-toggle');
  const eventsPanel = need<HTMLElement>('#bind-overlay');
  const eventsEmpty = need<HTMLElement>('#bind-events-empty');
  const eventsClear = need<HTMLButtonElement>('#bind-events-clear');
  const eventsPause = need<HTMLButtonElement>('#bind-events-pause');
  const eventList = need<HTMLOListElement>('#bind-events');
  const paletteToggle = need<HTMLButtonElement>('#key-palette-toggle');
  const palette = need<HTMLElement>('#key-palette');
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
  let available = false;
  let binds: BindEntry[] = [];
  let issues = new Map<string, Issue>();
  let filter: BindFilter = 'all';
  const events: TimedEvent[] = [];
  let capture: 'idle' | 'running' | 'paused' = 'idle';
  let eventClock: ReturnType<typeof setInterval> | undefined;
  let announcedFallback = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  function togglePanel(button: HTMLButtonElement, panel: HTMLElement, open: boolean) {
    button.setAttribute('aria-pressed', String(open));
    panel.hidden = !open;
  }

  function send(keys: string, status: HTMLElement) {
    status.textContent = trigger(keys) ? '' : 'This key combo cannot be sent to the preview.';
  }

  function latchedModifiers() {
    return modifierButtons.flatMap(button => button.getAttribute('aria-pressed') === 'true' && button.dataset.modifier
      ? [button.dataset.modifier] : []);
  }

  function setPaletteOpen(open: boolean) {
    togglePanel(paletteToggle, palette, open);
    if (open) return;
    paletteStatus.textContent = '';
    for (const button of modifierButtons) button.setAttribute('aria-pressed', 'false');
  }

  function filteredBinds() {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return binds.filter(bind => {
      const issue = issues.get(comboId(bind));
      if (filter === 'conflicts' && issue?.type !== 'conflict') return false;
      if (filter === 'skipped' && !bind.skipReason) return false;
      const haystack = [bind.keys, ...keyParts(bind.keys).map(keyLabel), bind.dispatcher, bind.args,
        ...bind.flags, issue?.type, bindLocation(bind), bind.skipReason].join(' ').toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }

  function bindRow(bind: BindEntry) {
    const row = node('li', '', 'bind-row');
    const button = node('button', '', 'icon-btn bind-trigger');
    const label = `Trigger ${keyParts(bind.keys).map(keyLabel).join(' + ')}`;
    button.type = 'button';
    button.disabled = !available;
    button.setAttribute('aria-label', label);
    button.title = label;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const icon = document.createElementNS(svg.namespaceURI, 'use');
    svg.setAttribute('aria-hidden', 'true');
    icon.setAttribute('href', '#icon-play');
    svg.append(icon);
    button.append(svg);
    button.addEventListener('click', () => send(bind.keys, triggerStatus));

    const location = node('span', bindLocation(bind), 'bind-location');
    location.title = location.textContent ?? '';
    const command = commandLine(bind.dispatcher, bind.args);
    if (bind.flags.length) command.title += ` (${flagText(bind.flags)})`;
    row.append(keyCombo(bind.keys), location, command, button);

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
        const note = node('span', 'Skipped in preview', 'bind-skip');
        note.title = bind.skipReason;
        notes.append(note);
      }
      row.append(notes);
    }
    return row;
  }

  function renderInspector() {
    const shown = filteredBinds();
    const groups = bindGroups.flatMap(name => {
      const members = shown.filter(bind => bindGroup(bind) === name);
      if (!members.length) return [];
      const group = node('section', '', 'bind-group');
      const rows = node('ul', '', 'bind-group-rows');
      rows.replaceChildren(...members.map(bindRow));
      group.append(node('h3', name), rows);
      return [group];
    });
    list.replaceChildren(...groups);

    if (!binds.length) {
      count.textContent = available
        ? 'The preview has no config binds to show.'
        : 'Start a native preview with a Lua config to inspect its binds.';
    } else {
      const conflicts = [...issues.values()].filter(issue => issue.type === 'conflict').length;
      const duplicates = issues.size - conflicts;
      count.textContent = [
        `${binds.length} ${binds.length === 1 ? 'bind' : 'binds'}`,
        `${conflicts} ${conflicts === 1 ? 'conflict' : 'conflicts'}`,
        duplicates ? `${duplicates} ${duplicates === 1 ? 'duplicate' : 'duplicates'}` : '',
      ].filter(Boolean).join(', ');
      if (!shown.length) list.append(node('p', 'No binds match your search or filter.', 'note'));
    }
  }

  function setFilter(next: BindFilter) {
    filter = next;
    for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.bindFilter === next));
    triggerStatus.textContent = '';
    list.scrollTop = 0;
    renderInspector();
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
    if (captured) {
      keyboardStatus.textContent = 'Keyboard lock on. Hold Esc to release.';
      keyboardStatus.hidden = false;
    } else if (available && stage.hasAttribute('data-fullscreen') && !announcedFallback) {
      announcedFallback = true;
      keyboardStatus.textContent = 'Keyboard lock unavailable. Use Keys for shortcuts.';
      keyboardStatus.hidden = false;
      fallbackTimer = setTimeout(() => { keyboardStatus.hidden = true; }, 5500);
    } else {
      keyboardStatus.hidden = true;
    }
  }

  eventsToggle.addEventListener('click', () => {
    const open = eventsPanel.hasAttribute('hidden');
    togglePanel(eventsToggle, eventsPanel, open);
    clearInterval(eventClock);
    if (open) {
      updateEventTimes();
      eventClock = setInterval(updateEventTimes, 1000);
    }
  });
  eventsClear.addEventListener('click', () => {
    events.length = 0;
    renderEvents();
  });
  eventsPause.addEventListener('click', () => setCapture(capture === 'running' ? 'paused' : 'running'));
  paletteToggle.addEventListener('click', () => setPaletteOpen(palette.hasAttribute('hidden')));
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
    button.addEventListener('click', () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')));
  }
  for (const button of mediaButtons) {
    button.addEventListener('click', () => {
      const key = button.dataset.previewKey;
      if (key) send([...latchedModifiers(), key].join(' + '), paletteStatus);
    });
  }
  document.addEventListener('keydown', event => {
    if (palette.hidden || event.defaultPrevented || event.isComposing || !(event.target instanceof Element)) return;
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

  renderInspector();
  return {
    get recordingEvents() { return capture === 'running'; },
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
      renderInspector();
      if (next) return;
      setKeyboardCaptured(false);
      togglePanel(eventsToggle, eventsPanel, false);
      setPaletteOpen(false);
      clearInterval(eventClock);
      events.length = 0;
      setCapture('idle');
      renderEvents();
    },
    setKeyboardCaptured,
  };
}
