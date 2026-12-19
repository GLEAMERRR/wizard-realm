// Wizard Realm - authoritative multiplayer server (Node.js + ws)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const TICK_RATE = 20;
const DT = 1 / TICK_RATE;
const MAP_W = 120;
const MAP_H = 120;
const MAX_LEVEL = 10;
const MAX_PLAYERS = 60;
const SLIME_COUNT = 12;
const TOWN = { x1: 52, y1: 52, x2: 68, y2: 68 }; // includes the walls
const SPAWN = { x: 60, y: 60 };
const BOSS_HOME = { x: 104.5, y: 62.5 };
const BOSS_HP = 800;
const BOSS_RESPAWN = 90; // seconds

// tile codes
const GRASS = 0, TREE = 1, WATER = 2, COBBLE = 3, WALL = 4, SAND = 5, FLOWER = 6, ROCK = 7, ROAD = 8, TALL = 9;
const SOLID = new Set([TREE, WATER, WALL, ROCK]);
const GRASS_LIKE = new Set([GRASS, FLOWER, TALL]);

// ---------- DATA ----------
const CLASSES = {
  pyromancer:  { name: 'Pyromancer',    color: '#ff5a1f', hat: '#7a1a00', hp: 100, mp: 90,  speed: 2.3, primary: 'fireball' },
  cryomancer:  { name: 'Cryomancer',    color: '#3fb8ff', hat: '#153f6e', hp: 110, mp: 90,  speed: 2.1, primary: 'frostbolt' },
  stormcaller: { name: 'Stormcaller',   color: '#ffe14a', hat: '#5c4a00', hp: 90,  mp: 110, speed: 2.6, primary: 'chainbolt' },
  druid:       { name: 'Verdant Druid', color: '#4cd94c', hat: '#174d17', hp: 130, mp: 75,  speed: 2.0, primary: 'thornshot' },
};

const SPELLS = {
  blink:     { name: 'Blink',       cost: 15, cd: 4,   kind: 'blink', dist: 5 },
  fireball:  { name: 'Fireball',    cost: 8,  cd: 0.5, kind: 'bolt', dmg: 14, speed: 7,  life: 1.0, color: '#ff7a2f', size: 3 },
  frostbolt: { name: 'Frostbolt',   cost: 8,  cd: 0.5, kind: 'bolt', dmg: 10, speed: 7,  life: 1.0, color: '#8ff0ff', size: 3, slow: 2 },
  chainbolt: { name: 'Chain Bolt',  cost: 9,  cd: 0.5, kind: 'bolt', dmg: 12, speed: 10, life: 0.7, color: '#fff26a', size: 2 },
  thornshot: { name: 'Thornshot',   cost: 8,  cd: 0.5, kind: 'bolt', dmg: 11, speed: 7,  life: 1.0, color: '#7cff6a', size: 3, root: 1 },
  mend:      { name: 'Mend',        cost: 30, cd: 8,   kind: 'heal', amount: 35 },
  meteor:    { name: 'Meteor',      cost: 35, cd: 6,   kind: 'bolt', dmg: 40, speed: 4,  life: 1.5, color: '#ff3b1f', size: 5, splash: 1.8 },
  nova:      { name: 'Arcane Nova', cost: 45, cd: 9,   kind: 'nova', dmg: 22, radius: 3, color: '#c58bff' },
};

const SHOP = {
  mira: { name: 'Alchemist Mira', sign: 'ALCHEMY', kind: 'alchemy', color: '#ff9ad5', x: 56, y: 57, items: [
    { id: 'potion_hp', name: 'Health Potion', desc: 'Restore 50 HP', price: 25, repeat: true },
    { id: 'potion_mp', name: 'Mana Potion',   desc: 'Restore 50 MP', price: 20, repeat: true },
  ] },
  gorn: { name: 'Smith Gorn', sign: 'SMITHY', kind: 'smith', color: '#c9a24a', x: 64, y: 57, items: [
    { id: 'tonic', name: 'Vitality Tonic',  desc: '+25 max HP',        price: 100, repeat: true },
    { id: 'focus', name: 'Arcane Focus',    desc: '+25 max MP',        price: 100, repeat: true },
    { id: 'ring',  name: 'Spellpower Ring', desc: '+15% spell damage', price: 250, level: 3 },
  ] },
  elowen: { name: 'Sage Elowen', sign: 'SAGE', kind: 'sage', color: '#8fd4ff', x: 60, y: 64, items: [
    { id: 'mend',   name: 'Mend',        desc: 'Heal 35 HP (skill slot)',        price: 150, level: 2 },
    { id: 'meteor', name: 'Meteor',      desc: 'Huge splash blast (skill slot)', price: 300, level: 4 },
    { id: 'nova',   name: 'Arcane Nova', desc: 'Burst all foes nearby (skill)',  price: 400, level: 5 },
  ] },
};

