/* Deliberately independent of the application module graph and IndexedDB. */
(() => {
  const script = document.currentScript;
  const scope = new URL('./', script.src).href;
  const serviceWorker = script.dataset.mode !== 'development' ? navigator.serviceWorker : undefined;
  let ready = false;
  let failed = false;
  let failure;
  const problems = new Set();
  const timer = setTimeout(() => fail('startup-timeout'), 20000);
  function fail(stage, error) {
    if (failed) return;
    // Once Kotoba is open, a failed operation is reported inside it (v0.17.0): the launch panel
    // would cover a session that still works.
    if (ready) {
      problems.forEach((listener) => listener(stage, error));
      return;
    }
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
  // The chosen appearance (v0.18.0) before the first paint; the application applies it in full.
  try {
    const paint = JSON.parse(localStorage.getItem('kotoba.appearance.paint') || 'null');
    if (paint) {
      const root = document.documentElement;
      root.dataset.theme = paint.theme;
      root.dataset.design = paint.design;
      for (const [name, value] of Object.entries(paint.tokens)) root.style.setProperty(name, value);
    }
  } catch {
    // Without it the first frame uses the default colors.
  }
  window.kotobaStartup = {
    ready() {
      ready = true;
      clearTimeout(timer);
      render();
    },
    fail,
    isReady: () => ready,
    onProblem(listener) {
      problems.add(listener);
      return () => problems.delete(listener);
    },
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
  window.addEventListener('vite:preloadError', (event) => {
    // Only a chosen appearance loads style sheets later: without one Kotoba still works.
    if (/\.css\b/.test(String(event.payload))) return;
    fail('page-module-load', event.payload);
  });
  // Register even if imports, database initialization or authentication fail.
  const workerURL = new URL('sw.js', scope);
  async function registerWorker() {
    if (!serviceWorker) return;
    const existing = await serviceWorker.getRegistration(scope);
    if (existing?.scope === scope) return existing;
    return serviceWorker.register(workerURL, { scope, updateViaCache: 'none' });
  }
  const listeners = new Set();
  let updateStatus = serviceWorker ? 'idle' : 'unavailable';
  let reg;
  let installer;
  let installation;
  let checking;
  let applying;
  let applyTimeout;
  let controller = serviceWorker?.controller;
  let lastCheck = -Infinity;
  let wasOffline = !navigator.onLine;

  function setUpdateStatus(status) {
    if (updateStatus === status) return;
    updateStatus = status;
    listeners.forEach((listener) => listener());
  }
  function waitingUpdate() {
    // The first worker briefly waits before its initial activation.
    return reg?.active ? reg.waiting : null;
  }
  function showWaitingUpdate() {
    if (!applying && waitingUpdate()) setUpdateStatus('available');
  }
  function watchInstallation() {
    const worker = reg.installing;
    if (!worker || worker === installer) return;
    installer = worker;
    installation = new Promise((resolve) => {
      function onStateChange() {
        if (!['installed', 'activated', 'redundant'].includes(worker.state)) return;
        worker.removeEventListener('statechange', onStateChange);
        showWaitingUpdate();
        resolve(worker.state !== 'redundant');
      }
      worker.addEventListener('statechange', onStateChange);
      onStateChange();
    });
  }
  async function observeRegistration() {
    try {
      reg = await registerWorker();
      if (!reg) return;
      reg.addEventListener('updatefound', watchInstallation);
      watchInstallation();
      showWaitingUpdate();
    } catch {
      setUpdateStatus(navigator.onLine ? 'error' : 'offline');
    }
  }
  const initialRegistration = observeRegistration();
  async function checkForUpdates(manual = false) {
    if (!serviceWorker || failed || applying || updateStatus === 'reload') return;
    if (checking) return checking;
    if (!navigator.onLine) {
      if (manual && !waitingUpdate()) setUpdateStatus('offline');
      return;
    }
    if (!manual && performance.now() - lastCheck < 60000) return;
    lastCheck = performance.now();
    checking = (async () => {
      await initialRegistration;
      if (!reg && !failed) await observeRegistration();
      if (failed || !reg || waitingUpdate() || updateStatus === 'reload') return;
      setUpdateStatus('checking');
      try {
        if (!reg.installing) {
          installation = undefined;
          await reg.update();
          watchInstallation();
        }
        if (installation && !(await installation)) throw new Error('Installation failed');
        if (updateStatus === 'checking') setUpdateStatus(waitingUpdate() ? 'available' : 'current');
      } catch {
        if (updateStatus === 'checking') setUpdateStatus(navigator.onLine ? 'error' : 'offline');
      }
    })();
    try {
      await checking;
    } finally {
      checking = undefined;
    }
  }
  function applyUpdate() {
    if (applying || document.documentElement.classList.contains('immersive-learning')) return;
    if (updateStatus === 'reload') {
      location.reload();
      return;
    }
    const worker = waitingUpdate();
    if (!worker) return;
    applying = worker;
    setUpdateStatus('applying');
    const applyFailed = () => {
      applying = undefined;
      setUpdateStatus(waitingUpdate() ? 'available' : 'error');
    };
    applyTimeout = setTimeout(applyFailed, 15000);
    try {
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      clearTimeout(applyTimeout);
      applyFailed();
    }
  }
  serviceWorker?.addEventListener('controllerchange', () => {
    const next = serviceWorker.controller;
    const previous = controller;
    controller = next;
    if (!next || next === previous || (!previous && !applying)) return;
    const requested = next === applying;
    clearTimeout(applyTimeout);
    applying = undefined;
    if (requested && !document.documentElement.classList.contains('immersive-learning'))
      location.reload();
    else setUpdateStatus('reload');
  });
  window.kotobaUpdates = {
    getStatus: () => updateStatus,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check: () => checkForUpdates(true),
    apply: applyUpdate,
  };
  if (serviceWorker && script.dataset.recovery !== 'true') {
    // A first installation already fetches the worker during registration.
    void initialRegistration.then(() => {
      if (reg?.active) return checkForUpdates();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void checkForUpdates();
    });
    window.addEventListener('focus', () => void checkForUpdates());
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void checkForUpdates();
    });
    window.addEventListener('offline', () => {
      wasOffline = true;
    });
    window.addEventListener('online', () => {
      if (!wasOffline) return;
      wasOffline = false;
      lastCheck = -Infinity;
      void checkForUpdates();
    });
  }
  async function update(event) {
    const button = event.currentTarget;
    const status = document.getElementById('startup-update-status');
    button.disabled = true;
    status.textContent = 'Checking application files…';
    try {
      if (!navigator.onLine) throw new Error('Connect to the internet, then try again.');
      if (!serviceWorker)
        throw new Error('Service workers are unavailable. Open this address in Chrome.');
      // A fresh script URL reinstalls even an unchanged release. Workbox then
      // restores missing precache entries instead of relying on a runtime fetch.
      await initialRegistration;
      const reg = await serviceWorker.register(new URL(`sw.js?recovery=${Date.now()}`, scope), {
        scope,
        updateViaCache: 'none',
      });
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
