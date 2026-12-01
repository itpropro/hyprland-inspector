import { appearanceLua, formatOptionValue, options, sample, setOption, type AppearanceKey } from './appearance';
import { canonicalBindCombo, lockPreviewKeyboard, unlockPreviewKeyboard } from './bind-keys';
import { wireBindsPanel } from './binds-panel';
import { ensureCrossOriginIsolation } from './coi';
import { lockConfig, paperConfig } from './companion-config';
import { configBytes, inspectSource, maxConfigBytes, moduleAliases, readPreviewSource, type ConfigSource, type ModuleAlias } from './config';
import { wireEditor } from './editor';
import { examples } from './examples';
import { wireFullscreen } from './fullscreen';
import { type GreeterSource } from './greeter-config';
import { wireGreeterPanel } from './greeter-panel';
import type { HardwareAction, HardwareBindings } from './hardware';
import { canStartNative, checkGreeter, clearBootCache, monitorLua, openNative, prewarmGuest, prewarmRuntime, prewarmWaybar, type BootStep } from './native';
import { initialHardware, mobileNativeOutput, outputBounds, outputScales, readNativeOutput, type HardwareControl, type HardwareState, type NativeOutput } from './native-settings';
import type { PreviewBind, PreviewLocation, PreviewMessage, PreviewReport } from './preview-events';
import { formatRemoteHash, importRemote, parseRemoteHash, parseRemoteInput, stripRemoteHashParams, withRemoteHashSession, type RemoteRef } from './remote-import';
import { downloadSnapshot, fromHash, makeLink, makeRemoteLink, maxPreviewBytes, readSnapshot, type Snapshot, type StatusBarChoice } from './share';
import { waybarAsset, waybarDefaults } from './status-bars';
import { readStorage, readStorageJson, removeStorage, writeStorage } from './storage';
import { compileWaybar, maxWaybarBytes, maxWaybarFiles, maxWaybarFontBytes, readWaybarSource, waybarFileKind, type WaybarPreview, type WaybarSource } from './waybar-config';
import { defaultSolidColor, defaultWallpaper, effectiveFitMode, isWallpaperFitMode, loadUploadedWallpaper, loadUrlWallpaper, normalizeWallpaperColor, readSavedWallpaper, renderSolidWallpaper, toSavedWallpaper, wallpaperFitModes, type SavedWallpaper, type WallpaperConfig, type WallpaperFitMode, type WallpaperKind } from './wallpaper';
import { isMasterOrientation, isScrollingDirection, isWorkspaceLayout, readWorkspaceRules, workspaceLayouts, workspaceRulesLua, type Workspace, type WorkspaceLayout, type WorkspaceLayoutOpts, type WorkspaceRule } from './workspaces';

const coiReloading = ensureCrossOriginIsolation();
if (window.crossOriginIsolated) prewarmRuntime();

function element<T extends HTMLElement>(id: string): T {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing element #${id}`);
  return item as T;
}

const controls = element('controls');
const stage = element('stage');
const nativeDesktop = element('native-desktop');
const nativeViewport = element('native-viewport');
const zoomControl = element('stage-zoom');
const zoomButtons = Array.from(zoomControl.querySelectorAll<HTMLButtonElement>('button[data-zoom]'));
const fullscreenButton = element<HTMLButtonElement>('stage-fullscreen');
const stageActions = element('stage-actions');
const toggleStageControls = element<HTMLButtonElement>('toggle-stage-controls');
const nativeDim = element('native-dim');
const nativeOsd = element('native-osd');
const outputForm = element<HTMLFormElement>('native-output');
const outputWidth = element<HTMLInputElement>('output-width');
const outputHeight = element<HTMLInputElement>('output-height');
const outputScale = element<HTMLSelectElement>('output-scale');
const fitOutput = element<HTMLButtonElement>('fit-output');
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
const remoteImportForm = element<HTMLFormElement>('remote-import');
const remoteUrl = element<HTMLInputElement>('remote-url');
const loadRemoteButton = element<HTMLButtonElement>('load-remote');
const lockLoading = element('lock-loading');
const stageBusyText = element('stage-busy-text');
const docButton = element<HTMLButtonElement>('doc-button');
const stageKeysSlot = element('stage-keys-slot');
const stageTerminalSlot = element('stage-terminal');
const stageZoomSlot = element('stage-zoom-slot');
const stageFullscreenSlot = element('stage-fullscreen-slot');
const fullscreenKeysSlot = element('fullscreen-keys-slot');
const dockKeysSlot = element('dock-keys');
const dockTerminalSlot = element('dock-terminal');
const dockHardwareSlot = element('dock-hardware');
const phoneHardwareSlot = element('phone-hardware');
const phoneHardwareGroup = element('phone-hardware-group');
const keyPaletteToggle = element<HTMLButtonElement>('key-palette-toggle');
const barSelect = element<HTMLSelectElement>('status-bar');
const barLoading = element('status-bar-loading');
const toast = element('toast');
const toastMessage = element('toast-message');
const stageSubmap = element('stage-submap');
const stageSubmapLabel = element('stage-submap-label');
const stageSubmapExit = element<HTMLButtonElement>('stage-submap-exit');
const bindsSubmapBanner = element('binds-submap-banner');
const bindsSubmapExit = element<HTMLButtonElement>('binds-submap-exit');
const bindsPane = document.querySelector<HTMLElement>('#binds-panel .binds-pane')!;
const appbar = document.querySelector<HTMLElement>('.appbar')!;
const stageBar = document.querySelector<HTMLElement>('.stage-bar')!;
const workspace = document.querySelector<HTMLElement>('.workspace')!;
const importButton = element<HTMLButtonElement>('import');
const file = element<HTMLInputElement>('file');
const newWindow = element<HTMLButtonElement>('new-window');
const dialog = element<HTMLDialogElement>('share-dialog');
const shareSummary = element('share-summary');
const includeLabel = element('include-label');
const includeSource = element<HTMLInputElement>('include-source');
const shareNote = element('share-note');
const shareLink = element<HTMLTextAreaElement>('share-link');
const shareStatus = element('share-status');
const copy = element<HTMLButtonElement>('copy');
const reset = element<HTMLButtonElement>('reset');
const stopButton = element<HTMLButtonElement>('stop-session');
const restartButtons = [element<HTMLButtonElement>('restart-session'), element<HTMLButtonElement>('session-restart')];
const sessionStartButton = element<HTMLButtonElement>('session-start');
const sessionResolution = element('session-resolution');
const resetDefaultsButton = element<HTMLButtonElement>('reset-defaults');
const sceneButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-scene]'));
const presets = Array.from(displayPopover.querySelectorAll<HTMLButtonElement>('button[data-width][data-height]'));
const refreshSource = wireEditor(element('source-editor'), sourceText, false);
const phone = matchMedia('(aspect-ratio <= 5/4), (width <= 640px)');
const narrowStacked = matchMedia('(max-width: 720px)');
const smallScreen = matchMedia('(max-width: 920px), (orientation: landscape) and (max-height: 540px) and (pointer: coarse)');
const touchPrimary = matchMedia('(pointer: coarse)');
const hoverCapable = matchMedia('(hover: hover)');

type Tab = 'source' | 'appearance' | 'binds' | 'session' | 'greeter';
type Scene = 'desktop' | 'lock' | 'greeter';
const tabNames: Tab[] = ['source', 'appearance', 'binds', 'session', 'greeter'];
let tab: Tab = 'source';
let resetControlsScroll = false;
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
const defaultWaybar: WaybarSource = { entry: 'config.jsonc', files: waybarDefaults.files };
const noWaybarFonts = new Map<string, Uint8Array>();
let waybarSource = structuredClone(defaultWaybar);
let appliedWaybar: WaybarSource | undefined;
let waybarFonts = noWaybarFonts;
let appliedWaybarFonts = noWaybarFonts;
let waybarPreview: WaybarPreview | undefined;
let waybarStatus = '';
let waybarDirty = false;

let draft = structuredClone(emptySource);
let appliedSource = structuredClone(emptySource);
let appliedName = sourceName.textContent;
let hyprlandStatus = '';
let sourceDirty = false;

const barStorageKey = 'hyprland-inspector.status-bar';
const hasWaybar = Boolean(waybarAsset());
let waybarPreferred = hasWaybar && readStorage(barStorageKey) === 'waybar';
if (hasWaybar) barSelect.add(new Option(waybarDefaults.label, 'waybar'));
element('status-bar-settings').hidden = !hasWaybar;

const previewAvailable = canStartNative();
let sessionStarting = previewAvailable;
let sessionError = '';
let greeterRunning = false;
const privateLink = location.hostname === '127.0.0.1' || location.hostname === 'localhost' || location.hostname === '[::1]';
let native: Awaited<ReturnType<typeof openNative>> | undefined;
const bindsPanel = wireBindsPanel(nativeDesktop, keys => native?.triggerBind(keys) ?? false, showBinds, clearPendingBinds, jumpToBindSource, exitSubmap);
let sourceReport: PreviewReport | undefined;
let activeBinds: PreviewBind[] = [];
let aliasTimer: ReturnType<typeof setTimeout> | undefined;
let keyboardRequested = false;
let keyboardRevision = 0;
const pendingBinds = new Map<string, ReturnType<typeof setTimeout>>();
let locked = false;
let nativeActionPending = false;
let remoteLoading = false;
let remoteShareHash: string | undefined;
let appliedHash = location.hash;
let shareRevision = 0;
let applyInFlight = false;
let applyPending = false;
let sourceTextDirty = false;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let osdTimer: ReturnType<typeof setTimeout> | undefined;
let controlsIdleTimer: ReturnType<typeof setTimeout> | undefined;
let jumpHighlightTimer: ReturnType<typeof setTimeout> | undefined;
let jumpedScrollTop = -1;

const outputStorageKey = 'hyprland-inspector.output';
const wallpaperStorageKey = 'hyprland-inspector.wallpaper';
const zoomStorageKey = 'hyprland-inspector.zoom';
const stageControlsStorageKey = 'hyprland-inspector.stage-controls';
const defaultOutput: NativeOutput = { width: 1920, height: 1080, scale: 1 };
let actualSize = readStorage(zoomStorageKey, sessionStorage) === 'actual';
let stageControlsHidden = readStorage(stageControlsStorageKey, sessionStorage) === 'hidden';
let previewOutput = readNativeOutput(readStorageJson(outputStorageKey))
  ?? (smallScreen.matches && touchPrimary.matches ? mobileNativeOutput : defaultOutput);
let wallpaperConfig: WallpaperConfig = readSavedWallpaper(readStorageJson(wallpaperStorageKey)) ?? { ...defaultWallpaper };
let wallpaperBytes: Uint8Array | undefined;
let wallpaperRevision = 0;
let solidWallpaperTimer: ReturnType<typeof setTimeout> | undefined;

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

function setStageBusy(message: string) {
  if (message) stageBusyText.textContent = message;
  lockLoading.hidden = !message;
}

function isBusy() {
  return sessionStarting || nativeActionPending || greeterPanel.pending || remoteLoading;
}

function clearRemoteLink() {
  if (!remoteShareHash) return;
  remoteShareHash = undefined;
  if (parseRemoteHash(location.hash)) {
    history.replaceState(null, '', location.pathname + location.search);
    appliedHash = '';
  }
  syncRemoteButton();
}

function syncRemoteButton() {
  if (remoteLoading) {
    loadRemoteButton.textContent = 'Loading…';
    return;
  }
  const parsed = parseRemoteInput(remoteUrl.value);
  const sameRemote = Boolean(remoteShareHash && parsed && stripRemoteHashParams(formatRemoteHash(parsed)) === stripRemoteHashParams(remoteShareHash));
  loadRemoteButton.textContent = sameRemote ? 'Reload' : 'Load';
}

const greeterPanel = wireGreeterPanel({
  previewAvailable,
  isBusy,
  onDraftChange: () => {
    syncGreeterScene();
    updateDrafts();
    renderSession();
  },
  onToggleEnabled: async enabled => {
    if (enabled && native) await enterScene('greeter');
    else if (!enabled && scene === 'greeter') await enterScene('desktop');
    syncRemoteSessionHash();
  },
  onApply: async source => {
    clearRemoteLink();
    const desktop = native;
    if (desktop) {
      if (locked) await enterScene('desktop');
      await desktop.greeter(source);
      greeterRunning = true;
      scene = 'greeter';
    } else {
      await checkGreeter(source);
    }
  },
  say,
  messageOf,
});

