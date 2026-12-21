"use strict";
// Hues and Cues online: zero-dependency Node server (HTTP + Server-Sent Events).
const http = require("http"), fs = require("fs"), path = require("path");
const PORT = process.env.PORT || 3000, rooms = new Map(), NR = 16, NC = 30;
const rnd = n => Math.floor(Math.random() * n), P = s => s.split(",").map(Number);
const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const validCell = c => { if (typeof c !== "string" || !/^\d{1,2},\d{1,2}$/.test(c)) return false; const [r, k] = P(c); return r < NR && k < NC; };
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);

const guessers = r => { const o = r.order, i = r.cueIdx % o.length; return [...o.slice(i + 1), ...o.slice(0, i)]; };
const turn = r => {
  const g = guessers(r);
  if (r.phase === "guess1") return g.find(i => !(r.guesses[i] && r.guesses[i].c1)) || null;
  if (r.phase === "guess2") return g.slice().reverse().find(i => !(r.guesses[i] && r.guesses[i].c2)) || null;
  return null;
};
function view(r, pid) {
  const isCue = r.order[r.cueIdx % (r.order.length || 1)] === pid, show = isCue || r.phase === "reveal" || r.phase === "over";
  return { code: r.code, host: r.host, phase: r.phase, order: r.order, cueIdx: r.cueIdx, turns: r.turns, free: r.free,
    scores: r.scores, cue1: r.cue1, cue2: r.cue2, players: r.players, guesses: r.guesses, turn: turn(r),
    options: isCue && r.phase === "pick" ? r.options : undefined, target: show ? r.target : "",
    results: r.phase === "reveal" ? r.results : undefined };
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
    for (const k of ["c1", "c2"]) { if (!g[k]) continue; const d = dist(P(g[k]), t); s += d === 0 ? 3 : d === 1 ? 2 : d === 2 ? 1 : 0; if (d <= 1) cp++; }
    res[id] = s;
  }
  res[r.order[r.cueIdx % r.order.length]] = cp;
  for (const k in res) r.scores[k] = (r.scores[k] || 0) + res[k];
  r.results = res; r.phase = "reveal";
}
function act(r, pid, a) {
  const cue = r.order[r.cueIdx % (r.order.length || 1)], isCue = pid === cue, ph = r.phase;
  switch (a.type) {
    case "start": {
      if (pid !== r.host || ph !== "lobby") return "Only the host can start the game.";
      if (r.players.length < 3) return "You need at least 3 players.";
      const ids = r.players.map(p => p.id);
      for (let i = ids.length - 1; i > 0; i--) { const j = rnd(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      r.order = ids; r.turns = ids.length >= 7 ? 1 : 2; r.free = !!a.free;
      r.scores = {}; ids.forEach(i => r.scores[i] = 0); startRound(r, 0); return null;
    }
    case "lock": {
      if (!isCue || ph !== "pick") return "You can’t do that right now.";
      if (!validCell(a.cell)) return "Invalid square.";
      if (!r.free && !r.options.includes(a.cell)) return "Pick one of the four colours.";
      r.target = a.cell; r.phase = "cue1"; return null;
    }
    case "cue1": {
      if (!isCue || ph !== "cue1") return "You can’t do that right now.";
      const w = clean(a.word, 24).split(/\s+/)[0]; if (!w) return "Enter a word.";
      r.cue1 = w; r.phase = "guess1"; return null;
    }
    case "place": {
      if (ph !== "guess1" && ph !== "guess2") return "You can’t place a piece right now.";
      if (turn(r) !== pid) return "It isn’t your turn.";
      if (!validCell(a.cell)) return "Invalid square.";
      if (Object.values(r.guesses).some(g => g.c1 === a.cell || g.c2 === a.cell)) return "That square is already taken.";
      const g = r.guesses[pid] || (r.guesses[pid] = {});
      if (ph === "guess1") g.c1 = a.cell; else g.c2 = a.cell;
      const gs = guessers(r);
      if (ph === "guess1" && gs.every(i => r.guesses[i] && r.guesses[i].c1)) r.phase = "cue2";
      else if (ph === "guess2" && gs.every(i => r.guesses[i] && r.guesses[i].c2)) reveal(r);
      return null;
    }
    case "cue2": {
      if (!isCue || ph !== "cue2") return "You can’t do that right now.";
      const w = clean(a.text, 40).split(/\s+/).slice(0, 2).join(" "); if (!w) return "Enter one or two words.";
      r.cue2 = w; r.phase = "guess2"; return null;
    }
    case "pass": {
      if (!isCue || ph !== "cue2") return "You can’t do that right now.";
      reveal(r); return null;
    }
    case "next": {
      if (!isCue || ph !== "reveal") return "You can’t do that right now.";
      startRound(r, r.cueIdx + 1); return null;
    }
  }
  return "Unknown action.";
}

const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise(ok => { let d = ""; req.on("data", c => { d += c; if (d.length > 1e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch (e) { ok({}); } }); });
const ID = /^[a-z0-9]{4,16}$/;

http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (req.method === "GET" && u.pathname === "/healthz") return send(res, 200, { ok: true, rooms: rooms.size });
  if (req.method === "GET" && u.pathname === "/events") {
    const r = rooms.get((u.searchParams.get("code") || "").toUpperCase()), pid = u.searchParams.get("pid") || "";
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    if (!r || !r.players.some(p => p.id === pid)) { res.write("event: gone\ndata: {}\n\n"); return res.end(); }
    const cl = { res, pid }; r.clients.add(cl);
    res.write("retry: 2000\n"); res.write(`data: ${JSON.stringify(view(r, pid))}\n\n`);
    const hb = setInterval(() => { try { res.write(": ping\n\n"); } catch (e) {} }, 20000);
    req.on("close", () => { clearInterval(hb); r.clients.delete(cl); });
    return;
  }
  if (req.method === "POST" && u.pathname.startsWith("/api/")) {
    const b = await readBody(req), pid = String(b.pid || "");
    if (!ID.test(pid)) return send(res, 400, { error: "Bad player id." });
    if (u.pathname === "/api/create") {
      const name = clean(b.name, 16); if (!name) return send(res, 400, { error: "Enter a name." });
      let code; do { code = Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[rnd(24)]).join(""); } while (rooms.has(code));
      rooms.set(code, { code, host: pid, phase: "lobby", order: [], cueIdx: 0, turns: 2, free: false, scores: {}, options: [], target: "", cue1: "", cue2: "", results: null, players: [{ id: pid, name }], guesses: {}, clients: new Set(), touched: Date.now() });
      return send(res, 200, { code });
    }
    const r = rooms.get(String(b.code || "").toUpperCase());
    if (!r) return send(res, 404, { error: "No room with that code." });
    if (u.pathname === "/api/join") {
      const name = clean(b.name, 16); if (!name) return send(res, 400, { error: "Enter a name." });
      const ex = r.players.find(p => p.id === pid);
      if (ex) ex.name = name;
      else { if (r.phase !== "lobby") return send(res, 400, { error: "That game has already started." }); if (r.players.length >= 10) return send(res, 400, { error: "That room is full (10 players)." }); r.players.push({ id: pid, name }); }
      broadcast(r); return send(res, 200, { ok: true });
    }
    if (u.pathname === "/api/act") {
      if (!r.players.some(p => p.id === pid)) return send(res, 403, { error: "You aren’t in this room." });
      const e = act(r, pid, b); if (e) return send(res, 400, { error: e });
      broadcast(r); return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: "Not found." });
  }
  if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) {
    const spots = [path.join(__dirname, "public", "index.html"), path.join(__dirname, "index.html")], file = spots.find(f => fs.existsSync(f));
    if (!file) return send(res, 500, { error: "index.html not found. Put it in a folder named public next to server.js (or beside server.js)." });
    return fs.readFile(file, (e, d) => { if (e) return send(res, 500, { error: "Couldn’t read index.html." }); res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); res.end(d); });
  }
  send(res, 404, { error: "Not found." });
}).listen(PORT, () => console.log("Hues and Cues running on port " + PORT));

setInterval(() => { const cut = Date.now() - 6 * 3600e3; for (const [k, r] of rooms) if (r.touched < cut && !r.clients.size) rooms.delete(k); }, 600e3);
