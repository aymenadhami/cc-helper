/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
/* Chrome owns the wake-up timer; the Claude tab need not be active. */
"use strict";
importScripts("session-scope.js", "browser-input.js");
const PREFIX = "cc-watch-";
let powerStatus = {requested: false, message: "Keep-awake is off."};
let powerQueue = Promise.resolve();
function syncPower() {
  powerQueue = powerQueue.catch(() => {}).then(async () => {
    const all = await chrome.storage.session.get(null);
    const needed = Object.entries(all).some(([name, watch]) => name.startsWith(PREFIX) && watch.keepAwake && watch.expiresAt > Date.now());
    try {
      if (needed) {
        if (!chrome.power?.requestKeepAwake) throw new Error("unavailable");
        chrome.power.requestKeepAwake("system");
        powerStatus = {requested: true, message: "Keep-awake requested. Windows may stay locked and the display may turn off."};
      } else {
        chrome.power?.releaseKeepAwake();
        powerStatus = {requested: false, message: "Keep-awake is off."};
      }
    } catch { powerStatus = {requested: false, message: "Keep-awake API unavailable. Sleep protection is not active."}; }
    return powerStatus;
  });
  return powerQueue;
}
const key = id => PREFIX + id;
const allowed = url => { try { const u = new URL(url); return u.origin === "https://claude.ai" && /^\/code(?:\/|$)/.test(u.pathname); } catch { return false; } };
async function unwatch(id) {
  await chrome.storage.session.remove(key(id));
  await CCApprovalBrowserInput.releaseFocus(id);
  try {await chrome.tabs.sendMessage(id,{type:"FOCUS_MONITOR",enabled:false});}catch{}
  await chrome.alarms.clear(key(id));
  await syncPower();
}
async function monitoringFocus(id, watch) {
  if (!watch.useBrowserInput) return;
  await CCApprovalBrowserInput.ensureFocus(id,watch.url,watch.expiresAt,async () => {
    const current = (await chrome.storage.session.get(key(id)))[key(id)];
    if (!current || current.expiresAt !== watch.expiresAt || !CCApprovalScope.same(current.url,watch.url)) return false;
    const state = await chrome.tabs.sendMessage(id,{type:"FOCUS_STATUS"});
    return state?.enabled && state.useBrowserInput && state.expiresAt === watch.expiresAt && CCApprovalScope.same(state.scope,watch.url);
  });
  await chrome.tabs.sendMessage(id,{type:"FOCUS_MONITOR",enabled:true});
}
async function pulse(id) {
  const name = key(id);
  const watch = (await chrome.storage.session.get(name))[name];
  if (!watch) { await chrome.alarms.clear(name); return; }
  if (Date.now() >= watch.expiresAt) { await unwatch(id); return; }
  await syncPower();
  const now = Date.now();
  watch.lastGapMs = watch.lastAttemptAt ? now - watch.lastAttemptAt : 0;
  watch.maxGapMs = Math.max(watch.maxGapMs || 0, watch.lastGapMs);
  try { watch.lockState = await chrome.idle.queryState(60); } catch { watch.lockState = "unavailable"; }
  try {
    const tab = await chrome.tabs.get(id);
    if (tab.url && !CCApprovalScope.same(tab.url,watch.url)) { await unwatch(id); return; }
    if (tab.discarded || tab.frozen) {
      watch.lastStatus = tab.discarded ? "Chrome discarded the tab; open it and Start again." : "Chrome froze the tab; exclude claude.ai from Memory Saver.";
    } else {
      await monitoringFocus(id,watch);
      const state = await chrome.tabs.sendMessage(id, {type: "BACKGROUND_TICK", expectedUrl: watch.url});
      if (!state?.enabled || !CCApprovalScope.same(state.scope,watch.url)) { await unwatch(id); return; }
      watch.lastStatus = "Background check reached the page. " + state.message;
      watch.lastSuccessAt = Date.now();
      if (watch.lockState === "locked") {
        watch.lockedChecks = (watch.lockedChecks || 0) + 1;
        watch.lastLockedAt = Date.now();
        watch.lastLockedClicks = state.clicks;
      }
    }
  } catch {
    // Do not reload, switch tabs or silently re-arm a disconnected page.
    watch.lastStatus = "Background check could not reach the page. Reload Claude and Start again.";
  }
  // Pause/close may have removed the registration while this request awaited.
  if (!(await chrome.storage.session.get(name))[name]) return;
  watch.lastAttemptAt = Date.now();
  await chrome.storage.session.set({[name]: watch});
}
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (request?.type === "BROWSER_CLICK") {
    CCApprovalBrowserInput.click(request, sender).then(respond, () => respond({ok:false,reason:"chrome-input-failed"}));
    return true;
  }
  if (request?.type === "CONTROLLER_STOP" && Number.isInteger(sender.tab?.id)) {
    (async () => {
      const watch = (await chrome.storage.session.get(key(sender.tab.id)))[key(sender.tab.id)];
      if (watch && CCApprovalScope.same(watch.url,request.scope)) await unwatch(sender.tab.id);
    })().then(() => respond({ok: true}), () => respond({ok: false}));
    return true;
  }
  if (sender.tab) return;
  const id = request?.tabId;
  if (!Number.isInteger(id) || id < 0 || !["WATCH", "UNWATCH", "WATCH_STATUS"].includes(request.type)) return;
  (async () => {
    if (request.type === "UNWATCH") { await unwatch(id); return {ok: true}; }
    if (request.type === "WATCH_STATUS") {
      const watch = (await chrome.storage.session.get(key(id)))[key(id)];
      return watch ? {...watch, powerStatus} : null;
    }
    const state = await chrome.tabs.sendMessage(id, {type: "GET_STATE"});
    const tab = await chrome.tabs.get(id);
    if (!state?.enabled || state.helperVersion !== "1.7.7" || !CCApprovalScope.same(state.scope,request.url) || !allowed(request.url) || (tab.url && !CCApprovalScope.same(tab.url,request.url))) throw new Error("not armed");
    const watch = {url: request.url, useBrowserInput: state.useBrowserInput === true, expiresAt: state.expiresAt, keepAwake: request.keepAwake === true, lastAttemptAt: Date.now(), lastSuccessAt: 0, lockedChecks: 0, maxGapMs: 0, lastStatus: "Background checker registered; first alarm due in about 30 seconds."};
    await chrome.storage.session.set({[key(id)]: watch});
    try {await monitoringFocus(id,watch);} catch {await unwatch(id);throw Error("focus monitoring failed");}
    const power = await syncPower();
    if (watch.keepAwake && !power.requested) { await unwatch(id); throw new Error("no sleep protection"); }
    await chrome.alarms.create(key(id), {delayInMinutes: 0.5, periodInMinutes: 0.5});
    return {ok: true};
  })().then(respond, () => respond({ok: false, error: "Could not register background checks."}));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (!alarm.name.startsWith(PREFIX)) return;
  const id = Number(alarm.name.slice(PREFIX.length));
  if (Number.isInteger(id)) pulse(id).catch(() => {});
});
chrome.tabs.onRemoved.addListener(id => { unwatch(id).catch(() => {}); });
chrome.tabs.onUpdated.addListener((id, change) => {
  if (!change.url && change.status !== 'loading') return;
  (async () => {
    const watch=(await chrome.storage.session.get(key(id)))[key(id)];
    if (watch && ((change.url && !CCApprovalScope.same(change.url,watch.url)) || change.status === 'loading')) await unwatch(id);
  })().catch(() => {});
});
// Lock/unlock events supplement the alarm; neither event changes authorization.
chrome.idle?.onStateChanged?.addListener(() => {
  (async () => {
    const all = await chrome.storage.session.get(null);
    for (const name of Object.keys(all)) if (name.startsWith(PREFIX)) await pulse(Number(name.slice(PREFIX.length)));
  })().catch(() => {});
});
// Session storage survives service worker suspension, but not browser restart.
(async () => {
  const watches = await chrome.storage.session.get(null);
  for (const [name, watch] of Object.entries(watches)) {
    if (!name.startsWith(PREFIX)) continue;
    const id = Number(name.slice(PREFIX.length));
    if (!Number.isInteger(id)) continue;
    if (Date.now() >= watch.expiresAt) { await unwatch(id); continue; }
    try {await monitoringFocus(id,watch);} catch {await unwatch(id);continue;}
    if (!await chrome.alarms.get(name)) await chrome.alarms.create(name, {delayInMinutes: 0.5, periodInMinutes: 0.5});
  }
  await syncPower();
})().catch(() => {});
