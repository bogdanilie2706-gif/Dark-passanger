/* global DPStorage, browser */
'use strict';

const ALARM = 'dp-cleanup';

function ensureAlarm() {
  browser.alarms.create(ALARM, { periodInMinutes: 1440 });
}

function cleanup() {
  return DPStorage.runCleanup(browser.storage.local, Date.now());
}

browser.runtime.onInstalled.addListener(ensureAlarm);
browser.runtime.onStartup.addListener(() => {
  ensureAlarm();
  cleanup();
});
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) cleanup();
});
