/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
/* Limited Chrome input transport: no page evaluation, network or tab activation. */
(() => {
  'use strict';
  const busy = new Set(), leases = new Map(), deliveries = new Map();
  async function releaseFocus(id) {
    const lease = leases.get(id);
    if (!lease) return;
    lease.cancelled = true;
    if (!lease.releasing) lease.releasing = (async () => {
      await lease.ready.catch(() => {});
      await deliveries.get(id);
      if (lease.attached) {
        try {await chrome.debugger.sendCommand({tabId:id},'Emulation.setFocusEmulationEnabled',{enabled:false});}catch{}
        try {await chrome.debugger.detach({tabId:id});}catch{}
        lease.attached = false;
      }
      if (leases.get(id) === lease) leases.delete(id);
    })();
    await lease.releasing;
  }

  async function ensureFocus(id, scope, expiresAt, authorized) {
    if (!Number.isInteger(id) || !allowed(scope) || expiresAt <= Date.now()) throw Error('invalid-watch');
    let lease = leases.get(id);
    if (lease && !lease.cancelled && CCApprovalScope.same(lease.scope,scope) && lease.expiresAt === expiresAt) {await lease.ready;return;}
    if (lease) await releaseFocus(id);
    await deliveries.get(id); // An initial Start click may already own the debugger.
    // Another checker may have acquired the lease while we waited.
    lease = leases.get(id);
    if (lease) {await lease.ready;return;}
    lease = {scope, expiresAt, attached:false, cancelled:false};
    leases.set(id,lease);
    lease.ready = (async () => {
      const valid = async () => {
        const tab = await chrome.tabs.get(id);
        if (lease.cancelled || Date.now() >= expiresAt || !CCApprovalScope.same(tab.url,scope) || tab.discarded || tab.frozen || !await authorized()) throw Error('watch-ended');
      };
      await valid();
      await chrome.debugger.attach({tabId:id},'1.3');lease.attached = true;
      await valid();
      await chrome.debugger.sendCommand({tabId:id},'Emulation.setFocusEmulationEnabled',{enabled:true});
      await valid();
    })();
    try {await lease.ready;} catch(error) {await releaseFocus(id);throw error;}
  }

  const allowed = url => {try {const u=new URL(url);return u.origin==='https://claude.ai' && /^\/code(?:\/|$)/.test(u.pathname);}catch{return false;}};
  async function click(request, sender) {
    const id=sender.tab?.id;
    const waiting=leases.get(id);
    if (waiting) {try {await waiting.ready;} catch {return {ok:false,reason:"focus-unavailable"};}}
    if (sender.id!==chrome.runtime.id || !Number.isInteger(id) || (sender.frameId ?? 0)!==0 ||
        !allowed(request.scope) || !CCApprovalScope.same(sender.url,request.scope) || busy.has(id)) return {ok:false,reason:'unauthorized-or-busy'};
    busy.add(id);
    let deliveryDone; const done = new Promise(resolve => {deliveryDone=resolve;}); deliveries.set(id,done);
    const target={tabId:id};let attached=false, pressed=false, keyPressed=false, channel=null, focusEmulated=false, usingLease=false;
    async function authorize() {
      if (leases.get(id)?.cancelled) throw Error("watch-ended");
      const tab=await chrome.tabs.get(id);
      if (!CCApprovalScope.same(tab.url,request.scope) || tab.discarded || tab.frozen) throw Error('page-unavailable');
      const point=await chrome.tabs.sendMessage(id,{type:'BROWSER_CLICK_TARGET',token:request.token,expectedUrl:request.scope});
      if (!point?.ok || point.token!==request.token || point.scope!==request.scope ||
          Date.now()>=point.deadline) throw Error('target-invalid');
      const currentChannel=point.channel || 'mouse';
      if (channel && channel!==currentChannel) throw Error('mode-changed');
      channel=currentChannel;
      if (channel==='shortcut') {
        if (point.shortcut!=='Control+Enter') throw Error('shortcut-invalid');
      } else if (channel!=='mouse' || !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x<0 || point.y<0) throw Error('target-invalid');
      return point;
    }
    try {
      await authorize();
      const lease = leases.get(id);
      if (lease) {
        if (lease.cancelled || !lease.attached || Date.now() >= lease.expiresAt || !CCApprovalScope.same(lease.scope,request.scope)) throw Error('watch-ended');
        usingLease=true;
      } else {
        await chrome.debugger.attach(target,'1.3');attached=true;
      }
      // Input delivery alone did not make hidden-tab approvals actionable.
      // Emulate page focus for this owned attachment; never activate the tab.
      focusEmulated=true;
      if (attached) await chrome.debugger.sendCommand(target,'Emulation.setFocusEmulationEnabled',{enabled:true});
      let point=await authorize();
      if (channel==='shortcut') {
        keyPressed=true;
        await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,modifiers:2});
        await authorize();
        await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,modifiers:2});
        keyPressed=false;
        return {ok:true,method:'chrome-shortcut',focusEmulated:true,acceptance:'unconfirmed'};
      }
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y,button:'none',buttons:0});
      point=await authorize();
      // Set before await: an error response cannot prove mouse-down was not delivered.
      pressed=true;
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',buttons:1,clickCount:1});
      const latest=await authorize();
      if (Math.abs(latest.x-point.x)>1 || Math.abs(latest.y-point.y)>1) throw Error('target-moved');
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',buttons:0,clickCount:1});pressed=false;
      return {ok:true,method:'chrome-input',focusEmulated:true,acceptance:'unconfirmed'};
    } catch {return {ok:false,reason:'chrome-input-failed'};}
    finally {
      if(attached || usingLease){
        if(keyPressed) {try {await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:0});}catch{}}
        if(pressed) {try {await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x:-1,y:-1,button:'left',buttons:0,clickCount:1});}catch{}}
        if(attached && focusEmulated) {try {await chrome.debugger.sendCommand(target,'Emulation.setFocusEmulationEnabled',{enabled:false});}catch{}}
        if(attached) {try {await chrome.debugger.detach(target);}catch{}}
      }
      busy.delete(id);
      deliveryDone();
      if (deliveries.get(id) === done) deliveries.delete(id);
    }
  }
  globalThis.CCApprovalBrowserInput=Object.freeze({click, ensureFocus, releaseFocus});
})();
