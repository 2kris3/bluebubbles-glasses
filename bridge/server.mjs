// BlueBubbles Glasses bridge: lets the glasses web app read and answer your iMessages through the BlueBubbles
// server on this Mac. The BlueBubbles password is read from BlueBubbles' own settings here and never leaves this
// Mac: the glasses only hold a pairing token for this bridge. Binds to 127.0.0.1; the outside world reaches it
// through the tunnel (tunnel.mjs). Run with --no-tunnel to test on this Mac only.
import http from "node:http";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { startTunnel } from "./tunnel.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCAL = join(HERE, ".local");
const DOCS = join(HERE, "..", "docs");
const CONFIG = join(LOCAL, "config.json");
const BB_DB = join(homedir(), "Library", "Application Support", "bluebubbles-server", "config.db");

mkdirSync(LOCAL, { recursive: true });
if (!existsSync(CONFIG)) {
  writeFileSync(CONFIG, JSON.stringify({
    port: 8795,
    bb: "http://127.0.0.1:1234",
    token: randomBytes(32).toString("hex"),
    page: "https://2kris3.github.io/bluebubbles-glasses/",
    origins: ["https://2kris3.github.io", "http://127.0.0.1:8795", "http://localhost:8795"],
  }, null, 2), { mode: 0o600 });
}
const config = JSON.parse(readFileSync(CONFIG, "utf8"));
const saveConfig = () => writeFileSync(CONFIG, JSON.stringify(config, null, 2), { mode: 0o600 });
const log = (...a) => appendFileSync(join(LOCAL, "bridge.log"), new Date().toISOString() + " " + a.join(" ") + "\n");
const sha = (s) => createHash("sha256").update(String(s)).digest();
const TOKEN = sha(config.token);

// ---------- BlueBubbles ----------
let password = null;
function readPassword() {
  try { password = execFileSync("/usr/bin/sqlite3", [BB_DB, "select value from config where name='password'"], { encoding: "utf8" }).trim() || null; }
  catch (e) { log("cannot read BlueBubbles password", e.message); password = null; }
  return password;
}
readPassword();

async function bb(path, { body, query = {} } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!password) readPassword();
    const u = new URL("/api/v1" + path, config.bb);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    u.searchParams.set("password", password || "");
    const r = await fetch(u, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(20000),
      headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && attempt === 0) { password = null; continue; } // password changed in BlueBubbles: read it again
    if (!r.ok) throw Object.assign(new Error(j.message || j.error?.message || "BlueBubbles error " + r.status), { status: 502 });
    return j;
  }
}