// ---------- HELPERS ----------
const time = () => Date.now() / 1000;
const rnd = Math.random;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const round = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- WORLD GENERATION ----------
function hash2(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x, y, seed) {
  return valueNoise(x, y, seed) * 0.6 + valueNoise(x * 2.1, y * 2.1, seed + 1) * 0.3 + valueNoise(x * 4.3, y * 4.3, seed + 2) * 0.1;
}

const LAKES = [[24, 26, 7], [96, 28, 8], [28, 96, 7], [98, 98, 6], [78, 14, 5], [12, 70, 4]];
const ROADS = [
  { x: 60, y: 52, dx: 0, dy: -1, len: 24 },
  { x: 60, y: 68, dx: 0, dy: 1, len: 24 },
  { x: 52, y: 60, dx: -1, dy: 0, len: 22 },
  { x: 68, y: 60, dx: 1, dy: 0, len: 22 },
];

function buildMap() {
  const map = Array.from({ length: MAP_H }, () => new Array(MAP_W).fill(GRASS));
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (x < 2 || y < 2 || x >= MAP_W - 2 || y >= MAP_H - 2) { map[y][x] = WATER; continue; }
      let inLake = false, nearLake = false;
      for (const [cx, cy, r] of LAKES) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < r) inLake = true;
        else if (d < r + 2) nearLake = true;
      }
      if (inLake) { map[y][x] = WATER; continue; }
      if (nearLake) { map[y][x] = SAND; continue; }
      const forest = fbm(x * 0.06, y * 0.06, 7);
      const detail = valueNoise(x * 0.3, y * 0.3, 21);
      if (forest > 0.56 && detail > 0.35) map[y][x] = TREE;
      else if (detail > 0.86 && forest < 0.5) map[y][x] = ROCK;
      else if (forest > 0.5) map[y][x] = TALL;
      else if (detail > 0.7) map[y][x] = FLOWER;
    }
  }
  for (const r of ROADS) {
    for (let s = 1; s <= r.len; s++) {
      const wob = Math.round(Math.sin(s * 0.35) * 1.2);
      for (let k = 0; k < 2; k++) {
        const x = r.dx !== 0 ? r.x + r.dx * s : r.x + wob + k;
        const y = r.dx !== 0 ? r.y + wob + k : r.y + r.dy * s;
        if (x < 2 || y < 2 || x >= MAP_W - 2 || y >= MAP_H - 2) continue;
        if (map[y][x] !== WATER) map[y][x] = ROAD;
      }
    }
  }
  // clear trees around the town and the boss arena
  for (let y = TOWN.y1 - 3; y <= TOWN.y2 + 3; y++) {
    for (let x = TOWN.x1 - 3; x <= TOWN.x2 + 3; x++) {
      if (y < 0 || x < 0 || y >= MAP_H || x >= MAP_W) continue;
      if (map[y][x] === TREE || map[y][x] === ROCK) map[y][x] = GRASS;
    }
  }
  for (let y = 56; y <= 69; y++) {
    for (let x = 97; x <= 112; x++) {
      if (map[y][x] === TREE || map[y][x] === ROCK) map[y][x] = GRASS;
    }
  }
  // town hall
  for (let y = TOWN.y1; y <= TOWN.y2; y++) {
    for (let x = TOWN.x1; x <= TOWN.x2; x++) {
      const border = x === TOWN.x1 || x === TOWN.x2 || y === TOWN.y1 || y === TOWN.y2;
      const gate = (x === 60 && (y === TOWN.y1 || y === TOWN.y2)) || (y === 60 && (x === TOWN.x1 || x === TOWN.x2));
      map[y][x] = border && !gate ? WALL : COBBLE;
    }
  }
  return map;
}

const map = buildMap();
const mapRows = map.map((r) => r.join(''));

