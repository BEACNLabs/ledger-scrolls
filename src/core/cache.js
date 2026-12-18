/* IndexedDB cache for immutable, SHA-256-verified scroll payloads.
   Only entries whose digest matched an on-chain commitment are stored, and
   every cached read is re-hashed locally via Web Crypto before returning.
   Mutable chain state (registries, tips, book entries) is NEVER cached here. */
var LSCache = (function () {
  var DB_NAME = "ls-scroll-cache-v1";
  var DB_VER = 1;
  var MAX_ENTRY_BYTES = 64 * 1024 * 1024;
  var dbPromise = null;

  function openDB() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "sha256" });
          if (!db.objectStoreNames.contains("pointers")) db.createObjectStore("pointers", { keyPath: "key" });
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (_) { resolve(null); }
    });
    return dbPromise;
  }

  function idbReq(r) {
    return new Promise(function (resolve) {
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { resolve(undefined); };
    });
  }

  async function digestHex(bytes) {
    var d = await crypto.subtle.digest("SHA-256", bytes);
    var a = new Uint8Array(d), out = "";
    for (var i = 0; i < a.length; i++) out += a[i].toString(16).padStart(2, "0");
    return out;
  }

  async function get(pointerKey, expectedSha) {
    try {
      var db = await openDB();
      if (!db) return null;
      var sha = expectedSha ? String(expectedSha).toLowerCase() : null;
      if (!sha && pointerKey) {
        var ptx = db.transaction("pointers", "readonly");
        var ptr = await idbReq(ptx.objectStore("pointers").get(pointerKey));
        sha = ptr && ptr.sha256;
      }
      if (!sha || !/^[0-9a-f]{64}$/.test(sha)) return null;
      var btx = db.transaction("blobs", "readonly");
      var rec = await idbReq(btx.objectStore("blobs").get(sha));
      if (!rec || !rec.bytes) return null;
      var bytes = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
      var got = await digestHex(bytes);
      if (got !== sha) {
        var dtx = db.transaction("blobs", "readwrite");
        dtx.objectStore("blobs").delete(sha);
        return null;
      }
      return {
        bytes: bytes,
        contentType: rec.contentType,
        verified: true,
        hash: sha,
        kindLabel: rec.kindLabel,
        pages: rec.pages,
        receipt: rec.receipt,
        fromCache: true
      };
    } catch (_) { return null; }
  }

  async function put(pointerKey, sha256, result) {
    try {
      if (!result || result.verified !== true || !result.bytes) return;
      var sha = String(sha256 || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(sha)) return;
      if (result.bytes.byteLength > MAX_ENTRY_BYTES) return;
      var db = await openDB();
      if (!db) return;
      var tx = db.transaction(["blobs", "pointers"], "readwrite");
      tx.objectStore("blobs").put({
        sha256: sha,
        bytes: result.bytes,
        contentType: result.contentType,
        kindLabel: result.kindLabel,
        pages: result.pages,
        receipt: result.receipt,
        savedAt: Date.now()
      });
      if (pointerKey) {
        tx.objectStore("pointers").put({ key: pointerKey, sha256: sha, savedAt: Date.now() });
      }
    } catch (_) {}
  }

  async function stats() {
    try {
      var db = await openDB();
      if (!db) return { count: 0, bytes: 0, supported: false };
      var tx = db.transaction("blobs", "readonly");
      var all = await idbReq(tx.objectStore("blobs").getAll());
      if (!Array.isArray(all)) return { count: 0, bytes: 0, supported: true };
      var bytes = 0;
      for (var i = 0; i < all.length; i++) bytes += (all[i].bytes && all[i].bytes.byteLength) || 0;
      return { count: all.length, bytes: bytes, supported: true };
    } catch (_) { return { count: 0, bytes: 0, supported: false }; }
  }

  async function clear() {
    try {
      var db = await openDB();
      if (!db) return false;
      var tx = db.transaction(["blobs", "pointers"], "readwrite");
      tx.objectStore("blobs").clear();
      tx.objectStore("pointers").clear();
      return await new Promise(function (resolve) {
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    } catch (_) { return false; }
  }

  return { get: get, put: put, stats: stats, clear: clear };
})();
