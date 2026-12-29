/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
(() => {
  "use strict";
  if (globalThis.__ccApprovalHelperInstalled) return;
  globalThis.__ccApprovalHelperInstalled = true;
  const supported = () => location.origin === "https://claude.ai" && /^\/code(?:\/|$)/.test(location.pathname);
  let state = {enabled: false, clicks: 0, confirmed: 0, unconfirmed: 0, scrolls: 0, useBrowserInput: false, shortcutFallback: true, autoScroll: true, permitAlways: false, durationMinutes: 120, maxClicks: 250, scope: "", expiresAt: 0, message: "Paused. Enable only for work you intend to approve.", history: [], trace: []};
  // Track attempts separately from observed approval-UI clearance.
  let pending = null;
  let inputFlight = null;
  let dispatchEvidence = null;
  let manualUntil = 0;
  let manualScope = "";
  let manualReady = "";
  let runNumber = 0;
  let inputSequence = 0;
  let clearedAt = null;
  const RETRY_DELAYS = [2000, 5000];
  const MAX_ATTEMPTS = 3;
  const CONFIRM_CLEAR_MS = 1500;
  let scrollHelper = CCApprovalScroll.create();
  let scanning = false;
  let lastScrollDetail = "";
  let lastScanAt = 0, lastBackgroundAt = 0, detection = {};
  function stop(message) {
    const wasEnabled = state.enabled;
    state.enabled = false; state.message = message;
    inputFlight = null;
    dispatchEvidence = null;
    manualUntil = 0;
    if (wasEnabled) record("stop", "controller", "not-checked", {reason: message});
    if (wasEnabled) {
      // Reading chrome.runtime can itself throw after extension reload/update.
      const stoppedRun=runNumber;
      const failed = error => {
        if (runNumber!==stoppedRun) return;
        record("runtime-unavailable", "controller", "not-checked", {
          category:/extension context invalidated/i.test(String(error?.message || error)) ? "extension-context-invalidated" : "runtime-send-failed"
        });
      };
      try {
        const runtime=globalThis.chrome?.runtime;
        if (typeof runtime?.sendMessage !== "function") throw Error("runtime unavailable");
        Promise.resolve(runtime.sendMessage({type:"CONTROLLER_STOP",scope:state.scope})).catch(failed);
      } catch(error) {failed(error);}
    }
  }
  function visibility() {
    return {visibility: document.visibilityState || "unknown", focused: typeof document.hasFocus === "function" ? document.hasFocus() : null};
  }
  function readiness(result) {
    if (result.unrecognized) return "unrecognized";
    if (!result.approvalButtons) return "absent";
    if (result.scrollGates?.length) return "scroll-required";
    if (result.prompts.some(p => p.once || (state.permitAlways && !p.hasOnce && p.always))) return "actionable";
    if (result.prompts.length) return "recognized-but-unavailable";
    if (result.disabled && !result.notRendered) return "disabled";
    if (result.notRendered && !result.disabled) return "not-rendered-or-noninteractive";
    return "disabled-or-not-rendered";
  }
  let lastObservation = "";
  let lastScopeUrl = "";
  function record(event, source, ready, extra = {}) {
    state.trace.push({at: new Date().toISOString(), event, source, method: state.useBrowserInput ? "chrome-input" : "dom-click", ...visibility(), readiness: ready, clicks: state.clicks, ...extra});
    state.trace = state.trace.slice(-120);
  }
  function manualObservation() {
    if (!manualUntil || Date.now() >= manualUntil || !CCApprovalScope.same(location.href,manualScope)) {manualUntil=0; return;}
    const result=CCApprovalCore.inspect();
    const ready=readiness(result);
    if (ready!==manualReady) {
      manualReady=ready;
      record("manual-observation", "manual", ready, {method:"manual"});
    }
  }
  // Observe actual page events without cancelling, modifying or synthesizing them.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "keydown", "keyup"]) {
    document.addEventListener?.(type, event => {
      const delivery=dispatchEvidence;
      const auto=state.enabled && delivery && Date.now()<delivery.deadline;
      const manual=manualUntil>Date.now() && CCApprovalScope.same(location.href,manualScope);
      if (!auto && !manual) return;
      const keyboard=type==="keydown" || type==="keyup";
      if (keyboard && (!auto || delivery.method!=="chrome-shortcut" || event.key!=="Enter")) return;
      if (keyboard && type==="keydown" && event.ctrlKey) delivery.shortcutKeyObserved=true;
      const target=event.target;
      const b=target?.closest?.('button, [role="button"]');
      const name=b ? CCApprovalCore.label(b) : "";
      if (!auto && !["allow once","always allow","allow always"].includes(name)) return;
      const matches=Boolean(auto && delivery.button && (target===delivery.button || delivery.button.contains?.(target)));
      if (auto && type==="click" && matches) delivery.clickObserved=true;
      const snapshot={at:new Date().toISOString(), ...visibility(), method:auto?delivery.method:"manual", type,
        trusted:event.isTrusted===true, matchesExpectedButton: auto?matches:null,
        approvalTarget:["allow once","always allow","allow always"].includes(name),
        buttonConnected: auto?Boolean(delivery.button?.isConnected):Boolean(b?.isConnected),
        inputSequence:auto?delivery.sequence:null, ...(keyboard?{key:"Enter",ctrlKey:event.ctrlKey===true}: {})};
      // Read defaultPrevented after normal event propagation has completed.
      queueMicrotask(() => record(auto?"input-event":"manual-input-event", auto?"page-event":"manual", "not-checked", {...snapshot, defaultPrevented:event.defaultPrevented===true}));
      if (manual && type==="click") {manualUntil=Date.now()+5000; manualObservation();}
    }, {capture:true,passive:true});
  }
  function scan(source = "page-timer") {
    if (!state.enabled || scanning) return;
    scanning = true;
    lastScanAt = Date.now();
    try {
      try {
        if (!globalThis.chrome?.runtime?.id) throw Error("extension runtime unavailable");
      } catch {
        stop("Paused: extension connection was invalidated. Reload the Claude tab after updating the extension."); return;
      }
      if (!supported() || !CCApprovalScope.same(location.href,state.scope)) {
        record("scope-mismatch",source,"not-checked",CCApprovalScope.difference(state.scope,location.href));
        stop("Paused: the Claude session changed. Enable again in the intended session."); return;
      }
      if (location.href !== state.scope && lastScopeUrl !== location.href) {
        record("same-session-url-update",source,"not-checked",CCApprovalScope.difference(state.scope,location.href));
        lastScopeUrl=location.href;
      }
      if (Date.now() >= state.expiresAt) { stop("Paused: time limit reached."); return; }
      if (inputFlight) {
        if (Date.now() >= inputFlight.deadline) stop("Paused: Chrome input delivery timed out; acceptance unconfirmed.");
        return;
      }
      if (state.clicks >= state.maxClicks) { stop("Paused: click limit reached."); return; }
      const result = CCApprovalCore.inspect();
      detection = {recognized: result.prompts.length, unrecognized: result.unrecognized, approvalButtons: result.approvalButtons, notReady: result.notReady, disabled: result.disabled || 0, notRendered: result.notRendered || 0, scrollGates: result.scrollGates?.length || 0};
      const ready = readiness(result);
      const observation = JSON.stringify({...visibility(), ready});
      if (source === "background" || source === "visibility" || observation !== lastObservation) {
        record("observation", source, ready, {...detection});
        lastObservation = observation;
      }
      if (result.unrecognized) { stop("Paused: an approval button appeared in an unrecognized layout. Review it manually."); return; }
      const now = Date.now();
      if (result.scrollGates?.length) {
        if (result.scrollGates.length !== 1 || result.prompts.length) { stop("Paused: multiple approval controls require review."); return; }
        if (state.autoScroll) {
          const moved = scrollHelper.review(result.scrollGates[0].card, now, result.scrollGates[0].fingerprint);
          if (moved) state.scrolls++;
          const detail = scrollHelper.diagnostics();
          const key = JSON.stringify(detail);
          if (key !== lastScrollDetail) { lastScrollDetail = key; const {at: scrollAt, ...scrollDetail} = detail; record("review-scroll", source, ready, {...scrollDetail, scrollAt}); }
        }
        state.message = state.autoScroll ? "Approval needs review: bounded pane scrolling; waiting for the review gate to clear. Waiting for Claude to enable Allow once." : "Approval requires scrolling through the request; auto-scroll is off.";
        return;
      }
      if (result.prompts.length > 1) { stop("Paused: multiple approval prompts are present. Review them manually."); return; }
      if (pending) {
        // Disabled/hidden controls and detached/replaced DOM nodes are not acceptance.
        if (!result.approvalButtons) {
          pending.sawControlGap = true;
          if (clearedAt === null) clearedAt = now;
          if (now - clearedAt >= CONFIRM_CLEAR_MS) {
            state.confirmed++;
            record("ui-clearance", source, ready);
            state.history.unshift({at: new Date().toISOString(), action: "Approval UI cleared (not server verification)", tool: pending.heading, ...visibility(), readiness: ready, source});
            state.history = state.history.slice(0, 10);
            pending = null;
            clearedAt = null;
          } else { state.message = "Waiting to confirm approval controls remain absent."; return; }
        } else {
          const observedGap = pending.sawControlGap === true;
          clearedAt = null;
          const current = result.prompts[0];
          if (current && current.fingerprint !== pending.fingerprint) {
            // A changed request is a new identity, not proof of acceptance of the old one.
            state.unconfirmed++;
            if (!observedGap) { stop("Paused: request text changed without observed UI clearance. Review manually."); return; }
            record("request-transition", source, ready, {previousAcceptance: "unconfirmed", observedControlGap: true});
            pending = null;
          } else {
            if (!current) { state.message = "Waiting: attempted approval remains disabled or hidden; acceptance unconfirmed."; return; }
            // Keep one attempt available for foreground recovery when the first
            // two deliveries occurred hidden. Visibility never resets the budget.
            if (pending.attempts === MAX_ATTEMPTS - 1 && pending.hiddenDeliveries >= MAX_ATTEMPTS - 1 && document.visibilityState !== "visible") {
              state.message = "Waiting for visible tab: two background attempts were unconfirmed; final attempt reserved. Pause and session limits remain active.";
              if (!pending.foregroundWaitLogged) { pending.foregroundWaitLogged = true; record("foreground-recovery-wait", source, ready, {attempts: pending.attempts, remaining: 1}); }
              return;
            }
            if (pending.attempts >= MAX_ATTEMPTS) {
              if (now - pending.lastAt >= 5000) {
                state.message = "Blocked: 3 attempts exhausted for this request. Still watching until the session limit; manual approval can unblock it.";
                if (!pending.blockedLogged) {pending.blockedLogged=true; record("request-blocked",source,ready,{attempts:pending.attempts});}
              }
              else state.message = "Waiting for acceptance after final attempt (3/3).";
              return;
            }
            if (now - pending.lastAt < RETRY_DELAYS[pending.attempts - 1]) {
              state.message = `Approval still pending; waiting before retry (${pending.attempts}/3 attempts).`; return;
            }
          }
        }
      }
      if (!result.prompts.length) {
        if (!result.approvalButtons) scrollHelper.resetReview?.();
        if (result.approvalButtons) {
          state.message = "Approval controls are disabled or hidden; leaving scrolling untouched for manual review.";
          return;
        }
        if (state.autoScroll && scrollHelper.seek(now)) {
          state.scrolls++;
          state.message = "Running — scrolled the conversation; waiting for approval controls.";
        } else state.message = result.notReady ? "Waiting for approval controls to become ready." : "Running — watching for a new request.";
        return;
      }
      const prompt = result.prompts[0];
      if (prompt.hasOnce && !prompt.once) { state.message = "Waiting for Allow once to become enabled."; return; }
      const button = prompt.once || (state.permitAlways && !prompt.hasOnce ? prompt.always : null);
      if (!button) { stop("Paused: only Always allow is available. Review manually or explicitly enable that option."); return; }
      if (state.autoScroll) scrollHelper.reveal(button);
      if (!button.isConnected) return; // Reinspect on the next scan after virtualization.
      const recheck = CCApprovalCore.inspect();
      if (recheck.unrecognized || recheck.prompts.length !== 1 ||
          recheck.prompts[0].fingerprint !== prompt.fingerprint ||
          (prompt.once ? recheck.prompts[0].once : recheck.prompts[0].always) !== button) return;
      const action = prompt.once ? "Allow once" : "Always allow";
      // Record an attempt before dispatch to avoid reentrant duplicate clicks.
      if (!pending) pending = {fingerprint: prompt.fingerprint, heading: prompt.heading, firstAt: now, lastAt: now, attempts: 0};
      pending.attempts++;
      pending.lastAt = now;
      state.clicks++;
      const advertisedShortcut = prompt.once && button.hasAttribute?.("data-approval-primary") &&
        /^(?:control|ctrl)\+enter$/i.test((button.getAttribute("aria-keyshortcuts") || "").trim());
      const foregroundRecovery = pending.hiddenDeliveries >= MAX_ATTEMPTS - 1;
      const channel = state.useBrowserInput && state.shortcutFallback && pending.attempts === MAX_ATTEMPTS && advertisedShortcut && !foregroundRecovery ? "shortcut" : "mouse";
      record("attempt", source, ready, {attempt: pending.attempts, action, channel: state.useBrowserInput ? channel : "dom", foregroundRecovery});
      state.message = `Attempted ${action} (${pending.attempts}/3); acceptance unconfirmed.`;
      state.history.unshift({at: new Date().toISOString(), action: `Attempt ${pending.attempts}/3: ${action}`, tool: prompt.heading, ...visibility(), readiness: ready, source});
      state.history = state.history.slice(0, 10); // Never store SQL bodies or credentials.
      dispatchEvidence={button,method:state.useBrowserInput?(channel==="shortcut"?"chrome-shortcut":"chrome-input"):"dom-click",deadline:Date.now()+10000,sequence:++inputSequence,clickObserved:false};
      if (state.useBrowserInput) {
        const flight = {token: `${runNumber}:${inputSequence}`, fingerprint: prompt.fingerprint, action, channel,
          deadline: Date.now() + 10000, run: runNumber, evidence: dispatchEvidence};
        inputFlight = flight;
        const finish = response => {
          if (inputFlight !== flight || flight.run !== runNumber || !state.enabled) return;
          inputFlight = null;
          if (pending) {
            pending.lastAt = Date.now();
            if (response?.ok && document.visibilityState === "hidden") pending.hiddenDeliveries = (pending.hiddenDeliveries || 0) + 1;
          }
          record("delivery-result", source, ready, {method:flight.evidence.method, channel:flight.channel, shortcutKeyObserved:flight.evidence.shortcutKeyObserved===true, focusEmulated:response?.focusEmulated === true, protocolCompleted:response?.ok === true, buttonClickObserved:flight.evidence.clickObserved, inputSequence:flight.evidence.sequence, acceptance:"unconfirmed"});
          if (!response?.ok) { stop("Paused: Chrome input could not be delivered. Close DevTools and check Chrome's debugging permission. Acceptance unconfirmed."); return; }
          state.message = flight.channel === "shortcut" ? "Advertised Ctrl+Enter shortcut dispatched; waiting for approval UI clearance." : "Chrome mouse input dispatched; waiting for approval UI clearance.";
          if (state.clicks >= state.maxClicks) stop("Paused: click limit reached.");
        };
        try {
          Promise.resolve(chrome.runtime.sendMessage({type:"BROWSER_CLICK",scope:state.scope,token:flight.token})).then(finish, () => finish(null));
        } catch {finish(null);}
      } else {
        button.click();
        record("delivery-result", source, ready, {method:"dom-click", domCallReturned:true, buttonClickObserved:dispatchEvidence.clickObserved, inputSequence:dispatchEvidence.sequence, acceptance:"unconfirmed"});
        if (state.clicks >= state.maxClicks) stop("Paused: click limit reached.");
      }
    } catch (error) {
      stop("Paused: the approval interface could not be read.");
    } finally { scanning = false; }
  }
  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (request?.type === "FOCUS_MONITOR") {
      const enabled = request.enabled === true && state.enabled;
      if (state.monitorFocus !== enabled) {state.monitorFocus=enabled;record("monitor-focus", "background", "not-checked", {focusEmulated:enabled});}
      respond({ok:true});return;
    }
    if (request?.type === "FOCUS_STATUS") {
      respond({enabled:state.enabled && supported() && CCApprovalScope.same(location.href,state.scope) && Date.now()<state.expiresAt && state.clicks<state.maxClicks, useBrowserInput:state.useBrowserInput, scope:state.scope, expiresAt:state.expiresAt}); return;
    }
    if (request?.type === "BROWSER_CLICK_TARGET") {
      const flight = inputFlight;
      if (!state.enabled || !state.useBrowserInput || !flight || flight.token !== request.token ||
          !CCApprovalScope.same(request.expectedUrl,location.href) || !CCApprovalScope.same(location.href,state.scope) || !supported() ||
          Date.now() >= state.expiresAt || Date.now() >= flight.deadline || state.clicks > state.maxClicks) {
        respond({ok:false}); return;
      }
      const result = CCApprovalCore.inspect();
      const p = result.prompts[0];
      const b = p?.once || (state.permitAlways && !p?.hasOnce ? p?.always : null);
      if (result.unrecognized || result.prompts.length !== 1 || p.fingerprint !== flight.fingerprint ||
          !b?.isConnected || !b.getBoundingClientRect) {respond({ok:false});return;}
      if (flight.channel === "shortcut") {
        if (!p.once || b !== p.once || !b.hasAttribute?.("data-approval-primary") ||
            !/^(?:control|ctrl)\+enter$/i.test((b.getAttribute("aria-keyshortcuts") || "").trim())) {respond({ok:false});return;}
        flight.evidence.button=b;
        respond({ok:true,token:flight.token,scope:state.scope,deadline:flight.deadline,channel:"shortcut",shortcut:"Control+Enter"});return;
      }
      const r = b.getBoundingClientRect();
      const x=r.left+r.width/2, y=r.top+r.height/2;
      const hit=document.elementFromPoint(x,y);
      if (r.width<=0 || r.height<=0 || x<0 || y<0 || x>=globalThis.innerWidth || y>=globalThis.innerHeight || !hit || !(hit===b || b.contains(hit))) {respond({ok:false});return;}
      flight.evidence.button=b;
      respond({ok:true,token:flight.token,scope:state.scope,deadline:flight.deadline,channel:"mouse",x,y}); return;
    }
    if (request?.type === "ARM_MANUAL_TRACE") {
      stop("Paused for manual-click comparison.");
      if (supported()) {
        manualUntil=Date.now()+30000; manualScope=location.href; manualReady="";
        state.message="Paused: recording manual approval events for 30 seconds. Close this popup and click Allow once yourself, then save the log.";
        record("manual-trace-armed","manual","not-checked",{method:"manual"});
        manualObservation();
      }
    } else if (request?.type === "START") {
      const durationMinutes = Number(request.durationMinutes);
      const maxClicks = Number(request.maxClicks);
      if (!supported() || request.expectedUrl !== location.href) {
        stop("Open a Claude Code session and try again.");
      } else if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480 || !Number.isInteger(maxClicks) || maxClicks < 1 || maxClicks > 2000) {
        stop("Invalid time or click limit.");
      } else {
        state = {enabled: true, useBrowserInput: request.useBrowserInput === true, shortcutFallback: request.shortcutFallback !== false, clicks: 0, confirmed: 0, unconfirmed: 0, scrolls: 0, autoScroll: request.autoScroll !== false, permitAlways: request.permitAlways === true, durationMinutes, maxClicks, scope: location.href, expiresAt: Date.now() + durationMinutes * 60000, message: "Running", history: [], trace: []};
        pending = null; inputFlight = null; dispatchEvidence = null; manualUntil = 0; runNumber++; clearedAt = null; lastObservation = ""; lastScopeUrl = location.href;
        scrollHelper = CCApprovalScroll.create();
        scan("start");
      }
    } else if (request?.type === "STOP") stop("Paused by you.");
    else if (request?.type === "GET_STATE") {manualObservation(); scan("popup");}
    else if (request?.type === "BACKGROUND_TICK") {
      if (!CCApprovalScope.same(request.expectedUrl,state.scope)) return;
      lastBackgroundAt = Date.now();
      scan("background");
    }
    else return;
    respond({...state, helperVersion: "1.7.7", supported: supported(), path: location.pathname, diagnostics: {lastScanAt, lastBackgroundAt, visibility: document.visibilityState || "unknown", detection, approval: {attempts: pending?.attempts || 0, pending: Boolean(pending), clearSince: clearedAt, maxAttempts: MAX_ATTEMPTS}, scroll: scrollHelper.diagnostics()}});
  });
  let queued = false;
  new MutationObserver(() => {
    if ((!state.enabled && manualUntil<=Date.now()) || queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; manualObservation(); scan("mutation"); });
  }).observe(document.documentElement, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "hidden", "aria-hidden", "class", "style"]});
  // Secondary check only: DOM observation handles updates in inactive tabs.
  document.addEventListener?.("visibilitychange", () => scan("visibility"));
  setInterval(() => {manualObservation(); scan("page-timer");}, 2000);
})();