function updateZoomButton() {
  for (const button of zoomButtons) {
    const active = (button.dataset.zoom === 'actual') === actualSize;
    button.setAttribute('aria-pressed', String(active));
    button.tabIndex = active ? 0 : -1;
  }
}

for (const button of zoomButtons) {
  button.addEventListener('click', () => {
    const next = button.dataset.zoom === 'actual';
    if (next === actualSize) return;
    actualSize = next;
    native?.setActualSize(actualSize);
    updateZoomButton();
    writeStorage(zoomStorageKey, actualSize ? 'actual' : 'fit', sessionStorage);
  });
}
zoomControl.addEventListener('keydown', event => {
  navigateButtons(event, zoomButtons, button => button.click());
});

function wakeFullscreenControls() {
  clearTimeout(controlsIdleTimer);
  stage.removeAttribute('data-idle');
  if (fullscreen && stageControlsHidden) {
    controlsIdleTimer = setTimeout(() => {
      const hovered = hoverCapable.matches && toggleStageControls.matches(':hover');
      if (fullscreen && stageControlsHidden && !hovered) stage.setAttribute('data-idle', '');
    }, 2000);
  }
}

function syncStageControls() {
  stage.toggleAttribute('data-controls-hidden', stageControlsHidden);
  toggleStageControls.setAttribute('aria-pressed', String(stageControlsHidden));
  const label = stageControlsHidden ? 'Show fullscreen controls' : 'Hide fullscreen controls';
  toggleStageControls.setAttribute('aria-label', label);
  toggleStageControls.title = label;
  toggleStageControls.querySelector('use')?.setAttribute('href', stageControlsHidden ? '#icon-eye-off' : '#icon-eye');
  wakeFullscreenControls();
}

toggleStageControls.addEventListener('click', () => {
  stageControlsHidden = !stageControlsHidden;
  writeStorage(stageControlsStorageKey, stageControlsHidden ? 'hidden' : 'shown', sessionStorage);
  syncStageControls();
});
stage.addEventListener('pointermove', wakeFullscreenControls);
stage.addEventListener('pointerdown', wakeFullscreenControls);
toggleStageControls.addEventListener('focus', wakeFullscreenControls);

docButton.addEventListener('click', () => setView('source'));

const inputs = new Map<AppearanceKey, { input: HTMLInputElement | HTMLSelectElement; output?: HTMLOutputElement }>();
const layoutSections = new Map<WorkspaceLayout, { details: HTMLDetailsElement; meta: HTMLSpanElement }>();
let settingsWorkspaceLayout: HTMLSelectElement | undefined;
let settingsWorkspaceLabel: HTMLSpanElement | undefined;

