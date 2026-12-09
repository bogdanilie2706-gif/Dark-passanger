/* global DPStorage, browser */
(async function () {
  'use strict';
  const hostEl = document.getElementById('host');
  const statusEl = document.getElementById('status');
  const box = document.getElementById('enabled');
  const slider = document.getElementById('bgL');
  const resetBtn = document.getElementById('reset');
  const regen = document.getElementById('regen');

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

  const load = () => DPStorage.getSite(browser.storage.local, host, Date.now());
  const save = (entry) => DPStorage.setSite(browser.storage.local, host, entry);

  hostEl.textContent = host;
  const entry = await load();
  box.checked = entry.enabled;
  box.disabled = false;

  if (entry.native === true) {
    statusEl.textContent = 'This site has its own dark theme — Dark Passenger stays off.';
  } else {
    statusEl.textContent = entry.mapping ? 'Learned theme' : 'Basic theme (learning on next visit)';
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

  regen.addEventListener('click', async () => {
    const cur = await load();
    await save({ ...cur, mapping: null, modelVersion: null });
    await browser.tabs.reload(tab.id);
    window.close();
  });
})();
