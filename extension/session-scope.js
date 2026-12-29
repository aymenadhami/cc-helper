/* CC Helper - developed by Aymen Adhami (https://github.com/aymenadhami)
   USE AT YOUR OWN RISK. Provided as is, without warranty. See README.md. */
/* Session identity comes from its explicit URL path, not query/hash UI state. */
(() => {
  'use strict';
  function key(value) {
    try {
      const u=new URL(value);
      const path=u.pathname.replace(/\/$/,'');
      if (u.origin==='https://claude.ai' && /^\/code\/(?:session_[A-Za-z0-9_-]+|session\/[A-Za-z0-9_-]+)$/.test(path)) return u.origin+path;
      // Unknown route formats retain the previous exact URL restriction.
      return u.href;
    } catch {return null;}
  }
  function same(a,b) {const left=key(a),right=key(b);return left!==null && left===right;}
  function difference(a,b) {
    try {const x=new URL(a),y=new URL(b);return {originChanged:x.origin!==y.origin,pathChanged:x.pathname!==y.pathname,queryChanged:x.search!==y.search,hashChanged:x.hash!==y.hash};}
    catch{return {invalidUrl:true};}
  }
  globalThis.CCApprovalScope=Object.freeze({same,difference});
})();