function setView(view: Tab) {
  const changed = tab !== view;
  tab = view;
  for (const name of tabNames) {
    const button = element<HTMLButtonElement>(`${name}-tab`);
    button.setAttribute('aria-selected', String(name === view));
    button.tabIndex = name === view ? 0 : -1;
    element(`${name}-panel`).hidden = name !== view;
  }
  if (view === 'source' && sourceTextDirty) syncSourceText();
  if (view === 'appearance' && resetControlsScroll) {
    resetControlsScroll = false;
    controls.scrollTop = 0;
  }
  if (view === 'session') renderGuestStats();
  syncStatsTimer();
  if (changed && phone.matches && !fullscreen && window.scrollY > 0) {
    window.scrollTo(0, Math.min(window.scrollY, appbar.offsetHeight));
  }
  syncStageSubmap();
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

function workspaceRuleFor(selector: string) {
  return workspaceRules.find(item => item.selector === selector);
}

function workspaceTitle(item: Workspace) {
  return item.name === item.selector ? `Workspace ${item.selector}` : item.name;
}

function applyWorkspaceRule(rule: WorkspaceRule) {
  return runNativeAction(async () => {
    try {
      const rules = readWorkspaceRules([...workspaceRules.filter(item => item.selector !== rule.selector), rule]);
      if (!rules) throw new Error('The preview can save up to 128 workspace layout rules.');
      await native?.setWorkspaceRule(rule);
      clearRemoteLink();
      showWorkspaceConfig(rules);
    } finally {
      syncTilingStrategy();
    }
  });
}

function changeActiveWorkspaceLayout(layout: WorkspaceLayout) {
  const row = activeWorkspace;
  if (!row || !native) return;
  const existing = workspaceRuleFor(row.selector);
  const layoutOpts = existing?.layout === layout ? existing.layoutOpts : undefined;
  const rule: WorkspaceRule = layoutOpts ? { selector: row.selector, layout, layoutOpts } : { selector: row.selector, layout };
  void applyWorkspaceRule(rule);
}

function buildControl(key: AppearanceKey) {
  const option = options[key];
  const label = document.createElement('label');
  label.className = 'control';
  label.title = option.path;
  const name = document.createElement('span');
  name.textContent = option.label;
  let input: HTMLInputElement | HTMLSelectElement;
  let output: HTMLOutputElement | undefined;
  if (option.kind === 'select') {
    const select = document.createElement('select');
    select.id = `option-${key}`;
    for (const choice of option.choices) select.add(new Option(choice.label, String(choice.value)));
    select.addEventListener('change', () => {
      if (key === 'masterOrientation' && activeWorkspace && native && isMasterOrientation(select.value)) {
        const existing = workspaceRuleFor(activeWorkspace.selector);
        const layoutOpts: WorkspaceLayoutOpts = { ...existing?.layoutOpts, orientation: select.value };
        void applyWorkspaceRule({ selector: activeWorkspace.selector, layout: 'master', layoutOpts });
        return;
      }
      if (key === 'scrollingDirection' && activeWorkspace && native && isScrollingDirection(select.value)) {
        const existing = workspaceRuleFor(activeWorkspace.selector);
        const layoutOpts: WorkspaceLayoutOpts = { ...existing?.layoutOpts, direction: select.value };
        void applyWorkspaceRule({ selector: activeWorkspace.selector, layout: 'scrolling', layoutOpts });
        return;
      }
      clearRemoteLink();
      setOption(appearance, key, select.value);
      update(true, key);
    });
    input = select;
    label.append(name, select);
  } else {
    const field = document.createElement('input');
    field.id = `option-${key}`;
    field.type = option.kind === 'range' ? 'range' : option.kind === 'boolean' ? 'checkbox' : 'color';
    if (option.kind === 'range') {
      field.min = String(option.min);
      field.max = String(option.max);
      field.step = String(option.step);
      output = document.createElement('output');
      output.htmlFor = field.id;
      output.setAttribute('aria-hidden', 'true');
      label.append(name, field, output);
    } else if (option.kind === 'color') {
      const wrap = document.createElement('span');
      wrap.className = 'color-value';
      output = document.createElement('output');
      output.className = 'mono';
      output.htmlFor = field.id;
      output.setAttribute('aria-hidden', 'true');
      wrap.append(output, field);
      label.append(name, wrap);
    } else {
      label.append(name, field);
    }
    field.addEventListener('input', () => {
      clearRemoteLink();
      setOption(appearance, key, field.type === 'checkbox' ? field.checked : field.value);
      update(true, key);
    });
    input = field;
  }
  inputs.set(key, { input, output });
  return label;
}

const layoutStrategyMeta: Record<WorkspaceLayout, { title: string; fields: AppearanceKey[]; note: string }> = {
  dwindle: {
    title: 'Dwindle layout',
    fields: ['dwindleSplitRatio', 'dwindleForceSplit', 'dwindlePreserveSplit', 'dwindleSmartSplit', 'dwindleSplitWidthMultiplier'],
    note: 'Hyprland 0.57.2 applies Dwindle options across all Dwindle workspaces.',
  },
  master: {
    title: 'Master layout',
    fields: ['masterOrientation', 'masterMfact', 'masterNewStatus', 'masterNewOnTop'],
    note: 'Orientation is saved per workspace in hl.workspace_rule. Other Master options apply to all Master workspaces in Hyprland 0.57.2.',
  },
  scrolling: {
    title: 'Scrolling layout',
    fields: ['scrollingDirection', 'scrollingColumnWidth', 'scrollingFocusFitMethod', 'scrollingFullscreenOnOneColumn', 'scrollingWrapFocus'],
    note: 'Scroll direction is saved per workspace in hl.workspace_rule. Other Scrolling options apply to all Scrolling workspaces in Hyprland 0.57.2.',
  },
  monocle: {
    title: 'Monocle layout',
    fields: [],
    note: 'Monocle fills the workspace with one window at a time and has no extra layout options in Hyprland 0.57.2. Open multiple terminals and cycle with layoutmsg cyclenext or cycleprev.',
  },
};

function activeTilingLayout(): WorkspaceLayout {
  if (activeWorkspace && isWorkspaceLayout(activeWorkspace.layout)) return activeWorkspace.layout;
  return appearance.layout;
}

function syncTilingStrategy() {
  const active = activeTilingLayout();
  const wsName = activeWorkspace ? workspaceTitle(activeWorkspace) : 'Default';
  const desktopReady = Boolean(native) && !sessionStarting && !locked && scene === 'desktop';
  const busy = isBusy();
  const activeRule = activeWorkspace ? workspaceRuleFor(activeWorkspace.selector) : undefined;
  const activeLayoutValue = activeWorkspace?.layout && isWorkspaceLayout(activeWorkspace.layout) ? activeWorkspace.layout : '';
  const workspaceEditable = Boolean(activeWorkspace) && desktopReady && !busy;
  workspaceLayout.value = activeLayoutValue;
  workspaceLayout.disabled = !workspaceEditable;
  if (settingsWorkspaceLayout && settingsWorkspaceLabel) {
    settingsWorkspaceLabel.textContent = activeWorkspace ? `${wsName} layout` : 'Workspace layout';
    settingsWorkspaceLayout.value = activeLayoutValue;
    settingsWorkspaceLayout.disabled = !workspaceEditable;
  }
  const masterOrient = inputs.get('masterOrientation');
  if (masterOrient) {
    masterOrient.input.value = activeWorkspace ? (activeRule?.layoutOpts?.orientation ?? appearance.masterOrientation) : appearance.masterOrientation;
    masterOrient.input.disabled = Boolean(activeWorkspace && !workspaceEditable);
    masterOrient.input.parentElement?.setAttribute('title', activeWorkspace ? `workspace_rule(${activeWorkspace.selector}).layout_opts.orientation` : options.masterOrientation.path);
  }
  const scrollDir = inputs.get('scrollingDirection');
  if (scrollDir) {
    scrollDir.input.value = activeWorkspace ? (activeRule?.layoutOpts?.direction ?? appearance.scrollingDirection) : appearance.scrollingDirection;
    scrollDir.input.disabled = Boolean(activeWorkspace && !workspaceEditable);
    scrollDir.input.parentElement?.setAttribute('title', activeWorkspace ? `workspace_rule(${activeWorkspace.selector}).layout_opts.direction` : options.scrollingDirection.path);
  }
  for (const [layout, section] of layoutSections) {
    section.details.hidden = layout !== active;
    section.meta.textContent = wsName;
  }
}

function buildSection(title: string, open: boolean, metaText?: string) {
  const details = document.createElement('details');
  details.className = 'control-section';
  details.open = open;
  const summary = document.createElement('summary');
  const label = document.createElement('span');
  label.textContent = title;
  summary.append(label);
  let meta: HTMLSpanElement | undefined;
  if (metaText !== undefined) {
    meta = document.createElement('span');
    meta.className = 'control-section-meta';
    meta.textContent = metaText;
    summary.append(meta);
  }
  const body = document.createElement('div');
  body.className = 'control-section-body';
  details.append(summary, body);
  return { details, body, meta };
}

const wallpaperSection = buildSection('Wallpaper', false, 'Glacier');
let wallpaperUiKind: WallpaperKind = wallpaperConfig.kind;
let wallpaperSolidColor = wallpaperConfig.kind === 'solid' ? wallpaperConfig.color : defaultSolidColor;
let wallpaperUrlDraft = wallpaperConfig.kind === 'url' ? wallpaperConfig.url : '';
let wallpaperBusy = false;

const wallpaperSourceSelect = document.createElement('select');
wallpaperSourceSelect.id = 'wallpaper-source';
for (const [value, text] of [
  ['default', 'Glacier (default)'],
  ['solid', 'Solid color'],
  ['url', 'Image URL'],
  ['upload', 'Upload image'],
] as const) {
  wallpaperSourceSelect.add(new Option(text, value));
}
const wallpaperSourceRow = document.createElement('label');
wallpaperSourceRow.className = 'control';
const wallpaperSourceLabel = document.createElement('span');
wallpaperSourceLabel.textContent = 'Source';
wallpaperSourceRow.append(wallpaperSourceLabel, wallpaperSourceSelect);

const wallpaperColorInput = document.createElement('input');
wallpaperColorInput.id = 'wallpaper-color';
wallpaperColorInput.type = 'color';
wallpaperColorInput.value = wallpaperSolidColor;
const wallpaperColorOutput = document.createElement('output');
wallpaperColorOutput.className = 'mono';
wallpaperColorOutput.htmlFor = wallpaperColorInput.id;
wallpaperColorOutput.setAttribute('aria-hidden', 'true');
wallpaperColorOutput.value = wallpaperSolidColor;
const wallpaperColorWrap = document.createElement('span');
wallpaperColorWrap.className = 'color-value';
wallpaperColorWrap.append(wallpaperColorOutput, wallpaperColorInput);
const wallpaperSolidRow = document.createElement('label');
wallpaperSolidRow.className = 'control';
const wallpaperSolidLabel = document.createElement('span');
wallpaperSolidLabel.textContent = 'Color';
wallpaperSolidRow.append(wallpaperSolidLabel, wallpaperColorWrap);

const wallpaperUrlForm = document.createElement('form');
wallpaperUrlForm.id = 'wallpaper-url-form';
wallpaperUrlForm.className = 'remote-import';
const wallpaperUrlInput = document.createElement('input');
wallpaperUrlInput.id = 'wallpaper-url';
wallpaperUrlInput.className = 'mono';
wallpaperUrlInput.type = 'url';
wallpaperUrlInput.inputMode = 'url';
wallpaperUrlInput.spellcheck = false;
wallpaperUrlInput.autocomplete = 'off';
wallpaperUrlInput.placeholder = 'https://example.com/wallpaper.jpg';
wallpaperUrlInput.setAttribute('aria-label', 'Wallpaper image URL');
wallpaperUrlInput.value = wallpaperUrlDraft;
const wallpaperUrlApply = document.createElement('button');
wallpaperUrlApply.id = 'wallpaper-url-apply';
wallpaperUrlApply.type = 'submit';
wallpaperUrlApply.className = 'btn compact';
wallpaperUrlApply.textContent = 'Apply';
wallpaperUrlForm.append(wallpaperUrlInput, wallpaperUrlApply);

const wallpaperUploadRow = document.createElement('div');
wallpaperUploadRow.id = 'wallpaper-upload-row';
wallpaperUploadRow.className = 'wallpaper-upload-row';
const wallpaperUploadButton = document.createElement('button');
wallpaperUploadButton.id = 'wallpaper-upload';
wallpaperUploadButton.type = 'button';
wallpaperUploadButton.className = 'btn compact';
wallpaperUploadButton.innerHTML = '<svg aria-hidden="true"><use href="#icon-up"/></svg>Choose image';
const wallpaperFileName = document.createElement('span');
wallpaperFileName.id = 'wallpaper-file-name';
wallpaperFileName.className = 'note mono wallpaper-file-name';
const wallpaperFileInput = document.createElement('input');
wallpaperFileInput.id = 'wallpaper-file';
wallpaperFileInput.type = 'file';
wallpaperFileInput.accept = 'image/*';
wallpaperFileInput.hidden = true;
wallpaperUploadRow.append(wallpaperUploadButton, wallpaperFileName, wallpaperFileInput);

const wallpaperFitSelect = document.createElement('select');
wallpaperFitSelect.id = 'wallpaper-fit';
for (const mode of wallpaperFitModes) wallpaperFitSelect.add(new Option(mode.label, mode.value));
const wallpaperFitRow = document.createElement('label');
wallpaperFitRow.className = 'control';
const wallpaperFitLabel = document.createElement('span');
wallpaperFitLabel.textContent = 'Fit mode';
wallpaperFitRow.append(wallpaperFitLabel, wallpaperFitSelect);

const wallpaperStatus = document.createElement('p');
wallpaperStatus.id = 'wallpaper-status';
wallpaperStatus.className = 'note wallpaper-status';
wallpaperStatus.setAttribute('role', 'status');
wallpaperStatus.hidden = true;

wallpaperSection.body.append(
  wallpaperSourceRow,
  wallpaperSolidRow,
  wallpaperUrlForm,
  wallpaperUploadRow,
  wallpaperFitRow,
  wallpaperStatus,
);

function setWallpaperStatus(message: string, error = false) {
  wallpaperStatus.textContent = message;
  wallpaperStatus.dataset.error = String(error);
  wallpaperStatus.hidden = !message;
}

function wallpaperMetaLabel(config: WallpaperConfig) {
  if (config.kind === 'default') return 'Glacier';
  if (config.kind === 'solid') return config.color;
  if (config.kind === 'upload') return config.name.length > 22 ? config.name.slice(0, 21) + '…' : config.name;
  try {
    return new URL(config.url).hostname;
  } catch {
    return 'Custom URL';
  }
}

function persistWallpaper() {
  const saved = toSavedWallpaper(wallpaperConfig);
  if (saved) writeStorage(wallpaperStorageKey, JSON.stringify(saved));
  else removeStorage(wallpaperStorageKey);
}

function syncWallpaperUi() {
  wallpaperSourceSelect.value = wallpaperUiKind;
  wallpaperSourceSelect.disabled = wallpaperBusy;
  wallpaperSolidRow.hidden = wallpaperUiKind !== 'solid';
  wallpaperColorInput.value = wallpaperSolidColor;
  wallpaperColorInput.disabled = wallpaperBusy;
  wallpaperColorOutput.value = wallpaperSolidColor;
  wallpaperUrlForm.hidden = wallpaperUiKind !== 'url';
  wallpaperUrlInput.disabled = wallpaperBusy;
  wallpaperUrlApply.disabled = wallpaperBusy || !wallpaperUrlInput.value.trim();
  wallpaperUrlApply.textContent = wallpaperBusy && wallpaperUiKind === 'url' ? 'Loading…' : 'Apply';
  wallpaperUploadRow.hidden = wallpaperUiKind !== 'upload';
  wallpaperUploadButton.disabled = wallpaperBusy;
  wallpaperFileName.textContent = wallpaperConfig.kind === 'upload' ? wallpaperConfig.name : 'No image selected';
  wallpaperFitRow.hidden = wallpaperUiKind === 'solid';
  wallpaperFitSelect.value = wallpaperConfig.fitMode;
  wallpaperFitSelect.disabled = wallpaperBusy;
  if (wallpaperSection.meta) wallpaperSection.meta.textContent = wallpaperMetaLabel(wallpaperConfig);
}

async function applyWallpaperState(
  next: WallpaperConfig,
  bytes: Uint8Array | undefined,
  options: { save?: boolean; clearRemote?: boolean; rev?: number } = {},
) {
  const rev = options.rev ?? ++wallpaperRevision;
  if (rev !== wallpaperRevision) return;
  wallpaperConfig = next;
  wallpaperBytes = bytes;
  wallpaperUiKind = next.kind;
  if (next.kind === 'solid') wallpaperSolidColor = next.color;
  if (next.kind === 'url') {
    wallpaperUrlDraft = next.url;
    wallpaperUrlInput.value = next.url;
  }
  if (options.save !== false) persistWallpaper();
  if (options.clearRemote) clearRemoteLink();
  syncWallpaperUi();
  const desktop = native;
  if (desktop) {
    const fitOverride: WallpaperFitMode | undefined = next.kind === 'default' && next.fitMode === 'cover'
      ? undefined : effectiveFitMode(next);
    await desktop.applyWallpaper(bytes, fitOverride);
  }
}

async function applySavedWallpaper(saved: SavedWallpaper, clearRemote = false) {
  const rev = ++wallpaperRevision;
  setWallpaperStatus('');
  if (saved.kind === 'default') {
    await applyWallpaperState({ kind: 'default', fitMode: saved.fitMode }, undefined, { save: true, clearRemote, rev });
    return;
  }
  if (saved.kind === 'solid') {
    const bytes = await renderSolidWallpaper(saved.color);
    await applyWallpaperState(saved, bytes, { save: true, clearRemote, rev });
    return;
  }
  wallpaperBusy = true;
  syncWallpaperUi();
  try {
    const { bytes, url } = await loadUrlWallpaper(saved.url);
    await applyWallpaperState({ kind: 'url', url, fitMode: saved.fitMode }, bytes, { save: true, clearRemote, rev });
  } finally {
    wallpaperBusy = false;
    syncWallpaperUi();
  }
}

async function prepareInitialWallpaper() {
  if (wallpaperConfig.kind === 'default' || wallpaperConfig.kind === 'upload') return;
  const rev = wallpaperRevision;
  const initial = wallpaperConfig;
  try {
    if (initial.kind === 'solid') {
      const bytes = await renderSolidWallpaper(initial.color);
      if (wallpaperRevision === rev) wallpaperBytes = bytes;
    } else if (initial.kind === 'url') {
      const { bytes } = await loadUrlWallpaper(initial.url);
      if (wallpaperRevision === rev) wallpaperBytes = bytes;
    }
  } catch (error) {
    if (wallpaperRevision !== rev) return;
    wallpaperConfig = { ...defaultWallpaper };
    wallpaperBytes = undefined;
    wallpaperUiKind = 'default';
    setWallpaperStatus(messageOf(error), true);
  } finally {
    if (wallpaperRevision === rev) syncWallpaperUi();
  }
}

wallpaperSourceSelect.addEventListener('change', () => {
  const nextKind = wallpaperSourceSelect.value as WallpaperKind;
  setWallpaperStatus('');
  clearTimeout(solidWallpaperTimer);
  wallpaperUiKind = nextKind;
  syncWallpaperUi();
  if (nextKind === 'default') {
    void applyWallpaperState({ kind: 'default', fitMode: wallpaperConfig.fitMode }, undefined, { clearRemote: true }).catch(error => setWallpaperStatus(messageOf(error), true));
  } else if (nextKind === 'solid') {
    void applySavedWallpaper({ kind: 'solid', color: wallpaperSolidColor, fitMode: wallpaperConfig.fitMode }, true).catch(error => setWallpaperStatus(messageOf(error), true));
  } else if (nextKind === 'url') {
    wallpaperUrlInput.focus();
  }
});

wallpaperColorInput.addEventListener('input', () => {
  const color = normalizeWallpaperColor(wallpaperColorInput.value);
  if (!color) return;
  wallpaperSolidColor = color;
  wallpaperColorOutput.value = color;
  if (wallpaperSection.meta) wallpaperSection.meta.textContent = color;
  setWallpaperStatus('');
  clearTimeout(solidWallpaperTimer);
  const rev = ++wallpaperRevision;
  solidWallpaperTimer = setTimeout(() => {
    void renderSolidWallpaper(color)
      .then(bytes => applyWallpaperState({ kind: 'solid', color, fitMode: wallpaperConfig.fitMode }, bytes, { clearRemote: true, rev }))
      .catch(error => setWallpaperStatus(messageOf(error), true));
  }, 80);
});

wallpaperUrlInput.addEventListener('input', () => {
  wallpaperUrlDraft = wallpaperUrlInput.value;
  wallpaperUrlApply.disabled = wallpaperBusy || !wallpaperUrlInput.value.trim();
});

wallpaperUrlForm.addEventListener('submit', event => {
  event.preventDefault();
  if (wallpaperBusy) return;
  setWallpaperStatus('');
  const raw = wallpaperUrlInput.value.trim();
  const rev = ++wallpaperRevision;
  wallpaperBusy = true;
  syncWallpaperUi();
  void (async () => {
    try {
      const { bytes, url } = await loadUrlWallpaper(raw);
      await applyWallpaperState({ kind: 'url', url, fitMode: wallpaperConfig.fitMode }, bytes, { clearRemote: true, rev });
      say('Wallpaper applied');
    } catch (error) {
      setWallpaperStatus(messageOf(error), true);
    } finally {
      wallpaperBusy = false;
      syncWallpaperUi();
    }
  })();
});

wallpaperUploadButton.addEventListener('click', () => wallpaperFileInput.click());
wallpaperFileInput.addEventListener('change', () => {
  const selected = wallpaperFileInput.files?.[0];
  wallpaperFileInput.value = '';
  if (!selected || wallpaperBusy) return;
  setWallpaperStatus('');
  const rev = ++wallpaperRevision;
  wallpaperBusy = true;
  syncWallpaperUi();
  void (async () => {
    try {
      const { bytes, name } = await loadUploadedWallpaper(selected);
      await applyWallpaperState({ kind: 'upload', name, fitMode: wallpaperConfig.fitMode }, bytes, { clearRemote: true, rev });
      say('Wallpaper applied');
    } catch (error) {
      setWallpaperStatus(messageOf(error), true);
    } finally {
      wallpaperBusy = false;
      syncWallpaperUi();
    }
  })();
});

wallpaperFitSelect.addEventListener('change', () => {
  if (!isWallpaperFitMode(wallpaperFitSelect.value)) return;
  const fitMode = wallpaperFitSelect.value;
  setWallpaperStatus('');
  const next: WallpaperConfig = { ...wallpaperConfig, fitMode };
  void applyWallpaperState(next, wallpaperBytes, { clearRemote: true }).catch(error => setWallpaperStatus(messageOf(error), true));
});
syncWallpaperUi();

for (const [title, members, open] of [
  ['Tiling', ['layout', 'innerGap', 'outerGap'], true],
  ['Window frame', ['rounding', 'roundingPower', 'borderSize', 'activeBorder', 'inactiveBorder'], false],
  ['Transparency and blur', ['activeOpacity', 'inactiveOpacity', 'dimInactive', 'dimStrength', 'blur', 'blurSize', 'blurPasses', 'blurVibrancy'], false],
  ['Shadows', ['shadow', 'shadowRange', 'shadowRenderPower', 'shadowSharp', 'shadowColor'], false],
  ['Behavior and motion', ['animations', 'animateManualResizes', 'resizeOnBorder', 'snapFloating', 'followMouse'], false],
] satisfies [string, AppearanceKey[], boolean][]) {
  const { details, body } = buildSection(title, open);
  for (const key of members) {
    body.append(buildControl(key));
    if (title === 'Tiling' && key === 'layout') {
      const wsControl = document.createElement('label');
      wsControl.className = 'control';
      wsControl.title = 'hl.workspace_rule({ workspace = ..., layout = ... })';
      const wsLabel = document.createElement('span');
      wsLabel.textContent = 'Workspace layout';
      const wsSelect = document.createElement('select');
      wsSelect.id = 'settings-workspace-layout';
      wsSelect.add(new Option('Default layout', ''));
      wsSelect.options[0]!.disabled = true;
      for (const [value, text] of Object.entries(workspaceLayouts)) wsSelect.add(new Option(text, value));
      wsSelect.addEventListener('change', () => {
        if (isWorkspaceLayout(wsSelect.value)) changeActiveWorkspaceLayout(wsSelect.value);
      });
      settingsWorkspaceLabel = wsLabel;
      settingsWorkspaceLayout = wsSelect;
      wsControl.append(wsLabel, wsSelect);
      body.append(wsControl);
    }
  }
  controls.append(details);
  if (title === 'Transparency and blur') {
    controls.append(wallpaperSection.details);
  }
  if (title === 'Tiling') {
    for (const layout of Object.keys(layoutStrategyMeta) as WorkspaceLayout[]) {
      const spec = layoutStrategyMeta[layout];
      const section = buildSection(spec.title, true, 'Default');
      section.details.dataset.layoutGroup = layout;
      for (const key of spec.fields) section.body.append(buildControl(key));
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = spec.note;
      section.body.append(note);
      layoutSections.set(layout, { details: section.details, meta: section.meta! });
      controls.append(section.details);
    }
  }
}

function isAppearanceBaseline() {
  for (const key of Object.keys(sample) as AppearanceKey[]) {
    if (appearance[key] !== baseline[key]) return false;
  }
  return true;
}

function disableWithFocus(button: HTMLButtonElement, disabled: boolean, fallback: HTMLElement) {
  if (disabled && document.activeElement === button) fallback.focus({ preventScroll: true });
  button.disabled = disabled;
}

function hasUnappliedEdits(includeGreeter = true) {
  return sourceDirty || waybarDirty || (includeGreeter && greeterPanel.isDirty());
}

function jumpToBindSource(location: PreviewLocation) {
  setView('source');
  jumpToSource(location);
}

function isSubmapBannerVisible() {
  if (tab !== 'binds' || fullscreen || bindsSubmapBanner.hidden) return false;
  const rect = bindsSubmapBanner.getBoundingClientRect();
  if (rect.height <= 0) return false;
  if (phone.matches) {
    const stickyBottom = Math.max(0, stageColumn.getBoundingClientRect().bottom);
    return rect.bottom > stickyBottom + 4 && rect.top < window.innerHeight;
  }
  const paneRect = bindsPane.getBoundingClientRect();
  return rect.bottom > paneRect.top + 4 && rect.top < paneRect.bottom;
}

function syncStageSubmap() {
  const active = native ? bindsPanel.activeSubmap : '';
  const show = Boolean(active) && !isSubmapBannerVisible();
  stageSubmap.hidden = !show;
  if (show) stageSubmapLabel.textContent = `Submap: ${active}`;
}

function exitSubmap() {
  const desktop = native;
  if (!desktop) return;
  const restoreFocus = document.activeElement === stageSubmapExit
    || document.activeElement === bindsSubmapExit
    || stageSubmap.contains(document.activeElement)
    || bindsSubmapBanner.contains(document.activeElement);
  void desktop.resetSubmap().then(() => {
    bindsPanel.setActiveSubmap('');
    syncStageSubmap();
    if (restoreFocus || document.activeElement === document.body) {
      if (fullscreen) {
        const target = nativeDesktop.querySelector<HTMLElement>('canvas') ?? fullscreenButton;
        target.focus({ preventScroll: true });
      } else {
        element(`${tab}-tab`).focus({ preventScroll: true });
      }
    }
    say('Exited submap');
  }, report);
}
stageSubmapExit.addEventListener('click', exitSubmap);
window.addEventListener('scroll', () => { if (bindsPanel.activeSubmap) syncStageSubmap(); }, { passive: true });
bindsPane.addEventListener('scroll', () => { if (bindsPanel.activeSubmap) syncStageSubmap(); }, { passive: true });

function isControlDisabled(key: AppearanceKey) {
  if (key === 'blurSize' || key === 'blurPasses' || key === 'blurVibrancy') return !appearance.blur;
  if (key === 'dimStrength') return !appearance.dimInactive;
  if (key === 'shadowRange' || key === 'shadowRenderPower' || key === 'shadowSharp' || key === 'shadowColor') return !appearance.shadow;
  if (key === 'animateManualResizes') return !appearance.animations;
  return false;
}

const dependentControls: Partial<Record<AppearanceKey, readonly AppearanceKey[]>> = {
  blur: ['blurSize', 'blurPasses', 'blurVibrancy'],
  dimInactive: ['dimStrength'],
  shadow: ['shadowRange', 'shadowRenderPower', 'shadowSharp', 'shadowColor'],
  animations: ['animateManualResizes'],
};

function syncControl(key: AppearanceKey) {
  const control = inputs.get(key);
  if (!control) return;
  const { input, output } = control;
  const value = appearance[key];
  if (input instanceof HTMLInputElement && typeof value === 'boolean') input.checked = value;
  else input.value = String(value);
  if (input instanceof HTMLInputElement && input.type === 'range') paintSlider(input);
  if (output) output.value = formatOptionValue(key, value);
  input.disabled = isControlDisabled(key);
}

function cancelPendingApply() {
  applyPending = false;
}

function flushAppearanceApply() {
  const desktop = native;
  if (!desktop || applyInFlight) {
    if (desktop) applyPending = true;
    return;
  }
  applyInFlight = true;
  applyPending = false;
  const next = { ...appearance };
  const nextBindings = bindings;
  void desktop.apply(next, nextBindings).catch((error: unknown) => {
    if (native === desktop) report(error);
  }).finally(() => {
    applyInFlight = false;
    if (applyPending && native === desktop) flushAppearanceApply();
  });
}

function update(publishNative = true, changedKey?: AppearanceKey) {
  if (changedKey) {
    syncControl(changedKey);
    const dependents = dependentControls[changedKey];
    if (dependents) {
      for (const dep of dependents) syncControl(dep);
    }
    if (changedKey === 'layout' || changedKey === 'masterOrientation' || changedKey === 'scrollingDirection') {
      syncTilingStrategy();
    }
  } else {
    for (const key of inputs.keys()) syncControl(key);
    syncTilingStrategy();
  }
  disableWithFocus(reset, sessionStarting || remoteLoading || isAppearanceBaseline(), element('appearance-tab'));
  if (tab === 'source' || sourceDialog.open) syncSourceText();
  else sourceTextDirty = true;
  if (publishNative) {
    appearanceOverridden = true;
    flushAppearanceApply();
  }
}

function updateDrafts() {
  const busy = isBusy();
  const greeterDirty = greeterPanel.isDirty();
  element('dirty-doc').hidden = !sourceDirty && !greeterDirty && !waybarDirty;
  const isWaybar = Boolean(waybarFilename());
  const dirty = isWaybar ? waybarDirty : sourceDirty;
  element('source-dot').hidden = !sourceDirty && !waybarDirty;
  element('source-dirty').hidden = sourceFile.value === '@preview' || !dirty;
  disableWithFocus(revertSourceButton, !dirty || busy, sourceText);
  disableWithFocus(applySourceButton, !dirty || busy || (isWaybar && !hasWaybar), sourceText);
  const modules = draft.modules?.length ?? 0;
  element('source-modules').textContent = modules ? `· +${modules} ${modules === 1 ? 'module' : 'modules'}` : '';
  element('source-modules').hidden = modules === 0;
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
  sourceTextDirty = false;
  if (!sourceFile.value) return;
  const selected = selectedSourceFile();
  const waybar = waybarFilename();
  const text = waybar ? waybarSource.files[waybar] ?? ''
    : sourceFile.value === '@preview' ? previewSettingsText()
    : selected === draft && !draft.name && !draft.text && !sourceDirty && draft.format === 'lua' ? appearanceLua(appearance)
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
  group('Waybar', [waybarSource.entry, ...Object.keys(waybarSource.files).filter(name => name !== waybarSource.entry)]
    .map(name => new Option(name + (name === waybarSource.entry ? ' (main)' : name === waybarSource.style ? ' (stylesheet)' : ''), '@waybar:' + name)));
  if (other.length) group('Other files', other.map(file => new Option(file.name)));
  sourceFile.value = Array.from(sourceFile.options).some(option => option.value === selection) ? selection : '@main';
  showSelectedSource();
}

function renderAliases(known?: readonly ModuleAlias[]) {
  const aliases = element('source-aliases');
  aliases.replaceChildren();
  for (const { name, candidates, selected } of known ?? moduleAliases(draft)) {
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
      sourceDirty = true;
      updateDrafts();
    });
    const alias = document.createElement('span');
    alias.className = 'mono';
    alias.textContent = name + '\u00a0→';
    label.append(alias, select);
    aliases.append(label);
  }
}

