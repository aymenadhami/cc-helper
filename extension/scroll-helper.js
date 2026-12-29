/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
/* Prefer the nested conversation scroller, never a sidebar or SQL pane. */
(() => {
  "use strict";
  function ignored(element) {
    return Boolean(element.closest('aside, nav, [role="navigation"], [role="complementary"], pre, code, textarea, [contenteditable="true"], [hidden], [inert], [aria-hidden="true"]'));
  }
  function candidates() {
    const scope = document.querySelector('main, [role="main"]') || document.body;
    const elements = new Set([scope, ...scope.querySelectorAll('*')]);
    for (let node = scope.parentElement; node; node = node.parentElement) elements.add(node);
    if (document.scrollingElement) elements.add(document.scrollingElement);
    const width = globalThis.innerWidth || document.documentElement.clientWidth || 1024;
    const height = globalThis.innerHeight || document.documentElement.clientHeight || 768;
    const center = width / 2;
    const anchors = [...scope.querySelectorAll('button, [role="button"]')].filter(button => !ignored(button) && ['allow once', 'always allow', 'allow always'].includes(CCApprovalCore.label(button)));
    const choices = [];
    for (const element of elements) {
      if (ignored(element)) continue;
      if (!(element.clientHeight >= 120 && element.scrollHeight > element.clientHeight + 8)) continue;
      const style = getComputedStyle(element);
      const root = element === document.scrollingElement || element === document.documentElement || element === document.body;
      if (!root && !/auto|scroll|overlay/.test(style.overflowY || style.overflow || '')) continue;
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      const rect = element.getBoundingClientRect();
      const right = rect.right ?? rect.left + rect.width;
      const bottom = rect.bottom ?? rect.top + rect.height;
      if (rect.width < Math.min(320, width * 0.65) || rect.left > center || right < center || bottom < 100 || rect.top > height - 100) continue;
      let depth = 0;
      for (let n = element; n && n !== document.body; n = n.parentElement) depth++;
      let proximity = 0;
      for (const button of anchors) {
        let distance = 0;
        for (let n = button.parentElement; n; n = n.parentElement, distance++) {
          if (n === element) { proximity = Math.max(proximity, Math.max(1, 100 - distance)); break; }
        }
      }
      const visibleHeight = Math.max(0, Math.min(bottom, height) - Math.max(rect.top, 0));
      // A large outer page must not beat the inner pane containing the request.
      const score = proximity * 1e7 + (root ? -1e6 : 0) + depth * 1e6 + 100000 * visibleHeight * Math.min(rect.width, width) / Math.max(1, width * height);
      choices.push({element, score});
    }
    return choices.sort((a, b) => b.score - a.score);
  }
  function create() {
    let previousAt = -Infinity, minuteStart = 0, count = 0, previous = null;
    let reviewAt = -Infinity, reviewStart = 0, reviewCount = 0;
    let reviewKey = null, reviewDone = false, reviewed = null, reviewMoves = 0;
    let foregroundRecovery = 0;
    let detail = {reason: 'Not scanned yet.', attempts: 0, moves: 0};
    return {
      diagnostics() { return {...detail}; },
      seek(now) {
        if (now - previousAt < 1000) return false;
        if (now - minuteStart >= 60000) { minuteStart = now; count = 0; }
        if (count >= 12) { detail.reason = 'Scroll rate limit; waiting.'; return false; }
        const choices = candidates();
        if (!choices.length) { detail.reason = 'No eligible conversation scroller found.'; return false; }
        for (const {element} of choices) {
          const style = getComputedStyle(element);
          const bottom = style.flexDirection === 'column-reverse' ? 0 : Math.max(0, element.scrollHeight - element.clientHeight);
          const before = element.scrollTop;
          const atBottom = Math.abs(before - bottom) < 2;
          const unchanged = previous?.element === element && previous.height === element.scrollHeight;
          if (atBottom && unchanged && now - previousAt < 10000) return false;
          previousAt = now;
          previous = {element, height: element.scrollHeight};
          if (!atBottom) element.scrollTop = bottom;
          const after = element.scrollTop;
          const moved = Math.abs(after - before) >= 1;
          detail = {reason: moved ? 'Conversation moved.' : atBottom ? 'Already at the bottom; checked for lazy content.' : 'Scroll position did not change.', attempts: detail.attempts + 1, moves: detail.moves + Number(moved), scroller: element.tagName?.toLowerCase() + (element.getAttribute('role') ? `[role=${element.getAttribute('role')}]` : ''), before, after, height: element.scrollHeight, viewport: element.clientHeight, at: now};
          if (moved || atBottom) { count++; return moved; }
          // An apparent scroller that refuses the assignment is not success.
        }
        count++;
        return false;
      },
      resetReview() { reviewKey = null; reviewDone = false; reviewed = null; reviewMoves = 0; foregroundRecovery = 0; },
      review(card, now, requestKey = card) {
        if (requestKey !== reviewKey) { reviewKey = requestKey; reviewDone = false; reviewed = null; reviewMoves = 0; foregroundRecovery = 0; }
        // Reaching bottom may leave Claude's gate disabled even in a visible tab.
        // Give the unchanged pane one real two-phase scroll while visible. Each
        // phase runs on a separate scan; no synthetic events or button enabling.
        if (reviewed && Math.abs(reviewed.element.scrollTop - reviewed.after) >= 2) {
          reviewed = null; reviewDone = true; foregroundRecovery = 2;
          detail.reason = 'Manual pane movement detected; automatic review stopped.';
          return false;
        }
        if (reviewed && document.visibilityState === 'visible' &&
            (foregroundRecovery === 0 || foregroundRecovery === 1)) {
          if (now - reviewAt < 1000) return false;
          if (now - reviewStart >= 60000) { reviewStart = now; reviewCount = 0; }
          if (reviewCount >= 12) return false;
          const element = reviewed.element;
          if (element.isConnected === false) {reviewed = null; return false;}
          const reverse = getComputedStyle(element).flexDirection === 'column-reverse';
          const bottom = reverse ? 0 : Math.max(0, element.scrollHeight - element.clientHeight);
          const before = element.scrollTop;
          const phase = foregroundRecovery === 0 ? 'away' : 'bottom';
          element.scrollTop = phase === 'away' ? (reverse ? -Math.min(32, element.scrollHeight - element.clientHeight) : Math.max(0, bottom - 32)) : bottom;
          foregroundRecovery++; reviewAt = now; reviewCount++;
          const after = element.scrollTop, moved = Math.abs(after - before) >= 1;
          reviewed = {element, after, height: element.scrollHeight, hidden:false};
          detail = {reason:'Visible-tab review recovery: ' + phase + '.', attempts:detail.attempts + 1, moves:detail.moves + Number(moved), before, after, height:element.scrollHeight, viewport:element.clientHeight, at:now, review:true, recoveryPhase:phase, reviewStopped:foregroundRecovery === 2};
          return moved;
        }
        // Retry only when the same pane grows after our own completed move.
        // A manual position change ends automatic review for this request.
        if (reviewDone && reviewed && reviewMoves < 3 &&
            Math.abs(reviewed.element.scrollTop - reviewed.after) < 2 &&
            reviewed.element.scrollHeight > reviewed.height) reviewDone = false;
        // One native scroll per recognized request. Never fight manual scrolling,
        // repeatedly write the same position, or manufacture bubbling scroll events.
        if (reviewDone || now - reviewAt < 1000) return false;
        if (now - reviewStart >= 60000) { reviewStart = now; reviewCount = 0; }
        if (reviewCount >= 12) { detail.reason = 'Approval review scroll rate limit; waiting.'; return false; }
        const choices = [card, ...card.querySelectorAll('*')].filter(element => {
          if (element.clientHeight < 40 || element.scrollHeight <= element.clientHeight + 1) return false;
          const style = getComputedStyle(element);
          return /auto|scroll|overlay/.test(style.overflowY || style.overflow || '') &&
            style.display !== 'none' && style.visibility !== 'hidden';
        });
        // The card-level scroller includes the full request in the reported layout.
        // Otherwise choose one outermost inner scroller, not every nested code pane.
        const element = choices[0];
        if (!element) { detail.reason = 'Review notice found but no scrollable review pane; manual review needed.'; return false; }
        const style = getComputedStyle(element);
        const bottom = style.flexDirection === 'column-reverse' ? 0 : element.scrollHeight - element.clientHeight;
        const before = element.scrollTop;
        reviewAt = now; reviewCount++; reviewDone = true; reviewMoves++;
        if (Math.abs(before - bottom) >= 1) element.scrollTop = bottom;
        const after = element.scrollTop;
        reviewed = {element, after, height: element.scrollHeight, hidden:document.visibilityState === "hidden"};
        const moved = Math.abs(after - before) >= 1;
        detail = {reason: moved ? 'Review pane moved; waiting for gate, with one bounded up/down recheck available.' : 'Review pane already at bottom; no scroll or event sent.', attempts: detail.attempts + 1, moves: detail.moves + Number(moved), before, after, height: element.scrollHeight, viewport: element.clientHeight, at: now, review: true, reviewStopped: true};
        return moved;
      },
      reveal(button) {
        if (typeof button.scrollIntoView === 'function') button.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
      }
    };
  }
  globalThis.CCApprovalScroll = Object.freeze({create});
})();
