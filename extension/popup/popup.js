/* global DPStorage, browser */
(async function () {
  'use strict';
  const hostEl = document.getElementById('host');
  const box = document.getElementById('enabled');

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

  hostEl.textContent = host;
  const entry = await DPStorage.getSite(browser.storage.local, host, Date.now());
  box.checked = entry.enabled;
  box.disabled = false;

  box.addEventListener('change', async () => {
    const cur = await DPStorage.getSite(browser.storage.local, host, Date.now());
    cur.enabled = box.checked;
    await DPStorage.setSite(browser.storage.local, host, cur);
  });
})();