function showSource(source: ConfigSource | undefined, name: string, dirty = false) {
  draft = structuredClone(source ?? emptySource);
  sourceDirty = dirty;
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
  sourceDirty = false;
  updateDrafts();
}

async function load(
  loaded: typeof appearance,
  name: string,
  source?: ConfigSource,
  rules: WorkspaceRule[] = [],
  greeter?: GreeterSource,
  waybar?: WaybarSource,
  overrideAppearance = true,
  wallpaper?: SavedWallpaper,
  session?: { output?: NativeOutput; statusBar?: StatusBarChoice; greeterAtBoot?: boolean },
) {
  const nextBindings = source ? inspectSource(source).hardware : {};
  await reloadNativeSource(source, loaded, nextBindings, rules, overrideAppearance);
  appearanceOverridden = overrideAppearance;
  showWorkspaceConfig(rules);
  showSource(source, name);
  if (sourceReport) showSourceErrors(sourceReport);
  rememberSource(name);
  bindings = nextBindings;
  loadAppearance(loaded, false);
  if (tab === 'appearance') controls.scrollTop = 0;
  else resetControlsScroll = true;
  if (session?.output) {
    const nextOutput = session.output;
    if (native && (previewOutput.width !== nextOutput.width || previewOutput.height !== nextOutput.height || previewOutput.scale !== nextOutput.scale)) {
      await native.resize(nextOutput);
    }
    previewOutput = nextOutput;
    writeStorage(outputStorageKey, JSON.stringify(nextOutput));
    showOutput(nextOutput);
    syncSourceText();
  }
  if (waybar && session?.statusBar !== 'off') {
    await applyWaybar(waybar, noWaybarFonts);
    showSourceFiles();
  } else {
    const hadAppliedWaybar = Boolean(appliedWaybar);
    if (hadAppliedWaybar || session?.statusBar !== undefined) {
      waybarSource = structuredClone(defaultWaybar);
      appliedWaybar = undefined;
      waybarPreview = undefined;
      waybarFonts = appliedWaybarFonts = noWaybarFonts;
      waybarDirty = false;
      waybarStatus = '';
      showSourceFiles();
    }
    if (session?.statusBar === 'waybar' && hasWaybar) {
      if (native) await chooseWaybar(true, undefined);
      else {
        rememberWaybar(true);
        prewarmWaybar();
      }
    } else if (session?.statusBar === 'off' || hadAppliedWaybar) {
      if (native && waybarPreferred) await chooseWaybar(false);
      else rememberWaybar(false);
    }
  }
  if (wallpaper) {
    await applySavedWallpaper(wallpaper, false).catch(error => setWallpaperStatus(messageOf(error), true));
  }
  if (greeter) greeterPanel.loadApplied(greeter, session?.greeterAtBoot);
  else if (session?.greeterAtBoot !== undefined) greeterPanel.setEnabled(session.greeterAtBoot);
  if (native && session?.greeterAtBoot === true) await enterScene('greeter');
  else if (native && session?.greeterAtBoot === false && scene === 'greeter') await enterScene('desktop');
}

