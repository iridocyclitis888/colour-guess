"use strict";
// Hues and Cues online: zero-dependency Node server (HTTP + Server-Sent Events).
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const PORT = process.env.PORT || 3000, rooms = new Map(), NR = 16, NC = 30, MAX_ROOMS = 500, MAX_PLAYERS = 10;
const rnd = n => Math.floor(Math.random() * n), P = s => s.split(",").map(Number);
const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const validCell = c => { if (typeof c !== "string" || !/^\d{1,2},\d{1,2}$/.test(c)) return false; const [r, k] = P(c); return r < NR && k < NC; };
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const TOKEN = /^[a-zA-Z0-9]{8,64}$/, BANNED = new Set("red orange yellow green blue purple pink brown black white grey gray".split(" "));
const badCue = t => {
  if (/\d/.test(t)) return "Cues can’t include numbers or board coordinates.";
  if (t.toLowerCase().split(/\s+/).some(w => BANNED.has(w.replace(/[^a-z]/g, "")))) return "That’s a common colour name. Try something more descriptive (chartreuse or lavender are fine).";
  return null;
};
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const seat = r => r.order.length ? r.cueIdx % r.order.length : 0;
const cueOf = r => r.order[seat(r)];
const guessers = r => { const o = r.order, i = seat(r); return [...o.slice(i + 1), ...o.slice(0, i)]; };
const turn = r => {
  const g = guessers(r), has = k => id => r.guesses[id] && r.guesses[id][k];
  if (r.phase === "guess1") return g.find(i => !has("c1")(i)) || null;
  if (r.phase === "guess2") return g.slice().reverse().find(i => !has("c2")(i)) || null;
  return null;
};
function view(r, me) {
  const isCue = cueOf(r) === me, show = isCue || r.phase === "reveal" || r.phase === "over";
  return { code: r.code, you: me, host: r.host, phase: r.phase, order: r.order, cueIdx: r.cueIdx, turns: r.turns, free: r.free,
    scores: r.scores, cue1: r.cue1, cue2: r.cue2, players: r.players.map(p => ({ id: p.id, name: p.name })), guesses: r.guesses, turn: turn(r),
    options: isCue && r.phase === "pick" ? r.options : undefined, target: show ? r.target : "", results: r.phase === "reveal" ? r.results : undefined };
}
function broadcast(r) { r.touched = Date.now(); for (const c of r.clients) { try { c.res.write(`data: ${JSON.stringify(view(r, c.pid))}\n\n`); } catch (e) {} } }
function startRound(r, idx) {
  r.guesses = {}; r.target = ""; r.cue1 = ""; r.cue2 = ""; r.results = null;
  if (idx >= r.order.length * r.turns) { r.phase = "over"; return; }
  const o = []; while (o.length < 4) { const c = rnd(NR) + "," + rnd(NC); if (!o.includes(c)) o.push(c); }
  r.options = o; r.cueIdx = idx; r.phase = "pick";
}
function reveal(r) {
  const t = P(r.target), res = {}; let cp = 0;
  for (const id of guessers(r)) {
    const g = r.guesses[id] || {}; let s = 0;
    for (const k of ["c1", "c2"]) { if (!validCell(g[k])) continue; const d = dist(P(g[k]), t); s += d === 0 ? 3 : d === 1 ? 2 : d === 2 ? 1 : 0; if (d <= 1) cp++; }
    res[id] = s;
  }
  res[cueOf(r)] = cp;
  for (const k in res) r.scores[k] = (r.scores[k] || 0) + res[k];
  r.results = res; r.phase = "reveal";
}
function advance(r) {
  const gs = guessers(r);
  if (r.phase === "guess1" && gs.every(i => r.guesses[i] && r.guesses[i].c1)) r.phase = "cue2";
  else if (r.phase === "guess2" && gs.every(i => r.guesses[i] && r.guesses[i].c2)) reveal(r);
}
function act(r, me, a) {
  const isCue = me === cueOf(r), ph = r.phase, no = "You can’t do that right now.";
  switch (a.type) {
    case "start": {
      if (me !== r.host || ph !== "lobby") return "Only the host can start the game.";
      if (r.players.length < 3) return "You need at least 3 players.";
      r.order = shuffle(r.players.map(p => p.id)); r.turns = r.order.length >= 7 ? 1 : 2; r.free = !!a.free;
      r.scores = {}; r.order.forEach(i => r.scores[i] = 0); startRound(r, 0); return null;
    }
    case "lock": {
      if (!isCue || ph !== "pick") return no;
      if (!validCell(a.cell)) return "Invalid square.";
      if (!r.free && !r.options.includes(a.cell)) return "Pick one of the four colours.";
      r.target = a.cell; r.phase = "cue1"; return null;
    }
    case "cue1": {
      if (!isCue || ph !== "cue1") return no;
      const w = clean(a.word, 24).split(" ")[0]; if (!w) return "Enter a word.";
      const bad = badCue(w); if (bad) return bad;
      r.cue1 = w; r.phase = "guess1"; return null;
    }
    case "place": {
      if (ph !== "guess1" && ph !== "guess2") return "You can’t place a piece right now.";
      if (turn(r) !== me) return "It isn’t your turn.";
      if (!validCell(a.cell)) return "Invalid square.";
      if (Object.values(r.guesses).some(g => g.c1 === a.cell || g.c2 === a.cell)) return "That square is already taken.";
      const g = r.guesses[me] || (r.guesses[me] = {});
      if (ph === "guess1") g.c1 = a.cell; else g.c2 = a.cell;
      advance(r); return null;
    }
    case "cue2": {
      if (!isCue || ph !== "cue2") return no;
      const w = clean(a.text, 40).split(" ").slice(0, 2).join(" "); if (!w) return "Enter one or two words.";
      const bad = badCue(w); if (bad) return bad;
      r.cue2 = w; r.phase = "guess2"; return null;
    }
    case "pass": { if (!isCue || ph !== "cue2") return no; reveal(r); return null; }
    case "next": { if (!isCue || ph !== "reveal") return no; startRound(r, r.cueIdx + 1); return null; }
    case "skip": {
      if (me !== r.host) return "Only the host can skip.";
      if (ph === "guess1" || ph === "guess2") {
        const t = turn(r); if (!t) return "Nobody to skip.";
        const g = r.guesses[t] || (r.guesses[t] = {}); if (ph === "guess1") g.c1 = "-"; else g.c2 = "-";
        advance(r); return null;
      }
      if (["pick", "cue1", "cue2", "reveal"].includes(ph)) { startRound(r, r.cueIdx + 1); return null; }
      return "Nothing to skip.";
    }
    case "again": {
      if (me !== r.host || ph !== "over") return no;
      r.phase = "lobby"; r.order = []; r.cueIdx = 0; r.scores = {}; r.guesses = {}; r.target = ""; r.cue1 = ""; r.cue2 = ""; r.results = null; return null;
    }
    case "leave": {
      if (ph !== "lobby") return null;
      r.players = r.players.filter(p => p.id !== me);
      if (!r.players.length) { rooms.delete(r.code); return null; }
      if (r.host === me) r.host = r.players[0].id;
      return null;
    }
  }
  return "Unknown action.";
}

