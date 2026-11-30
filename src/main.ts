import { appearanceLua, options, record, sample, setOption, type AppearanceKey } from './appearance';
import { configBytes, inspectSource, maxConfigBytes, moduleAliases, readPreviewSource, type ConfigSource } from './config';
import { fromHash, makeLink, readSnapshot, downloadSnapshot, maxPreviewBytes, type Snapshot } from './share';
import { canStartNative, checkGreeter, monitorLua, openNative, type BootStep } from './native';
import { readGreeterSource, type GreeterSource } from './greeter-config';
import type { HardwareAction, HardwareBindings } from './hardware';
import { wireEditor } from './editor';
import { wireFullscreen } from './fullscreen';
import { wireBindsPanel } from './binds-panel';
import { canonicalBindCombo, lockPreviewKeyboard, unlockPreviewKeyboard } from './bind-keys';
import type { PreviewBind, PreviewLocation, PreviewMessage, PreviewReport } from './preview-events';
import { initialHardware, mobileNativeOutput, outputBounds, outputScales, readNativeLaunchMode, readNativeOutput, type HardwareControl, type HardwareState, type NativeLaunchMode, type NativeOutput } from './native-settings';
import { isWorkspaceLayout, readWorkspaceRules, workspaceLayouts, workspaceRulesLua, type Workspace, type WorkspaceRule } from './workspaces';
import { companionFile, lockConfig, paperConfig } from './companion-config';
import { examples } from './examples';
import { readStatusBar, statusBarIds, statusBars, type StatusBarId } from './status-bars';
import { compileWaybar, maxWaybarBytes, maxWaybarFontBytes, readWaybarSource, waybarFileKind, type WaybarPreview, type WaybarSource } from './waybar-config';

function element<T extends HTMLElement>(id: string): T {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing element #${id}`);
  return item as T;
}

const controls = element('controls');
const stage = element('stage');
const nativeDesktop = element('native-desktop');
const nativeViewport = element('native-viewport');
const zoomButton = element<HTMLButtonElement>('stage-zoom');
const fullscreenButton = element<HTMLButtonElement>('stage-fullscreen');
const nativeDim = element('native-dim');
const nativeOsd = element('native-osd');
const outputForm = element<HTMLFormElement>('native-output');
const outputWidth = element<HTMLInputElement>('output-width');
const outputHeight = element<HTMLInputElement>('output-height');
const outputScale = element<HTMLSelectElement>('output-scale');
const fitOutput = element<HTMLButtonElement>('fit-output');
const launchMode = element<HTMLSelectElement>('launch-mode');
const resizePreview = element<HTMLButtonElement>('resize-preview');
const displayButton = element<HTMLButtonElement>('display-button');
const displayPopover = element('display-popover');
const workspaceButton = element<HTMLButtonElement>('workspace-button');
const workspacePopover = element('workspace-popover');
const workspaceList = element('workspace-list');
const workspaceLayout = element<HTMLSelectElement>('workspace-layout');
const newWorkspace = element<HTMLButtonElement>('new-workspace');
const workspaceRulesDetails = element<HTMLDetailsElement>('workspace-rules');
const showWorkspaceRules = element<HTMLButtonElement>('show-workspace-rules');
const phoneResolution = element<HTMLSelectElement>('phone-resolution');
const phoneScale = element<HTMLSelectElement>('phone-scale');
const brightness = element<HTMLInputElement>('preview-brightness');
const volume = element<HTMLInputElement>('preview-volume');
const speakerMute = element<HTMLButtonElement>('speaker-mute');
const micMute = element<HTMLButtonElement>('mic-mute');
const sourceName = element('source-name');
const sourceText = element<HTMLTextAreaElement>('source');
const sourceFormat = element<HTMLSelectElement>('format');
const sourceFile = element<HTMLSelectElement>('source-file');
const sourceStatus = element('source-status');
const waybarUpload = element<HTMLInputElement>('waybar-upload');
const openWaybar = element<HTMLButtonElement>('open-waybar-files');
const chooseWaybarEntry = element<HTMLButtonElement>('set-waybar-entry');
const sourcePanel = element('source-panel');
const sourceDialog = element<HTMLDialogElement>('source-dialog');
const expandSource = element<HTMLButtonElement>('expand-source');
const applySourceButton = element<HTMLButtonElement>('apply-source');
const revertSourceButton = element<HTMLButtonElement>('revert-source');
const sourceExample = element<HTMLSelectElement>('source-example');
const loadExample = element<HTMLButtonElement>('load-example');
const lockLoading = element('lock-loading');
const greeterAtBoot = element<HTMLInputElement>('greeter-at-boot');
const barSelect = element<HTMLSelectElement>('status-bar');
const barLoading = element('status-bar-loading');
const greeterTab = element<HTMLButtonElement>('greeter-tab');
const greeterText = element<HTMLTextAreaElement>('greeter-source');
const greeterCommand = element<HTMLInputElement>('greeter-command');
const greeterFile = element<HTMLInputElement>('greeter-toml-file');
const greeterStatus = element('greeter-status');
const greeterApply = element<HTMLButtonElement>('apply-greeter');
const greeterHint = element('greeter-dirty');
const toast = element('toast');
const toastMessage = element('toast-message');
const importButton = element<HTMLButtonElement>('import');
const file = element<HTMLInputElement>('file');
const newWindow = element<HTMLButtonElement>('new-window');
const dialog = element<HTMLDialogElement>('share-dialog');
const includeSource = element<HTMLInputElement>('include-source');
const shareNote = element('share-note');
const shareLink = element<HTMLTextAreaElement>('share-link');
const shareStatus = element('share-status');
const copy = element<HTMLButtonElement>('copy');
const reset = element<HTMLButtonElement>('reset');
const stopButtons = [element<HTMLButtonElement>('stop-session'), element<HTMLButtonElement>('phone-stop')];
const sceneButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-scene]'));
const presets = Array.from(displayPopover.querySelectorAll<HTMLButtonElement>('button[data-width][data-height]'));
const refreshSource = wireEditor(element('source-editor'), sourceText, () => sourceFile.value === '@greeter');
const refreshGreeter = wireEditor(element('greeter-editor'), greeterText, true);
const phone = matchMedia('(max-width: 900px)');
const touchPrimary = matchMedia('(pointer: coarse)');

type Tab = 'session' | 'appearance' | 'source' | 'binds' | 'greeter';
type Scene = 'desktop' | 'lock' | 'greeter';
const tabNames: Tab[] = ['session', 'appearance', 'source', 'binds', 'greeter'];
let tab: Tab = 'appearance';
let fullscreen = false;
let focusBindsOnExit = false;
let scene: Scene = 'desktop';
let appearance = { ...sample };
let baseline = { ...sample };
let appearanceOverridden = false;
let bindings: HardwareBindings = {};
let workspaces: Workspace[] = [];
let activeWorkspace: Workspace | undefined;
let workspaceRules: WorkspaceRule[] = [];
const emptySource: ConfigSource = { format: 'lua', text: '' };
const defaultWaybar: WaybarSource = { entry: 'config.jsonc', files: statusBars.waybar.files };
const noWaybarFonts = new Map<string, Uint8Array>();
let waybarSource = structuredClone(defaultWaybar);
let appliedWaybar: WaybarSource | undefined;
let waybarFonts = noWaybarFonts;
let appliedWaybarFonts = noWaybarFonts;
let waybarPreview: WaybarPreview | undefined;

let waybarStatus = '';
let draft = structuredClone(emptySource);
let appliedSource = structuredClone(emptySource);
let appliedName = sourceName.textContent;
let hyprlandStatus = '';
const barStorageKey = 'hyprland-inspector.status-bar';
let preferredBar: StatusBarId | undefined;
try { preferredBar = readStatusBar(localStorage.getItem(barStorageKey)); } catch { /* Storage is optional. */ }
for (const id of statusBarIds) {
  if (readStatusBar(id)) barSelect.add(new Option(statusBars[id].label, id));
}
element('status-bar-settings').hidden = barSelect.options.length === 1;

const greeterStorageKey = 'hyprland-inspector.greeter';
const savedGreeter = loadGreeterSettings();
let greeterEnabled = savedGreeter.enabled;
let appliedGreeter = savedGreeter.source;
let greeterSource = { ...appliedGreeter };

function loadGreeterSettings() {
  try {
    const saved = record(JSON.parse(localStorage.getItem(greeterStorageKey) ?? 'null'));
    return { enabled: saved?.enabled === true, source: readGreeterSource(saved?.source) ?? { toml: '', command: '' } };
  } catch {
    return { enabled: false, source: { toml: '', command: '' } };
  }
}

function saveGreeterSettings() {
  try {
    localStorage.setItem(greeterStorageKey, JSON.stringify({ enabled: greeterEnabled, source: appliedGreeter }));
  } catch {
    say('Browser storage is unavailable. Greeter settings will reset when you reload.', true);
  }
}
let greeterRunning = false;
let greeterPending = false;
const previewAvailable = canStartNative();
let sessionStarting = previewAvailable;
let sessionError = '';
let greeterChecking = false;
let greeterInvalid = false;
let greeterErrorLine: string | undefined;
let greeterRevision = 0;
let greeterCheckTimer: ReturnType<typeof setTimeout> | undefined;
const privateLink = location.hostname.endsWith('.ts.net') || location.hostname === '127.0.0.1';
let native: Awaited<ReturnType<typeof openNative>> | undefined;
const bindsPanel = wireBindsPanel(nativeDesktop, keys => native?.triggerBind(keys) ?? false, showBinds, clearPendingBinds);
let sourceReport: PreviewReport | undefined;
let activeBinds: PreviewBind[] = [];
let aliasTimer: ReturnType<typeof setTimeout> | undefined;
let keyboardRequested = false;
let keyboardRevision = 0;
const pendingBinds = new Map<string, ReturnType<typeof setTimeout>>();
let locked = false;
let nativeActionPending = false;
let shareRevision = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let osdTimer: ReturnType<typeof setTimeout> | undefined;
const outputStorageKey = 'hyprland-inspector.output';
const zoomStorageKey = 'hyprland-inspector.zoom';
let actualSize = loadActualSize();
const defaultOutput: NativeOutput = { width: 1920, height: 1080, scale: 1 };
let previewOutput = loadOutput();
let preferredMode: NativeLaunchMode = 'start-hyprland';

