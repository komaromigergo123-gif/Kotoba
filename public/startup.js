/* Deliberately independent of the application module graph and IndexedDB. */
(() => {
  const script = document.currentScript;
  const scope = new URL('./', script.src).href;
  let ready = false;
  let failed = false;
  let failure;
  const timer = setTimeout(() => fail('startup-timeout'), 20000);
  function fail(stage, error) {
    if (failed) return;
    failed = true;
    failure = { stage, error };
    clearTimeout(timer);
    render();
  }
  function render() {
    const panel = document.getElementById('startup-recovery');
    if (!panel) return;
    if (!failed) {
      panel.hidden = ready;
      return;
    }
    const { stage, error } = failure;
    panel.hidden = false;
    document.getElementById('startup-title').textContent = 'Kotoba could not open';
    document.getElementById('startup-message').textContent =
      'Reload, or connect to the internet and update the application files.';
    document.getElementById('startup-diagnostic').textContent = `Startup: ${stage}`;
    document.getElementById('startup-error').textContent =
      error instanceof Error
        ? error.stack || error.message
        : String(error || 'No browser error was reported.');
    document.getElementById('startup-actions').hidden = false;
  }
  window.kotobaStartup = {
    ready() {
      ready = true;
      clearTimeout(timer);
      render();
    },
    fail,
  };
  window.addEventListener(
    'error',
    (event) => {
      // Resource errors do not bubble. Ignore images, audio and unrelated resources.
      if (event.target instanceof HTMLScriptElement)
        fail('script-load', new URL(event.target.src).pathname);
      else if (event instanceof ErrorEvent)
        fail(ready ? 'runtime' : 'module-startup', event.error || event.message);
    },
    true,
  );
  window.addEventListener('unhandledrejection', (event) =>
    fail(ready ? 'runtime-promise' : 'startup-promise', event.reason),
  );
  window.addEventListener('vite:preloadError', (event) => fail('page-module-load', event.payload));
  // Register even if imports, database initialization or authentication fail.
  const registration =
    script.dataset.mode !== 'development' && 'serviceWorker' in navigator
      ? navigator.serviceWorker.register(new URL('sw.js', scope), { scope, updateViaCache: 'none' })
      : Promise.resolve(undefined);
  void registration.catch(() => {});
  async function update(event) {
    const button = event.currentTarget;
    const status = document.getElementById('startup-update-status');
    button.disabled = true;
    status.textContent = 'Checking application files…';
    try {
      if (!navigator.onLine) throw new Error('Connect to the internet, then try again.');
      if (!(await registration))
        throw new Error('Service workers are unavailable. Open this address in Chrome.');
      // A fresh script URL reinstalls even an unchanged release. Workbox then
      // restores missing precache entries instead of relying on a runtime fetch.
      const reg = await navigator.serviceWorker.register(
        new URL(`sw.js?recovery=${Date.now()}`, scope),
        { scope, updateViaCache: 'none' },
      );
      if (reg.installing)
        await new Promise((resolve, reject) => {
          const worker = reg.installing;
          const deadline = setTimeout(
            () => reject(new Error('Update timed out. Try again online.')),
            30000,
          );
          const change = () => {
            if (worker.state === 'installed' || worker.state === 'activated') {
              clearTimeout(deadline);
              resolve();
            } else if (worker.state === 'redundant') {
              clearTimeout(deadline);
              reject(new Error('Application files could not be downloaded. Try again online.'));
            }
          };
          worker.addEventListener('statechange', change);
          change();
        });
      if (reg.waiting)
        await new Promise((resolve, reject) => {
          const deadline = setTimeout(
            () => reject(new Error('Close other Kotoba windows and try again.')),
            15000,
          );
          navigator.serviceWorker.addEventListener(
            'controllerchange',
            () => {
              clearTimeout(deadline);
              resolve();
            },
            { once: true },
          );
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        });
      location.replace(scope);
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : 'Update failed. Try again online.';
      button.disabled = false;
    }
  }
  function mount() {
    if (document.readyState === 'loading') return;
    document.removeEventListener('readystatechange', mount);
    document.getElementById('startup-reload').onclick = () => location.reload();
    document.getElementById('startup-update').onclick = update;
    if (document.body.dataset.recovery === 'true') fail('manual-recovery');
    render();
  }
  document.addEventListener('readystatechange', mount);
  mount();
})();