const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise(ok => { let d = ""; req.on("data", c => { d += c; if (d.length > 1e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch (e) { ok({}); } }); });
const byTok = (r, tok) => r.players.find(p => p.tok === tok);
const uniqueName = (r, name, tok) => { let n = name, i = 2; while (r.players.some(p => p.name === n && p.tok !== tok)) n = name.slice(0, 13) + " " + i++; return n; };
const pubId = () => crypto.randomBytes(4).toString("hex");

// ---- App install support (PWA): icons are drawn here, so no image files are needed ----
const zlib = require("zlib");
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return b => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
const pngChunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(CRC(td)); return Buffer.concat([len, td, crc]); };
const CORN = [[238, 42, 42], [112, 72, 232], [245, 232, 58], [26, 170, 220]]; // top-left, top-right, bottom-left, bottom-right
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
function iconPixel(u, v) {
  const A = 0.2, B = 0.8, N = 6, GAP = 0.12, gu = (u - A) / (B - A), gv = (v - A) / (B - A);
  if (gu < 0 || gu >= 1 || gv < 0 || gv >= 1) return [0, 0, 0];
  const fx = gu * N, fy = gv * N, ix = Math.floor(fx), iy = Math.floor(fy), lx = fx - ix, ly = fy - iy;
  if (lx < GAP / 2 || lx > 1 - GAP / 2 || ly < GAP / 2 || ly > 1 - GAP / 2) return [0, 0, 0];
  const s = (ix + 0.5) / N, t = (iy + 0.5) / N, c = mix(mix(CORN[0], CORN[1], s), mix(CORN[2], CORN[3], s), t);
  if (ix === 3 && iy === 2) { const d = Math.hypot(lx - 0.5, ly - 0.5); if (d < 0.27) return [255, 255, 255]; if (d < 0.35) return [0, 0, 0]; }
  return c;
}
function makePng(size) {
  const SS = 3, stride = size * 3 + 1, raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) { const c = iconPixel((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size); r += c[0]; g += c[1]; b += c[2]; }
      const o = y * stride + 1 + x * 3; raw[o] = Math.round(r / (SS * SS)); raw[o + 1] = Math.round(g / (SS * SS)); raw[o + 2] = Math.round(b / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("IDAT", zlib.deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
const iconCache = {}, icon = n => iconCache[n] || (iconCache[n] = makePng(n));
const MANIFEST = { name: "Hues & Cues", short_name: "Hues & Cues", description: "Online multiplayer colour-guessing party game.", start_url: "/", scope: "/", display: "standalone", orientation: "any", background_color: "#000000", theme_color: "#000000",
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }] };
const SW = `const C="hc-v1";
self.addEventListener("install",e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.add("/")).catch(()=>{}))});
self.addEventListener("activate",e=>e.waitUntil(clients.claim()));
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);
if(e.request.method!=="GET"||u.pathname.startsWith("/events")||u.pathname.startsWith("/api"))return;
if(e.request.mode==="navigate")e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put("/",cp));return r}).catch(()=>caches.match("/")))});`;



http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (req.method === "GET" && u.pathname === "/healthz") return send(res, 200, { ok: true, rooms: rooms.size });
  if (req.method === "GET" && u.pathname === "/events") {
    const r = rooms.get((u.searchParams.get("code") || "").toUpperCase()), tok = u.searchParams.get("pid") || "", pl = r && TOKEN.test(tok) && byTok(r, tok);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    if (!pl) { res.write("event: gone\ndata: {}\n\n"); return res.end(); }
    const cl = { res, pid: pl.id }; r.clients.add(cl);
    res.write("retry: 2000\n"); res.write(`data: ${JSON.stringify(view(r, pl.id))}\n\n`);
    const hb = setInterval(() => { try { res.write(": ping\n\n"); } catch (e) {} }, 20000);
    req.on("close", () => { clearInterval(hb); r.clients.delete(cl); });
    return;
  }
  if (req.method === "POST" && u.pathname.startsWith("/api/")) {
    const b = await readBody(req), tok = String(b.pid || "");
    if (!TOKEN.test(tok)) return send(res, 400, { error: "Bad player id." });
    if (u.pathname === "/api/create") {
      const name = clean(b.name, 16); if (!name) return send(res, 400, { error: "Enter a name." });
      if (rooms.size >= MAX_ROOMS) return send(res, 503, { error: "The server is busy. Try again in a few minutes." });
      let code; do { code = Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[rnd(24)]).join(""); } while (rooms.has(code));
      const id = pubId();
      rooms.set(code, { code, host: id, phase: "lobby", order: [], cueIdx: 0, turns: 2, free: false, scores: {}, options: [], target: "", cue1: "", cue2: "", results: null, players: [{ id, tok, name }], guesses: {}, clients: new Set(), touched: Date.now() });
      return send(res, 200, { code, id });
    }
    const r = rooms.get(String(b.code || "").toUpperCase());
    if (!r) return send(res, 404, { error: "No room with that code." });
    if (u.pathname === "/api/join") {
      const name = clean(b.name, 16); if (!name) return send(res, 400, { error: "Enter a name." });
      let p = byTok(r, tok);
      if (p) p.name = uniqueName(r, name, tok);
      else {
        if (r.phase !== "lobby") return send(res, 400, { error: "That game has already started." });
        if (r.players.length >= MAX_PLAYERS) return send(res, 400, { error: "That room is full (10 players)." });
        p = { id: pubId(), tok, name: uniqueName(r, name, tok) }; r.players.push(p);
      }
      broadcast(r); return send(res, 200, { ok: true, id: p.id });
    }
    if (u.pathname === "/api/act") {
      const p = byTok(r, tok); if (!p) return send(res, 403, { error: "You aren’t in this room." });
      const e = act(r, p.id, b); if (e) return send(res, 400, { error: e });
      broadcast(r); return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: "Not found." });
  }
  const im = u.pathname.match(/^\/(?:icon-(180|192|512)\.png|apple-touch-icon\.png|favicon\.ico)$/);
  if (req.method === "GET" && im) { const n = im[1] ? +im[1] : (u.pathname.includes("apple") ? 180 : 192); res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" }); return res.end(icon(n)); }
  if (req.method === "GET" && u.pathname === "/manifest.webmanifest") { res.writeHead(200, { "Content-Type": "application/manifest+json" }); return res.end(JSON.stringify(MANIFEST)); }
  if (req.method === "GET" && u.pathname === "/sw.js") { res.writeHead(200, { "Content-Type": "application/javascript", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" }); return res.end(SW); }
  if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) {
    const spots = [path.join(__dirname, "public", "index.html"), path.join(__dirname, "index.html")], file = spots.find(f => fs.existsSync(f));
    if (!file) return send(res, 500, { error: "index.html not found. Put it in a folder named public next to server.js (or beside server.js)." });
    return fs.readFile(file, (e, d) => { if (e) return send(res, 500, { error: "Couldn’t read index.html." }); res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" }); res.end(d); });
    return;
  }
  send(res, 404, { error: "Not found." });
}).listen(PORT, () => console.log("Hues and Cues running on port " + PORT));

setInterval(() => { const cut = Date.now() - 6 * 3600e3; for (const [k, r] of rooms) if (r.touched < cut && !r.clients.size) rooms.delete(k); }, 600e3);
process.on("uncaughtException", e => console.error("uncaught", e));
process.on("unhandledRejection", e => console.error("unhandled", e));