// contacts: phone (last 10 digits) or email -> name
let contacts = new Map(), contactsAt = 0;
const keyOf = (addr) => { const a = String(addr || "").trim().toLowerCase(); if (a.includes("@")) return a; const d = a.replace(/\D/g, ""); return d ? d.slice(-10) : a; };
async function loadContacts() {
  if (Date.now() - contactsAt < 10 * 60e3) return;
  contactsAt = Date.now();
  try {
    const j = await bb("/contact");
    const m = new Map();
    for (const c of j.data || []) {
      const name = c.displayName || [c.firstName, c.lastName].filter(Boolean).join(" ") || c.nickname;
      if (!name) continue;
      for (const p of c.phoneNumbers || []) m.set(keyOf(p.address), name);
      for (const e of c.emails || []) m.set(keyOf(e.address), name);
    }
    contacts = m;
  } catch (e) { log("contacts failed", e.message); }
}
function prettyAddr(a) {
  const s = String(a || ""), d = s.replace(/\D/g, "");
  if (!s.includes("@") && d.length === 11 && d[0] === "1") return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  if (!s.includes("@") && d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return s;
}
const nameOf = (addr) => contacts.get(keyOf(addr)) || prettyAddr(addr);
const firstName = (n) => (/^[(+\d]/.test(n) ? n : n.split(" ")[0]);

const REACT = { love: "Loved", like: "Liked", dislike: "Disliked", laugh: "Laughed at", emphasize: "Emphasized", question: "Questioned" };
function describe(m) {
  const t = (m.text || "").replace(/￼/g, "").trim();
  if (m.associatedMessageType) return t || (REACT[String(m.associatedMessageType).replace(/^-/, "")] || "Reacted to") + " a message";
  if (t) return t;
  const a = m.attachments || [];
  if (a.length) {
    const mt = a[0].mimeType || "";
    const kind = mt.startsWith("image/") ? "Photo" : mt.startsWith("video/") ? "Video" : mt.startsWith("audio/") ? "Audio message" : "Attachment";
    return a.length > 1 ? `${a.length} attachments` : kind;
  }
  if (m.balloonBundleId) return "iMessage app";
  return "";
}
function attachLabel(m) {
  const a = m.attachments || [];
  if (!a.length) return null;
  return a.map((x) => { const mt = x.mimeType || ""; return mt.startsWith("image/") ? "Photo" : mt.startsWith("video/") ? "Video" : mt.startsWith("audio/") ? "Audio" : x.transferName || "File"; }).join(", ");
}

function chatView(c) {
  const people = (c.participants || []).map((p) => nameOf(p.address));
  const group = people.length > 1;
  const name = c.displayName || (group ? people.map(firstName).join(", ") : people[0]) || prettyAddr(c.chatIdentifier);
  const m = c.lastMessage;
  let preview = m ? describe(m) : "";
  if (m && group && !m.isFromMe && m.handle) preview = firstName(nameOf(m.handle.address)) + ": " + preview;
  return { id: c.guid, name, group, preview, at: m ? m.dateCreated : 0, fromMe: !!(m && m.isFromMe) };
}

function msgView(m, group) {
  return {
    id: m.guid, at: m.dateCreated, fromMe: !!m.isFromMe,
    text: (m.text || "").replace(/￼/g, "").trim(),
    attach: attachLabel(m),
    from: !m.isFromMe && group && m.handle ? nameOf(m.handle.address) : null,
    failed: !!m.error,
    delivered: !!m.isDelivered, read: !!m.dateRead,
  };
}

// ---------- live updates: one cheap check every 2 s, glasses long-poll /api/events ----------
let latest = 0; // newest message time seen
const waiters = new Set();
async function watch() {
  try {
    const j = await bb("/message/query", { body: { limit: 1, offset: 0, sort: "DESC" } });
    const at = (j.data && j.data[0] && Math.max(j.data[0].dateCreated || 0, j.data[0].dateEdited || 0)) || 0;
    if (at > latest) { latest = at; for (const w of waiters) w(); }
  } catch (e) { /* BlueBubbles restarting: try again next tick */ }
  setTimeout(watch, 2000);
}
watch();

// ---------- http ----------
const fails = new Map();
const client = (req) => String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?");
function authed(req) {
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ") && timingSafeEqual(sha(h.slice(7)), TOKEN)) return true;
  const c = client(req), list = (fails.get(c) || []).filter((t) => t > Date.now() - 600e3).concat(Date.now());
  fails.set(c, list);
  if (fails.size > 1000) fails.clear();
  return false;
}
const throttled = (req) => (fails.get(client(req)) || []).length >= 20;

function send(res, code, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(code, { "Content-Type": isBuf ? headers.type : "application/json", "Cache-Control": "no-store", ...headers });
  res.end(isBuf ? body : body === "" ? undefined : JSON.stringify(body));
}
function readJson(req) {
  return new Promise((ok, bad) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > 64e3) { bad(new Error("too big")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { ok(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch (e) { bad(e); } });
  });
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const origin = req.headers.origin;
  if (origin && config.origins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") return send(res, 204, "");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);

  try {
    // the page itself, for testing on this Mac (the glasses load it from GitHub Pages)
    if (parts[0] !== "api") {
      const f = parts.length ? parts.join("/") : "index.html";
      if (!/^[\w.-]+$/.test(f) || !TYPES[extname(f)] || !existsSync(join(DOCS, f))) return send(res, 404, { error: "not found" });
      return send(res, 200, readFileSync(join(DOCS, f)), { type: TYPES[extname(f)] });
    }
    if (!authed(req)) return setTimeout(() => send(res, throttled(req) ? 429 : 401, { error: "unauthorized" }), throttled(req) ? 3000 : 0);

    if (parts[1] === "hello") {
      const info = await bb("/server/info");
      return send(res, 200, { ok: true, imessage: info.data && info.data.detected_imessage ? true : false, latest });
    }

    if (parts[1] === "chats" && parts.length === 2) {
      await loadContacts();
      const limit = Math.min(+url.searchParams.get("limit") || 25, 60);
      const j = await bb("/chat/query", { body: { limit, offset: 0, with: ["lastMessage", "participants"], sort: "lastmessage" } });
      return send(res, 200, { chats: (j.data || []).filter((c) => !c.isArchived).map(chatView), latest });
    }

    if (parts[1] === "chats" && parts[2]) {
      const guid = parts[2];
      if (!/^[\w+;.@-]+$/i.test(guid) || guid.length > 200) return send(res, 400, { error: "bad chat" });
      const enc = encodeURIComponent(guid);
      if (req.method === "GET" && parts.length === 3) {
        await loadContacts();
        const c = await bb(`/chat/${enc}`, { query: { with: "participants" } });
        const chat = chatView(c.data || {});
        const q = { limit: String(Math.min(+url.searchParams.get("limit") || 30, 80)), sort: "DESC", with: "handle,attachment" };
        if (url.searchParams.get("before")) q.before = String(+url.searchParams.get("before"));
        const j = await bb(`/chat/${enc}/message`, { query: q });
        const raw = j.data || [];
        const messages = raw.filter((m) => !m.associatedMessageType && (m.text || (m.attachments || []).length)).map((m) => msgView(m, chat.group)).reverse();
        return send(res, 200, { chat: { id: guid, name: chat.name, group: chat.group }, messages, more: raw.length >= +q.limit, oldest: raw.length ? raw[raw.length - 1].dateCreated : null, latest });
      }
      if (req.method === "POST" && parts[3] === "send") {
        const body = await readJson(req);
        const text = String(body.text || "").trim();
        if (!text || text.length > 2000) return send(res, 400, { error: "empty message" });
        log("send", guid.replace(/\d(?=\d{4})/g, "*"), text.length, "chars");
        const j = await bb("/message/text", { body: { chatGuid: guid, tempGuid: "glasses-" + randomBytes(8).toString("hex"), message: text, method: "apple-script" } });
        return send(res, 200, { ok: true, message: j.data ? msgView(j.data, false) : null });
      }
    }

    if (parts[1] === "events") {
      const since = +url.searchParams.get("since") || 0;
      let timer = null;
      const reply = () => { waiters.delete(reply); clearTimeout(timer); send(res, 200, { latest }); };
      if (latest > since) return reply();
      timer = setTimeout(reply, 25000);
      waiters.add(reply);
      req.on("close", () => { waiters.delete(reply); clearTimeout(timer); });
      return;
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    log("error", req.method, url.pathname.replace(/[^/]{20,}/g, "…"), e.message);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Something went wrong on the Mac" });
  }
});

server.listen(config.port, "127.0.0.1", () => {
  log("bridge listening on", config.port);
  console.log(`BlueBubbles Glasses bridge on http://127.0.0.1:${config.port}`);
  if (!password) console.log("Warning: could not read the BlueBubbles password. Is BlueBubbles set up on this Mac?");
  if (!process.argv.includes("--no-tunnel")) startTunnel({ port: config.port, local: LOCAL, config, saveConfig, log });
});
