/* BlueBubbles Glasses: read and answer your iMessages on Meta Ray-Ban Display, through the BlueBubbles server on
   your Mac. The pairing link carries this device's key (#t=) and the gist that holds the Mac's current address
   (#g=); both stay on this device. The BlueBubbles password never comes here.
   Neural Band: swipe = arrow keys (move / scroll), pinch = Enter (select), middle pinch = Back. */
(function () {
  "use strict";
  const $app = document.getElementById("app"), $banner = document.getElementById("banner");
  const LS = {
    get(k, d) { try { const v = localStorage.getItem("bbg." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("bbg." + k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem("bbg." + k); } catch {} },
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- settings ----------
  const CHOICES = {
    size: [["s", "Small"], ["m", "Medium"], ["l", "Large"], ["xl", "Extra large"]],
    dim: [["black", "See-through"], ["cover1", "Cover: light"], ["cover2", "Cover: strong"]],
  };
  const DEFAULT_QUICK = ["👍", "OK", "On my way", "Can't talk now, I'll text you soon", "Sounds good!", "Love you"];
  const prefs = Object.assign({ size: "m", dim: "black", quick: DEFAULT_QUICK }, LS.get("prefs", {}));
  const applyPrefs = () => { document.documentElement.dataset.size = prefs.size; document.documentElement.dataset.dim = prefs.dim; };
  const savePrefs = () => { LS.set("prefs", prefs); applyPrefs(); };
  applyPrefs();
  const label = (k) => (CHOICES[k].find((c) => c[0] === prefs[k]) || CHOICES[k][0])[1];
  const cycle = (k) => { const i = CHOICES[k].findIndex((c) => c[0] === prefs[k]); prefs[k] = CHOICES[k][(i + 1) % CHOICES[k].length][0]; savePrefs(); };

  // ---------- pairing ----------
  (function pair() {
    const s = location.href, out = {};
    for (const part of [s.split("#")[1] || "", (s.split("?")[1] || "").split("#")[0]]) {
      const p = new URLSearchParams(part);
      for (const k of ["t", "g", "api"]) if (p.get(k)) out[k] = p.get(k);
    }
    if (!out.t) return;
    LS.set("token", out.t);
    if (out.g) LS.set("gist", out.g);
    if (out.api) LS.set("api", out.api); else LS.del("api");
    history.replaceState(null, "", location.pathname); // key out of the address bar
  })();

  // ---------- talking to the Mac ----------
  let API = LS.get("api", null), lastLookup = 0, online = null;
  async function lookup() {
    const g = LS.get("gist");
    if (!g || Date.now() - lastLookup < 15000) return API;
    lastLookup = Date.now();
    try {
      const r = await fetch("https://api.github.com/gists/" + encodeURIComponent(g), { cache: "no-store" });
      const e = JSON.parse((await r.json()).files["endpoint.json"].content);
      const u = String(e.url || "").replace(/\/$/, "");
      if (/^https:\/\/[^/]+$/.test(u)) { API = u; LS.set("api", API); }
    } catch {}
    return API;
  }
  async function api(path, opts = {}) {
    if (!LS.get("token")) throw Object.assign(new Error("Not paired"), { auth: true });
    if (!API) await lookup();
    if (!API) { setOnline(false); throw new Error("Looking for your Mac..."); }
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), opts.timeout || 20000);
    try {
      const r = await fetch(API + path, {
        method: opts.body ? "POST" : "GET", signal: ctrl.signal,
        headers: Object.assign({ Authorization: "Bearer " + LS.get("token", "") }, opts.body ? { "Content-Type": "application/json" } : {}),
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { setOnline(false); throw Object.assign(new Error("This device's key doesn't match your Mac. Scan the QR code again."), { auth: true }); }
      if (r.status === 429) { setOnline(false); throw new Error("Too many wrong keys. Retrying..."); }
      if (!r.ok) throw new Error(j.error || "Error " + r.status);
      setOnline(true);
      return j;
    } catch (e) {
      if (!e.auth && (e.name === "AbortError" || e instanceof TypeError)) { setOnline(false); lookup(); }
      throw e;
    } finally { clearTimeout(timer); }
  }
  function setOnline(on) {
    if (on === online) return;
    online = on;
    const d = document.querySelector(".conn");
    if (d) d.className = "dot conn " + (on ? "ok" : "bad");
  }
  let bannerTimer = null;
  function banner(text, ms = 3000) {
    $banner.textContent = text; $banner.classList.add("on");
    clearTimeout(bannerTimer); bannerTimer = setTimeout(() => $banner.classList.remove("on"), ms);
  }

  // ---------- state ----------
  const S = { chats: [], loaded: false, error: null, latest: 0 };
  const stack = [{ type: "list" }];
  const top = () => stack[stack.length - 1];
  let chat = null; // { id, name, group, messages, more, oldest, draft, sending, error }
  const seen = LS.get("seen", {});
  const markSeen = (id) => { seen[id] = Date.now(); LS.set("seen", seen); };
  const unread = (c) => !c.fromMe && c.at > (seen[c.id] || LS.get("firstRun", 0));
  if (!LS.get("firstRun")) LS.set("firstRun", Date.now() - 6 * 3600e3); // on first use, only the last few hours count as new

  // ---------- focus: rows of focusables, like a TV remote ----------
  const focusKey = {};
  function groups() {
    const out = [], byRow = new Map();
    for (const e of $app.querySelectorAll("[data-f]")) {
      if (!e.offsetParent && e !== document.activeElement) continue;
      const row = e.closest("[data-row]") || e;
      let g = byRow.get(row);
      if (!g) { g = []; byRow.set(row, g); out.push(g); }
      g.push(e);
    }
    return out;
  }
  const cx = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
  function focusEl(e, dir) {
    if (!e) return;
    e.focus({ preventScroll: true });
    const sc = e.closest(".scroll");
    if (sc) {
      const r = e.getBoundingClientRect(), v = sc.getBoundingClientRect();
      if (r.height > v.height - 16) sc.scrollTop += dir === "up" ? r.bottom - v.bottom + 8 : r.top - v.top - 8;
      else if (r.top < v.top + 4) sc.scrollTop -= v.top - r.top + 8;
      else if (r.bottom > v.bottom - 4) sc.scrollTop += r.bottom - v.bottom + 8;
    }
    if (e.closest(".chips")) e.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (e.dataset.k) focusKey[top().type] = e.dataset.k;
  }
  function move(dir) {
    const gs = groups();
    if (!gs.length) return;
    const cur = document.activeElement, gi = gs.findIndex((g) => g.includes(cur));
    if (gi < 0) return focusEl(top().type === "chat" ? lastMsg() || gs[gs.length - 1][0] : gs[0][0], dir);
    const g = gs[gi], ci = g.indexOf(cur);
    if (dir === "right" && top().type === "chat" && cur.closest(".scroll")) { const box = $app.querySelector('[data-k="in"]'); if (box) return focusEl(box, dir); } // swipe right: reply box
    if (dir === "left" || dir === "right") return focusEl(g[ci + (dir === "right" ? 1 : -1)], dir);
    const sc = cur.closest(".scroll");
    if (sc && g.length === 1) { // long messages: scroll through them before moving on
      const r = cur.getBoundingClientRect(), v = sc.getBoundingClientRect();
      if (dir === "down" && r.bottom > v.bottom + 6) { sc.scrollTop += Math.min(v.height * 0.7, r.bottom - v.bottom + 8); return; }
      if (dir === "up" && r.top < v.top - 6) { sc.scrollTop -= Math.min(v.height * 0.7, v.top - r.top + 8); return; }
    }
    const ng = gs[gi + (dir === "down" ? 1 : -1)];
    if (!ng) return;
    const x = cx(cur);
    focusEl(ng.reduce((a, b) => (Math.abs(cx(b) - x) < Math.abs(cx(a) - x) ? b : a)), dir);
  }
  const lastMsg = () => { const all = $app.querySelectorAll(".scroll .b[data-f]"); return all[all.length - 1] || null; };
  function restoreFocus(fallback) {
    const k = focusKey[top().type], byKey = k && $app.querySelector(`[data-k="${CSS.escape(k)}"]`);
    focusEl(byKey || (fallback && $app.querySelector(fallback)) || $app.querySelector("[data-f]"));
  }

  // ---------- keys and Back ----------
  const KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  document.addEventListener("keydown", (e) => {
    const t = e.target, inInput = t && t.tagName === "INPUT";
    if (e.key === "Unidentified") return;
    if (KEYS[e.key] && !(inInput && t.value && (e.key === "ArrowLeft" || e.key === "ArrowRight"))) { e.preventDefault(); move(KEYS[e.key]); return; }
    if (e.key === "Enter") {
      if (inInput) { if (t.value.trim()) { e.preventDefault(); takeInput(t); } return; } // typed on a keyboard
      if (t && t.tagName === "BUTTON") return; // native click
      if (t && t.dataset && t.dataset.k) { e.preventDefault(); activate(t); }
      return;
    }
    if (e.key === "Escape" || e.key === "GoBack" || e.key === "BrowserBack" || (e.key === "Backspace" && !(inInput && t.value))) { e.preventDefault(); back(); }
  });
  let guarded = false;
  function guard() { if (stack.length > 1 && !guarded) { try { history.pushState({ bbg: 1 }, ""); guarded = true; } catch {} } }
  window.addEventListener("popstate", () => { guarded = false; back(true); });
  function back(fromHistory) {
    if (stack.length <= 1) return;
    if (!fromHistory && guarded) { guarded = false; history.back(); return; }
    if (top().type === "chat") chat = null;
    stack.pop();
    render();
    if (top().type === "list") loadList();
    guard();
    requestAnimationFrame(() => setTimeout(() => { if (!$app.contains(document.activeElement)) restoreFocus(); }, 0));
  }
  function go(screen) { stack.push(screen); render(); guard(); }

  $app.addEventListener("click", (e) => { const t = e.target.closest("[data-k]"); if (t && t.tagName !== "INPUT") activate(t); });
  $app.addEventListener("change", (e) => { if (e.target.dataset.k === "in") takeInput(e.target); });

  // ---------- time ----------
  function when(ms) {
    if (!ms) return "";
    const d = new Date(ms), now = new Date(), days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
    if (days === 0) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (days === 1) return "Yesterday";
    if (days < 7) return d.toLocaleDateString([], { weekday: "long" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  const dayLabel = (ms) => { const w = when(ms); return /\d:\d\d/.test(w) ? "Today" : w; };

  // ---------- screens ----------
  function render() {
    const t = top().type;
    const html = !LS.get("token") ? renderPair() : t === "list" ? renderList() : t === "chat" ? renderChat() : renderSettings();
    $app.innerHTML = html;
    if (t === "chat") { const sc = $app.querySelector(".scroll"); if (sc) sc.scrollTop = sc.scrollHeight; }
    if (t === "chat") { const d = chat && chat.draft ? $app.querySelector('[data-k="send"]') : lastMsg(); focusEl(d || $app.querySelector('[data-k="in"]')); }
    else restoreFocus();
  }
  const conn = () => `<span class="dot conn ${online === false ? "bad" : "ok"}"></span>`;

  function renderPair() {
    return `<div class="top"><div class="title">Messages</div></div>
      <div class="scroll"><div class="empty">This device isn't paired yet.<br><br>Scan the BlueBubbles Glasses QR code from your Mac with your iPhone camera, then tap Install.</div></div>`;
  }

  function renderList() {
    let body;
    if (!S.loaded) body = `<div class="empty">${S.error ? esc(S.error) : "Loading your messages..."}</div>`;
    else if (!S.chats.length) body = `<div class="empty">No conversations yet.</div>`;
    else body = S.chats.map((c) => `<button class="card${unread(c) ? " unread" : ""}" data-f data-k="c:${esc(c.id)}">
        <span class="l1"><span class="nm">${esc(c.name)}</span><span class="tm">${esc(when(c.at))}</span></span>
        <span class="pv">${c.fromMe ? "You: " : ""}${esc(c.preview || " ")}</span></button>`).join("");
    return `<div class="top" data-row><div class="title">Messages</div>${conn()}<button class="pill" data-f data-k="settings">Settings</button></div>
      <div class="scroll">${body}${S.loaded && S.error ? `<div class="help">${esc(S.error)}</div>` : ""}</div>`;
  }

  function renderMessages() {
    if (!chat.messages) return `<div class="empty">${chat.error ? esc(chat.error) : "Loading..."}</div>`;
    let out = chat.more ? `<button class="pill older" data-f data-k="older">Show earlier messages</button>` : "", lastDay = "", lastFrom = null;
    chat.messages.forEach((m, i) => {
      const day = dayLabel(m.at);
      if (day !== lastDay) { out += `<div class="day">${esc(day)} ${esc(new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</div>`; lastDay = day; lastFrom = null; }
      const from = m.from && m.from !== lastFrom ? `<div class="from">${esc(m.from)}</div>` : "";
      lastFrom = m.from;
      const body = (m.text ? esc(m.text) : "") + (m.attach ? `${m.text ? "<br>" : ""}<span class="att">[${esc(m.attach)}]</span>` : "");
      const isLast = i === chat.messages.length - 1;
      const st = m.failed ? `<div class="st err">Not delivered</div>` : isLast && m.fromMe ? `<div class="st">${m.pending ? "Sending..." : m.read ? "Read" : m.delivered ? "Delivered" : "Sent"}</div>` : "";
      out += `<div class="m${m.fromMe ? " me" : ""}">${from}<div class="b" data-f data-k="m:${esc(m.id)}" tabindex="-1">${body}</div>${st}</div>`;
    });
    return out || `<div class="empty">No messages yet.</div>`;
  }
  function renderCompose() {
    if (chat.draft) {
      return `<div class="draft"><span class="lbl">YOUR REPLY</span>${esc(chat.draft)}</div>
        <div class="acts" data-row><button class="btn go" data-f data-k="send">${chat.sending ? "Sending..." : "Send"}</button><button class="btn" data-f data-k="clear">Clear</button></div>
        <input class="in" type="text" data-f data-k="in" autocomplete="off" placeholder="Add more (write or speak)">`;
    }
    return `<div class="chips" data-row>${prefs.quick.map((q, i) => `<button class="chip" data-f data-k="q:${i}">${esc(q)}</button>`).join("")}</div>
      <input class="in" type="text" data-f data-k="in" autocomplete="off" placeholder="Reply (write or speak)">`;
  }
  function renderChat() {
    return `<div class="top"><div class="title">${esc(chat.name || "")}</div>${conn()}</div>
      <div class="scroll" id="msgs">${renderMessages()}</div><div class="compose" id="compose">${renderCompose()}</div>`;
  }
  // Update one part of the chat screen without losing what you're doing elsewhere on it.
  function refreshMessages() {
    const sc = document.getElementById("msgs");
    if (!sc || top().type !== "chat") return;
    const f = document.activeElement, k = f && sc.contains(f) ? f.dataset.k : null;
    const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
    sc.innerHTML = renderMessages();
    if (atBottom || !k) sc.scrollTop = sc.scrollHeight;
    if (chat && chat.messages && !chat.shown) { chat.shown = true; if (!chat.draft) return focusEl(lastMsg() || $app.querySelector('[data-k="in"]')); } // first load: start on the newest message
    if (k) { const e = sc.querySelector(`[data-k="${CSS.escape(k)}"]`); if (e) e.focus({ preventScroll: true }); }
    else if (!$app.contains(document.activeElement)) focusEl(lastMsg());
  }
  function refreshCompose(focusSel) {
    const c = document.getElementById("compose");
    if (!c || top().type !== "chat") return;
    const sc = document.getElementById("msgs"), atBottom = sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
    c.innerHTML = renderCompose();
    if (atBottom) sc.scrollTop = sc.scrollHeight;
    focusEl(c.querySelector(focusSel) || c.querySelector('[data-k="in"]'));
  }

  function renderSettings() {
    return `<div class="top"><div class="title">Settings</div></div><div class="scroll">
      <button class="row" data-f data-k="set:size"><span class="k">Text size</span><span class="v">${esc(label("size"))}</span></button>
      <button class="row" data-f data-k="set:dim"><span class="k">Background</span><span class="v">${esc(label("dim"))}</span></button>
      <div class="help">Quick replies: tap one, then Send. Nothing is sent until you tap Send.</div>
      <button class="row" data-f data-k="unpair"><span class="k">Unpair this device</span><span class="v">${unpairArmed ? "Tap again to confirm" : ""}</span></button>
    </div>`;
  }
  let unpairArmed = false;

  // ---------- actions ----------
  function activate(t) {
    const k = t.dataset.k || "";
    if (k.startsWith("c:")) return openChat(k.slice(2));
    if (k === "settings") return go({ type: "settings" });
    if (k.startsWith("set:")) { cycle(k.slice(4)); render(); return; }
    if (k === "unpair") {
      if (!unpairArmed) { unpairArmed = true; render(); setTimeout(() => { unpairArmed = false; }, 4000); return; }
      ["token", "gist", "api"].forEach(LS.del); location.reload(); return;
    }
    if (!chat) return;
    if (k.startsWith("q:")) { chat.draft = prefs.quick[+k.slice(2)]; refreshCompose('[data-k="send"]'); return; }
    if (k === "clear") { chat.draft = ""; refreshCompose(); return; }
    if (k === "send") return sendDraft();
    if (k === "older") return loadOlder();
  }
  // Text from the glasses (handwriting, voice or keyboard) is added to the draft, so you can write in pieces.
  function takeInput(input) {
    const v = input.value.trim();
    input.value = "";
    if (!v || !chat) return;
    chat.draft = chat.draft ? chat.draft + " " + v : v;
    refreshCompose('[data-k="send"]');
  }
  async function sendDraft() {
    if (!chat || !chat.draft || chat.sending) return;
    const c = chat, text = c.draft;
    c.sending = true; refreshCompose('[data-k="send"]');
    const temp = { id: "tmp-" + Date.now(), at: Date.now(), fromMe: true, text, pending: true };
    c.messages = (c.messages || []).concat(temp);
    refreshMessages();
    try {
      await api(`/api/chats/${encodeURIComponent(c.id)}/send`, { body: { text }, timeout: 30000 });
      c.draft = ""; banner("Sent");
    } catch (e) {
      c.messages = c.messages.filter((m) => m !== temp);
      banner(e.auth ? e.message : "Couldn't send. Your reply is still here.", 4000);
    }
    c.sending = false;
    if (chat === c) { refreshCompose(c.draft ? '[data-k="send"]' : '[data-k="in"]'); loadChat(); }
  }

  // ---------- loading ----------
  async function loadList() {
    try {
      const j = await api("/api/chats?limit=30");
      S.chats = j.chats; S.loaded = true; S.error = null; S.latest = Math.max(S.latest, j.latest || 0);
    } catch (e) { S.error = e.message; if (e.auth) S.loaded = false; }
    if (top().type === "list") {
      const f = document.activeElement, k = f && f.dataset ? f.dataset.k : null;
      render();
      if (k) { const e = $app.querySelector(`[data-k="${CSS.escape(k)}"]`); if (e) focusEl(e); }
    }
  }
  function openChat(id) {
    const c = S.chats.find((x) => x.id === id) || { id, name: "" };
    chat = { id, name: c.name, group: c.group, messages: null, more: false, draft: "" };
    markSeen(id);
    go({ type: "chat" });
    loadChat();
  }
  async function loadChat() {
    const c = chat;
    if (!c) return;
    try {
      const j = await api(`/api/chats/${encodeURIComponent(c.id)}?limit=30`);
      if (chat !== c) return;
      const pending = (c.messages || []).filter((m) => m.pending && !j.messages.some((x) => x.fromMe && x.text === m.text));
      const older = (c.messages || []).filter((m) => !m.pending && m.at < (j.messages[0] ? j.messages[0].at : Infinity));
      c.messages = older.concat(j.messages, pending);
      if (!older.length) { c.more = j.more; c.oldest = j.oldest; }
      c.name = j.chat.name; c.group = j.chat.group; c.error = null;
      markSeen(c.id);
      const title = $app.querySelector(".top .title"); if (title) title.textContent = c.name;
    } catch (e) { if (chat !== c) return; c.error = e.message; }
    refreshMessages();
  }
  async function loadOlder() {
    const c = chat;
    if (!c || !c.oldest) return;
    try {
      const j = await api(`/api/chats/${encodeURIComponent(c.id)}?limit=30&before=${c.oldest}`);
      if (chat !== c) return;
      const sc = document.getElementById("msgs"), h = sc.scrollHeight;
      c.messages = j.messages.concat(c.messages); c.more = j.more; c.oldest = j.oldest;
      sc.innerHTML = renderMessages();
      sc.scrollTop += sc.scrollHeight - h;
      const first = j.messages[j.messages.length - 1];
      focusEl((first && sc.querySelector(`[data-k="${CSS.escape("m:" + first.id)}"]`)) || sc.querySelector("[data-f]"), "up");
    } catch (e) { banner(e.message); }
  }

  // ---------- live updates ----------
  async function poll() {
    for (;;) {
      if (!LS.get("token")) return;
      try {
        const j = await api("/api/events?since=" + S.latest, { timeout: 35000 });
        if (j.latest > S.latest) {
          const first = !S.latest;
          S.latest = j.latest;
          if (!first || top().type === "list") { if (top().type === "chat") loadChat(); loadList(); }
        }
      } catch (e) { if (e.auth) { S.error = e.message; render(); return; } await sleep(4000); }
    }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && LS.get("token")) { top().type === "chat" ? loadChat() : loadList(); } });

  render();
  if (LS.get("token")) { loadList(); poll(); }
})();
