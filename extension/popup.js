/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
"use strict";
const byId = id => document.getElementById(id);
let tab;
let loaded = false;
let evidence = null;
async function send(request) {
  if (!tab?.id) throw new Error("No tab");
  return chrome.tabs.sendMessage(tab.id, request);
}
function paint(state) {
  if (state.helperVersion !== "1.7.7") throw new Error("Page helper needs reload");
  if (!loaded) {
    byId("minutes").value = state.durationMinutes;
    byId("limit").value = state.maxClicks;
    byId("always").checked = state.permitAlways;
    byId("scroll").checked = state.autoScroll;
    byId("browser-input").checked = state.useBrowserInput;
    byId("shortcut").checked = state.shortcutFallback;
    loaded = true;
  }
  evidence = {version: state.helperVersion, enabled: state.enabled, stopReason: state.enabled ? null : state.message, message: state.message, useBrowserInput: state.useBrowserInput, monitorFocus: state.monitorFocus === true, clicks: state.clicks, uiClearances: state.confirmed, trace: state.trace || []};
  byId("evidence").textContent = (state.trace || []).slice(-15).map(e => `${new Date(e.at).toLocaleTimeString()} · ${e.event} · ${e.visibility} · focus=${e.focused} · ${e.readiness} · ${e.source}` + (e.attempt ? ` · attempt ${e.attempt}/3` : "")).join("\n") || "No observations yet. Start to record.";
  byId("scope").textContent = state.path;
  byId("status").textContent = state.message;
  byId("count").textContent = `${state.clicks} attempt(s) · ${state.confirmed || 0} UI clearance(s) · ${state.unconfirmed || 0} replaced/unconfirmed · ${state.scrolls} scroll(s)` + (state.enabled ? ` · ends ${new Date(state.expiresAt).toLocaleTimeString()}` : "");
  byId("diagnostics").textContent = JSON.stringify({version: state.helperVersion, ...state.diagnostics}, null, 2);
  byId("start").disabled = !state.supported || state.enabled;
  byId("stop").disabled = !state.enabled;
  for (const id of ["minutes", "limit", "always", "scroll", "awake", "browser-input", "shortcut"]) byId(id).disabled = state.enabled;
  byId("history").replaceChildren(...state.history.map(item => {
    const li = document.createElement("li");
    li.textContent = `${new Date(item.at).toLocaleTimeString()} · ${item.action} · ${item.visibility || "unknown"} · ${item.readiness || "unknown"} · ${item.source || "unknown"} · ${item.tool}`;
    return li;
  }));
}
function failure() {
  byId("status").textContent = "Cannot reach the helper in this page. Reload the Claude Code tab after updating the extension, then reopen the helper.";
  byId("start").disabled = true;
  byId("stop").disabled = true;
}
async function backgroundStatus() {
  try {
    const watch = await chrome.runtime.sendMessage({type: "WATCH_STATUS", tabId: tab.id});
    if (watch) byId("awake").checked = watch.keepAwake;
    byId("background").textContent = watch ? watch.lastStatus + (watch.lastAttemptAt ? ` Last check: ${new Date(watch.lastAttemptAt).toLocaleTimeString()}.` : "") : "Background checker is not registered.";
    byId("power").textContent = watch ? `${watch.powerStatus?.message || "Power state unavailable."} Successful page checks while locked: ${watch.lockedChecks || 0}. Longest check gap: ${Math.round((watch.maxGapMs || 0) / 1000)} s.` : "Keep-awake is off.";
    if (watch) byId("diagnostics").textContent += "\n" + JSON.stringify({power: watch.powerStatus, lockState: watch.lockState, lockedChecks: watch.lockedChecks, lastLockedAt: watch.lastLockedAt, lastLockedClicks: watch.lastLockedClicks, maxGapMs: watch.maxGapMs}, null, 2);
  } catch { byId("background").textContent = "Background checker unavailable; reload the extension and Claude tab."; }
}
async function refresh() { try { paint(await send({type: "GET_STATE"})); await backgroundStatus(); } catch { failure(); } }
byId("start").addEventListener("click", async () => {
  try {
    // Recheck the tab URL so a navigation while the popup is open cannot arm a different session.
    const current = await chrome.tabs.get(tab.id);
    const state = await send({type: "START", expectedUrl: current.url, useBrowserInput: byId("browser-input").checked, shortcutFallback: byId("shortcut").checked, autoScroll: byId("scroll").checked, permitAlways: byId("always").checked, durationMinutes: Number(byId("minutes").value), maxClicks: Number(byId("limit").value)});
    paint(state);
    if (state.enabled) {
      let result;
      try { result = await chrome.runtime.sendMessage({type: "WATCH", tabId: tab.id, url: current.url, keepAwake: byId("awake").checked}); } catch {}
      if (!result?.ok) {
        paint(await send({type: "STOP"}));
        byId("status").textContent = "Paused: Chrome's background checker could not start. Reload the extension and Claude tab.";
      }
    }
    await backgroundStatus();
  } catch { failure(); }
});
byId("stop").addEventListener("click", async () => { try { paint(await send({type: "STOP"})); await chrome.runtime.sendMessage({type: "UNWATCH", tabId: tab.id}); await backgroundStatus(); } catch { failure(); } });
(async () => {
  [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  await refresh();
  setInterval(refresh, 1000);
})();

byId("save-evidence").addEventListener("click", () => {
  if (!evidence) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(evidence, null, 2)], {type: "application/json"}));
  const a = document.createElement("a");
  a.href = url; a.download = "claude-approval-diagnostics.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

byId("manual-evidence").addEventListener("click", async () => {
  try {paint(await send({type:"ARM_MANUAL_TRACE"}));await backgroundStatus();}catch{failure();}
});
