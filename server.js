'use strict';
/* MineMundo Brasil Online — servidor Node.js só com módulos nativos.
   Serve o jogo (index.html na raiz ou em public/) e sincroniza salas multiplayer. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'data.json');
const WORLD_LIMIT = 1000000;    // mundo procedural enorme: |x|,|z| até 1 milhão / altura 0..63
const MAX_ROOMS = 200;
const MAX_PLAYERS = 20;
const MAX_BLOCK_EDITS = 150000;
const MAX_CHAT = 100;
const PLAYER_TTL = 30000;       // jogador some da lista após 30s sem sync

let rooms = {};
try {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (raw && typeof raw === 'object') rooms = raw.rooms || {};
} catch (e) { rooms = {}; }
// Normaliza salas antigas/corrompidas para nunca derrubar o servidor.
for (const code of Object.keys(rooms)) {
  const r = rooms[code];
  if (!r || typeof r !== 'object') { delete rooms[code]; continue; }
  r.map = typeof r.map === 'string' ? r.map.slice(0, 24) : 'planicie';
  r.seed = Number.isInteger(r.seed) && r.seed > 0 ? r.seed
    : [...code].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 2166136261) || 1;
  r.options = sanitizeOptions(r.options);
  r.blocks = (r.blocks && typeof r.blocks === 'object') ? r.blocks : {};
  r.containers = (r.containers && typeof r.containers === 'object') ? r.containers : {};
  r.chat = Array.isArray(r.chat) ? r.chat.slice(-MAX_CHAT) : [];
  r.players = {};
  r.clockAt = Number.isFinite(r.clockAt) ? r.clockAt : Date.now();
  r.sleepOffset = Number.isFinite(r.sleepOffset) ? r.sleepOffset : 0;
  r.createdAt = Number.isFinite(r.createdAt) ? r.createdAt : Date.now();
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const out = { rooms: {} };
      for (const [code, r] of Object.entries(rooms)) {
        out.rooms[code] = { map: r.map, seed: r.seed, options: r.options, blocks: r.blocks,
          containers: r.containers, chat: r.chat, clockAt: r.clockAt,
          sleepOffset: r.sleepOffset, createdAt: r.createdAt };
      }
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(out));
      fs.renameSync(tmp, DATA_FILE); // escrita atômica
    } catch (e) { /* disco somente-leitura etc.: jogo continua em memória */ }
  }, 400);
}

