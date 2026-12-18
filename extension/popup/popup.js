/* global DPStorage, browser */
(async function () {
  'use strict';
  const hostEl = document.getElementById('host');
  const statusEl = document.getElementById('status');
  const box = document.getElementById('enabled');
  const slider = document.getElementById('bgL');
  const resetBtn = document.getElementById('reset');
  const regen = document.getElementById('regen');
  const forceBox = document.getElementById('force');
  const forceRow = document.getElementById('forceRow');

  // Global default background shift (task 4.18): works on every page, even without a site.
  const gSlider = document.getElementById('globalBgL');
  const gReset = document.getElementById('globalReset');
  const settings = await DPStorage.getSettings(browser.storage.local);
  gSlider.value = Math.round((Number(settings.globalBgL) || 0) * 100);
  let gTimer = null;
  function saveGlobal() {
    const v = Number(gSlider.value);
    clearTimeout(gTimer);
    gTimer = setTimeout(async () => {
      const cur = await DPStorage.getSettings(browser.storage.local);
      const next = { ...cur };
      if (v) next.globalBgL = v / 100;
      else delete next.globalBgL;
      await DPStorage.setSettings(browser.storage.local, next);
    }, 150);
  }
  gSlider.addEventListener('input', saveGlobal);
  gReset.addEventListener('click', () => {
    gSlider.value = 0;
    saveGlobal();
  });

  // Dark PDFs (7.3): own key, so switching it never re-themes open pages.
  const pdfBox = document.getElementById('darkPdfs');
  pdfBox.checked = (await browser.storage.local.get('darkPdfs')).darkPdfs !== false;
  pdfBox.addEventListener('change', () => browser.storage.local.set({ darkPdfs: pdfBox.checked }));

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  let host = null;
  try {
    const u = new URL(tab && tab.url);
    if (u.protocol === 'http:' || u.protocol === 'https:') host = u.hostname;
  } catch (e) { /* invalid URL */ }

  if (!host) {
    hostEl.textContent = 'Not available on this page';
    hostEl.classList.add('unavailable');
    box.disabled = true;
    return;
  }

  // 6.11a: in a private window the site's switches apply to that tab in memory only.
  const area = tab.incognito
    ? DPStorage.privateArea(browser.storage.local, DPStorage.messageStore(browser.runtime))
    : browser.storage.local;
  const load = () => DPStorage.getSite(area, host, Date.now());
  const save = async (entry) => {
    const before = tab.incognito ? await load() : null;
    await DPStorage.setSite(area, host, entry);
    if (tab.incognito) {
      browser.tabs.sendMessage(tab.id, { type: 'dp-private-changed', host, oldValue: before, newValue: entry }).catch(() => {});
    }
    return entry;
  };

  hostEl.textContent = host;
  const entry = await load();
  box.checked = entry.enabled;
  box.disabled = false;

  const forced = DPStorage.isForced(entry);
  // Always shown (owner request 2026-12-11): the native-dark detection may not have stored
  // its verdict yet, and the owner wants the switch available on every site.
  forceRow.hidden = false;
  forceBox.checked = forced;
  forceBox.disabled = false;
  if (DPStorage.skipsTheme(entry)) {
    statusEl.textContent = 'This site has its own dark theme — Dark Passenger stays off.';
  } else {
    const kind = entry.mapping ? 'Learned theme' : 'Basic theme (learning on next visit)';
    statusEl.textContent = !forced ? kind
      : entry.lightStuck ? kind + ' (forced). This site\'s own dark mode can\'t be turned off, so the theme is made from its dark version.'
        : kind + ' (forced, made from the site\'s light version)';
    slider.disabled = false;
    resetBtn.disabled = false;
    regen.disabled = false;
  }
  slider.value = Math.round(((entry.manualTweaks && entry.manualTweaks.bgL) || 0) * 100);

  box.addEventListener('change', async () => {
    const cur = await load();
    cur.enabled = box.checked;
    await save(cur);
  });

  let timer = null;
  function saveBg() {
    const v = Number(slider.value);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const cur = await load();
      const tweaks = { ...(cur.manualTweaks || {}) };
      if (v) tweaks.bgL = v / 100;
      else delete tweaks.bgL;
      await save({ ...cur, manualTweaks: tweaks });
    }, 150);
  }
  slider.addEventListener('input', saveBg);
  resetBtn.addEventListener('click', () => {
    slider.value = 0;
    saveBg();
  });

  // Force needs a fresh page: the site's own look is read again before theming.
  forceBox.addEventListener('change', async () => {
    const cur = await load();
    const tweaks = { ...(cur.manualTweaks || {}) };
    if (forceBox.checked) tweaks.force = true;
    else delete tweaks.force;
    // Learned from the other version of the page: learn again (4.114).
    const next = { ...cur, manualTweaks: tweaks, mapping: null, modelVersion: null };
    for (const k of ['native', 'nativeReason', 'lightStuck', 'pageBg']) delete next[k];
    await save(next);
    await browser.tabs.reload(tab.id);
    window.close();
  });

  regen.addEventListener('click', async () => {
    const cur = await load();
    await save({ ...cur, mapping: null, modelVersion: null });
    await browser.tabs.reload(tab.id);
    window.close();
  });
})();
