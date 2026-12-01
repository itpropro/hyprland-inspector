import { record, utf8Length } from './appearance';
import { compileGreeterSettings } from './browser-greeter';
import { readGreeterSource, type GreeterSource } from './greeter-config';
import { wireEditor } from './editor';
import { readStorageJson, writeStorage } from './storage';

const storageKey = 'hyprland-inspector.greeter';

function loadSaved(): { enabled: boolean; source: GreeterSource } {
  const saved = record(readStorageJson(storageKey));
  return {
    enabled: saved?.enabled === true,
    source: readGreeterSource(saved?.source) ?? { toml: '', command: '' },
  };
}

function need<T extends HTMLElement>(id: string): T {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing element #${id}`);
  return item as T;
}

export interface GreeterPanelCallbacks {
  previewAvailable: boolean;
  isBusy(): boolean;
  onDraftChange(): void;
  onToggleEnabled(enabled: boolean): Promise<void>;
  onApply(source: GreeterSource): Promise<void>;
  say(message: string, error?: boolean): void;
  messageOf(error: unknown): string;
}

export function wireGreeterPanel(callbacks: GreeterPanelCallbacks) {
  const atBoot = need<HTMLInputElement>('greeter-at-boot');
  const fields = need<HTMLFieldSetElement>('greeter-fields');
  const dot = need('greeter-dot');
  const text = need<HTMLTextAreaElement>('greeter-source');
  const command = need<HTMLInputElement>('greeter-command');
  const fileInput = need<HTMLInputElement>('greeter-toml-file');
  const openButton = need<HTMLButtonElement>('open-greeter-toml');
  const status = need('greeter-status');
  const applyButton = need<HTMLButtonElement>('apply-greeter');
  const revertButton = need<HTMLButtonElement>('revert-greeter');
  const hint = need('greeter-dirty');
  const refreshEditor = wireEditor(need('greeter-editor'), text, true);

  const saved = loadSaved();
  let enabled = saved.enabled;
  let applied: GreeterSource = saved.source;
  let draft: GreeterSource = { ...applied };
  let pending = false;
  let invalid = false;
  let errorLine: string | undefined;

  function persist() {
    if (!writeStorage(storageKey, JSON.stringify({ enabled, source: applied }))) {
      callbacks.say('Browser storage is unavailable. Greeter settings will reset when you reload.', true);
    }
  }

  function isDirty() {
    return draft.toml !== applied.toml || draft.command !== applied.command;
  }

  function clearError() {
    invalid = false;
    errorLine = undefined;
    status.textContent = '';
  }

  function showError(error: unknown) {
    const message = callbacks.messageOf(error);
    status.textContent = message;
    errorLine = /^Line (\d+):/.exec(message)?.[1];
    invalid = true;
  }

  function validateLocally() {
    try {
      compileGreeterSettings(draft);
      clearError();
      return true;
    } catch (error) {
      showError(error);
      return false;
    }
  }

  function hasConfig() {
    return Boolean(applied.toml.trim() || applied.command.trim());
  }

  function syncUi() {
    const busy = callbacks.isBusy() || pending;
    const dirty = isDirty();
    const active = (enabled || hasConfig()) && callbacks.previewAvailable;
    atBoot.checked = enabled;
    atBoot.disabled = busy || !callbacks.previewAvailable;
    fields.disabled = !active;
    dot.hidden = !dirty;
    hint.hidden = !dirty && !invalid;
    const lineHint = invalid && errorLine ? 'Fix line ' + errorLine : '';
    hint.textContent = lineHint || (invalid ? 'Fix the greeter configuration to apply' : 'Unapplied edits');
    hint.title = lineHint ? lineHint + ' to apply' : hint.textContent;
    const focusBack = (button: HTMLButtonElement, willDisable: boolean) => {
      if (willDisable && document.activeElement === button) {
        (active ? text : atBoot).focus({ preventScroll: true });
      }
    };
    const disableApply = busy || !active || invalid || !dirty;
    const disableRevert = !dirty || pending;
    focusBack(applyButton, disableApply);
    focusBack(revertButton, disableRevert);
    applyButton.disabled = disableApply;
    revertButton.disabled = disableRevert;
    text.readOnly = command.readOnly = pending;
    openButton.disabled = pending || !active;
  }

  function renderDraft(notify = true) {
    text.value = draft.toml;
    command.value = draft.command;
    refreshEditor();
    validateLocally();
    syncUi();
    if (notify) callbacks.onDraftChange();
  }

  async function run(action: () => Promise<void>) {
    if (pending || callbacks.isBusy()) return;
    pending = true;
    syncUi();
    callbacks.onDraftChange();
    try {
      await action();
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      syncUi();
      callbacks.onDraftChange();
    }
  }

  function readDraft(): GreeterSource {
    if (utf8Length(draft.toml) > 32 * 1024) throw new Error('The greeter TOML file is larger than 32 KiB.');
    if (utf8Length(draft.command) > 4 * 1024) throw new Error('The greeter command line is larger than 4 KiB.');
    compileGreeterSettings(draft);
    return { ...draft };
  }

  text.addEventListener('input', () => {
    draft.toml = text.value;
    validateLocally();
    syncUi();
    callbacks.onDraftChange();
  });
  command.addEventListener('input', () => {
    draft.command = command.value;
    validateLocally();
    syncUi();
    callbacks.onDraftChange();
  });
  openButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const selected = fileInput.files?.[0];
    fileInput.value = '';
    if (!selected) return;
    if (selected.size > 32 * 1024) {
      callbacks.say('The greeter TOML file is larger than 32 KiB.', true);
      return;
    }
    void run(async () => {
      draft.toml = await selected.text();
      renderDraft();
    });
  });
  applyButton.addEventListener('click', () => {
    void run(async () => {
      const source = readDraft();
      await callbacks.onApply(source);
      applied = source;
      persist();
      clearError();
      callbacks.say('Greeter applied');
    });
  });
  revertButton.addEventListener('click', () => {
    draft = { ...applied };
    clearError();
    renderDraft();
    callbacks.say('Greeter reverted');
  });
  atBoot.addEventListener('change', () => {
    const previous = enabled;
    const next = atBoot.checked;
    void run(async () => {
      enabled = next;
      try {
        await callbacks.onToggleEnabled(next);
        persist();
      } catch (error) {
        enabled = previous;
        throw error;
      }
    });
  });

  renderDraft(false);

  return {
    get enabled() { return enabled; },
    get hasConfig() { return hasConfig(); },
    get pending() { return pending; },
    get applied() { return applied; },
    get tabDisabled() { return (!enabled && !hasConfig()) || !callbacks.previewAvailable; },
    isDirty,
    syncUi,
    reset() {
      enabled = false;
      applied = { toml: '', command: '' };
      draft = { toml: '', command: '' };
      try { localStorage.removeItem(storageKey); } catch { /* Ignore storage failures. */ }
      clearError();
      renderDraft();
    },
    loadApplied(source: GreeterSource, nextEnabled?: boolean) {
      if (nextEnabled !== undefined) enabled = nextEnabled;
      applied = { ...source };
      draft = { ...source };
      persist();
      clearError();
      renderDraft();
    },
    setEnabled(nextEnabled: boolean) {
      enabled = nextEnabled;
      persist();
      renderDraft();
    },
    async loadUploadedToml(toml: string) {
      if (!enabled && callbacks.previewAvailable) {
        enabled = true;
        persist();
      }
      draft.toml = toml;
      renderDraft();
    },
  };
}