function sanitizeOptions(o) {
  o = (o && typeof o === 'object') ? o : {};
  return {
    mode: o.mode === 'criativo' ? 'criativo' : 'sobrevivencia',
    difficulty: o.difficulty === 'pacifico' ? 'pacifico' : 'normal',
    dayCycle: o.dayCycle === 'sempre-dia' ? 'sempre-dia' : 'ligado',
    climate: ['automatico', 'sem-chuva', 'chuva'].includes(o.climate) ? o.climate : 'automatico'
  };
}
function cleanName(v) {
  const s = String(v == null ? '' : v).replace(/[<>&"']/g, '').trim().slice(0, 20);
  return s || 'Jogador';
}
function cleanAvatar(a) {
  a = (a && typeof a === 'object') ? a : {};
  const pick = (v, list, d) => list.includes(v) ? v : d;
  return {
    character: pick(a.character, ['explorador', 'exploradora', 'aventureira', 'robo'], 'explorador'),
    clothing: pick(a.clothing, ['casual', 'verde', 'azul', 'vermelho', 'preto', 'praia'], 'casual'),
    accessory: pick(a.accessory, ['nenhum', 'chapeu', 'bone', 'coroa', 'oculos', 'mochila', 'capa'], 'nenhum'),
    tool: pick(a.tool, ['picareta', 'machado', 'pa', 'espada', 'varinha'], 'picareta')
  };
}
const ID_RE = /^[a-z0-9_]{1,24}$/;
function validBlockPos(x, y, z) {
  return [x, y, z].every(Number.isInteger) &&
    Math.abs(x) <= WORLD_LIMIT && Math.abs(z) <= WORLD_LIMIT && y >= 0 && y < 64;
}
function makeCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  do { code = Array.from({ length: 6 }, () => chars[crypto.randomInt(chars.length)]).join(''); }
  while (rooms[code]);
  return code;
}
function clockState(r) {
  const CYCLE = 17 * 60 * 1000; // 17 min por dia de jogo
  const t = Date.now() - r.clockAt + r.sleepOffset;
  const frac = ((t % CYCLE) + CYCLE) % CYCLE / CYCLE;
  const day = Math.floor(t / CYCLE) + 1;
  return { frac, day, serverNow: Date.now() };
}
function publicState(r, sinceChat) {
  const now = Date.now();
  const players = Object.values(r.players)
    .filter(p => now - p.seen < PLAYER_TTL)
    .map(p => ({ id: p.id, name: p.name, avatar: p.avatar, pos: p.pos, rot: p.rot }));
  return {
    map: r.map, seed: r.seed, options: r.options, blocks: r.blocks, containers: r.containers,
    chat: r.chat.filter(m => m.id > (sinceChat || 0)),
    players, clock: clockState(r)
  };
}
function auth(r, token) {
  if (!r || typeof token !== 'string') return null;
  return Object.values(r.players).find(p => p.token === token) || null;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, res, cb) {
  let size = 0; const chunks = [];
  req.on('data', c => {
    size += c.length;
    if (size > 262144) { sendJson(res, 413, { error: 'corpo muito grande' }); req.destroy(); }
    else chunks.push(c);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try { cb(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
    catch (e) { sendJson(res, 400, { error: 'json inválido' }); }
  });
  req.on('error', () => { if (!res.writableEnded) sendJson(res, 400, { error: 'erro de leitura' }); });
}

function serveIndex(res) {
  const candidates = [path.join(ROOT, 'index.html'), path.join(ROOT, 'public', 'index.html')];
  for (const file of candidates) {
    try {
      const html = fs.readFileSync(file);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html); return;
    } catch (e) { /* tenta o próximo */ }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Não encontrado: coloque o index.html ao lado do server.js.');
}

const server = http.createServer((req, res) => {
  try { route(req, res); }
  catch (e) { if (!res.writableEnded) sendJson(res, 500, { error: 'erro interno' }); }
});

function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return serveIndex(res);
  if (parts[0] !== 'api') { // nada mais é público (server.js, data.json etc. ficam ocultos)
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado');
  }

  // POST /api/rooms — criar sala
  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'rooms') {
    return readBody(req, res, body => {
      if (Object.keys(rooms).length >= MAX_ROOMS) {
        const oldest = Object.entries(rooms)
          .filter(([, r]) => !Object.values(r.players).some(p => Date.now() - p.seen < PLAYER_TTL))
          .sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
        if (oldest) delete rooms[oldest[0]]; else return sendJson(res, 503, { error: 'servidor cheio de salas' });
      }
      const code = makeCode();
      const room = {
        map: ['planicie', 'deserto', 'neve', 'vulcao'].includes(body.map) ? body.map : 'planicie',
        seed: crypto.randomInt(1, 2147483647),
        options: sanitizeOptions(body.options), blocks: {}, containers: {}, chat: [],
        players: {}, clockAt: Date.now(), sleepOffset: 0, createdAt: Date.now()
      };
      rooms[code] = room;
      const player = addPlayer(room, body);
      pushChat(room, 'Sistema', player.name + ' criou a sala 🎮');
      save();
      sendJson(res, 201, { code, token: player.token, playerId: player.id, state: publicState(room, 0) });
    });
  }

  // Rotas /api/rooms/:code/...
  if (parts.length === 4 && parts[1] === 'rooms') {
    const code = String(parts[2]).toUpperCase();
    const action = parts[3];
    const room = rooms[code];

    if (req.method === 'POST' && action === 'join') {
      if (!room) return sendJson(res, 404, { error: 'sala não encontrada' });
      return readBody(req, res, body => {
        const alive = Object.values(room.players).filter(p => Date.now() - p.seen < PLAYER_TTL);
        if (alive.length >= MAX_PLAYERS) return sendJson(res, 403, { error: 'sala cheia' });
        const player = addPlayer(room, body);
        pushChat(room, 'Sistema', player.name + ' entrou na sala 👋');
        save();
        sendJson(res, 200, { code, token: player.token, playerId: player.id, state: publicState(room, 0) });
      });
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'método não permitido' });
    if (!room) return sendJson(res, 404, { error: 'sala não encontrada' });

    return readBody(req, res, body => {
      const player = auth(room, body.token);
      if (!player) return sendJson(res, 401, { error: 'token inválido' });
      player.seen = Date.now();

      if (action === 'sync') {
        if (Array.isArray(body.pos) && body.pos.length === 3 && body.pos.every(Number.isFinite))
          player.pos = body.pos.map(v => Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, v)));
        if (Number.isFinite(body.rot)) player.rot = body.rot;
        if (body.avatar) player.avatar = cleanAvatar(body.avatar);
        return sendJson(res, 200, { state: publicState(room, Number(body.sinceChat) || 0) });
      }
      if (action === 'block') {
        const { x, y, z, type } = body;
        if (!validBlockPos(x, y, z)) return sendJson(res, 400, { error: 'coordenada inválida' });
        if (type !== 'air' && !ID_RE.test(String(type))) return sendJson(res, 400, { error: 'tipo inválido' });
        if (Object.keys(room.blocks).length >= MAX_BLOCK_EDITS && !(x + ',' + y + ',' + z in room.blocks))
          return sendJson(res, 403, { error: 'limite de blocos da sala' });
        room.blocks[x + ',' + y + ',' + z] = type;
        save();
        return sendJson(res, 200, { ok: true });
      }
      if (action === 'chat') {
        const text = String(body.text || '').replace(/[<>&]/g, '').trim().slice(0, 200);
        if (!text) return sendJson(res, 400, { error: 'mensagem vazia' });
        pushChat(room, player.name, text);
        save();
        return sendJson(res, 200, { ok: true, chat: room.chat.slice(-1) });
      }
      if (action === 'container') {
        const key = String(body.key || '');
        if (!/^[cf]:-?\d{1,7},-?\d{1,2},-?\d{1,7}$/.test(key)) return sendJson(res, 400, { error: 'chave inválida' });
        if (body.init && room.containers[key]) // primeiro a abrir define; segundo recebe o existente
          return sendJson(res, 200, { ok: true, container: room.containers[key], existed: true });
        const items = Array.isArray(body.items) ? body.items.slice(0, 27).map(it => {
          if (!it || !ID_RE.test(String(it.id))) return null;
          return { id: it.id, n: Math.max(1, Math.min(64, parseInt(it.n, 10) || 1)) };
        }) : [];
        room.containers[key] = { items, extra: sanitizeExtra(body.extra) };
        save();
        return sendJson(res, 200, { ok: true, container: room.containers[key] });
      }
      if (action === 'options') {
        room.options = sanitizeOptions(body.options);
        pushChat(room, 'Sistema', player.name + ' ajustou as configurações do mundo ⚙️');
        save();
        return sendJson(res, 200, { ok: true, options: room.options });
      }
      if (action === 'sleep') {
        const CYCLE = 17 * 60 * 1000;
        const t = Date.now() - room.clockAt + room.sleepOffset;
        room.sleepOffset += CYCLE - (t % CYCLE) + CYCLE * 0.02; // pula para a manhã seguinte
        pushChat(room, 'Sistema', player.name + ' dormiu 🛏️ Bom dia!');
        save();
        return sendJson(res, 200, { ok: true, clock: clockState(room) });
      }
      if (action === 'leave') {
        delete room.players[player.id];
        pushChat(room, 'Sistema', player.name + ' saiu da sala');
        save();
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 404, { error: 'ação desconhecida' });
    });
  }
  return sendJson(res, 404, { error: 'rota desconhecida' });
}

function sanitizeExtra(e) {
  if (!e || typeof e !== 'object') return null;
  const out = {};
  for (const k of ['fuel', 'progress', 'burning']) if (Number.isFinite(e[k])) out[k] = Math.max(0, Math.min(100000, e[k]));
  return Object.keys(out).length ? out : null;
}
function addPlayer(room, body) {
  const player = {
    id: crypto.randomBytes(6).toString('hex'),
    token: crypto.randomBytes(24).toString('hex'),
    name: cleanName(body && body.name),
    avatar: cleanAvatar(body && body.avatar),
    pos: [48, 20, 53], rot: 0, seen: Date.now()
  };
  room.players[player.id] = player;
  return player;
}
let chatSeq = Date.now();
function pushChat(room, name, text) {
  room.chat.push({ id: ++chatSeq, name, text, at: Date.now() });
  if (room.chat.length > MAX_CHAT) room.chat = room.chat.slice(-MAX_CHAT);
}

server.listen(PORT, () => console.log('MineMundo Brasil Online rodando na porta ' + PORT));