function loadOutput(): NativeOutput {
  const fallback = phone.matches && touchPrimary.matches ? mobileNativeOutput : defaultOutput;
  try {
    return readNativeOutput(JSON.parse(localStorage.getItem(outputStorageKey) ?? 'null')) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadActualSize() {
  try {
    return sessionStorage.getItem(zoomStorageKey) === 'actual';
  } catch {
    return false;
  }
}

function updateZoomButton() {
  zoomButton.textContent = actualSize ? '100%' : 'Fit';
  const label = actualSize ? 'Preview zoom, 100%. Switch to Fit.' : 'Preview zoom, Fit. Switch to 100%.';
  zoomButton.setAttribute('aria-label', label);
  zoomButton.title = label;
}

zoomButton.addEventListener('click', () => {
  actualSize = !actualSize;
  native?.setActualSize(actualSize);
  updateZoomButton();
  try {
    sessionStorage.setItem(zoomStorageKey, actualSize ? 'actual' : 'fit');
  } catch {
    // The current tab still keeps the selected zoom.
  }
});

const inputs = new Map<AppearanceKey, { input: HTMLInputElement; output?: HTMLOutputElement }>();

function say(message: string, error = false) {
  if (message && !error && !toast.hidden && toast.dataset.error === 'true') return;
  clearTimeout(toastTimer);
  toastMessage.textContent = message;
  toast.dataset.error = String(error);
  toast.hidden = !message;
  if (message && !error) toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
}
element('dismiss-toast').addEventListener('click', () => say(''));

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'The inspector could not complete the action.';
}

function report(error: unknown) {
  say(messageOf(error), true);
}

function setView(view: Tab) {
  tab = view;
  for (const name of tabNames) {
    const button = element<HTMLButtonElement>(`${name}-tab`);
    button.setAttribute('aria-selected', String(name === view));
    button.tabIndex = name === view ? 0 : -1;
    element(`${name}-panel`).hidden = name !== view;
  }
}

function focusBindsTab() {
  if (phone.matches) window.scrollTo(0, 0);
  element('binds-tab').focus({ preventScroll: true });
}

function showBinds() {
  setView('binds');
  if (fullscreen) {
    focusBindsOnExit = true;
    fullscreenButton.click();
  } else focusBindsTab();
}

function navigateButtons(event: KeyboardEvent, buttons: HTMLButtonElement[], activate: (button: HTMLButtonElement) => void) {
  const enabled = buttons.filter(button => !button.hidden && !button.disabled && button.getAttribute('aria-disabled') !== 'true');
  const index = enabled.findIndex(button => button === event.target);
  if (index < 0) return;
  const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1
    : event.key === 'ArrowRight' ? (index + 1) % enabled.length
    : event.key === 'ArrowLeft' ? (index + enabled.length - 1) % enabled.length : -1;
  const next = enabled[nextIndex];
  if (!next) return;
  event.preventDefault();
  next.focus();
  activate(next);
}

const tabs = tabNames.map(name => element<HTMLButtonElement>(`${name}-tab`));
tabs.forEach((button, index) => {
  const name = tabNames[index];
  if (name) button.addEventListener('click', () => setView(name));
});
element('inspector-tabs').addEventListener('keydown', event => {
  navigateButtons(event, tabs, button => button.click());
});

for (const [title, members] of [
  ['Transparency', ['activeOpacity', 'inactiveOpacity', 'blur', 'blurSize', 'blurPasses']],
  ['Window frame', ['rounding', 'borderSize', 'activeBorder', 'inactiveBorder']],
  ['Layout', ['innerGap', 'outerGap']],
] satisfies [string, AppearanceKey[]][]) {
  const section = document.createElement('section');
  section.className = 'control-section';
  const heading = document.createElement('h3');
  heading.textContent = title;
  section.append(heading);
  for (const key of members) {
    const option = options[key];
    const label = document.createElement('label');
    label.className = 'control';
    label.title = option.path;
    const name = document.createElement('span');
    name.textContent = option.label;
    const input = document.createElement('input');
    input.id = `option-${key}`;
    input.type = 'min' in option ? 'range' : typeof option.initial === 'boolean' ? 'checkbox' : 'color';
    label.append(name, input);
    let output;
    if ('min' in option) {
      input.min = String(option.min);
      input.max = String(option.max);
      input.step = String(option.step);
      output = document.createElement('output');
      output.htmlFor = input.id;
      output.setAttribute('aria-hidden', 'true');
      label.append(output);
    }
    inputs.set(key, { input, output });
    input.addEventListener('input', () => {
      setOption(appearance, key, input.type === 'checkbox' ? input.checked : input.value);
      update();
    });
    section.append(label);
  }
  controls.append(section);
}

function update(publishNative = true) {
  for (const [key, { input, output }] of inputs) {
    const value = appearance[key];
    if (typeof value === 'boolean') input.checked = value;
    else input.value = String(value);
    if (input.type === 'range') paintSlider(input);
    if (output) output.value = key === 'activeOpacity' || key === 'inactiveOpacity' ? `${Math.round(Number(value) * 100)}%` : String(value);
    input.disabled = (key === 'blurSize' || key === 'blurPasses') && !appearance.blur;
  }
  syncSourceText();
  if (publishNative) appearanceOverridden = true;
  clearTimeout(timer);
  const desktop = native;
  if (desktop && publishNative) {
    timer = setTimeout(() => {
      void desktop.apply({ ...appearance }, bindings).catch((error: unknown) => { if (native === desktop) report(error); });
    }, 150);
  }
}

function isSourceDirty() {
  return JSON.stringify(draft) !== JSON.stringify(appliedSource);
}

function isGreeterDirty() {
  return greeterSource.toml !== appliedGreeter.toml || greeterSource.command !== appliedGreeter.command;
}

function updateDrafts() {
  const sourceDirty = isSourceDirty();
  const greeterDirty = isGreeterDirty();
  const waybarDirty = JSON.stringify(waybarSource) !== JSON.stringify(appliedWaybar ?? defaultWaybar) || waybarFonts !== appliedWaybarFonts;
  element('dirty-doc').hidden = !sourceDirty && !greeterDirty && !waybarDirty;
  const greeterFile = greeterField();
  const dirty = greeterFile ? greeterDirty : waybarFilename() ? waybarDirty : sourceDirty;
  element('source-dot').hidden = !sourceDirty && !greeterDirty && !waybarDirty;
  element('source-dirty').hidden = sourceFile.value === '@preview' || !dirty;
  element('greeter-dot').hidden = !greeterDirty;
  greeterHint.hidden = !greeterDirty && !greeterInvalid;
  const lineHint = greeterInvalid && greeterErrorLine ? 'Fix line ' + greeterErrorLine : '';
  greeterHint.textContent = lineHint || (greeterInvalid ? 'Fix the greeter configuration to apply' : 'Unapplied edits');
  greeterHint.title = lineHint ? lineHint + ' to apply' : greeterHint.textContent;
  revertSourceButton.disabled = !dirty || nativeActionPending || greeterPending;
  element<HTMLButtonElement>('revert-greeter').disabled = !greeterDirty || greeterPending;
  const modules = draft.modules?.length ?? 0;
  element('source-modules').textContent = modules ? 'and ' + modules + (modules === 1 ? ' module' : ' modules') : '';
  element('source-modules').hidden = modules === 0;
}

function greeterField() {
  if (sourceFile.value === '@greeter') return 'toml';
  if (sourceFile.value === '@greeter-command') return 'command';
}

function waybarFilename() {
  return sourceFile.value.startsWith('@waybar:') ? sourceFile.value.slice(8) : undefined;
}

function mainFilename() {
  return draft.name ?? (draft.format === 'lua' ? 'hyprland.lua' : 'hyprland.conf');
}

function selectedSourceFile() {
  return sourceFile.value === '@main' ? draft
    : [...(draft.modules ?? []), ...(draft.companions ?? [])].find(file => file.name === sourceFile.value);
}

function previewSettingsText() {
  const output = previewOutput;
  const binds = activeBinds.map(({ keys, dispatcher, args, location, defaultBinding }) => {
    const key = JSON.stringify(keys);
    if (defaultBinding && dispatcher.startsWith('hl.dsp.')) return `hl.bind(${key}, ${dispatcher}(${args}))`;
    if (defaultBinding && dispatcher === 'Open terminal') return `hl.bind(${key}, hl.dsp.exec_cmd("foot"))`;
    const action = [dispatcher, args].filter(Boolean).join(' ').replace(/\s+/g, ' ');
    return `-- ${key}: ${action}${location ? ` (${location.file}:${location.line})` : ''}`;
  });
  return [appearanceLua(appearance), `-- Preview output: ${output.width} × ${output.height}\n${monitorLua(output).trim()}`,
    workspaceRulesLua(workspaceRules), binds.length ? '-- Active keybinds\n' + binds.join('\n') : ''].filter(Boolean).join('\n\n') + '\n';
}

function syncSourceText(force = false) {
  if (!sourceFile.value) return;
  const field = greeterField();
  const selected = selectedSourceFile();
  const waybar = waybarFilename();
  const text = waybar ? waybarSource.files[waybar] ?? ''
    : field ? greeterSource[field] : sourceFile.value === '@preview' ? previewSettingsText()
    : selected === draft && !draft.name && !draft.text && !isSourceDirty() && draft.format === 'lua' ? appearanceLua(appearance)
      : selected?.text ?? (sourceFile.value === 'hyprlock.conf' ? lockConfig : paperConfig);
  if (sourceText.value !== text) sourceText.value = text;
  else if (!force) return;
  refreshSource();
}

function showSourceFiles(selection = '@main') {
  sourceFile.replaceChildren();
  function group(label: string, options: HTMLOptionElement[]) {
    const folder = document.createElement('optgroup');
    folder.label = label;
    folder.append(...options);
    sourceFile.append(folder);
  }
  const other = (draft.companions ?? []).filter(({ name }) => !/^hypr(?:lock|paper)(?:[-.])/i.test(name));
  group('Hyprland', [new Option(mainFilename(), '@main'), new Option('preview-settings.lua (live)', '@preview'),
    ...(draft.modules ?? []).map(file => new Option(file.name))]);
  for (const [label, tool] of [['Hyprlock', 'hyprlock'], ['Hyprpaper', 'hyprpaper']] as const) {
    const files = (draft.companions ?? []).filter(({ name }) => new RegExp('^' + tool + '[-.]', 'i').test(name));
    group(label, files.length ? files.map(({ name }) => new Option(name)) : [new Option(tool + '.conf')]);
  }
  group('Tuigreet', [new Option('tuigreet.toml', '@greeter'), new Option('Tuigreet command', '@greeter-command')]);
  group('Waybar', [waybarSource.entry, ...Object.keys(waybarSource.files).filter(name => name !== waybarSource.entry)]
    .map(name => new Option(name + (name === waybarSource.entry ? ' (main)' : name === waybarSource.style ? ' (stylesheet)' : ''), '@waybar:' + name)));
  if (other.length) group('Other files', other.map(file => new Option(file.name)));
  sourceFile.value = Array.from(sourceFile.options).some(option => option.value === selection) ? selection : '@main';
  showSelectedSource();
}

function renderAliases() {
  const aliases = element('source-aliases');
  aliases.replaceChildren();
  for (const { name, candidates, selected } of moduleAliases(draft)) {
    if (!candidates.length) continue;
    const label = document.createElement('label');
    label.className = 'field alias-field';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Module alias for ' + name);
    if (!selected) select.add(new Option('Choose a module', ''));
    for (const file of candidates) select.add(new Option(file));
    select.value = selected ?? '';
    select.addEventListener('change', () => {
      if (!select.value) return;
      draft.aliases = { ...draft.aliases, [name]: select.value };
      updateDrafts();
    });
    const alias = document.createElement('span');
    alias.className = 'mono';
    alias.textContent = name + '\u00a0→';
    label.append(alias, select);
    aliases.append(label);
  }
}

function showSource(source: ConfigSource | undefined, name: string) {
  draft = structuredClone(source ?? emptySource);
  sourceName.textContent = name;
  setHyprlandStatus('');
  sourceFormat.value = draft.format;
  showSourceFiles();
  clearTimeout(aliasTimer);
  renderAliases();
  updateDrafts();
}

function loadAppearance(loaded: typeof appearance, publishNative = true) {
  baseline = { ...loaded };
  appearance = { ...loaded };
  update(publishNative);
}

function rememberSource(name: string) {
  appliedName = name;
  appliedSource = structuredClone(draft);
  updateDrafts();
}

async function load(loaded: typeof appearance, name: string, source?: ConfigSource, rules: WorkspaceRule[] = [], greeter?: GreeterSource, waybar?: WaybarSource) {
  const nextBindings = source ? inspectSource(source).hardware : {};
  await reloadNativeSource(source, loaded, nextBindings, rules, true);
  appearanceOverridden = true;
  showWorkspaceConfig(rules);
  showSource(source, name);
  if (sourceReport) showSourceErrors(sourceReport);
  rememberSource(name);
  bindings = nextBindings;
  loadAppearance(loaded, false);
  if (waybar) {
    await applyWaybar(waybar, noWaybarFonts);
    showSourceFiles();
  }
  if (greeter) {
    appliedGreeter = greeter;
    saveGreeterSettings();
    revertGreeter(false);
  }
}

function checkConfigSize(source: ConfigSource) {
  if (configBytes(source) > maxConfigBytes) throw new Error('The config source is larger than 192 KiB.');
}

function sourceDraft(): ConfigSource | undefined {
  if (!draft.text.trim() && !draft.modules?.length && !draft.companions?.length) return;
  checkConfigSize(draft);
  return draft;
}

async function reloadNativeSource(source: ConfigSource | undefined, values: typeof appearance, nextBindings: HardwareBindings, rules: WorkspaceRule[], overrideAppearance: boolean) {
  const desktop = native;
  if (!desktop) return;
  if (nativeActionPending || greeterPending) throw new Error('Wait for the preview to finish its current action.');
  clearTimeout(timer);
  nativeActionPending = true;
  updateNativeActions();
  try {
    await enterScene('desktop');
    showPreviewReport(undefined);
    await desktop.applySource(source, { ...values }, nextBindings, rules, overrideAppearance);
    showHardware(initialHardware);
  } finally {
    nativeActionPending = false;
    renderSession();
  }
}

async function applySource(rules = workspaceRules) {
  const source = sourceDraft();
  if (!source) throw new Error('Paste some config source first.');
  if (!readPreviewSource(source)) throw new Error('Use distinct config files with safe filenames.');
  const result = inspectSource(source);
  if (source.format !== 'lua' && !source.companions?.length && !result.found.length && !Object.keys(result.hardware).length) {
    throw new Error('This config contains no supported appearance settings or hardware bindings.');
  }
  setHyprlandStatus(result.error);
  const chosen = moduleAliases(source).flatMap(({ name, selected }) => selected ? [[name, selected] as const] : []);
  if (chosen.length) source.aliases = { ...source.aliases, ...Object.fromEntries(chosen) };
  const sameHyprland = source.format === appliedSource.format && source.name === appliedSource.name && source.text === appliedSource.text
    && JSON.stringify(source.modules ?? []) === JSON.stringify(appliedSource.modules ?? [])
    && JSON.stringify(source.aliases ?? {}) === JSON.stringify(appliedSource.aliases ?? {});
  const preserveAppearance = sameHyprland && appearanceOverridden;
  const values = !preserveAppearance && result.found.length ? result.appearance : appearance;
  await reloadNativeSource(source, values, result.hardware, rules, preserveAppearance);
  appearanceOverridden = preserveAppearance;
  showWorkspaceConfig(rules);
  bindings = result.hardware;
  if (!preserveAppearance && result.found.length) loadAppearance(values, false);
  else update(false);
  if (!source.name && source.text.trim()) sourceName.textContent = 'Pasted config';
  rememberSource(sourceName.textContent);
  say('Config applied');
}

function showSelectedSource() {
  const field = greeterField();
  const key = sourceFile.value;
  const waybar = waybarFilename();
  element('waybar-files').hidden = !waybar;
  const waybarKind = waybar && waybarFileKind(waybar);
  const isStylesheet = waybarKind === 'style';
  chooseWaybarEntry.textContent = isStylesheet ? 'Use as main stylesheet' : 'Use as main config';
  chooseWaybarEntry.hidden = !waybar || (isStylesheet ? waybar === waybarSource.style
    || (!waybarSource.style && waybar === 'style.css') : waybar === waybarSource.entry);
  element('source-format-bar').hidden = key !== '@main' || Boolean(draft.name);
  element('source-detected-format').textContent = waybar ? (waybarFileKind(waybar) === 'style' ? 'CSS' : 'JSONC')
    : field === 'toml' ? 'TOML' : field ? 'Command line'
    : key === '@preview' ? 'Generated Lua' : (key === '@main' ? draft.format === 'lua' : key.toLowerCase().endsWith('.lua')) ? 'Lua' : 'Hyprlang';
  const note = element('source-file-note');
  note.textContent = waybar ? (waybarFonts.size ? `${waybarFonts.size} local font files selected.` : 'Open a config with its CSS and any local font files.')
    : key === '@preview' ? 'Live appearance, display, workspace rules and active keybinds.'
    : /^(?:hyprlock)(?:[-.])/i.test(key) ? 'The preview applies clock size, blur and brightness.'
      : /^(?:hyprpaper)(?:[-.])/i.test(key) ? 'Fit mode and splash apply to the bundled wallpaper.' : '';
  note.hidden = !note.textContent;
  syncSourceText(true);
  sourceText.scrollTop = sourceText.scrollLeft = 0;
  updateSourceStatus();
  updateNativeActions();
}

sourceFile.addEventListener('change', showSelectedSource);

function jumpToSource({ file, line }: PreviewLocation) {
  const selection = file === mainFilename() ? '@main' : file;
  if (sourceFile.value !== selection && Array.from(sourceFile.options).some(option => option.value === selection)) {
    sourceFile.value = selection;
    showSelectedSource();
  }
  const lines = sourceText.value.split('\n');
  const index = Math.min(line, lines.length) - 1;
  const start = lines.slice(0, index).reduce((offset, text) => offset + text.length + 1, 0);
  sourceText.focus({ preventScroll: true });
  sourceText.setSelectionRange(start, start + (lines[index]?.length ?? 0));
  sourceText.scrollLeft = 0;
  sourceText.scrollTop = Math.max(0, index - 1) * parseFloat(getComputedStyle(sourceText).lineHeight);
  sourceText.scrollIntoView({ block: 'nearest' });
  if (phone.matches && !sourceDialog.open) {
    const overlap = stageColumn.getBoundingClientRect().bottom - sourceText.getBoundingClientRect().top + 8;
    if (overlap > 0) window.scrollBy(0, -overlap);
  }
}
sourceText.addEventListener('input', () => {
  const waybar = waybarFilename();
  if (waybar) {
    waybarSource.files[waybar] = sourceText.value;
    waybarStatus = '';
    updateSourceStatus();
    updateDrafts();
    return;
  }
  const field = greeterField();
  if (field) {
    greeterSource[field] = sourceText.value;
    refreshGreeterDraft();
    queueGreeterCheck(350, true);
    return;
  }
  const selected = selectedSourceFile();
  if (selected) selected.text = sourceText.value;
  else if (sourceFile.value === 'hyprlock.conf' || sourceFile.value === 'hyprpaper.conf') {
    (draft.companions ??= []).push({ name: sourceFile.value, text: sourceText.value });
  }
  setHyprlandStatus('');
  updateDrafts();
  clearTimeout(aliasTimer);
  aliasTimer = setTimeout(renderAliases, 180);
});
sourceFormat.addEventListener('change', () => {
  draft.format = sourceFormat.value === 'lua' ? 'lua' : 'conf';
  setHyprlandStatus('');
  renderAliases();
  showSourceFiles();
});
applySourceButton.addEventListener('click', () => {
  if (waybarFilename()) {
    void runNativeAction(async () => {
      try {
        await applyWaybar(waybarSource, waybarFonts);
        say('Waybar applied');
      } catch (error) {
        waybarStatus = messageOf(error);
        updateSourceStatus();
      }
    });
  } else if (greeterField()) void runGreeterAction(applyGreeter);
  else void applySource().catch(error => setHyprlandStatus(messageOf(error)));
});
revertSourceButton.addEventListener('click', () => {
  if (greeterField()) { revertGreeter(); return; }
  const selectedWaybar = waybarFilename();
  if (selectedWaybar) {
    waybarSource = structuredClone(appliedWaybar ?? defaultWaybar);
    waybarFonts = appliedWaybarFonts;
    waybarStatus = '';
    showSourceFiles('@waybar:' + (Object.hasOwn(waybarSource.files, selectedWaybar) ? selectedWaybar : waybarSource.entry));
    return;
  }
  const selection = sourceFile.value;
  showSource(appliedSource, appliedName);
  showSourceFiles(selection);
  say('Source reverted');
});
const sourceHome = document.createComment('Source panel');
sourcePanel.before(sourceHome);
expandSource.addEventListener('click', () => {
  const scroll = { top: sourceText.scrollTop, left: sourceText.scrollLeft };
  sourceDialog.append(sourcePanel);
  sourceDialog.showModal();
  sourceText.focus({ preventScroll: true });
  sourceText.scrollTo(scroll);
});
element('close-source').addEventListener('click', () => sourceDialog.close());
sourceDialog.addEventListener('close', () => {
  const scroll = { top: sourceText.scrollTop, left: sourceText.scrollLeft };
  sourceHome.after(sourcePanel);
  sourceText.scrollTo(scroll);
  expandSource.focus({ preventScroll: true });
});
reset.addEventListener('click', () => {
  appearance = { ...baseline };
  update();
  say('Appearance reset');
});
for (const example of examples) sourceExample.add(new Option(example.name));
loadExample.addEventListener('click', () => {
  const example = examples[sourceExample.selectedIndex];
  if (!example || ((isSourceDirty() || (example.greeter && isGreeterDirty())) && !window.confirm('Replace your unapplied config edits?'))) return;
  void load(example.appearance, example.name, example.source, example.workspaceRules, example.greeter)
    .then(() => say('Example loaded')).catch(report);
});
importButton.addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  void (async () => {
    const selected = Array.from(file.files ?? []);
    file.value = '';
    if (!selected.length) return;
    const toml = selected.filter(upload => /\.toml$/i.test(upload.name));
    if (toml.length > 1) throw new Error('Select one Tuigreet TOML file.');
    const greeter = toml[0];
    if (greeter && greeter.size > 32 * 1024) throw new Error('The greeter TOML file is larger than 32 KiB.');
    if (greeter) selected.splice(selected.indexOf(greeter), 1);
    const first = selected[0];
    async function showUploadedGreeter() {
      if (!greeter) return;
      greeterSource.toml = await greeter.text();
      setView('source');
      sourceFile.value = '@greeter';
      showSelectedSource();
      refreshGreeterDraft();
      queueGreeterCheck(0, true);
    }
    if (!first) { await showUploadedGreeter(); return; }
    const isLua = (file: File) => file.name.toLowerCase().endsWith('.lua');
    const isConf = (file: File) => file.name.toLowerCase().endsWith('.conf');
    if (selected.length > 1 && !selected.every(file => isLua(file) || isConf(file))) {
      throw new Error('Select a Hyprland config and its companion files.');
    }
    if (first.name.toLowerCase().endsWith('.json')) {
      if (first.size > maxPreviewBytes) throw new Error('That file exceeds the preview size limit.');
      const snapshot = readSnapshot(await first.text());
      await load(snapshot.appearance, first.name, snapshot.source, snapshot.workspaceRules, snapshot.greeter, snapshot.waybar);
      setView('appearance');
      await showUploadedGreeter();
      say('Preview opened');
      return;
    }
    if (selected.reduce((total, file) => total + file.size, 0) > maxConfigBytes) {
      throw new Error('The config source is larger than 192 KiB.');
    }
    const entry = selected.find(({ name }) => name.toLowerCase() === 'hyprland.lua') ?? selected.find(isLua)
      ?? selected.find(({ name }) => /^hyprland.*\.conf$/i.test(name))
      ?? selected.find(({ name }) => !/^hypr(?:lock|paper)(?:[-.])/i.test(name));
    const rest = await Promise.all(selected.filter(file => file !== entry)
      .map(async file => ({ name: file.name, text: await file.text() })));
    const source: ConfigSource = entry
      ? { format: isLua(entry) ? 'lua' : 'conf', name: entry.name, text: await entry.text() }
      : { ...emptySource, ...appliedSource };
    const modules = rest.filter(file => file.name.toLowerCase().endsWith('.lua'));
    const companions = rest.filter(file => file.name.toLowerCase().endsWith('.conf'));
    if (modules.length) source.modules = modules;
    if (companions.length) source.companions = entry ? companions
      : [...(source.companions ?? []).filter(file => !companions.some(uploaded => uploaded.name === file.name)), ...companions];
    checkConfigSize(source);
    showSource(source, entry?.name ?? appliedName);
    try {
      await applySource(entry ? [] : workspaceRules);
      setView(hyprlandStatus || !entry ? 'source' : 'appearance');
      if (!entry && companions[0]) { sourceFile.value = companions[0].name; showSelectedSource(); }
      await showUploadedGreeter();
    } catch (error) {
      setView('source');
      setHyprlandStatus(messageOf(error));
    }
  })().catch(report);
});

