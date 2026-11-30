export function wireFullscreen(
  stage: HTMLElement,
  overlay: HTMLDialogElement,
  button: HTMLButtonElement,
  isPhone: () => boolean,
  onChange: (expanded: boolean) => void,
  onError: (error: unknown) => void,
) {
  const home = document.createComment('Stage');
  stage.before(home);
  const icon = button.querySelector('use');
  const orientation: (ScreenOrientation & { lock?(mode: 'landscape'): Promise<void> }) | undefined = screen.orientation;
  let expanded = false;
  let entering = false;
  let orientationLocked = false;
  let scrollBeforeOverlay: number | undefined;

  function sync() {
    const next = document.fullscreenElement === stage || overlay.open;
    if (next === expanded) return;
    expanded = next;
    if (!expanded && stage.parentElement === overlay) home.after(stage);
    stage.toggleAttribute('data-fullscreen', expanded);
    const label = expanded ? 'Exit fullscreen preview' : 'Fullscreen preview';
    button.setAttribute('aria-label', label);
    button.title = label;
    icon?.setAttribute('href', expanded ? '#icon-close' : '#icon-fullscreen');
    onChange(expanded);
    if (!expanded) {
      if (orientationLocked) orientation?.unlock?.();
      orientationLocked = false;
      if (scrollBeforeOverlay !== undefined) window.scrollTo(0, scrollBeforeOverlay);
      scrollBeforeOverlay = undefined;
      button.focus({ preventScroll: true });
    }
  }

  async function lockLandscape() {
    if (!orientation?.lock) return;
    try {
      await orientation.lock('landscape');
      if (expanded) orientationLocked = true;
      else orientation.unlock?.();
    } catch {
      // The browser can keep its current orientation.
    }
  }

  async function enter() {
    const preferLandscape = isPhone();
    let nativeFullscreen = false;
    if (stage.requestFullscreen && document.fullscreenEnabled) {
      try {
        await stage.requestFullscreen();
        nativeFullscreen = true;
      } catch {
        // Use the viewport overlay when the browser denies fullscreen.
      }
    }
    if (!nativeFullscreen) {
      scrollBeforeOverlay = window.scrollY;
      overlay.append(stage);
      try {
        overlay.showModal();
      } catch (error) {
        home.after(stage);
        scrollBeforeOverlay = undefined;
        throw error;
      }
    }
    sync();
    if (preferLandscape && expanded) void lockLandscape();
  }

  function exit() {
    if (overlay.open) {
      overlay.close();
      sync();
    } else if (document.fullscreenElement === stage) {
      void document.exitFullscreen().catch(onError);
    }
  }

  button.addEventListener('click', () => {
    if (expanded) exit();
    else if (!entering) {
      entering = true;
      void enter().catch(onError).finally(() => { entering = false; });
    }
  });
  document.addEventListener('fullscreenchange', sync);
  overlay.addEventListener('close', sync);
  window.addEventListener('keydown', event => {
    if (!expanded || event.key !== 'Escape' || stage.hasAttribute('data-keyboard-captured')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    exit();
  }, { capture: true });
}