function tileAt(x, y) {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return WATER;
  return map[ty][tx];
}
const blocked = (x, y) => SOLID.has(tileAt(x, y));
function canStand(x, y) {
  const r = 0.3;
  return !blocked(x - r, y - r) && !blocked(x + r, y - r) && !blocked(x - r, y + r) && !blocked(x + r, y + r);
}
function inTown(x, y) {
  const tx = Math.floor(x), ty = Math.floor(y);
  return tx >= TOWN.x1 && tx <= TOWN.x2 && ty >= TOWN.y1 && ty <= TOWN.y2;
}
function randomGrassTile() {
  for (;;) {
    const x = Math.floor(rnd() * MAP_W), y = Math.floor(rnd() * MAP_H);
    if (GRASS_LIKE.has(map[y][x]) && !inTown(x + 0.5, y + 0.5)) return { x: x + 0.5, y: y + 0.5 };
  }
}

// ---------- STATE ----------
const players = new Map();
const slimes = [];
let projectiles = [];
let fxList = [];
let events = [];   // system messages (kills, joins, boss)
let chatOut = [];  // player chat lines
let castList = [];
let nextId = 1;
let projId = 1;

for (let i = 0; i < SLIME_COUNT; i++) {
  const p = randomGrassTile();
  slimes.push({ id: i, x: p.x, y: p.y, hp: 30, mhp: 30, dir: 0, think: 0, nextHit: 0, respawnAt: 0 });
}

const boss = {
  alive: false, x: BOSS_HOME.x, y: BOSS_HOME.y, hp: 0, mhp: BOSS_HP, enraged: false,
  respawnAt: 0, cdSlam: 3, cdVolley: 4, windup: 0, windupKind: null, windupTotal: 1,
  dmgBy: new Map(),
};

function createPlayer(id, ws, name, clsKey) {
  const c = CLASSES[clsKey];
  return {
    id, ws, name, cls: clsKey,
    x: SPAWN.x + 0.5, y: SPAWN.y + 0.5,
    xp: 0, lvl: 1, kills: 0, deaths: 0, gold: 60,
    hp: c.hp, mp: c.mp, mhp: c.hp, mmp: c.mp, bonusHp: 0, bonusMp: 0,
    power: 1, owned: new Set(), loadout: ['blink', null, null],
    cd: { p: 0, k0: 0, k1: 0, k2: 0 },
    slowUntil: 0, rootUntil: 0, dead: false, respawnAt: 0,
    input: { dx: 0, dy: 0 }, lastChat: 0,
  };
}

function recalc(p) {
  const c = CLASSES[p.cls];
  p.mhp = c.hp + (p.lvl - 1) * 10 + p.bonusHp;
  p.mmp = c.mp + (p.lvl - 1) * 5 + p.bonusMp;
  p.hp = Math.min(p.hp, p.mhp);
  p.mp = Math.min(p.mp, p.mmp);
}

function notify(p, text) {
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify({ t: 'note', text }));
}

function gainXp(p, amount) {
  p.xp += amount;
  while (p.lvl < MAX_LEVEL && p.xp >= p.lvl * 100) {
    p.xp -= p.lvl * 100;
    p.lvl++;
    recalc(p);
    p.hp = Math.min(p.mhp, p.hp + 10);
    p.mp = p.mmp;
    notify(p, `Level up! You are now level ${p.lvl}`);
  }
  if (p.lvl >= MAX_LEVEL) p.xp = 0;
}

// ---------- BOSS ----------
function spawnBoss() {
  boss.alive = true;
  boss.hp = boss.mhp;
  boss.x = BOSS_HOME.x;
  boss.y = BOSS_HOME.y;
  boss.cdSlam = 3;
  boss.cdVolley = 4;
  boss.windup = 0;
  boss.dmgBy.clear();
  events.push('The Ember Warden has awakened in the eastern ruins!');
}

function hitBoss(dmg, attackerId) {
  if (!boss.alive) return;
  boss.hp -= dmg;
  if (attackerId) boss.dmgBy.set(attackerId, (boss.dmgBy.get(attackerId) || 0) + dmg);
  if (boss.hp <= 0) bossDied();
}

