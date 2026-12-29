/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
/* Runs in Chrome's isolated extension world. No network requests. */
(() => {
  "use strict";
  function text(element) {
    return (element.innerText || element.textContent || "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
  }
  function label(button) {
    const clone = button.cloneNode(true);
    clone.querySelectorAll('kbd, [aria-hidden="true"], [data-shortcut]').forEach(node => node.remove());
    function clean(value) {
      return value.replace(/\s*(?:ctrl|control|cmd|command|⌘|⌃)\s*(?:\+?\s*(?:enter|return|↵|⏎))?\s*$/i, "").trim().toLowerCase();
    }
    const aria = clean(button.getAttribute("aria-label") || "");
    const plain = clean(text(clone));
    return [aria, plain].find(value => ["allow once", "always allow", "allow always", "deny"].includes(value)) || plain;
  }
  function visible(button, includeDisabled = false) {
    if (!includeDisabled && (button.disabled || button.getAttribute("aria-disabled") === "true")) return false;
    if (button.closest('[hidden], [inert], [aria-hidden="true"], fieldset[disabled], pre, code, textarea')) return false;
    for (let node = button; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.contentVisibility === "hidden" || style.visibility === "hidden" || style.display === "none" || style.opacity === "0" || (!includeDisabled && style.pointerEvents === "none")) return false;
    }
    if (typeof button.checkVisibility === "function" && !button.checkVisibility()) return false;
    return button.getClientRects().length > 0;
  }
  function context(button) {
    let node = button.parentElement;
    for (let depth = 0; node && depth < 9 && node !== document.body; depth++, node = node.parentElement) {
      const value = text(node);
      // Large tool payloads must not hide the approval heading or review gate.
      const heading = value.match(/^(Allow Claude to (?:use|run|execute|access)\b[^?]{1,180}\?)(?:\s|$)/i);
      if (!heading) continue;
      const buttons = [...node.querySelectorAll('button, [role="button"]')].filter(item => visible(item, true));
      if (buttons.length > 8) continue;
      if (!buttons.some(item => label(item) === "deny")) continue;
      const stable = node.cloneNode(true);
      stable.querySelectorAll('button, [role="button"]').forEach(item => item.remove());
      return {card: node, heading: heading[1], fingerprint: text(stable)};
    }
    return null;
  }
  function inspect(root = document) {
    const cards = new Map();
    let unrecognized = 0;
    const scrollGates = new Map();
    let approvalButtons = 0, notReady = 0, disabled = 0, notRendered = 0;
    for (const button of root.querySelectorAll('button, [role="button"]')) {
      const name = label(button);
      if (!["allow once", "always allow", "allow always"].includes(name)) continue;
      approvalButtons++;
      if (!visible(button)) {
        notReady++;
        if (button.disabled || button.getAttribute("aria-disabled") === "true") disabled++;
        if (!visible(button, true)) notRendered++;
        // Only the explicit Claude review gate permits scrolling inside a tool pane.
        if (visible(button, true)) {
          const gate = context(button);
          if (gate && (/Scroll through what Claude sent to allow it\./i.test(text(gate.card)) ||
              ((button.disabled || button.getAttribute("aria-disabled") === "true") && button.hasAttribute?.("data-approval-primary")))) scrollGates.set(gate.card, gate);
        }
        continue;
      }
      const found = context(button);
      if (!found) { unrecognized++; continue; }
      const group = cards.get(found.card) || {...found, once: null, always: null,
        hasOnce: [...found.card.querySelectorAll('button, [role="button"]')].some(item => label(item) === "allow once")};
      if (name === "allow once") group.once = button;
      else group.always = button;
      cards.set(found.card, group);
    }
    return {scrollGates: [...scrollGates.values()], prompts: [...cards.values()], unrecognized, approvalButtons, notReady, disabled, notRendered};
  }
  globalThis.CCApprovalCore = Object.freeze({inspect, label});
})();
