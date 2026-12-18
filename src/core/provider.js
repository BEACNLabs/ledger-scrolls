/* Shared Cardano read adapter — Koios CORS mirror + optional Blockfrost v0.
   Browsers cannot call api.koios.rest directly (missing CORS header), so the
   default uses a transparent CORS worker (recipe in tools/cors-mirror/).
   Users may set their own HTTPS mirror (ls.source / ls.source.preview) or a
   free Blockfrost project ID (ls.blockfrost / ls.blockfrost.preview). */
var LSProvider = (function () {
  var DEFAULT_KOIOS = {
    1: ["https://koios.beacn.workers.dev/api/v1"],
    0: ["https://koios.beacn.workers.dev/preview/api/v1"]
  };
  var BLOCKFROST_BASE = {
    1: "https://cardano-mainnet.blockfrost.io/api/v0",
    0: "https://cardano-preview.blockfrost.io/api/v0"
  };

  function lsGet(k) {
    try {
      var v = localStorage.getItem(k);
      return typeof v === "string" ? v : null;
    } catch (_) { return null; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, String(v)); return true; } catch (_) { return false; }
  }
  function lsDel(k) {
    try { localStorage.removeItem(k); } catch (_) {}
  }

  function mirrorKey(net) { return net === 0 ? "ls.source.preview" : "ls.source"; }
  function bfStorageKey(net) { return net === 0 ? "ls.blockfrost.preview" : "ls.blockfrost"; }

  function validateMirror(raw) {
    var v = String(raw || "").trim().replace(/\/+$/, "");
    if (!v) return { ok: true, value: "" };
    if (/^https?:\/\/(api|preview)\.koios\.rest([/?#]|$)/i.test(v)) {
      return { ok: false, error: "Direct Koios endpoints omit browser CORS headers. Deploy tools/cors-mirror/ (2 min), use an HTTPS CORS mirror, or enter a Blockfrost project ID below." };
    }
    var u;
    try { u = new URL(v); } catch (_) {
      return { ok: false, error: "Enter a valid HTTPS URL (for example, your deployed CORS worker URL)." };
    }
    if (u.protocol !== "https:") {
      return { ok: false, error: "Only HTTPS endpoints are allowed by this page’s security policy." };
    }
    return { ok: true, value: v };
  }

  function validateBlockfrost(net, raw) {
    var v = String(raw || "").trim();
    if (!v) return { ok: true, value: "" };
    var prefix = net === 0 ? "preview" : "mainnet";
    if (!/^[a-z]+[A-Za-z0-9]{16,80}$/.test(v)) {
      return { ok: false, error: "Blockfrost project IDs are alphanumeric (for example, " + prefix + "…)." };
    }
    if (v.slice(0, prefix.length) !== prefix) {
      return { ok: false, error: "This page is on " + prefix + "; expected a key starting with \"" + prefix + "\"." };
    }
    return { ok: true, value: v };
  }

  function sources(net) {
    var key = mirrorKey(net);
    var base = DEFAULT_KOIOS[net === 0 ? 0 : 1];
    var c = lsGet(key);
    if (c) {
      var chk = validateMirror(c);
      if (!chk.ok || !chk.value) { lsDel(key); c = null; }
      else c = chk.value;
    }
    return c ? [c].concat(base.filter(function (s) { return s !== c; })) : base.slice();
  }

  function blockfrostKey(net) {
    var key = bfStorageKey(net);
    var c = lsGet(key);
    if (!c) return null;
    var chk = validateBlockfrost(net, c);
    if (!chk.ok || !chk.value) { lsDel(key); return null; }
    return chk.value;
  }

  function activeLabel(net) {
    if (blockfrostKey(net)) return "blockfrost (" + (net === 0 ? "preview" : "mainnet") + ")";
    try { return new URL(sources(net)[0]).host; } catch (_) { return "mirror"; }
  }

  function combineSignal(extSignal, timeoutMs) {
    var ctrl = new AbortController();
    var timer = null;
    function onAbort() {
      if (timer) { clearTimeout(timer); timer = null; }
      try { ctrl.abort(extSignal && extSignal.reason ? extSignal.reason : new DOMException("Aborted", "AbortError")); }
      catch (_) { ctrl.abort(); }
    }
    if (extSignal) {
      if (extSignal.aborted) { onAbort(); return { signal: ctrl.signal, done: function () {} }; }
      extSignal.addEventListener("abort", onAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(function () {
        timer = null;
        try { ctrl.abort(new DOMException("Timed out", "TimeoutError")); }
        catch (_) { ctrl.abort(); }
      }, timeoutMs);
    }
    return {
      signal: ctrl.signal,
      done: function () {
        if (timer) { clearTimeout(timer); timer = null; }
        if (extSignal) extSignal.removeEventListener("abort", onAbort);
      }
    };
  }

  function sleepAbortable(ms, signal) {
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
      var t = setTimeout(function () {
        if (signal) signal.removeEventListener("abort", onA);
        resolve();
      }, ms);
      function onA() { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }
      if (signal) signal.addEventListener("abort", onA, { once: true });
    });
  }

  async function pMap(items, limit, fn, signal) {
    var out = new Array(items.length);
    var next = 0;
    var n = Math.max(1, Math.min(limit || 4, items.length || 1));
    async function worker() {
      while (next < items.length) {
        if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
        var idx = next++;
        out[idx] = await fn(items[idx], idx);
      }
    }
    var workers = [];
    for (var i = 0; i < n; i++) workers.push(worker());
    await Promise.all(workers);
    return out;
  }

  function hexAscii(h) {
    h = String(h || "");
    if (!h || h.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(h)) return "";
    try {
      var b = new Uint8Array(h.length / 2);
      for (var i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
      return new TextDecoder("utf-8", { fatal: true }).decode(b);
    } catch (_) { return ""; }
  }

  /* Translate the small set of Koios read calls used by this site into
     Blockfrost v0 calls so users can supply a free CORS-enabled API key. */
  async function blockfrostCall(net, key, path, body, opts) {
    var base = BLOCKFROST_BASE[net === 0 ? 0 : 1];
    var timeoutMs = (opts && opts.timeoutMs) || 20000;
    var extSig = opts && opts.signal;
    async function bfGet(ep, allow404) {
      var last;
      for (var a = 0; a < 3; a++) {
        var cs = combineSignal(extSig, timeoutMs);
        try {
          var r = await fetch(base + ep, { headers: { project_id: key }, signal: cs.signal });
          cs.done();
          if (allow404 && r.status === 404) return null;
          if (!r.ok) { var e = new Error("Blockfrost HTTP " + r.status); e.status = r.status; throw e; }
          return await r.json();
        } catch (err) {
          cs.done();
          if (extSig && extSig.aborted) throw err;
          last = err;
          var tr = err.name === "TimeoutError" || !err.status || err.status === 429 || err.status >= 500;
          if (!tr || a === 2) throw last;
          await sleepAbortable(350 * Math.pow(2, a), extSig);
        }
      }
      throw last;
    }
    async function bfPages(epBase, maxPages, extraQuery) {
      var all = [], page = 1, cap = maxPages || 50;
      while (page <= cap) {
        var sep = epBase.indexOf("?") >= 0 ? "&" : "?";
        var q = sep + "count=100&page=" + page + (extraQuery ? "&" + extraQuery : "");
        var rows = await bfGet(epBase + q, true);
        if (!Array.isArray(rows) || !rows.length) break;
        all = all.concat(rows);
        if (rows.length < 100) break;
        page++;
      }
      return all;
    }
    var metaMemo = {};
    async function txMeta(txh) {
      if (txh in metaMemo) return metaMemo[txh];
      var rows = await bfGet("/txs/" + txh + "/metadata", true);
      var obj = {};
      if (Array.isArray(rows)) {
        for (var i = 0; i < rows.length; i++) obj[String(rows[i].label)] = rows[i].json_metadata;
      }
      metaMemo[txh] = obj;
      return obj;
    }

    if (opts && opts.onLog) opts.onLog("q", "BLOCKFROST " + path);

    if (path === "/tip") {
      var blk = await bfGet("/blocks/latest");
      return [{ abs_slot: blk.slot, epoch_no: blk.epoch, block_no: blk.height }];
    }
    if (path.indexOf("/epoch_params") === 0) {
      var ep = await bfGet("/epochs/latest/parameters");
      return [{
        min_fee_a: Number(ep.min_fee_a),
        min_fee_b: Number(ep.min_fee_b),
        coins_per_utxo_size: String(ep.coins_per_utxo_size || ep.coins_per_utxo_word || "4310"),
        max_tx_size: Number(ep.max_tx_size || 16384)
      }];
    }
    if (path === "/utxo_info") {
      var refs = (body && body._utxo_refs) || [];
      var txSet = {}, uniq = [];
      refs.forEach(function (rf) { var h = rf.split("#")[0]; if (!txSet[h]) { txSet[h] = 1; uniq.push(h); } });
      var byTx = {};
      await pMap(uniq, 6, async function (h) { byTx[h] = await bfGet("/txs/" + h + "/utxos", true); }, extSig);
      var out = [];
      refs.forEach(function (rf) {
        var parts = rf.split("#"), h = parts[0], ix = Number(parts[1]);
        var u = byTx[h]; if (!u || !Array.isArray(u.outputs)) return;
        var o = u.outputs.find(function (x) { return Number(x.output_index) === ix; });
        if (!o) return;
        out.push({
          tx_hash: h, tx_index: ix, address: o.address,
          payment_addr: { bech32: o.address },
          is_spent: Boolean(o.consumed_by_tx),
          inline_datum: o.inline_datum ? { bytes: o.inline_datum } : null
        });
      });
      return out;
    }
    if (path === "/tx_metadata") {
      var hashes = (body && body._tx_hashes) || [];
      return await pMap(hashes, 6, async function (h) {
        return { tx_hash: h, metadata: await txMeta(h) };
      }, extSig);
    }
    if (path === "/tx_info") {
      var ths = (body && body._tx_hashes) || [];
      return (await pMap(ths, 6, async function (h) {
        var t = await bfGet("/txs/" + h, true);
        if (!t) return null;
        var u = await bfGet("/txs/" + h + "/utxos", true);
        return {
          tx_hash: h, block_height: t.block_height, block_time: t.block_time,
          inputs: ((u && u.inputs) || []).map(function (i) {
            return { payment_addr: { bech32: i.address }, tx_hash: i.tx_hash, tx_index: i.output_index };
          }),
          outputs: ((u && u.outputs) || []).map(function (o) {
            var ada = (o.amount || []).find(function (a) { return a.unit === "lovelace"; });
            return { payment_addr: { bech32: o.address }, value: ada ? String(ada.quantity) : "0" };
          })
        };
      }, extSig)).filter(Boolean);
    }
    if (path === "/asset_info") {
      var list = (body && body._asset_list) || [];
      return (await pMap(list, 6, async function (pair) {
        var pol = pair[0], nm = pair[1] || "";
        var a = await bfGet("/assets/" + pol + nm, true);
        if (!a) return null;
        var md = a.initial_mint_tx_hash ? await txMeta(a.initial_mint_tx_hash) : {};
        return {
          policy_id: a.policy_id, asset_name: a.asset_name || "",
          asset_name_ascii: hexAscii(a.asset_name || ""),
          fingerprint: a.fingerprint, total_supply: String(a.quantity),
          minting_tx_hash: a.initial_mint_tx_hash,
          minting_tx_metadata: md
        };
      }, extSig)).filter(Boolean);
    }
    if (path === "/policy_asset_list") {
      var p = body && body._asset_policy;
      var rows = await bfPages("/assets/policy/" + p, 100);
      return rows.map(function (x) {
        return { asset_name: String(x.asset || "").slice(56), total_supply: String(x.quantity || "0") };
      });
    }
    if (path === "/asset_addresses") {
      var unit = String(body._asset_policy || "") + String(body._asset_name || "");
      var rows = await bfGet("/assets/" + unit + "/addresses", true) || [];
      return await pMap(rows.slice(0, 20), 6, async function (r) {
        var ad = await bfGet("/addresses/" + r.address, true);
        return { payment_address: r.address, stake_address: ad && ad.stake_address, quantity: String(r.quantity) };
      }, extSig);
    }
    if (path === "/account_assets") {
      var stakes = (body && body._stake_addresses) || [];
      var res = [];
      for (var s = 0; s < stakes.length; s++) {
        var rows = await bfPages("/accounts/" + stakes[s] + "/addresses/assets", 12);
        rows.forEach(function (x) {
          if (x.unit && x.unit !== "lovelace") {
            res.push({ policy_id: x.unit.slice(0, 56), asset_name: x.unit.slice(56), quantity: String(x.quantity) });
          }
        });
      }
      return res;
    }
    if (path === "/address_info") {
      var addrs = (body && body._addresses) || [];
      return (await pMap(addrs, 6, async function (addr) {
        var ad = await bfGet("/addresses/" + addr, true);
        return ad ? { address: addr, stake_address: ad.stake_address } : null;
      }, extSig)).filter(Boolean);
    }
    if (path === "/address_txs") {
      var addrs2 = (body && body._addresses) || [];
      var seen = {}, allTxs = [];
      for (var ai = 0; ai < addrs2.length; ai++) {
        var rows = await bfPages("/addresses/" + addrs2[ai] + "/transactions", 10, "order=desc");
        rows.forEach(function (t) {
          if (!seen[t.tx_hash]) {
            seen[t.tx_hash] = 1;
            allTxs.push({ tx_hash: t.tx_hash, block_height: t.block_height, block_time: t.block_time });
          }
        });
      }
      return allTxs;
    }
    if (path === "/asset_txs") {
      var unit2 = String(body._asset_policy || "") + String(body._asset_name || "");
      var rows2 = await bfPages("/assets/" + unit2 + "/transactions", 20);
      return rows2.map(function (t) {
        return { tx_hash: t.tx_hash, block_height: t.block_height, block_time: t.block_time };
      });
    }
    if (path === "/script_info") {
      var shs = (body && body._script_hashes) || [];
      return (await pMap(shs, 6, async function (sh) {
        var sc = await bfGet("/scripts/" + sh, true);
        if (!sc) return null;
        var js = sc.type === "timelock" ? await bfGet("/scripts/" + sh + "/json", true) : null;
        return { script_hash: sh, type: sc.type, value: js ? js.json : null };
      }, extSig)).filter(Boolean);
    }
    if (path === "/tx_status") {
      var stHashes = (body && body._tx_hashes) || [];
      var latest = await bfGet("/blocks/latest", true);
      var tipH = latest && Number(latest.height) || 0;
      return await pMap(stHashes, 6, async function (h) {
        var t = await bfGet("/txs/" + h, true);
        var conf = t && t.block_height && tipH ? Math.max(1, tipH - Number(t.block_height) + 1) : 0;
        return { tx_hash: h, num_confirmations: conf };
      }, extSig);
    }
    var unsup = new Error("BLOCKFROST_UNSUPPORTED");
    unsup.unsupported = true;
    throw unsup;
  }

  async function request(net, path, body, opts) {
    opts = opts || {};
    var extSig = opts.signal;
    if (extSig && extSig.aborted) throw new DOMException("Aborted", "AbortError");
    var timeoutMs = opts.timeoutMs || 20000;
    var lastErr;

    var bfKey = opts.prefer === "koios" ? null : blockfrostKey(net);
    if (bfKey) {
      try {
        var bfRes = await blockfrostCall(net, bfKey, path, body, opts);
        if (opts.onSource) opts.onSource("blockfrost", "ok");
        return bfRes;
      } catch (e) {
        if (extSig && extSig.aborted) throw e;
        if (!e.unsupported) {
          lastErr = e;
          if (opts.onLog) opts.onLog("er", "  blockfrost → " + (e.message || e) + " (falling back to Koios mirror)");
        }
      }
    }

    var list = sources(net);
    for (var i = 0; i < list.length; i++) {
      var base = list[i];
      for (var attempt = 0; attempt < 3; attempt++) {
        if (extSig && extSig.aborted) throw new DOMException("Aborted", "AbortError");
        if (opts.onLog && !attempt) opts.onLog("q", (body == null ? "GET " : "POST ") + base + path);
        var cs = combineSignal(extSig, timeoutMs);
        try {
          var init = body == null
            ? { method: opts.method || "GET", signal: cs.signal }
            : { method: opts.method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: cs.signal };
          var r = await fetch(base + path, init);
          cs.done();
          if (!r.ok) { var he = new Error("HTTP " + r.status + " from " + base); he.status = r.status; throw he; }
          if (opts.onSource) { try { opts.onSource(new URL(base).host, "ok"); } catch (_) {} }
          return await r.json();
        } catch (e) {
          cs.done();
          if (extSig && extSig.aborted) throw new DOMException("Aborted", "AbortError");
          lastErr = e;
          var transient = e.name === "TimeoutError" || !e.status || e.status === 429 || e.status >= 500;
          if (!transient || attempt === 2) {
            if (opts.onLog) opts.onLog("er", "  " + base + " → " + (e.message || e));
            break;
          }
          if (opts.onLog) opts.onLog("er", "  " + base + " → " + (e.message || e) + " (retrying)");
          await sleepAbortable(400 * Math.pow(2, attempt), extSig);
        }
      }
    }
    throw lastErr || new Error("chain API unreachable — configure a custom Koios mirror or Blockfrost key at ./index.html#anchors");
  }

  async function testConnection(net) {
    var t0 = Date.now(), src = activeLabel(net);
    try {
      var rows = await request(net, "/tip", null, {
        timeoutMs: 12000,
        onSource: function (s) { src = s; }
      });
      var tip = rows && rows[0];
      if (!tip || !tip.abs_slot) throw new Error("unexpected /tip response");
      return { ok: true, source: src, latencyMs: Date.now() - t0, epoch: tip.epoch_no, slot: tip.abs_slot };
    } catch (e) {
      return { ok: false, source: src, latencyMs: Date.now() - t0, error: String(e.message || e) };
    }
  }

  return {
    DEFAULT_KOIOS: DEFAULT_KOIOS,
    lsGet: lsGet, lsSet: lsSet, lsDel: lsDel,
    mirrorKey: mirrorKey, bfStorageKey: bfStorageKey,
    validateMirror: validateMirror, validateBlockfrost: validateBlockfrost,
    sources: sources, blockfrostKey: blockfrostKey, activeLabel: activeLabel,
    request: request, testConnection: testConnection, pMap: pMap
  };
})();