function bossDied() {
  boss.alive = false;
  boss.hp = 0;
  boss.windup = 0;
  boss.respawnAt = time() + BOSS_RESPAWN;
  const total = [...boss.dmgBy.values()].reduce((a, b) => a + b, 0) || 1;
  const names = [];
  for (const [id, dmg] of boss.dmgBy) {
    const p = players.get(id);
    if (!p) continue;
    const share = dmg / total;
    p.gold += Math.floor(100 + 300 * share);
    gainXp(p, Math.floor(60 + 120 * share));
    names.push(p.name);
  }
  events.push(names.length
    ? `The Ember Warden has fallen! Slain by ${names.slice(0, 4).join(', ')}`
    : 'The Ember Warden has fallen!');
  boss.dmgBy.clear();
}

function startWindup(kind, secs) {
  boss.windup = secs;
  boss.windupKind = kind;
  boss.windupTotal = secs;
}

function executeBoss(kind) {
  if (kind === 'slam') {
    damageArea(null, boss.x, boss.y, 2.6, 22, { color: '#ff5a1f' });
  } else {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.2;
      const c = Math.cos(a), s = Math.sin(a);
      projectiles.push({
        id: projId++, sp: 'fireball', owner: null,
        x: boss.x + c * 1.4, y: boss.y + s * 1.4, vx: c * 4.2, vy: s * 4.2,
        life: 2.6, dmg: 12, color: '#ffb13b', size: 3, splash: 0, slow: 0, root: 0,
      });
    }
  }
}

function updateBoss() {
  const t = time();
  if (!boss.alive) {
    if (t >= boss.respawnAt) spawnBoss();
    return;
  }
  const enraged = boss.hp < boss.mhp * 0.4;
  boss.enraged = enraged;
  if (boss.windup > 0) {
    boss.windup -= DT;
    if (boss.windup <= 0) {
      boss.windup = 0;
      executeBoss(boss.windupKind);
    }
    return;
  }
  let target = null, best = 10;
  for (const p of players.values()) {
    if (p.dead || inTown(p.x, p.y)) continue;
    const d = dist(p.x, p.y, boss.x, boss.y);
    if (d < best) { best = d; target = p; }
  }
  const speed = enraged ? 1.8 : 1.2;
  let mx, my;
  if (target) { mx = target.x - boss.x; my = target.y - boss.y; }
  else { mx = BOSS_HOME.x - boss.x; my = BOSS_HOME.y - boss.y; }
  const len = Math.hypot(mx, my);
  if (len > (target ? 2.2 : 0.5)) {
    const nx = boss.x + (mx / len) * speed * DT;
    const ny = boss.y + (my / len) * speed * DT;
    if (canStand(nx, boss.y)) boss.x = nx;
    if (canStand(boss.x, ny)) boss.y = ny;
  }
  boss.cdSlam -= DT;
  boss.cdVolley -= DT;
  if (target && best < 3.2 && boss.cdSlam <= 0) {
    startWindup('slam', enraged ? 0.8 : 1.2);
    boss.cdSlam = enraged ? 3 : 4.5;
  } else if (target && boss.cdVolley <= 0) {
    startWindup('volley', enraged ? 1.0 : 1.4);
    boss.cdVolley = enraged ? 3 : 5.5;
  }
}

// ---------- COMBAT ----------
function hurtPlayer(t, amount, attackerId, opts = {}) {
  if (t.dead || inTown(t.x, t.y)) return;
  t.hp -= amount;
  if (opts.slow) t.slowUntil = Math.max(t.slowUntil, time() + opts.slow);
  if (opts.root) t.rootUntil = Math.max(t.rootUntil, time() + opts.root);
  if (t.hp <= 0) killPlayer(t, attackerId);
}

function killPlayer(v, killerId) {
  v.hp = 0;
  v.dead = true;
  v.deaths++;
  v.respawnAt = time() + 3;
  v.slowUntil = 0;
  v.rootUntil = 0;
  const loot = Math.floor(v.gold * 0.5);
  v.gold -= loot;
  const k = players.get(killerId);
  if (k && k !== v) {
    k.kills++;
    k.gold += 40 + loot;
    gainXp(k, 60);
    events.push(`${k.name} defeated ${v.name} the ${CLASSES[v.cls].name}`);
  } else {
    events.push(`${v.name} fell in battle`);
  }
}

function hitSlime(s, dmg, attackerId) {
  if (s.hp <= 0) return;
  s.hp -= dmg;
  if (s.hp <= 0) {
    s.hp = 0;
    s.respawnAt = time() + 15;
    const k = players.get(attackerId);
    if (k) {
      k.gold += 15;
      gainXp(k, 15);
    }
  }
}