function showGreeterStatus(error: unknown) {
  const message = messageOf(error);
  const line = /preview-config\.toml:(\d+):\d+/.exec(message)?.[1];
  const excerpt = /^[ \t]*\d+[ \t]*│[ \t]*(.+)$/m.exec(message)?.[1]?.trim();
  const key = /^([\w-]+)\s*=/.exec(excerpt ?? '')?.[1];
  const lines = greeterSource.toml.split('\n');
  const matchingLines = (matches: (text: string) => boolean) =>
    lines.flatMap((text, index) => matches(text.trim()) ? [index + 1] : []);
  let original = excerpt ? matchingLines(text => text === excerpt) : [];
  if (!original.length && key) {
    original = matchingLines(text => /^(?:([\w-]+)|["']([\w-]+)["'])\s*=/.exec(text)?.slice(1).includes(key) === true);
  }
  const originalLine = original.length === 1 ? String(original[0]) : undefined;
  const title = originalLine ? 'Line ' + originalLine
    : line ? 'Line ' + line + ' in preview config' : '';
  const type = /^error: invalid type: (\w+).*?, expected (u\d+)$/m.exec(message);
  if (title && type && key) {
    const heading = document.createElement('strong');
    heading.textContent = title + ': Invalid type';
    greeterStatus.replaceChildren(heading, '\nExpected an integer for ' + key + ', found a ' + type[1] + '.');
  } else {
    greeterStatus.textContent = title ? title + '\n' + message : message;
  }
  updateSourceStatus();
  return originalLine ?? /^Line (\d+):/.exec(message)?.[1];
}

async function runGreeterAction(action: () => Promise<void>) {
  if (greeterPending || nativeActionPending) return;
  greeterPending = true;
  updateNativeActions();
  try {
    await action();
  } catch (error) {
    showGreeterStatus(error);
  } finally {
    greeterPending = false;
    syncGreeterScene();
    renderSession();
  }
}

function readGreeterDraft(): GreeterSource {
  const encoder = new TextEncoder();
  if (encoder.encode(greeterSource.toml).length > 32 * 1024) throw new Error('The greeter TOML file is larger than 32 KiB.');
  if (encoder.encode(greeterSource.command).length > 4 * 1024) throw new Error('The greeter command line is larger than 4 KiB.');
  return { ...greeterSource };
}

function clearGreeterError() {
  greeterInvalid = false;
  greeterErrorLine = undefined;
  greeterStatus.textContent = '';
  updateSourceStatus();
}

function queueGreeterCheck(delay = 350, fromSource = false) {
  if (!previewAvailable || (!greeterEnabled && !fromSource)) return;
  const revision = ++greeterRevision;
  clearTimeout(greeterCheckTimer);
  greeterChecking = true;
  updateNativeActions();
  greeterCheckTimer = setTimeout(async () => {
    try {
      await checkGreeter(readGreeterDraft());
      if (revision === greeterRevision) clearGreeterError();
    } catch (error) {
      if (revision === greeterRevision) {
        greeterInvalid = true;
        greeterErrorLine = showGreeterStatus(error);
      }
    } finally {
      if (revision === greeterRevision) {
        greeterChecking = false;
        updateNativeActions();
      }
    }
  }, delay);
}

function refreshGreeterDraft() {
  greeterText.value = greeterSource.toml;
  greeterCommand.value = greeterSource.command;
  refreshGreeter();
  syncSourceText();
  updateDrafts();
}

greeterText.addEventListener('input', () => {
  greeterSource.toml = greeterText.value;
  syncSourceText();
  updateDrafts();
  queueGreeterCheck();
});
greeterCommand.addEventListener('input', () => {
  greeterSource.command = greeterCommand.value;
  syncSourceText();
  updateDrafts();
  queueGreeterCheck();
});
element('open-greeter-toml').addEventListener('click', () => greeterFile.click());
greeterFile.addEventListener('change', () => {
  const selected = greeterFile.files?.[0];
  greeterFile.value = '';
  if (!selected) return;
  if (selected.size > 32 * 1024) {
    report(new Error('The greeter TOML file is larger than 32 KiB.'));
    return;
  }
  void runGreeterAction(async () => {
    greeterSource.toml = await selected.text();
    refreshGreeterDraft();
    queueGreeterCheck(0);
  });
});
async function applyGreeter() {
  const source = readGreeterDraft();
  const desktop = native;
  if (desktop && scene === 'greeter') {
    await desktop.greeter(source);
    greeterRunning = true;
  } else {
    await checkGreeter(source);
  }
  appliedGreeter = source;
  saveGreeterSettings();
  clearGreeterError();
  say('Greeter applied');
}
greeterApply.addEventListener('click', () => { void runGreeterAction(applyGreeter); });

function revertGreeter(announce = true) {
  greeterSource = { ...appliedGreeter };
  ++greeterRevision;
  clearTimeout(greeterCheckTimer);
  greeterChecking = false;
  clearGreeterError();
  refreshGreeterDraft();
  updateNativeActions();
  if (announce) say('Greeter reverted');
}
element('revert-greeter').addEventListener('click', () => revertGreeter());

const bootConsole = element('boot-console');
const bootDetail = element('boot-detail');
const bootLog = element('boot-log');
const bootSteps = Array.from(bootConsole.querySelectorAll<HTMLElement>('[data-boot-step]'));

function showBootStep(step: BootStep, detail: string) {
  const current = bootSteps.findIndex(item => item.dataset.bootStep === step);
  bootSteps.forEach((item, index) => {
    const state = index < current ? 'done' : index === current ? 'active' : 'pending';
    if (item.dataset.state === state) return;
    item.dataset.state = state;
    if (state === 'active') item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  if (bootDetail.textContent !== detail) bootDetail.textContent = detail;
}

const sessionState = element('session-state');
const sessionTitle = element('session-title');
const sessionDetail = element('session-detail');
const startSession = element<HTMLButtonElement>('start-session');
const stageColumn = element('preview-column');
const stagePanels = element('stage-panels');
const phonePalette = element('phone-palette');
const keyPalette = element('key-palette');
const inspector = element('inspector');
const tabList = element('inspector-tabs');
const dock = element('dock');

function arrangeLayout() {
  const compact = phone.matches;
  const paletteHost = compact && !fullscreen ? phonePalette : stagePanels;
  if (keyPalette.parentElement !== paletteHost) paletteHost.append(keyPalette);
  const tabHost = compact ? stageColumn : inspector;
  if (tabList.parentElement !== tabHost) {
    if (compact) tabHost.append(tabList);
    else tabHost.prepend(tabList);
  }
  if (fullscreen && dock.parentElement !== stage) stage.append(dock);
  if (!fullscreen && dock.parentElement !== stageColumn) stage.after(dock);
  for (const [id, slot] of [['session-status', 'status'], ['hardware', 'hardware'], ['new-window', 'terminal']] as const) {
    const target = element((compact && !fullscreen ? 'phone-' : 'dock-') + slot);
    const control = element(id);
    if (control.parentElement !== target) target.append(control);
  }
  if (compact) displayPopover.hidePopover();
}

function paintSlider(input: HTMLInputElement) {
  const min = Number(input.min);
  const progress = (input.valueAsNumber - min) / (Number(input.max) - min) * 100;
  input.style.setProperty('--range-progress', String(progress) + '%');
}

function updateNativeActions() {
  const busy = sessionStarting || nativeActionPending || greeterPending;
  controls.inert = sessionStarting;
  reset.disabled = sessionStarting;
  importButton.disabled = busy;
  const generated = sourceFile.value === '@preview';
  const greeterFile = greeterField();
  sourceText.readOnly = busy || generated;
  applySourceButton.hidden = revertSourceButton.hidden = generated;
  applySourceButton.textContent = waybarFilename() ? 'Apply to Waybar' : greeterFile ? 'Apply to greeter' : 'Apply to preview';
  openWaybar.disabled = chooseWaybarEntry.disabled = busy;
  applySourceButton.disabled = busy || Boolean(waybarFilename() && !readStatusBar('waybar')) || Boolean(greeterFile && (!previewAvailable || greeterChecking || greeterInvalid));
  loadExample.disabled = busy;
  resizePreview.disabled = phoneResolution.disabled = phoneScale.disabled = busy;
  displayButton.disabled = busy && !displayPopover.matches(':popover-open');
  barSelect.value = preferredBar ?? '';
  barSelect.disabled = busy || !native;
  greeterAtBoot.checked = greeterEnabled;
  greeterAtBoot.disabled = busy || !previewAvailable;
  greeterTab.disabled = !greeterEnabled || !previewAvailable;
  if (greeterTab.disabled && tab === 'greeter') setView('session');
  greeterApply.disabled = busy || greeterTab.disabled || greeterChecking || greeterInvalid;
  greeterText.readOnly = greeterCommand.readOnly = greeterPending;
  element<HTMLButtonElement>('open-greeter-toml').disabled = greeterPending;
  startSession.disabled = busy;
  stopButtons.forEach(button => { button.disabled = busy; });
  renderSegments(busy);
  newWindow.disabled = busy || locked || !native;
  workspaceButton.hidden = !native || sessionStarting || scene !== 'desktop';
  if (workspaceButton.hidden) workspacePopover.hidePopover();
  workspaceButton.disabled = newWorkspace.disabled = busy;
  workspaceList.setAttribute('aria-disabled', String(busy));
  workspaceLayout.disabled = busy || !activeWorkspace;
  updateDrafts();
}

function renderSegments(busy: boolean) {
  for (const button of sceneButtons) {
    const active = button.dataset.scene === scene;
    button.hidden = button.dataset.scene === 'greeter' && greeterTab.disabled;
    button.disabled = !native;
    button.setAttribute('aria-disabled', String(busy));
    button.setAttribute('aria-pressed', String(active));
    button.tabIndex = active ? 0 : -1;
  }
}

function clearPendingBinds() {
  for (const timeout of pendingBinds.values()) clearTimeout(timeout);
  pendingBinds.clear();
}

function showPreviewReport(report: PreviewReport | undefined, hasSource = true) {
  sourceReport = hasSource ? report : undefined;
  clearPendingBinds();
  activeBinds = report?.binds ?? [];
  syncSourceText();
  bindsPanel.setBinds(activeBinds);
  showShortcutHints();
  const summary = element('native-source-summary');
  const modes = element('monitor-presets');
  summary.replaceChildren();
  modes.replaceChildren();
  if (!report || !hasSource) return;
  const counts = document.createElement('span');
  counts.setAttribute('role', 'status');
  counts.textContent = `${report.loaded} loaded, ${report.skipped} skipped, ${report.unsupported} unsupported`;
  const notices = report.notices.filter(notice => notice.type !== 'error');
  if (notices.length) {
    const details = document.createElement('details');
    const title = document.createElement('summary');
    title.append(counts);
    details.append(title);
    const list = document.createElement('ul');
    for (const { type, detail, location } of notices) {
      const item = document.createElement('li');
      const reason = document.createElement('span');
      reason.textContent = detail;
      const meta = document.createElement('span');
      meta.className = 'source-notice-meta';
      const kind = document.createElement('span');
      kind.textContent = type === 'unsupported' ? 'Unsupported' : 'Skipped';
      meta.append(kind);
      if (location) {
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'text-link mono';
        jump.textContent = `${location.file}:${location.line}`;
        jump.setAttribute('aria-label', `Go to ${location.file}, line ${location.line}`);
        jump.addEventListener('click', () => jumpToSource(location));
        meta.append(jump);
      }
      item.append(reason, meta);
      list.append(item);
    }
    details.append(list);
    summary.append(details);
  } else summary.append(counts);
  showSourceErrors(report);
  for (const { name, mode, scale } of report.monitors) {
    const [, width, height] = /^(\d+)x(\d+)(?:@[\d.]+)?$/.exec(mode) ?? [];
    const output = readNativeOutput({ width: Number(width), height: Number(height), scale });
    if (!output) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'preset';
    button.textContent = "Use " + name + "'s mode";
    const size = document.createElement('small');
    size.textContent = dimensions(output);
    button.append(size);
    button.addEventListener('click', () => {
      fillOutputFields(output);
      void runNativeAction(() => applyDisplay(output, readNativeLaunchMode(launchMode.value)));
    });
    modes.append(button);
  }
}

function showSourceErrors(report: PreviewReport) {
  setHyprlandStatus(report.notices.filter(notice => notice.type === 'error').map(notice => notice.detail).join('\n'));
}

function setHyprlandStatus(status: string) {
  hyprlandStatus = status;
  updateSourceStatus();
}

function updateSourceStatus() {
  const waybar = waybarFilename();
  sourceStatus.textContent = waybar ? waybarStatus : greeterField() ? greeterStatus.textContent : sourceFile.value === '@preview' ? '' : hyprlandStatus;
  element('waybar-notices').hidden = !waybar || !element('waybar-notice-list').childElementCount;
}

function bindKey(keys: string) {
  return canonicalBindCombo(keys).toUpperCase();
}

function showShortcutHints() {
  const defaults = new Set(activeBinds.filter(item => item.defaultBinding).map(item => bindKey(item.keys)));
  const terminal = defaults.has('SUPER + Q');
  element('terminal-shortcut').hidden = !terminal;
  if (terminal) newWindow.setAttribute('aria-keyshortcuts', 'Meta+Q');
  else newWindow.removeAttribute('aria-keyshortcuts');

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  function workspaceHint(id: string, move: boolean) {
    const row = element(id);
    const keys = digits.filter(digit => defaults.has(`SUPER + ${move ? 'SHIFT + ' : ''}${digit}`));
    row.hidden = !keys.length;
    row.querySelector('kbd')!.textContent = `Super ${move ? 'Shift ' : ''}${keys.length === 10 ? '1–0' : keys.join(' ')}`;
    return keys.length > 0;
  }
  const switching = workspaceHint('switch-workspace-shortcut', false);
  const moving = workspaceHint('move-workspace-shortcut', true);
  element('workspace-shortcuts').hidden = !switching && !moving;

  const close = defaults.has('SUPER + C');
  const floating = defaults.has('SUPER + V');
  const directions = ['UP', 'DOWN', 'LEFT', 'RIGHT'].filter(key => defaults.has('SUPER + ' + key));
  const arrows: Record<string, string> = { UP: '↑', DOWN: '↓', LEFT: '←', RIGHT: '→' };
  element('close-window-shortcut').hidden = !close;
  element('float-window-shortcut').hidden = !floating;
  element('focus-window-shortcut').hidden = !directions.length;
  element('focus-window-shortcut').querySelector('kbd')!.textContent = 'Super ' + directions.map(key => arrows[key]).join('');
  element('window-shortcuts').hidden = !close && !floating && !directions.length;
}

function observeBindInput(keys: string, phase: 'press' | 'release') {
  if (!bindsPanel.recordingEvents || !activeBinds.length) return;
  const combo = bindKey(keys);
  const suffix = combo.split(' + ').at(-1);
  const candidates = activeBinds.filter(bind => {
    const expected = bindKey(bind.keys);
    return expected === combo || bind.flags.includes('ignore_mods') && expected.split(' + ').at(-1) === suffix;
  });
  const releaseOnly = candidates.length > 0 && candidates.every(bind => bind.flags.includes('release'));
  if (releaseOnly !== (phase === 'release')) return;
  clearTimeout(pendingBinds.get(combo));
  pendingBinds.set(combo, setTimeout(() => {
    pendingBinds.delete(combo);
    bindsPanel.addEvent({ keys, flags: [], dispatcher: '', args: '', outcome: 'No matching bind fired' });
  }, 400));
}

function receivePreviewMessage(message: PreviewMessage) {
  if (message.type === 'source-report') showPreviewReport(message.report, message.hasSource);
  else if (message.type === 'workspaces') showWorkspaces(message.workspaces);
  else if (message.type === 'preview-terminal') newWindow.click();
  else if (message.type === 'preview-lock') {
    if (native && !locked) void runNativeAction(() => enterScene('lock'));
  } else if (message.type === 'bind-hit') {
    if (!bindsPanel.recordingEvents) return;
    const combo = bindKey(message.keys);
    for (const [key, timeout] of pendingBinds) {
      const ignored = activeBinds.some(bind => bindKey(bind.keys) === combo && bind.flags.includes('ignore_mods'));
      if (key === combo || ignored && key.split(' + ').at(-1) === combo.split(' + ').at(-1)) {
        clearTimeout(timeout);
        pendingBinds.delete(key);
      }
    }
  } else bindsPanel.addEvent(message.event);
}

function syncKeyboardCapture() {
  if (!fullscreen || !native) {
    if (keyboardRequested) {
      keyboardRequested = false;
      keyboardRevision++;
      unlockPreviewKeyboard();
      stage.removeAttribute('data-keyboard-captured');
      bindsPanel.setKeyboardCaptured(false);
    }
    return;
  }
  if (keyboardRequested) return;
  keyboardRequested = true;
  native.focusKeyboard();
  const revision = ++keyboardRevision;
  void lockPreviewKeyboard().then(captured => {
    if (revision !== keyboardRevision || !fullscreen || !native) return;
    stage.toggleAttribute('data-keyboard-captured', captured);
    bindsPanel.setKeyboardCaptured(captured);
  });
}

function renderSession() {
  const running = Boolean(native);
  bootConsole.hidden = !sessionStarting;
  element('boot-greeter').hidden = !greeterEnabled;
  sessionState.hidden = running || sessionStarting;
  sessionTitle.textContent = !previewAvailable ? 'Hyprland is unavailable'
    : sessionError ? 'Hyprland couldn’t run' : 'Session stopped';
  sessionDetail.textContent = !previewAvailable ? 'This browser needs WebAssembly JSPI and WebGL 2 to run Hyprland.'
    : sessionError;
  startSession.hidden = !previewAvailable || sessionStarting;
  startSession.textContent = sessionError ? 'Try again' : 'Start session';
  element('hardware').hidden = element('phone-display').hidden = displayButton.hidden = zoomButton.hidden = !running;
  stopButtons.forEach(button => { button.hidden = !running; });
  element('session-status').textContent = running ? 'Hyprland session running'
    : sessionStarting ? 'Booting Linux…' : previewAvailable ? 'Session stopped' : 'Hyprland is unavailable';
  if (!running) {
    nativeDim.hidden = nativeOsd.hidden = true;
    clearTimeout(osdTimer);
    displayPopover.hidePopover();
  }
  bindsPanel.setAvailable(running);
  syncKeyboardCapture();
  updateNativeActions();
}

function syncGreeterScene() {
  if (native && scene === 'greeter' && !greeterRunning && !nativeActionPending && !greeterPending) {
    scene = 'desktop';
    say('Greeter closed');
  }
}

async function enterScene(next: Scene, announceLock = true) {
  if (next === 'greeter' && !greeterEnabled) return;
  const desktop = native;
  if (desktop) {
    if (locked && next !== 'lock') {
      await desktop.unlock();
      locked = false;
      scene = 'desktop';
    }
    if (greeterRunning && next !== 'greeter') {
      await desktop.closeGreeter();
      greeterRunning = false;
      scene = 'desktop';
    }
    if (next === 'lock' && !locked) {
      lockLoading.hidden = false;
      try { await desktop.lock(); }
      finally { lockLoading.hidden = true; }
      locked = true;
      if (announceLock) say('Lock screen open. Choose Desktop to unlock.');
    }
    if (next === 'greeter' && !greeterRunning) {
      await desktop.greeter(appliedGreeter);
      greeterRunning = true;
    }
  }
  scene = next;
}

async function runNativeAction(action: () => Promise<void>) {
  if (nativeActionPending || greeterPending) return;
  nativeActionPending = true;
  updateNativeActions();
  try {
    await action();
  } catch (error) {
    report(error);
  } finally {
    nativeActionPending = false;
    syncGreeterScene();
    renderSession();
  }
}

function stopSession(message = '') {
  native?.close();
  native = undefined;
  showWorkspaces([]);
  sessionError = message;
  greeterRevision++;
  clearTimeout(greeterCheckTimer);
  greeterChecking = false;
  nativeViewport.hidden = true;
  locked = greeterRunning = false;
  showPreviewReport(undefined);
  clearTimeout(timer);
  renderSession();
  say('');
}

function rememberStatusBar(id: StatusBarId | undefined) {
  preferredBar = id;
  try { localStorage.setItem(barStorageKey, id ?? ''); } catch { /* Storage is optional. */ }
}

function statusBarFailed(error: unknown) {
  rememberStatusBar(undefined);
  updateNativeActions();
  report(error);
}

async function applyWaybar(source: WaybarSource, fonts: typeof noWaybarFonts) {
  const compiled = compileWaybar(source, statusBars.waybar.files['style.css']);
  const next = { files: compiled.files, fonts };
  if (readStatusBar('waybar')) {
    if (native) await chooseStatusBar('waybar', next);
    else preferredBar = 'waybar';
  }
  appliedWaybar = structuredClone(source);
  waybarSource = structuredClone(source);
  appliedWaybarFonts = waybarFonts = fonts;
  waybarPreview = next;
  const count = compiled.notices.length;
  element('waybar-notice-count').textContent = count + (count === 1 ? ' preview adjustment' : ' preview adjustments');
  element('waybar-notice-list').replaceChildren(...compiled.notices.map(text => {
    const row = document.createElement('li');
    row.textContent = text;
    return row;
  }));
  waybarStatus = '';
  updateSourceStatus();
}

openWaybar.addEventListener('click', () => waybarUpload.click());
chooseWaybarEntry.addEventListener('click', () => {
  const file = waybarFilename();
  if (!file) return;
  if (waybarFileKind(file) === 'style') waybarSource.style = file;
  else waybarSource.entry = file;
  waybarStatus = '';
  showSourceFiles('@waybar:' + file);
});
waybarUpload.addEventListener('change', () => {
  const uploads = [...(waybarUpload.files ?? [])];
  waybarUpload.value = '';
  if (!uploads.length) return;
  void (async () => {
    if (uploads.length > 24 || new Set(uploads.map(file => file.name)).size !== uploads.length
      || uploads.some(file => !waybarFileKind(file.name))) {
      throw new Error('Choose distinct Waybar config, CSS, or TTF and OTF font files.');
    }
    const configs = uploads.filter(file => waybarFileKind(file.name) === 'config');
    const fonts = uploads.filter(file => waybarFileKind(file.name) === 'font');
    const text = uploads.filter(file => waybarFileKind(file.name) !== 'font');
    if (text.reduce((total, file) => total + file.size, 0) > maxWaybarBytes) throw new Error('Waybar config and CSS files can total up to 192 KiB.');
    const nextFonts = fonts.length ? new Map(waybarFonts) : waybarFonts;
    const fontBytes = [...nextFonts].reduce((total, [name, bytes]) => total + (fonts.some(file => file.name === name) ? 0 : bytes.byteLength), 0);
    if (fontBytes + fonts.reduce((total, file) => total + file.size, 0) > maxWaybarFontBytes) {
      throw new Error('Waybar fonts can total up to 12 MiB.');
    }
    for (const file of fonts) nextFonts.set(file.name, new Uint8Array(await file.arrayBuffer()));
    const files = Object.fromEntries(await Promise.all(text.map(async file => [file.name, await file.text()] as const)));
    const entry = configs.find(file => file.name === 'config.jsonc')?.name ?? configs.find(file => file.name === 'config')?.name
      ?? configs[0]?.name ?? waybarSource.entry;
    const next = readWaybarSource(configs.length ? { entry, files } : { ...waybarSource, files: { ...waybarSource.files, ...files } });
    if (!next) throw new Error('Waybar config and CSS files can total up to 192 KiB across 24 files.');
    waybarSource = next;
    waybarFonts = nextFonts;
    waybarStatus = '';
    showSourceFiles('@waybar:' + (configs.length ? entry : text[0]?.name ?? entry));
  })().catch(error => {
    waybarStatus = messageOf(error);
    updateSourceStatus();
  });
});

async function chooseStatusBar(id: StatusBarId | undefined, preview = waybarPreview) {
  if (!native) return;
  barLoading.textContent = id ? 'Opening ' + statusBars[id].label + '…' : 'Hiding status bar…';
  barLoading.hidden = false;
  try {
    await native.setStatusBar(id, preview);
    rememberStatusBar(id);
  } finally {
    barLoading.hidden = true;
  }
}

barSelect.addEventListener('change', () => {
  const id = readStatusBar(barSelect.value);
  void runNativeAction(() => chooseStatusBar(id));
});

async function startNative() {
  if (native || !previewAvailable) return;
  sessionStarting = true;
  sessionError = '';
  bootLog.textContent = '';
  showBootStep('kernel', 'Loading the WebAssembly runtime.');
  renderSession();
  const output = previewOutput;
  nativeViewport.hidden = false;
  try {
    native = await openNative(nativeDesktop, preferredMode, { ...appearance }, bindings, output, ({ state, control }) => {
      showHardware(state, control);
    }, running => {
      greeterRunning = running;
      syncGreeterScene();
      renderSession();
    }, message => stopSession(message), observeBindInput, statusBarFailed, {
      source: appliedSource.text.trim() || appliedSource.modules?.length || appliedSource.companions?.length ? appliedSource : undefined,
      workspaceRules, overrideAppearance: appearanceOverridden, notify: receivePreviewMessage,
    }, {
      stage: showBootStep,
      output: lines => { bootLog.textContent = lines.join('\n'); },
    });
    native.setActualSize(actualSize);
    showOutput(output);
    showHardware(initialHardware);
    scene = 'desktop';
    if (greeterEnabled) {
      await native.greeter(appliedGreeter, detail => showBootStep('greeter', detail));
      greeterRunning = true;
      scene = 'greeter';
    }
    update(false);
    sessionStarting = false;
    renderSession();
    if (preferredBar) await chooseStatusBar(preferredBar).catch(statusBarFailed);
  } catch (error) {
    stopSession(messageOf(error));
  } finally {
    sessionStarting = false;
  }
}

greeterAtBoot.addEventListener('change', () => {
  const enabled = greeterAtBoot.checked;
  void runNativeAction(async () => {
    if (!enabled && scene === 'greeter') await enterScene('desktop');
    greeterEnabled = enabled;
    saveGreeterSettings();
    if (enabled && isGreeterDirty()) queueGreeterCheck();
  });
});

for (const button of sceneButtons) {
  button.addEventListener('click', () => {
    const next = button.dataset.scene;
    if (next === 'desktop' || next === 'lock' || next === 'greeter') {
      void runNativeAction(() => enterScene(next));
    }
  });
}
sceneButtons[0]?.parentElement?.addEventListener('keydown', event => {
  navigateButtons(event, sceneButtons, button => button.click());
});
startSession.addEventListener('click', () => { void runNativeAction(startNative); });
stopButtons.forEach(button => button.addEventListener('click', () => {
  stopSession();
  startSession.focus();
}));

for (const option of outputScales) {
  for (const select of [outputScale, phoneScale]) select.add(new Option(String(option) + '×', String(option)));
}
outputWidth.min = String(outputBounds.minWidth);
outputWidth.max = String(outputBounds.maxWidth);
outputHeight.min = String(outputBounds.minHeight);
outputHeight.max = String(outputBounds.maxHeight);

function dimensions({ width, height }: NativeOutput) {
  return width + ' × ' + height;
}

function outputKey(width: number, height: number) {
  return width + 'x' + height;
}

phoneResolution.add(new Option(dimensions(mobileNativeOutput) + ' Mobile', outputKey(mobileNativeOutput.width, mobileNativeOutput.height)));

for (const button of presets) {
  const width = Number(button.dataset.width);
  const height = Number(button.dataset.height);
  phoneResolution.add(new Option(width + ' × ' + height + ' ' + button.querySelector('small')?.textContent, outputKey(width, height)));
  button.addEventListener('click', () => {
    outputWidth.value = button.dataset.width ?? '';
    outputHeight.value = button.dataset.height ?? '';
    markPreset();
  });
}

function showOutput(output: NativeOutput) {
  element('display-label').textContent = dimensions(output) + ' at ' + output.scale + '×';
  phoneResolution.querySelector('option[data-custom]')?.remove();
  const key = outputKey(output.width, output.height);
  if (!Array.from(phoneResolution.options).some(option => option.value === key)) {
    const custom = new Option(dimensions(output), key);
    custom.dataset.custom = 'true';
    phoneResolution.prepend(custom);
  }
  phoneResolution.value = key;
  phoneScale.value = String(output.scale);
}

function stageOutput(): NativeOutput {
  return {
    width: Math.min(outputBounds.maxWidth, Math.max(outputBounds.minWidth, nativeViewport.clientWidth)),
    height: Math.min(outputBounds.maxHeight, Math.max(outputBounds.minHeight, nativeViewport.clientHeight)),
    scale: 1,
  };
}

function fillOutputFields(output: NativeOutput) {
  outputWidth.value = String(output.width);
  outputHeight.value = String(output.height);
  outputScale.value = String(output.scale);
  markPreset();
}

function markPreset() {
  const width = outputWidth.valueAsNumber;
  const height = outputHeight.valueAsNumber;
  let selected = false;
  for (const button of presets) {
    const matches = Number(button.dataset.width) === width && Number(button.dataset.height) === height;
    button.setAttribute('aria-pressed', String(matches));
    selected ||= matches;
  }
  const fit = stageOutput();
  fitOutput.setAttribute('aria-pressed', String(!selected && fit.width === width && fit.height === height));
}
fitOutput.addEventListener('click', () => fillOutputFields(stageOutput()));
outputWidth.addEventListener('input', markPreset);
outputHeight.addEventListener('input', markPreset);

function placePopover(popover: HTMLElement, opener: HTMLElement, width: number) {
  const rect = opener.getBoundingClientRect();
  popover.style.left = Math.max(8, Math.min(rect.right - width, innerWidth - width - 8)) + 'px';
  popover.style.top = rect.bottom + 8 + 'px';
}

function showWorkspaces(next: Workspace[]) {
  const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.workspace : undefined;
  workspaces = next.sort((a, b) => a.selector.localeCompare(b.selector, undefined, { numeric: true }));
  activeWorkspace = workspaces.find(item => item.active);
  const label = (item: Workspace) => item.name === item.selector ? 'Workspace ' + item.selector : item.name;
  element('workspace-current').textContent = activeWorkspace ? label(activeWorkspace) : 'Workspaces';
  workspaceList.replaceChildren(...workspaces.map(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn workspace-choice';
    button.dataset.workspace = item.selector;
    button.setAttribute('aria-pressed', String(item.active));
    const name = document.createElement('span');
    name.textContent = label(item);
    const layout = document.createElement('small');
    layout.textContent = isWorkspaceLayout(item.layout) ? workspaceLayouts[item.layout] : item.layout;
    button.append(name, layout);
    button.addEventListener('click', () => { void runNativeAction(async () => {
      await native?.focusWorkspace(item.selector);
    }); });
    return button;
  }));
  workspaceLayout.value = activeWorkspace?.layout && isWorkspaceLayout(activeWorkspace.layout) ? activeWorkspace.layout : '';
  workspaceLayout.disabled = !activeWorkspace || nativeActionPending || sessionStarting || greeterPending;
  if (focused) Array.from(workspaceList.children).find((item): item is HTMLButtonElement =>
    item instanceof HTMLButtonElement && item.dataset.workspace === focused)?.focus();
}

function showWorkspaceConfig(rules: WorkspaceRule[]) {
  workspaceRules = rules;
  workspaceRulesDetails.hidden = showWorkspaceRules.hidden = !rules.length;
  element('workspace-lua').textContent = workspaceRulesLua(rules);
  syncSourceText();
}

workspaceLayout.add(new Option('Choose a layout', ''));
workspaceLayout.options[0]!.disabled = true;
for (const [value, label] of Object.entries(workspaceLayouts)) workspaceLayout.add(new Option(label, value));
workspaceLayout.addEventListener('change', () => {
  const row = activeWorkspace;
  const layout = workspaceLayout.value;
  if (!row || !isWorkspaceLayout(layout) || !native) return;
  const rule = { selector: row.selector, layout };
  void runNativeAction(async () => {
    try {
      const rules = readWorkspaceRules([...workspaceRules.filter(item => item.selector !== rule.selector), rule]);
      if (!rules) throw new Error('The preview can save up to 128 workspace layout rules.');
      await native?.setWorkspaceRule(rule);
      showWorkspaceConfig(rules);
    } finally {
      workspaceLayout.value = isWorkspaceLayout(activeWorkspace?.layout) ? activeWorkspace.layout : '';
    }
  });
});
newWorkspace.addEventListener('click', () => {
  const used = new Set(workspaces.map(item => item.selector));
  let id = 1;
  while (used.has(String(id))) id++;
  void runNativeAction(async () => { await native?.focusWorkspace(String(id)); });
});
workspacePopover.addEventListener('beforetoggle', event => {
  if (event.newState === 'open') placePopover(workspacePopover, workspaceButton, Math.min(300, innerWidth - 24));
});
workspacePopover.addEventListener('toggle', event => {
  const open = event.newState === 'open';
  workspaceButton.setAttribute('aria-expanded', String(open));
  if (open) (workspaceList.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? newWorkspace).focus();
});
showWorkspaceRules.addEventListener('click', () => {
  workspacePopover.hidePopover();
  setView('source');
  workspaceRulesDetails.open = true;
  workspaceRulesDetails.querySelector('summary')?.focus();
});
element('copy-workspace-rules').addEventListener('click', () => {
  void navigator.clipboard.writeText(workspaceRulesLua(workspaceRules)).then(() => say('Lua rules copied'), report);
});

displayPopover.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return;
  fillOutputFields(previewOutput);
  launchMode.value = preferredMode;
  placePopover(displayPopover, element('stop-session'), 300);
});
displayPopover.addEventListener('toggle', event => {
  const open = event.newState === 'open';
  displayButton.setAttribute('aria-expanded', String(open));
  if (open) (displayPopover.querySelector<HTMLElement>('.preset[aria-pressed="true"]') ?? outputWidth).focus();
  else if (!displayButton.hidden && !phone.matches) displayButton.focus();
});
element('cancel-display').addEventListener('click', () => displayPopover.hidePopover());
async function applyDisplay(output: NativeOutput | undefined, mode: NativeLaunchMode | undefined) {
  const desktop = native;
  if (!desktop || !mode) return;
  if (!output) throw new Error('Use up to 9.2 megapixels and dimensions that divide evenly by the selected scale.');
  const next = scene;
  const restart = mode !== preferredMode;
  const previous = previewOutput;
  if (!restart && previous.width === output.width && previous.height === output.height
    && previous.scale === output.scale) {
    displayPopover.hidePopover();
    return;
  }
  await enterScene('desktop');
  try {
    if (restart) {
      await desktop.restart(mode, { ...appearance }, bindings, output);
      showHardware(initialHardware);
    } else await desktop.resize(output);
    preferredMode = mode;
    previewOutput = output;
    try {
      localStorage.setItem(outputStorageKey, JSON.stringify(output));
    } catch {
      // The running session still uses the applied output when storage is unavailable.
    }
    showOutput(output);
    syncSourceText();
    displayPopover.hidePopover();
    say(restart ? 'Native session restarted' : 'Display applied');
  } finally {
    if (native === desktop) await enterScene(next, false);
  }
}

outputForm.addEventListener('submit', event => {
  event.preventDefault();
  const output = readNativeOutput({ width: outputWidth.valueAsNumber, height: outputHeight.valueAsNumber, scale: Number(outputScale.value) });
  void runNativeAction(() => applyDisplay(output, readNativeLaunchMode(launchMode.value)));
});

function applyPhoneDisplay(event: Event) {
  const [width, height] = phoneResolution.value.split('x').map(Number);
  const mobilePreset = event.currentTarget === phoneResolution && width === mobileNativeOutput.width && height === mobileNativeOutput.height;
  const output = readNativeOutput({ width, height, scale: Number(phoneScale.value) })
    ?? (mobilePreset ? mobileNativeOutput : undefined);
  void runNativeAction(async () => {
    try {
      await applyDisplay(output, preferredMode);
    } finally {
      showOutput(previewOutput);
    }
  });
}
phoneResolution.addEventListener('change', applyPhoneDisplay);
phoneScale.addEventListener('change', applyPhoneDisplay);

function showHardware(state: HardwareState, control?: HardwareControl) {
  const percent = (value: number) => String(Math.round(value)) + '%';
  brightness.value = String(state.brightness);
  volume.value = String(state.volume);
  paintSlider(brightness);
  paintSlider(volume);
  element('brightness-value').textContent = percent(state.brightness);
  element('volume-value').textContent = percent(state.volume);
  speakerMute.setAttribute('aria-pressed', String(state.muted));
  micMute.setAttribute('aria-pressed', String(state.micMuted));
  nativeDim.style.opacity = String(1 - state.brightness / 100);
  nativeDim.hidden = state.brightness === 100;
  if (!control) return;
  const label: Record<HardwareControl, string> = {
    brightness: 'Brightness ' + percent(state.brightness),
    volume: 'Volume ' + percent(state.volume),
    muted: state.muted ? 'Speaker muted' : 'Volume ' + percent(state.volume),
    micMuted: state.micMuted ? 'Microphone muted' : 'Microphone unmuted',
  };
  nativeOsd.textContent = label[control];
  nativeOsd.hidden = false;
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => { nativeOsd.hidden = true; }, 1800);
}

function adjustHardware(action: HardwareAction) {
  const desktop = native;
  void desktop?.hardware(action).catch((error: unknown) => { if (native === desktop) report(error); });
}
for (const slider of [brightness, volume]) slider.addEventListener('input', () => paintSlider(slider));
brightness.addEventListener('change', () => adjustHardware({ kind: 'set-brightness', value: brightness.valueAsNumber }));
volume.addEventListener('change', () => adjustHardware({ kind: 'set-volume', value: volume.valueAsNumber }));
speakerMute.addEventListener('click', () => adjustHardware({ kind: 'mute', value: 'toggle' }));
micMute.addEventListener('click', () => adjustHardware({ kind: 'mic-mute', value: 'toggle' }));
newWindow.addEventListener('click', () => {
  const desktop = native;
  if (!desktop) return;
  void runNativeAction(async () => {
    if (scene !== 'desktop') await enterScene('desktop');
    await desktop.terminal();
  });
});

function snapshot(): Snapshot {
  let source: ConfigSource | undefined;
  if (includeSource.checked) {
    source = appliedSource.text.trim() || appliedSource.modules?.length || appliedSource.companions?.length
      ? appliedSource : { format: 'lua', text: appearanceLua(appearance) };
  }
  const greeter = includeSource.checked && (appliedGreeter.toml || appliedGreeter.command) ? appliedGreeter : undefined;
  const waybar = includeSource.checked && preferredBar === 'waybar' ? appliedWaybar : undefined;
  return { version: 1, appearance: { ...appearance }, source, workspaceRules: workspaceRules.length ? workspaceRules : undefined, greeter, waybar };
}

async function updateShare() {
  const revision = ++shareRevision;
  shareLink.value = '';
  copy.disabled = true;
  try {
    const url = await makeLink(location.href, snapshot());
    if (revision !== shareRevision) return;
    shareLink.value = url;
    copy.disabled = !url;
    shareNote.textContent = !url ? 'This config is too large for a link. Download the preview instead.'
      : privateLink ? 'This link uses your private inspector address. Download the preview to share it with someone else.'
      : includeSource.checked ? 'The link includes your config text. Review the source before sharing.'
      : '';
    if (includeSource.checked && preferredBar === 'waybar' && appliedWaybarFonts.size) {
      shareNote.textContent += ' Waybar fonts stay in this session.';
    }
  } catch (error) {
    if (revision === shareRevision) shareNote.textContent = error instanceof Error ? error.message : 'Could not create a preview link.';
  }
}

element('share').addEventListener('click', () => {
  includeSource.checked = false;
  shareStatus.textContent = '';
  dialog.showModal();
  void updateShare();
});
includeSource.addEventListener('change', () => { void updateShare(); });
element('download').addEventListener('click', () => {
  try {
    downloadSnapshot(snapshot());
    shareStatus.textContent = 'Preview downloaded.';
  } catch (error) {
    shareStatus.textContent = error instanceof Error ? error.message : 'Could not download the preview.';
  }
});
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(shareLink.value);
    shareStatus.textContent = 'Preview link copied.';
  } catch {
    shareLink.select();
    shareStatus.textContent = 'Copy the selected link.';
  }
});