function checkConfigSize(source: ConfigSource) {
  if (configBytes(source) > maxConfigBytes) throw new Error('The config source is larger than 192 KiB.');
}

function sourceDraft(): ConfigSource | undefined {
  if (!draft.text.trim() && !draft.modules?.length && !draft.companions?.length) return;
  checkConfigSize(draft);
  return draft;
}

async function reloadNativeSource(
  source: ConfigSource | undefined,
  values: typeof appearance,
  nextBindings: HardwareBindings,
  rules: WorkspaceRule[],
  overrideAppearance: boolean,
  busyLabel = 'Applying config…',
) {
  const desktop = native;
  if (!desktop) return;
  if (nativeActionPending || greeterPanel.pending) throw new Error('Wait for the preview to finish its current action.');
  cancelPendingApply();
  nativeActionPending = true;
  updateNativeActions();
  setStageBusy(busyLabel);
  try {
    await enterScene('desktop');
    showPreviewReport(undefined);
    await desktop.applySource(source, { ...values }, nextBindings, rules, overrideAppearance);
    showHardware(initialHardware);
  } finally {
    setStageBusy('');
    nativeActionPending = false;
    renderSession();
  }
}

async function restartHyprland() {
  const desktop = native;
  if (!desktop) return;
  if (nativeActionPending || greeterPanel.pending) throw new Error('Wait for the preview to finish its current action.');
  const hasApplied = Boolean(appliedSource.text.trim() || appliedSource.modules?.length || appliedSource.companions?.length);
  cancelPendingApply();
  nativeActionPending = true;
  updateNativeActions();
  setStageBusy('Restarting Hyprland…');
  try {
    await enterScene('desktop');
    showPreviewReport(undefined);
    await desktop.applySource(hasApplied ? appliedSource : undefined, { ...appearance }, bindings, workspaceRules, appearanceOverridden);
    showHardware(initialHardware);
    if (greeterPanel.enabled) await enterScene('greeter');
    say('Hyprland restarted');
  } finally {
    setStageBusy('');
    nativeActionPending = false;
    syncGreeterScene();
    renderSession();
  }
}