function damageArea(ownerId, x, y, radius, base, opts = {}) {
  const owner = ownerId ? players.get(ownerId) : null;
  const dmg = Math.round(base * (owner ? owner.power : 1));
  for (const t of players.values()) {
    if (t.id === ownerId || t.dead) continue;
    if (dist(t.x, t.y, x, y) <= radius) hurtPlayer(t, dmg, ownerId, opts);
  }
  for (const s of slimes) {
    if (s.hp > 0 && dist(s.x, s.y, x, y) <= radius) hitSlime(s, dmg, ownerId);
  }
  if (ownerId && boss.alive && dist(boss.x, boss.y, x, y) <= radius + 1.1) hitBoss(dmg, ownerId);
  fxList.push({ x: round(x), y: round(y), r: radius, color: opts.color || '#ffffff' });
}

function detonate(pr, direct) {
  const opts = { slow: pr.slow, root: pr.root, color: pr.color };
  if (pr.splash) damageArea(pr.owner, pr.x, pr.y, pr.splash, pr.dmg, opts);
  else if (direct) damageArea(pr.owner, pr.x, pr.y, 0.7, pr.dmg, opts);
  else fxList.push({ x: round(pr.x), y: round(pr.y), r: 0.3, color: pr.color });
}

function equip(p, spellId) {
  if (p.loadout[1] === null) p.loadout[1] = spellId;
  else p.loadout[2] = spellId;
}

function cast(p, slot, ax, ay) {
  if (p.dead) return;
  let spellId, key;
  if (slot === 'primary') {
    spellId = CLASSES[p.cls].primary;
    key = 'p';
  } else {
    const i = Number(slot);
    if (!(i >= 0 && i <= 2)) return;
    spellId = p.loadout[i];
    key = 'k' + i;
    if (!spellId) return notify(p, 'Nothing equipped in that slot. Buy spells from Sage Elowen.');
  }
  const s = SPELLS[spellId];
  if (p.cd[key] > 0) return;
  if (p.mp < s.cost) return notify(p, 'Not enough mana');
  const harmful = s.kind === 'bolt' || s.kind === 'nova';
  if (harmful && inTown(p.x, p.y)) return notify(p, 'No fighting inside the town hall');

  p.mp -= s.cost;
  p.cd[key] = s.cd;

  let dx = ax - p.x, dy = ay - p.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;

  castList.push({ id: p.id, sp: spellId, kind: s.kind, x: round(p.x), y: round(p.y), dx: round(dx), dy: round(dy), c: s.color || null });

  if (s.kind === 'bolt') {
    projectiles.push({
      id: projId++, sp: spellId, owner: p.id,
      x: p.x + dx * 0.6, y: p.y + dy * 0.6,
      vx: dx * s.speed, vy: dy * s.speed, life: s.life,
      dmg: s.dmg, color: s.color, size: s.size || 3,
      splash: s.splash || 0, slow: s.slow || 0, root: s.root || 0,
    });
  } else if (s.kind === 'nova') {
    damageArea(p.id, p.x, p.y, s.radius, s.dmg, { color: s.color });
  } else if (s.kind === 'heal') {
    p.hp = Math.min(p.mhp, p.hp + s.amount);
  } else if (s.kind === 'blink') {
    let nx = p.x, ny = p.y;
    for (let d = 0.25; d <= s.dist; d += 0.25) {
      const tx = p.x + dx * d, ty = p.y + dy * d;
      if (!canStand(tx, ty)) break;
      nx = tx;
      ny = ty;
    }
    p.x = nx;
    p.y = ny;
  }
}

// ---------- CHAT ----------
function chat(p, raw) {
  const text = String(raw || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120);
  if (!text) return;
  const t = time();
  if (t - p.lastChat < 0.7) return notify(p, 'Slow down a little!');
  p.lastChat = t;
  chatOut.push({ n: p.name, c: CLASSES[p.cls].color, text });
}