update();
showSourceFiles();
refreshGreeterDraft();
arrangeLayout();
updateZoomButton();
renderSession();
phone.addEventListener('change', arrangeLayout);
wireFullscreen(stage, element<HTMLDialogElement>('stage-overlay'), fullscreenButton,
  () => phone.matches || touchPrimary.matches, expanded => {
    fullscreen = expanded;
    arrangeLayout();
    syncKeyboardCapture();
    if (!expanded && focusBindsOnExit) {
      focusBindsOnExit = false;
      queueMicrotask(focusBindsTab);
    }
  }, report);

async function loadHash() {
  try {
    const shared = await fromHash(location.hash);
    if (shared) {
      await load(shared.appearance, 'Shared preview', shared.source, shared.workspaceRules, shared.greeter, shared.waybar);
      setView('appearance');
      say('Shared preview loaded.');
    }
  } catch {
    say('Could not open this preview link. Ask for a new link or a preview file.', true);
  }
}
launchMode.add(new Option('start-hyprland', 'start-hyprland'));
launchMode.add(new Option('Hyprland (direct)', 'direct'));
const initialSession = loadHash().then(() => {
  if (previewAvailable) return runNativeAction(startNative);
});
window.addEventListener('hashchange', () => { void initialSession.then(loadHash); });