async function resetToDefaults() {
  if (isBusy()) return;
  if (!window.confirm('Reset the preview and restore built-in defaults? Unapplied edits, display settings, status bar, and greeter configuration will be cleared.')) return;
  cancelPendingApply();
  nativeActionPending = true;
  updateNativeActions();
  setStageBusy('Restoring defaults…');
  try {
    remoteShareHash = undefined;
    remoteUrl.value = '';
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    appliedHash = '';
    removeStorage(barStorageKey);
    removeStorage(outputStorageKey);
    removeStorage(wallpaperStorageKey);
    removeStorage(zoomStorageKey, sessionStorage);
    removeStorage(stageControlsStorageKey, sessionStorage);
    await clearBootCache();
    clearTimeout(solidWallpaperTimer);
    wallpaperRevision++;
    wallpaperConfig = { ...defaultWallpaper };
    wallpaperBytes = undefined;
    wallpaperUiKind = 'default';
    wallpaperSolidColor = defaultSolidColor;
    wallpaperUrlDraft = '';
    wallpaperUrlInput.value = '';
    setWallpaperStatus('');
    syncWallpaperUi();
    actualSize = false;
    native?.setActualSize(false);
    updateZoomButton();
    stageControlsHidden = false;
    syncStageControls();
    greeterPanel.reset();
    waybarSource = structuredClone(defaultWaybar);
    appliedWaybar = undefined;
    waybarPreview = undefined;
    waybarFonts = appliedWaybarFonts = noWaybarFonts;
    waybarDirty = false;
    waybarStatus = '';
    element('waybar-notice-list').replaceChildren();
    element('waybar-notice-count').textContent = '';
    if (native && waybarPreferred) await chooseWaybar(false);
    waybarPreferred = false;
    const targetOutput = smallScreen.matches && touchPrimary.matches ? mobileNativeOutput : defaultOutput;
    if (native) {
      await enterScene('desktop');
      if (previewOutput.width !== targetOutput.width || previewOutput.height !== targetOutput.height || previewOutput.scale !== targetOutput.scale) {
        await native.resize(targetOutput);
      }
      previewOutput = targetOutput;
      showOutput(targetOutput);
      showPreviewReport(undefined);
      await native.applyWallpaper(undefined, undefined);
      await native.applySource(undefined, { ...sample }, {}, [], true);
      showHardware(initialHardware);
    } else {
      previewOutput = targetOutput;
      showOutput(targetOutput);
    }
    appearanceOverridden = false;
    showWorkspaceConfig([]);
    showSource(undefined, 'Built-in defaults');
    rememberSource('Built-in defaults');
    bindings = {};
    loadAppearance(sample, false);
    syncRemoteButton();
    say('Restored built-in defaults');
  } catch (error) {
    report(error);
  } finally {
    setStageBusy('');
    nativeActionPending = false;
    syncGreeterScene();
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
  const chosen = result.aliases.flatMap(({ name, selected }) => selected ? [[name, selected] as const] : []);
  if (chosen.length) source.aliases = { ...source.aliases, ...Object.fromEntries(chosen) };
  const sameHyprland = source.format === appliedSource.format && source.name === appliedSource.name && source.text === appliedSource.text
    && JSON.stringify(source.modules ?? []) === JSON.stringify(appliedSource.modules ?? [])
    && JSON.stringify(source.aliases ?? {}) === JSON.stringify(appliedSource.aliases ?? {});
  const preserveAppearance = sameHyprland && appearanceOverridden;
  const values = !preserveAppearance && result.found.length ? result.appearance : appearance;

  if (sameHyprland && rules === workspaceRules && native) {
    await runNativeAction(async () => {
      await native?.applyCompanions(source);
    });
  } else {
    await reloadNativeSource(source, values, result.hardware, rules, preserveAppearance);
  }
  appearanceOverridden = preserveAppearance;
  showWorkspaceConfig(rules);
  bindings = result.hardware;
  if (!preserveAppearance && result.found.length) loadAppearance(values, false);
  else update(false);
  if (!source.name && source.text.trim()) sourceName.textContent = 'Pasted config';
  rememberSource(sourceName.textContent);
  clearRemoteLink();
  say('Config applied');
}

function showSelectedSource() {
  const key = sourceFile.value;
  const waybar = waybarFilename();
  element('waybar-files').hidden = !waybar;
  const waybarKind = waybar && waybarFileKind(waybar);
  const isStylesheet = waybarKind === 'style';
  chooseWaybarEntry.textContent = isStylesheet ? 'Use as main stylesheet' : 'Use as main config';
  chooseWaybarEntry.hidden = !waybar || (isStylesheet ? waybar === waybarSource.style
    || (!waybarSource.style && waybar === 'style.css') : waybar === waybarSource.entry);
  element('source-format-bar').hidden = key !== '@main' || Boolean(draft.name);
  const formatName = waybar ? (waybarKind === 'style' ? 'CSS' : 'JSONC')
    : key === '@preview' ? 'Generated Lua'
    : (key === '@main' ? draft.format === 'lua' : key.toLowerCase().endsWith('.lua')) ? 'Lua' : 'Hyprlang';
  element('source-detected-format').textContent = `· ${formatName}`;
  const note = element('source-file-note');
  note.textContent = waybar ? (waybarFonts.size ? `${waybarFonts.size} local font files selected.` : 'Open a config with its CSS and any local font files.')
    : key === '@preview' ? 'Live appearance, display, workspace rules and active keybinds.'
    : /^(?:hyprlock)(?:[-.])/i.test(key) ? 'Applies background, labels, input field and shapes with the preview wallpaper and simulated auth.'
      : /^(?:hyprpaper)(?:[-.])/i.test(key) ? 'Fit mode and splash apply to the preview wallpaper (configure it in Settings).' : '';
  note.hidden = !note.textContent;
  syncSourceText(true);
  sourceText.scrollTop = sourceText.scrollLeft = 0;
  updateSourceStatus();
  updateNativeActions();
}

sourceFile.addEventListener('change', showSelectedSource);

function jumpToSource({ file, line }: PreviewLocation) {
  if (sourceTextDirty) syncSourceText();
  const selection = file === mainFilename() ? '@main' : file;
  if (sourceFile.value !== selection && Array.from(sourceFile.options).some(option => option.value === selection)) {
    sourceFile.value = selection;
    showSelectedSource();
  }
  const lines = sourceText.value.split('\n');
  const index = Math.min(line, lines.length) - 1;
  const start = lines.slice(0, index).reduce((offset, text) => offset + text.length + 1, 0);
  if (touchPrimary.matches) {
    (sourceDialog.open ? element('close-source') : sourceFile).focus({ preventScroll: true });
  } else {
    sourceText.focus({ preventScroll: true });
    sourceText.setSelectionRange(start, start + (lines[index]?.length ?? 0));
  }
  sourceText.scrollLeft = 0;
  const lineHeight = parseFloat(getComputedStyle(sourceText).lineHeight);
  sourceText.scrollTop = Math.max(0, index - 1) * lineHeight;
  jumpedScrollTop = sourceText.scrollTop;
  const editorCode = sourceText.parentElement;
  if (editorCode) {
    editorCode.style.setProperty('--jump-top', `${8 + index * lineHeight - sourceText.scrollTop}px`);
    editorCode.style.setProperty('--jump-h', `${lineHeight}px`);
    editorCode.dataset.jumped = 'true';
    clearTimeout(jumpHighlightTimer);
    jumpHighlightTimer = setTimeout(() => { delete editorCode.dataset.jumped; }, 2400);
  }
  sourceText.scrollIntoView({ block: 'nearest' });
  if (phone.matches && !sourceDialog.open) {
    const overlap = stageColumn.getBoundingClientRect().bottom - sourceText.getBoundingClientRect().top + 8;
    if (overlap > 0) window.scrollBy(0, -overlap);
  }
}

sourceText.addEventListener('scroll', () => {
  if (Math.abs(sourceText.scrollTop - jumpedScrollTop) > 2) delete sourceText.parentElement?.dataset.jumped;
}, { passive: true });
sourceText.addEventListener('input', () => {
  delete sourceText.parentElement?.dataset.jumped;
  const waybar = waybarFilename();
  if (waybar) {
    waybarSource.files[waybar] = sourceText.value;
    waybarDirty = true;
    waybarStatus = '';
    updateSourceStatus();
    updateDrafts();
    return;
  }
  const selected = selectedSourceFile();
  if (selected) selected.text = sourceText.value;
  else if (sourceFile.value === 'hyprlock.conf' || sourceFile.value === 'hyprpaper.conf') {
    (draft.companions ??= []).push({ name: sourceFile.value, text: sourceText.value });
  }
  sourceDirty = true;
  setHyprlandStatus('');
  updateDrafts();
  clearTimeout(aliasTimer);
  aliasTimer = setTimeout(() => renderAliases(), 180);
});

sourceFormat.addEventListener('change', () => {
  draft.format = sourceFormat.value === 'lua' ? 'lua' : 'conf';
  sourceDirty = true;
  setHyprlandStatus('');
  renderAliases();
  showSourceFiles();
});

applySourceButton.addEventListener('click', () => {
  if (waybarFilename()) {
    void runNativeAction(async () => {
      try {
        await applyWaybar(waybarSource, waybarFonts);
        clearRemoteLink();
        say('Waybar applied');
      } catch (error) {
        waybarStatus = messageOf(error);
        updateSourceStatus();
      }
    });
  } else {
    void applySource().catch(error => setHyprlandStatus(messageOf(error)));
  }
});

revertSourceButton.addEventListener('click', () => {
  const selectedWaybar = waybarFilename();
  if (selectedWaybar) {
    waybarSource = structuredClone(appliedWaybar ?? defaultWaybar);
    waybarFonts = appliedWaybarFonts;
    waybarDirty = false;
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
  if (sourceTextDirty) syncSourceText();
  const scroll = { top: sourceText.scrollTop, left: sourceText.scrollLeft };
  sourceDialog.append(sourcePanel);
  sourceDialog.showModal();
  (touchPrimary.matches ? element('close-source') : sourceText).focus({ preventScroll: true });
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
  clearRemoteLink();
  appearance = { ...baseline };
  update();
  say('Settings reverted');
});

async function loadRemote(ref: RemoteRef, updateUrl: boolean) {
  remoteLoading = true;
  syncRemoteButton();
  updateNativeActions();
  if (native) setStageBusy('Fetching remote config…');
  try {
    const result = await importRemote(ref);
    setStageBusy('');
    const hasSessionOverride = Boolean(
      result.isSnapshot || result.output || result.greeterAtBoot !== undefined || result.statusBar !== undefined,
    );
    await load(result.appearance, result.name, result.source, result.workspaceRules ?? [], result.greeter, result.waybar, Boolean(result.isSnapshot), result.wallpaper,
      hasSessionOverride ? { output: result.output, statusBar: result.statusBar, greeterAtBoot: result.greeterAtBoot } : undefined);
    if (!result.source && result.waybar) showSourceFiles('@waybar:' + result.waybar.entry);
    remoteShareHash = result.shareHash;
    if (updateUrl) history.replaceState(null, '', result.shareHash);
    appliedHash = location.hash;
    const baseHash = stripRemoteHashParams(result.shareHash);
    remoteUrl.value = baseHash.startsWith('#gh=') ? baseHash.slice(4)
      : baseHash.startsWith('#gist=') ? baseHash.slice(6)
      : baseHash.startsWith('#url=') ? decodeURIComponent(baseHash.slice(5)) : '';
    if (result.warnings.length) {
      const merged = [hyprlandStatus, ...result.warnings].filter(Boolean).join('\n');
      setHyprlandStatus(merged);
    }
    say(result.warnings.length ? `Loaded ${result.name} with warnings.` : `Loaded ${result.name}`);
  } finally {
    setStageBusy('');
    remoteLoading = false;
    syncRemoteButton();
    updateNativeActions();
  }
}

remoteUrl.addEventListener('input', syncRemoteButton);

remoteImportForm.addEventListener('submit', event => {
  event.preventDefault();
  if (hasUnappliedEdits() && !window.confirm('Replace your unapplied config edits?')) return;
  const ref = parseRemoteInput(remoteUrl.value);
  if (!ref) {
    say('Enter a GitHub owner/repo, GitHub URL, Gist ID or URL, or HTTPS config URL.', true);
    return;
  }
  void loadRemote(ref, true).catch(report);
});

for (const example of examples) sourceExample.add(new Option(example.name));
loadExample.addEventListener('click', () => {
  const example = examples[sourceExample.selectedIndex];
  if (!example || (hasUnappliedEdits(Boolean(example.greeter)) && !window.confirm('Replace your unapplied config edits?'))) return;
  clearRemoteLink();
  void load(example.appearance, example.name, example.source, example.workspaceRules, example.greeter, example.waybar, false)
    .then(() => say('Example loaded')).catch(report);
});

importButton.addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  void (async () => {
    const selected = Array.from(file.files ?? []);
    file.value = '';
    if (!selected.length) return;
    if (hasUnappliedEdits() && !window.confirm('Replace your unapplied config edits?')) return;
    const toml = selected.filter(upload => /\.toml$/i.test(upload.name));
    if (toml.length > 1) throw new Error('Select one Tuigreet TOML file.');
    const greeter = toml[0];
    if (greeter && greeter.size > 32 * 1024) throw new Error('The greeter TOML file is larger than 32 KiB.');
    if (greeter) selected.splice(selected.indexOf(greeter), 1);
    const first = selected[0];
    async function showUploadedGreeter() {
      if (!greeter) return;
      await greeterPanel.loadUploadedToml(await greeter.text());
      setView('greeter');
    }
    if (!first) { await showUploadedGreeter(); return; }
    const isLua = (upload: File) => upload.name.toLowerCase().endsWith('.lua');
    const isConf = (upload: File) => upload.name.toLowerCase().endsWith('.conf');
    if (selected.length > 1 && !selected.every(upload => isLua(upload) || isConf(upload))) {
      throw new Error('Select a Hyprland config and its companion files.');
    }
    if (first.name.toLowerCase().endsWith('.json')) {
      if (first.size > maxPreviewBytes) throw new Error('That file exceeds the preview size limit.');
      const snapshot = readSnapshot(await first.text());
      clearRemoteLink();
      await load(snapshot.appearance, first.name, snapshot.source, snapshot.workspaceRules, snapshot.greeter, snapshot.waybar, true, snapshot.wallpaper,
        { output: snapshot.output, statusBar: snapshot.statusBar, greeterAtBoot: snapshot.greeterAtBoot });
      setView('appearance');
      await showUploadedGreeter();
      say('Preview opened');
      return;
    }
    if (selected.reduce((total, upload) => total + upload.size, 0) > maxConfigBytes) {
      throw new Error('The config source is larger than 192 KiB.');
    }
    const entry = selected.find(({ name }) => name.toLowerCase() === 'hyprland.lua') ?? selected.find(isLua)
      ?? selected.find(({ name }) => /^hyprland.*\.conf$/i.test(name))
      ?? selected.find(({ name }) => !/^hypr(?:lock|paper)(?:[-.])/i.test(name));
    const rest = await Promise.all(selected.filter(upload => upload !== entry)
      .map(async upload => ({ name: upload.name, text: await upload.text() })));
    const source: ConfigSource = entry
      ? { format: isLua(entry) ? 'lua' : 'conf', name: entry.name, text: await entry.text() }
      : { ...emptySource, ...appliedSource };
    const modules = rest.filter(item => item.name.toLowerCase().endsWith('.lua'));
    const companions = rest.filter(item => item.name.toLowerCase().endsWith('.conf'));
    if (modules.length) source.modules = modules;
    if (companions.length) source.companions = entry ? companions
      : [...(source.companions ?? []).filter(item => !companions.some(uploaded => uploaded.name === item.name)), ...companions];
    checkConfigSize(source);
    showSource(source, entry?.name ?? appliedName, true);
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
  bindsPanel.setFullscreen(fullscreen);
  const paletteHost = compact && !fullscreen ? phonePalette : stagePanels;
  if (keyPalette.parentElement !== paletteHost) paletteHost.append(keyPalette);
  const tabHost = compact ? stageColumn : inspector;
  if (tabList.parentElement !== tabHost) {
    if (compact) tabHost.append(tabList);
    else tabHost.prepend(tabList);
  }
  if (fullscreen && dock.parentElement !== stage) stage.append(dock);
  if (!fullscreen && dock.parentElement !== stageColumn) stage.after(dock);

  const zoomHost = fullscreen ? stageActions : stageZoomSlot;
  if (zoomControl.parentElement !== zoomHost) zoomHost.append(zoomControl);
  const fullscreenHost = fullscreen ? stageActions : stageFullscreenSlot;
  if (fullscreenButton.parentElement !== fullscreenHost) fullscreenHost.append(fullscreenButton);

  const keysHost = fullscreen ? fullscreenKeysSlot : compact ? stageKeysSlot : dockKeysSlot;
  if (keyPaletteToggle.parentElement !== keysHost) keysHost.append(keyPaletteToggle);
  const terminalHost = compact && !fullscreen ? stageTerminalSlot : dockTerminalSlot;
  if (newWindow.parentElement !== terminalHost) terminalHost.append(newWindow);

  const hardwareHost = compact && !fullscreen ? phoneHardwareSlot : dockHardwareSlot;
  const hardware = element('hardware');
  if (hardware.parentElement !== hardwareHost) hardwareHost.append(hardware);
  phoneHardwareGroup.hidden = !native || !compact || fullscreen;

  if (narrowStacked.matches) displayPopover.hidePopover();
  syncStickyHeight();
}

function syncStickyHeight() {
  if (phone.matches && !fullscreen) {
    document.documentElement.style.setProperty('--stage-sticky-h', Math.round(stageColumn.getBoundingClientRect().height) + 'px');
  } else {
    document.documentElement.style.removeProperty('--stage-sticky-h');
  }
}

function paintSlider(input: HTMLInputElement) {
  const min = Number(input.min);
  const progress = (input.valueAsNumber - min) / (Number(input.max) - min) * 100;
  input.style.setProperty('--range-progress', String(progress) + '%');
}

function updateNativeActions() {
  const busy = isBusy();
  controls.inert = sessionStarting || remoteLoading;
  disableWithFocus(reset, sessionStarting || remoteLoading || isAppearanceBaseline(), element('appearance-tab'));
  importButton.disabled = busy;
  const generated = sourceFile.value === '@preview';
  sourceText.readOnly = busy || generated;
  applySourceButton.hidden = revertSourceButton.hidden = generated;
  applySourceButton.textContent = waybarFilename() ? 'Apply to Waybar' : 'Apply to preview';
  openWaybar.disabled = chooseWaybarEntry.disabled = busy;
  loadExample.disabled = busy;
  remoteUrl.disabled = loadRemoteButton.disabled = busy;
  resizePreview.disabled = phoneResolution.disabled = phoneScale.disabled = busy;
  displayButton.disabled = busy && !displayPopover.matches(':popover-open');
  barSelect.value = waybarPreferred ? 'waybar' : '';
  barSelect.disabled = busy || !native;
  greeterPanel.syncUi();
  startSession.disabled = sessionStartButton.disabled = busy;
  stopButton.disabled = busy;
  restartButtons.forEach(button => { button.disabled = busy || !native; });
  resetDefaultsButton.disabled = busy;
  renderSegments(busy);
  const desktopReady = Boolean(native) && !sessionStarting && !locked && scene === 'desktop';
  newWindow.disabled = busy || !desktopReady;
  workspaceButton.hidden = !native || sessionStarting;
  if (!desktopReady) workspacePopover.hidePopover();
  workspaceButton.disabled = busy || !desktopReady;
  newWorkspace.disabled = busy || !desktopReady;
  workspaceList.setAttribute('aria-disabled', String(busy));
  syncTilingStrategy();
  updateDrafts();
}

function renderSegments(busy: boolean) {
  for (const button of sceneButtons) {
    const active = button.dataset.scene === scene;
    button.hidden = button.dataset.scene === 'greeter' && greeterPanel.tabDisabled;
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
  bindsPanel.setActiveSubmap('');
  syncStageSubmap();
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
  const summaryParts: string[] = [];
  if (report.loaded > 0) summaryParts.push(`${report.loaded} loaded`);
  else summaryParts.push(`Applied ${mainFilename()}`);
  if (report.skipped > 0) summaryParts.push(`${report.skipped} skipped`);
  if (report.unsupported > 0) summaryParts.push(`${report.unsupported} unsupported`);
  counts.textContent = summaryParts.join(' · ');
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
      void runNativeAction(() => applyDisplay(output));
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
  sourceStatus.textContent = waybar ? waybarStatus : sourceFile.value === '@preview' ? '' : hyprlandStatus;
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
}

function observeBindInput(keys: string, phase: 'press' | 'release') {
  if (!bindsPanel.recordingEvents || !activeBinds.length) return;
  const combo = bindKey(keys);
  const suffix = combo.split(' + ').at(-1);
  const active = bindsPanel.activeSubmap;
  const candidates = activeBinds.filter(bind => {
    if (!bind.flags.includes('submap_universal') && (bind.submap ?? '') !== active) return false;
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
  else if (message.type === 'submap') { bindsPanel.setActiveSubmap(message.name); syncStageSubmap(); }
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

const sessionGuestStats = element('session-guest-stats');
const clearBootSnapshotButton = element<HTMLButtonElement>('clear-boot-snapshot');
let statsTimer: number | undefined;

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function formatDurationMs(ms: number) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return hours > 0
    ? `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function renderGuestStats() {
  if (!native) {
    sessionGuestStats.hidden = true;
    clearBootSnapshotButton.hidden = true;
    return;
  }
  sessionGuestStats.hidden = false;
  const diag = native.stats();
  const { boot, memoryMiB, stats } = diag;
  const bootSec = (boot.bootMs / 1000).toFixed(2);
  element('stat-boot').textContent = `${boot.mode === 'snapshot' ? 'Snapshot' : 'Cold'} (${bootSec} s)`;
  element('stat-snapshot').textContent = boot.snapshotState === 'cached'
    ? (boot.snapshotBytes ? `Cached (${formatBytes(boot.snapshotBytes)})` : 'Cached')
    : boot.snapshotState === 'saving' ? 'Saving…'
      : boot.snapshotState === 'unsupported' ? 'Unavailable' : 'Not cached';
  clearBootSnapshotButton.hidden = boot.snapshotState !== 'cached';
  element('stat-compute').textContent = `${stats.cpus} ${stats.cpus === 1 ? 'CPU' : 'CPUs'} · ${memoryMiB} MiB`;
  element('stat-uptime').textContent = formatDurationMs(stats.uptimeMs);
  element('stat-block').textContent = `${formatBytes(stats.block.bytesRead)} (${stats.block.reads})`;
  element('stat-jit').textContent = stats.jit.enabled
    ? `${stats.jit.compiled} blocks (${stats.jit.live} live)`
    : 'Interpreter';
  element('stat-vsock').textContent = stats.vsock
    ? `${formatBytes(stats.vsock.bytesIn)} in · ${formatBytes(stats.vsock.bytesOut)} out`
    : 'Off';
}

function syncStatsTimer() {
  const active = tab === 'session' && Boolean(native);
  if (active && statsTimer === undefined) {
    statsTimer = window.setInterval(renderGuestStats, 1000);
  } else if (!active && statsTimer !== undefined) {
    clearInterval(statsTimer);
    statsTimer = undefined;
  }
}

clearBootSnapshotButton.addEventListener('click', () => {
  void clearBootCache().then(() => {
    renderGuestStats();
    say('Boot snapshot cleared.');
  }, report);
});

function renderSession() {
  const running = Boolean(native);
  bootConsole.hidden = !sessionStarting;
  element('boot-greeter').hidden = !greeterPanel.enabled;
  sessionState.hidden = running || sessionStarting;
  sessionTitle.textContent = !previewAvailable ? 'Hyprland is unavailable'
    : sessionError ? 'Hyprland couldn’t run' : 'Session stopped';
  sessionDetail.textContent = !previewAvailable ? 'This browser needs WebAssembly JSPI and WebGL 2 to run Hyprland.'
    : sessionError;
  startSession.hidden = !previewAvailable || sessionStarting;
  startSession.textContent = sessionError ? 'Try again' : 'Start session';
  sessionStartButton.hidden = running || sessionStarting || !previewAvailable;
  sessionStartButton.textContent = sessionError ? 'Try again' : 'Start';
  element('hardware').hidden = element('phone-display').hidden = displayButton.hidden = zoomControl.hidden = toggleStageControls.hidden = !running;
  phoneHardwareGroup.hidden = !running || !phone.matches || fullscreen;
  sessionResolution.hidden = !running;
  stopButton.hidden = !running;
  restartButtons.forEach(button => { button.hidden = !running; });
  const statusEl = element('session-status');
  statusEl.textContent = running ? 'Hyprland running'
    : sessionStarting ? 'Booting Linux…' : previewAvailable ? 'Session stopped' : 'Hyprland is unavailable';
  statusEl.dataset.state = running ? 'running' : sessionStarting ? 'starting' : 'stopped';
  if (!running) {
    nativeDim.hidden = nativeOsd.hidden = true;
    clearTimeout(osdTimer);
    displayPopover.hidePopover();
  }
  renderGuestStats();
  syncStatsTimer();
  bindsPanel.setAvailable(running);
  syncStageSubmap();
  syncKeyboardCapture();
  updateNativeActions();
}

function syncGreeterScene() {
  if (native && scene === 'greeter' && !greeterRunning && !nativeActionPending && !greeterPanel.pending) {
    scene = 'desktop';
    say('Greeter closed');
  }
}

async function enterScene(next: Scene, announceLock = true) {
  if (next === 'greeter' && greeterPanel.tabDisabled) return;
  const desktop = native;
  if (desktop) {
    if (locked && next !== 'lock') {
      await desktop.unlock();
      locked = false;
      scene = 'desktop';
      say('');
    }
    if (greeterRunning && next !== 'greeter') {
      await desktop.closeGreeter();
      greeterRunning = false;
      scene = 'desktop';
    }
    if (next === 'lock' && !locked) {
      setStageBusy('Opening lock screen…');
      try { await desktop.lock(); }
      finally { setStageBusy(''); }
      locked = true;
      if (announceLock) say('Lock screen open. Choose Desktop to unlock.');
    }
    if (next === 'greeter' && !greeterRunning) {
      await desktop.greeter(greeterPanel.applied);
      greeterRunning = true;
    }
  }
  scene = next;
}

async function runNativeAction(action: () => Promise<void>) {
  if (nativeActionPending || greeterPanel.pending) return;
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
  nativeViewport.hidden = true;
  locked = greeterRunning = false;
  showPreviewReport(undefined);
  cancelPendingApply();
  renderSession();
  say('');
}

function rememberWaybar(enabled: boolean) {
  waybarPreferred = enabled;
  if (enabled) writeStorage(barStorageKey, 'waybar');
  else removeStorage(barStorageKey);
}

function statusBarFailed(error: unknown) {
  rememberWaybar(false);
  updateNativeActions();
  report(error);
}

async function applyWaybar(source: WaybarSource, fonts: typeof noWaybarFonts) {
  const compiled = compileWaybar(source, waybarDefaults.files['style.css']);
  const next = { files: compiled.files, fonts };
  if (hasWaybar) {
    if (native) await chooseWaybar(true, next);
    else {
      waybarPreferred = true;
      prewarmWaybar();
    }
  }
  appliedWaybar = structuredClone(source);
  waybarSource = structuredClone(source);
  appliedWaybarFonts = waybarFonts = fonts;
  waybarPreview = next;
  waybarDirty = false;
  const count = compiled.notices.length;
  element('waybar-notice-count').textContent = count + (count === 1 ? ' preview adjustment' : ' preview adjustments');
  element('waybar-notice-list').replaceChildren(...compiled.notices.map(text => {
    const row = document.createElement('li');
    row.textContent = text;
    return row;
  }));
  waybarStatus = '';
  updateSourceStatus();
  updateDrafts();
}

openWaybar.addEventListener('click', () => waybarUpload.click());
chooseWaybarEntry.addEventListener('click', () => {
  const name = waybarFilename();
  if (!name) return;
  if (waybarFileKind(name) === 'style') waybarSource.style = name;
  else waybarSource.entry = name;
  waybarDirty = true;
  waybarStatus = '';
  showSourceFiles('@waybar:' + name);
});
waybarUpload.addEventListener('change', () => {
  const uploads = [...(waybarUpload.files ?? [])];
  waybarUpload.value = '';
  if (!uploads.length) return;
  void (async () => {
    if (uploads.length > maxWaybarFiles || new Set(uploads.map(upload => upload.name)).size !== uploads.length
      || uploads.some(upload => !waybarFileKind(upload.name))) {
      throw new Error('Choose distinct Waybar config, CSS, or TTF and OTF font files.');
    }
    const configs = uploads.filter(upload => waybarFileKind(upload.name) === 'config');
    const fonts = uploads.filter(upload => waybarFileKind(upload.name) === 'font');
    const text = uploads.filter(upload => waybarFileKind(upload.name) !== 'font');
    if (text.reduce((total, upload) => total + upload.size, 0) > maxWaybarBytes) throw new Error('Waybar config and CSS files can total up to 192 KiB.');
    const nextFonts = fonts.length ? new Map(waybarFonts) : waybarFonts;
    const fontBytes = [...nextFonts].reduce((total, [name, bytes]) => total + (fonts.some(upload => upload.name === name) ? 0 : bytes.byteLength), 0);
    if (fontBytes + fonts.reduce((total, upload) => total + upload.size, 0) > maxWaybarFontBytes) {
      throw new Error('Waybar fonts can total up to 12 MiB.');
    }
    for (const upload of fonts) nextFonts.set(upload.name, new Uint8Array(await upload.arrayBuffer()));
    const files = Object.fromEntries(await Promise.all(text.map(async upload => [upload.name, await upload.text()] as const)));
    const entry = configs.find(upload => upload.name === 'config.jsonc')?.name ?? configs.find(upload => upload.name === 'config')?.name
      ?? configs[0]?.name ?? waybarSource.entry;
    const next = readWaybarSource(configs.length ? { entry, files } : { ...waybarSource, files: { ...waybarSource.files, ...files } });
    if (!next) throw new Error(`Waybar config and CSS files can total up to 192 KiB across ${maxWaybarFiles} files.`);
    waybarSource = next;
    waybarFonts = nextFonts;
    waybarDirty = true;
    waybarStatus = '';
    showSourceFiles('@waybar:' + (configs.length ? entry : text[0]?.name ?? entry));
  })().catch(error => {
    waybarStatus = messageOf(error);
    updateSourceStatus();
  });
});

async function chooseWaybar(enabled: boolean, preview = waybarPreview) {
  if (!native) return;
  barLoading.textContent = enabled ? 'Opening ' + waybarDefaults.label + '…' : 'Hiding status bar…';
  barLoading.hidden = false;
  try {
    await native.setWaybar(enabled, preview);
    rememberWaybar(enabled);
  } finally {
    barLoading.hidden = true;
  }
}

barSelect.addEventListener('change', () => {
  const enabled = barSelect.value === 'waybar';
  void runNativeAction(async () => {
    await chooseWaybar(enabled);
    syncRemoteSessionHash();
  });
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
    native = await openNative(nativeDesktop, { ...appearance }, bindings, output, ({ state, control }) => {
      showHardware(state, control);
    }, running => {
      greeterRunning = running;
      syncGreeterScene();
      renderSession();
    }, message => stopSession(message), observeBindInput, statusBarFailed, {
      source: appliedSource.text.trim() || appliedSource.modules?.length || appliedSource.companions?.length ? appliedSource : undefined,
      workspaceRules, overrideAppearance: appearanceOverridden,
      wallpaper: {
        bytes: wallpaperBytes,
        fitMode: wallpaperConfig.kind === 'default' && wallpaperConfig.fitMode === 'cover' ? undefined : effectiveFitMode(wallpaperConfig),
      },
      notify: receivePreviewMessage,
    }, {
      stage: showBootStep,
      output: lines => { bootLog.textContent = lines.join('\n'); },
    });
    native.setActualSize(actualSize);
    showOutput(output);
    showHardware(initialHardware);
    scene = 'desktop';
    if (greeterPanel.enabled) {
      await native.greeter(greeterPanel.applied, detail => showBootStep('greeter', detail));
      greeterRunning = true;
      scene = 'greeter';
    }
    update(false);
    sessionStarting = false;
    renderSession();
    if (waybarPreferred) await chooseWaybar(true).catch(statusBarFailed);
  } catch (error) {
    stopSession(messageOf(error));
  } finally {
    sessionStarting = false;
  }
}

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
sessionStartButton.addEventListener('click', () => { void runNativeAction(startNative); });
stopButton.addEventListener('click', () => {
  if (!window.confirm('Stop the Hyprland session? Starting again will reboot the browser VM.')) return;
  stopSession();
  (tab === 'session' && !sessionStartButton.hidden ? sessionStartButton : startSession).focus();
});
restartButtons.forEach(button => button.addEventListener('click', () => {
  void restartHyprland().catch(report);
}));
resetDefaultsButton.addEventListener('click', () => {
  void resetToDefaults();
});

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
  workspace.style.setProperty('--stage-aspect', `${output.width} / ${output.height}`);
  workspace.style.setProperty('--stage-ratio', String(output.width / output.height));
  const displayText = dimensions(output) + ' at ' + output.scale + '×';
  element('display-label').textContent = displayText;
  displayButton.title = 'Display: ' + displayText;
  displayButton.setAttribute('aria-label', 'Display: ' + displayText);
  sessionResolution.textContent = displayText;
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
  const availHeight = fullscreen || phone.matches
    ? nativeViewport.clientHeight
    : Math.max(nativeViewport.clientHeight, stageColumn.clientHeight - stageBar.offsetHeight - dock.offsetHeight - 48);
  return {
    width: Math.min(outputBounds.maxWidth, Math.max(outputBounds.minWidth, nativeViewport.clientWidth)),
    height: Math.min(outputBounds.maxHeight, Math.max(outputBounds.minHeight, availHeight)),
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
  workspaceButton.setAttribute('aria-label', activeWorkspace ? label(activeWorkspace) : 'Workspaces');
  const currentWs = element('workspace-current');
  if (!activeWorkspace) {
    currentWs.textContent = 'Workspaces';
  } else if (activeWorkspace.name === activeWorkspace.selector) {
    const prefix = document.createElement('span');
    prefix.className = 'desktop-label';
    prefix.textContent = 'Workspace ';
    currentWs.replaceChildren(prefix, document.createTextNode(activeWorkspace.selector));
  } else {
    currentWs.textContent = activeWorkspace.name;
  }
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
    button.addEventListener('click', () => {
      void runNativeAction(async () => { await native?.focusWorkspace(item.selector); });
    });
    return button;
  }));
  workspaceLayout.value = activeWorkspace?.layout && isWorkspaceLayout(activeWorkspace.layout) ? activeWorkspace.layout : '';
  workspaceLayout.disabled = !activeWorkspace || nativeActionPending || sessionStarting || greeterPanel.pending;
  syncTilingStrategy();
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
  if (isWorkspaceLayout(workspaceLayout.value)) changeActiveWorkspaceLayout(workspaceLayout.value);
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
  placePopover(displayPopover, displayButton, 300);
});
displayPopover.addEventListener('toggle', event => {
  const open = event.newState === 'open';
  displayButton.setAttribute('aria-expanded', String(open));
  if (open) (displayPopover.querySelector<HTMLElement>('.preset[aria-pressed="true"]') ?? outputWidth).focus();
  else if (!displayButton.hidden && !narrowStacked.matches) displayButton.focus();
});
element('cancel-display').addEventListener('click', () => displayPopover.hidePopover());

async function applyDisplay(output: NativeOutput | undefined) {
  const desktop = native;
  if (!desktop) return;
  if (!output) throw new Error('Use up to 9.2 megapixels and dimensions that divide evenly by the selected scale.');
  const next = scene;
  const previous = previewOutput;
  if (previous.width === output.width && previous.height === output.height && previous.scale === output.scale) {
    displayPopover.hidePopover();
    return;
  }
  await enterScene('desktop');
  try {
    await desktop.resize(output);
    previewOutput = output;
    writeStorage(outputStorageKey, JSON.stringify(output));
    syncRemoteSessionHash();
    showOutput(output);
    syncSourceText();
    displayPopover.hidePopover();
    say('Display applied');
  } finally {
    if (native === desktop) await enterScene(next, false);
  }
}

outputForm.addEventListener('submit', event => {
  event.preventDefault();
  const output = readNativeOutput({ width: outputWidth.valueAsNumber, height: outputHeight.valueAsNumber, scale: Number(outputScale.value) });
  void runNativeAction(() => applyDisplay(output));
});

function applyPhoneDisplay(event: Event) {
  const [width, height] = phoneResolution.value.split('x').map(Number);
  const mobilePreset = event.currentTarget === phoneResolution && width === mobileNativeOutput.width && height === mobileNativeOutput.height;
  const output = readNativeOutput({ width, height, scale: Number(phoneScale.value) })
    ?? (mobilePreset ? mobileNativeOutput : undefined);
  void runNativeAction(async () => {
    try {
      await applyDisplay(output);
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
  speakerMute.querySelector('use')?.setAttribute('href', state.muted ? '#icon-volx' : '#icon-vol');
  const speakerLabel = state.muted ? 'Unmute speaker' : 'Mute speaker';
  speakerMute.setAttribute('aria-label', speakerLabel);
  speakerMute.title = speakerLabel;
  micMute.setAttribute('aria-pressed', String(state.micMuted));
  micMute.querySelector('use')?.setAttribute('href', state.micMuted ? '#icon-micx' : '#icon-mic');
  const micLabel = state.micMuted ? 'Unmute microphone' : 'Mute microphone';
  micMute.setAttribute('aria-label', micLabel);
  micMute.title = micLabel;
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

function remoteSessionParams() {
  return {
    output: previewOutput,
    greeterAtBoot: greeterPanel.enabled,
    ...(hasWaybar ? { statusBar: (waybarPreferred ? 'waybar' : 'off') as StatusBarChoice } : {}),
  };
}

function syncRemoteSessionHash() {
  if (!remoteShareHash) return;
  remoteShareHash = withRemoteHashSession(remoteShareHash, remoteSessionParams());
  history.replaceState(null, '', remoteShareHash);
  appliedHash = location.hash;
}

function snapshot(): Snapshot {
  const includeAll = includeSource.checked || Boolean(remoteShareHash);
  let source: ConfigSource | undefined;
  if (includeAll) {
    source = appliedSource.text.trim() || appliedSource.modules?.length || appliedSource.companions?.length
      ? appliedSource : { format: 'lua', text: appearanceLua(appearance) };
  }
  const greeter = includeAll && (greeterPanel.applied.toml || greeterPanel.applied.command) ? greeterPanel.applied : undefined;
  const greeterAtBoot = greeterPanel.enabled;
  const waybar = includeAll && waybarPreferred ? appliedWaybar : undefined;
  const statusBar: StatusBarChoice = waybarPreferred ? 'waybar' : 'off';
  const wallpaper = toSavedWallpaper(wallpaperConfig);
  const output: NativeOutput = { ...previewOutput };
  return {
    version: 1,
    appearance: { ...appearance },
    source,
    workspaceRules: workspaceRules.length ? workspaceRules : undefined,
    greeter,
    greeterAtBoot,
    waybar,
    statusBar,
    wallpaper,
    output,
  };
}

function hasCustomConfig() {
  return Boolean(appliedSource.text.trim() || appliedSource.modules?.length || appliedSource.companions?.length
    || (waybarPreferred && appliedWaybar) || greeterPanel.applied.toml || greeterPanel.applied.command);
}

async function updateShare() {
  const revision = ++shareRevision;
  shareLink.value = '';
  copy.disabled = true;
  try {
    if (remoteShareHash) {
      const url = makeRemoteLink(location.href, withRemoteHashSession(remoteShareHash, remoteSessionParams()));
      if (revision !== shareRevision) return;
      shareLink.value = url;
      copy.disabled = !url;
      shareNote.textContent = privateLink
        ? 'This link uses your private inspector address. Download the preview to share it with someone else.'
        : '';
      return;
    }
    const url = await makeLink(location.href, snapshot());
    if (revision !== shareRevision) return;
    shareLink.value = url;
    copy.disabled = !url;
    shareNote.textContent = !url
      ? 'This config is too large for a self-contained link. Download the preview, host it in a public GitHub repo or Gist, and share its link.'
      : privateLink ? 'This link uses your private inspector address. Download the preview to share it with someone else.'
      : includeSource.checked ? 'The link includes your config text. Review the source before sharing.'
      : '';
    if (includeSource.checked && waybarPreferred && appliedWaybarFonts.size) {
      shareNote.textContent += ' Waybar fonts stay in this session.';
    }
    if (wallpaperConfig.kind === 'upload') {
      shareNote.textContent += ' Uploaded wallpaper stays in this session.';
    }
  } catch (error) {
    if (revision === shareRevision) shareNote.textContent = error instanceof Error ? error.message : 'Could not create a preview link.';
  }
}

element('share').addEventListener('click', () => {
  const remote = Boolean(remoteShareHash);
  includeLabel.hidden = remote;
  includeSource.checked = !remote && hasCustomConfig();
  shareSummary.textContent = remote
    ? 'Links directly to the remote config. Anyone opening it fetches the current files.'
    : 'The link opens this preview in hyprland-inspector.';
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
showOutput(previewOutput);
arrangeLayout();
updateZoomButton();
syncStageControls();
renderSession();
phone.addEventListener('change', arrangeLayout);
new ResizeObserver(syncStickyHeight).observe(stageColumn);
window.addEventListener('resize', () => {
  if (workspacePopover.matches(':popover-open')) placePopover(workspacePopover, workspaceButton, Math.min(300, innerWidth - 24));
  if (displayPopover.matches(':popover-open')) placePopover(displayPopover, displayButton, 300);
});
wireFullscreen(stage, element<HTMLDialogElement>('stage-overlay'), fullscreenButton,
  () => smallScreen.matches || touchPrimary.matches, expanded => {
    fullscreen = expanded;
    arrangeLayout();
    syncStageSubmap();
    syncKeyboardCapture();
    wakeFullscreenControls();
    if (!expanded && focusBindsOnExit) {
      focusBindsOnExit = false;
      queueMicrotask(focusBindsTab);
    }
  }, report);

async function loadHash() {
  try {
    const remote = parseRemoteHash(location.hash);
    if (remote) {
      if (!native) bootDetail.textContent = 'Fetching remote config…';
      await loadRemote(remote, false);
      return;
    }
    const shared = await fromHash(location.hash);
    if (shared) {
      remoteShareHash = undefined;
      await load(shared.appearance, 'Shared preview', shared.source, shared.workspaceRules, shared.greeter, shared.waybar, true, shared.wallpaper,
        { output: shared.output, statusBar: shared.statusBar, greeterAtBoot: shared.greeterAtBoot });
      appliedHash = location.hash;
      setView('appearance');
      say('Shared preview loaded.');
    }
  } catch (error) {
    say(parseRemoteHash(location.hash) ? messageOf(error) : 'Could not open this preview link. Ask for a new link or a preview file.', true);
  }
}

const initialSession = coiReloading.then(async reloading => {
  if (reloading) return;
  prewarmRuntime();
  if (previewAvailable) {
    prewarmGuest(previewOutput);
    if (waybarPreferred) prewarmWaybar();
  }
  await Promise.all([loadHash(), prepareInitialWallpaper()]);
  if (previewAvailable) return runNativeAction(startNative);
});
window.addEventListener('hashchange', () => {
  if (hasUnappliedEdits() && !window.confirm('Replace your unapplied config edits?')) {
    history.replaceState(null, '', location.pathname + location.search + appliedHash);
    return;
  }
  appliedHash = location.hash;
  void initialSession.then(loadHash);
});