// ---------- SHOP ----------
function buy(p, itemId) {
  if (p.dead) return;
  let item = null, shop = null;
  for (const sh of Object.values(SHOP)) {
    const found = sh.items.find((i) => i.id === itemId);
    if (found) { item = found; shop = sh; break; }
  }
  if (!item) return;
  if (dist(p.x, p.y, shop.x + 0.5, shop.y + 0.5) > 3) return notify(p, 'Walk closer to the shopkeeper');
  if (item.level && p.lvl < item.level) return notify(p, `Requires level ${item.level}`);
  if (!item.repeat && p.owned.has(item.id)) return notify(p, 'You already have that');
  if (p.gold < item.price) return notify(p, 'Not enough gold');

  p.gold -= item.price;
  switch (item.id) {
    case 'potion_hp': p.hp = Math.min(p.mhp, p.hp + 50); break;
    case 'potion_mp': p.mp = Math.min(p.mmp, p.mp + 50); break;
    case 'tonic':
      p.bonusHp += 25; recalc(p); p.hp = Math.min(p.mhp, p.hp + 25);
      break;
    case 'focus':
      p.bonusMp += 25; recalc(p); p.mp = Math.min(p.mmp, p.mp + 25);
      break;
    case 'ring':
      p.power += 0.15; p.owned.add(item.id);
      break;
    default:
      p.owned.add(item.id); equip(p, item.id);
  }
  notify(p, `Purchased ${item.name}`);
}

// ---------- SIMULATION ----------
function updatePlayers() {
  const t = time();
  for (const p of players.values()) {
    for (const k in p.cd) p.cd[k] = Math.max(0, p.cd[k] - DT);
    if (p.dead) {
      if (t >= p.respawnAt) {
        p.dead = false;
        p.x = SPAWN.x + 0.5 + (rnd() - 0.5);
        p.y = SPAWN.y + 0.5 + (rnd() - 0.5);
        p.hp = p.mhp;
        p.mp = p.mmp;
      }
      continue;
    }
    p.mp = Math.min(p.mmp, p.mp + 5 * DT);
    if (t < p.rootUntil) continue;
    let speed = CLASSES[p.cls].speed;
    if (t < p.slowUntil) speed *= 0.5;
    const { dx, dy } = p.input;
    if (dx || dy) {
      const nx = p.x + dx * speed * DT;
      const ny = p.y + dy * speed * DT;
      if (canStand(nx, p.y)) p.x = nx;
      if (canStand(p.x, ny)) p.y = ny;
    }
  }
}

function updateSlimes() {
  const t = time();
  for (const s of slimes) {
    if (s.hp <= 0) {
      if (t >= s.respawnAt) {
        const spot = randomGrassTile();
        s.x = spot.x; s.y = spot.y; s.hp = s.mhp;
      }
      continue;
    }
    s.think -= DT;
    if (s.think <= 0) { s.think = 1 + rnd() * 2; s.dir = rnd() * Math.PI * 2; }

    let target = null, best = 4;
    for (const p of players.values()) {
      if (p.dead || inTown(p.x, p.y)) continue;
      const d = dist(p.x, p.y, s.x, s.y);
      if (d < best) { best = d; target = p; }
    }
    let mx, my, speed;
    if (target) { mx = target.x - s.x; my = target.y - s.y; speed = 1.6; }
    else { mx = Math.cos(s.dir); my = Math.sin(s.dir); speed = 0.7; }
    const len = Math.hypot(mx, my) || 1;
    const nx = s.x + (mx / len) * speed * DT;
    const ny = s.y + (my / len) * speed * DT;
    if (canStand(nx, s.y)) s.x = nx;
    if (canStand(s.x, ny)) s.y = ny;

    if (target && best < 1.1 && t >= s.nextHit) {
      s.nextHit = t + 1;
      hurtPlayer(target, 6, null);
    }
  }
}

function updateProjectiles() {
  const alive = [];
  for (const pr of projectiles) {
    pr.life -= DT;
    pr.x += pr.vx * DT;
    pr.y += pr.vy * DT;
    let done = false;
    if (pr.life <= 0) {
      detonate(pr, false);
      done = true;
    } else if (blocked(pr.x, pr.y)) {
      detonate(pr, false);
      done = true;
    } else if (inTown(pr.x, pr.y)) {
      done = true;
    } else {
      const hitPlayer = [...players.values()].some(
        (t) => t.id !== pr.owner && !t.dead && dist(t.x, t.y, pr.x, pr.y) < 0.6
      );
      const hitSlime = slimes.some((s) => s.hp > 0 && dist(s.x, s.y, pr.x, pr.y) < 0.6);
      const hitBossNow = pr.owner && boss.alive && dist(boss.x, boss.y, pr.x, pr.y) < 1.3;
      if (hitPlayer || hitSlime || hitBossNow) {
        detonate(pr, true);
        done = true;
      }
    }
    if (!done) alive.push(pr);
  }
  projectiles = alive;
}

// ---------- NETWORK ----------
function publicInfo(p) {
  return {
    id: p.id, name: p.name, cls: p.cls, lvl: p.lvl, kills: p.kills,
    x: round(p.x), y: round(p.y), hp: Math.ceil(p.hp), mhp: p.mhp, dead: p.dead,
    slowed: time() < p.slowUntil, rooted: time() < p.rootUntil,
  };
}

function selfInfo(p) {
  return {
    ...publicInfo(p),
    mp: Math.ceil(p.mp), mmp: p.mmp, xp: p.xp,
    need: p.lvl >= MAX_LEVEL ? 0 : p.lvl * 100,
    gold: p.gold, power: round(p.power),
    owned: [...p.owned], loadout: p.loadout, cd: p.cd,
    respawnIn: Math.max(0, round(p.respawnAt - time())),
  };
}

function bossInfo() {
  if (!boss.alive) return null;
  return {
    name: 'Ember Warden', x: round(boss.x), y: round(boss.y),
    hp: Math.ceil(boss.hp), mhp: boss.mhp,
    windup: round(boss.windup), kind: boss.windupKind, total: round(boss.windupTotal),
    enraged: boss.enraged,
  };
}

function broadcast() {
  const list = [...players.values()].map(publicInfo);
  const proj = projectiles.map((p) => ({ id: p.id, sp: p.sp, x: round(p.x), y: round(p.y), c: p.color, s: p.size }));
  const sl = slimes.filter((s) => s.hp > 0).map((s) => ({ id: s.id, x: round(s.x), y: round(s.y), hp: s.hp, mhp: s.mhp }));
  const boss0 = bossInfo();
  for (const p of players.values()) {
    if (p.ws.readyState !== 1) continue;
    p.ws.send(JSON.stringify({
      t: 's', me: selfInfo(p), players: list, proj, slimes: sl, boss: boss0,
      fx: fxList, ev: events, ch: chatOut, casts: castList,
    }));
  }
  fxList = [];
  events = [];
  chatOut = [];
  castList = [];
}

function tick() {
  updatePlayers();
  updateSlimes();
  updateBoss();
  updateProjectiles();
  broadcast();
}

// ---------- HTTP + WEBSOCKET ----------
const publicDir = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.join(publicDir, path.normalize(rel));
  if (!file.startsWith(publicDir)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const id = String(nextId++);
  let me = null;
  ws.on('error', () => {});

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (!me) {
      if (msg.t !== 'join') return;
      if (players.size >= MAX_PLAYERS) {
        return ws.send(JSON.stringify({ t: 'note', text: 'The realm is full, try again soon.' }));
      }
      const name = String(msg.name || '').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 12) || 'Wizard';
      const cls = CLASSES[msg.cls] ? msg.cls : 'pyromancer';
      me = createPlayer(id, ws, name, cls);
      recalc(me);
      players.set(id, me);
      ws.send(JSON.stringify({
        t: 'welcome', id, map: mapRows, mapW: MAP_W, mapH: MAP_H,
        town: TOWN, shops: SHOP, spells: SPELLS, classes: CLASSES,
      }));
      events.push(`${name} the ${CLASSES[cls].name} entered the realm`);
      return;
    }

    switch (msg.t) {
      case 'input':
        me.input = { dx: clamp(Number(msg.dx) || 0, -1, 1), dy: clamp(Number(msg.dy) || 0, -1, 1) };
        break;
      case 'cast':
        cast(me, msg.slot, Number(msg.x) || 0, Number(msg.y) || 0);
        break;
      case 'buy':
        buy(me, String(msg.item));
        break;
      case 'chat':
        chat(me, msg.text);
        break;
    }
  });

  ws.on('close', () => {
    if (me) {
      players.delete(id);
      events.push(`${me.name} left the realm`);
    }
  });
});

setInterval(tick, DT * 1000);

server.listen(PORT, () => {
  console.log(`Wizard Realm running on port ${PORT}`);
  spawnBoss();
});
