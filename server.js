// Wizard Realm - authoritative multiplayer server (Node.js + ws)
// Accounts, saved characters and looks, class powers, weapons, hats, quests, bosses, enemies, spells.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const TICK_RATE = 20;
const DT = 1 / TICK_RATE;
const MAP_W = 120;
const MAP_H = 120;
const MAX_LEVEL = 10;
const MAX_PLAYERS = 60;
const SLIME_COUNT = 14;
const TOWN = { x1: 52, y1: 52, x2: 68, y2: 68 }; // includes the walls
const SPAWN = { x: 60, y: 60 };
const LIRA = { name: 'Quest Keeper Lira', x: 63, y: 80 };

const BOSSES = {
  ember: { name: 'Ember Warden', home: { x: 104.5, y: 62.5 }, hp: 800, respawn: 90, color: '#ff5a1f', melee: 'slam', vol: 'fireball', spawnMsg: 'The Ember Warden has awakened in the eastern ruins!' },
  frost: { name: 'Frost Colossus', home: { x: 17.5, y: 17.5 }, hp: 1000, respawn: 120, color: '#8ff0ff', melee: 'nova', vol: 'frostbolt', spawnMsg: 'The Frost Colossus stirs in the frozen north-west!' },
};
const BOSS_KEYS = Object.keys(BOSSES);

// Smaller enemies that roam the fields
const MOB_TYPES = {
  golem: { name: 'Stone Golem', hp: 90, speed: 0.9, dmg: 12, rate: 1.5, aggro: 5, respawn: 40, gold: 40, xp: 40 },
  wisp:  { name: 'Shade Wisp', hp: 35, speed: 2.0, dmg: 7, rate: 2.0, aggro: 7, ranged: 6, respawn: 25, gold: 25, xp: 25 },
};
const MOB_COUNTS = { golem: 6, wisp: 8 };

// Pirate ships sail the open sea and fire cannons at player ships
const PIRATE = { name: 'Pirate Sloop', hp: 120, speed: 1.6, dmg: 12, rate: 2.2, aggro: 9, range: 7, respawn: 30, dub: 25, gold: 40, xp: 50 };
const PIRATE_COUNT = 6;
const CHEST_COUNT = 5;

const QUESTS = {
  frost_bounty: {
    name: 'The Frost Bounty',
    reward: { gold: 400, xp: 300, spell: 'starfall' },
    steps: [
      { track: 'slime', goal: 5, text: 'Slay 5 slimes in the fields.' },
      { track: 'visit', goal: 1, at: { x: 17.5, y: 17.5, r: 6 }, text: 'Visit the Frozen Shrine in the north-west.' },
      { track: 'boss', goal: 1, boss: 'frost', text: 'Defeat the Frost Colossus.' },
    ],
  },
};

// tile codes
const GRASS = 0, TREE = 1, WATER = 2, COBBLE = 3, WALL = 4, SAND = 5, FLOWER = 6, ROCK = 7, ROAD = 8, TALL = 9, DOCK = 10;
const SOLID = new Set([TREE, WATER, WALL, ROCK]);
const GRASS_LIKE = new Set([GRASS, FLOWER, TALL]);

// ---------- DATA ----------
// Each class has its own power on key 1 and a passive trait.
const CLASSES = {
  pyromancer:  { name: 'Pyromancer',    color: '#ff5a1f', hp: 100, mp: 90,  speed: 3.6, primary: 'fireball',  sig: 'eruption',    passive: 'burn' },
  cryomancer:  { name: 'Cryomancer',    color: '#3fb8ff', hp: 110, mp: 90,  speed: 3.4, primary: 'frostbolt', sig: 'ice_wall',    passive: 'frozen_heart' },
  stormcaller: { name: 'Stormcaller',   color: '#ffe14a', hp: 90,  mp: 110, speed: 4.0, primary: 'chainbolt', sig: 'thunderclap', passive: 'storm_charge' },
  druid:       { name: 'Verdant Druid', color: '#4cd94c', hp: 130, mp: 75,  speed: 3.2, primary: 'thornshot', sig: 'vine_lash',   passive: 'regrowth' },
};
const PASSIVE_TEXT = {
  burn: 'Primary bolts set foes on fire.',
  frozen_heart: 'Below 30% HP, you take 25% less damage.',
  storm_charge: 'Your primary attack recharges 10% faster.',
  regrowth: 'Heal slowly when you have not taken damage for 5 seconds.',
};

const CLASS_LOOK = {
  pyromancer:  { skin: 0, robe: 0, hat: 0, hs: 0, eyes: 0 },
  cryomancer:  { skin: 0, robe: 1, hat: 1, hs: 0, eyes: 1 },
  stormcaller: { skin: 0, robe: 2, hat: 2, hs: 0, eyes: 2 },
  druid:       { skin: 0, robe: 3, hat: 3, hs: 0, eyes: 3 },
};
const LOOK_COUNT = { skin: 5, robe: 8, hat: 7, hs: 3, eyes: 5 };

const WEAPONS = {
  staff_apprentice: { name: 'Apprentice Staff', desc: 'A plain oak staff', price: 0, dmg: 1, cd: 1, speed: 1, color: null },
  wand_ember:       { name: 'Ember Wand', desc: '+25% damage, fiery bolts', price: 150, level: 2, dmg: 1.25, cd: 1, speed: 1.1, color: '#ff7a2f' },
  staff_frost:      { name: 'Frost Staff', desc: 'Slows foes you hit', price: 220, level: 3, dmg: 1, cd: 1, speed: 1, color: '#8ff0ff', slow: 1.5 },
  rod_storm:        { name: 'Storm Rod', desc: 'Casts 30% faster', price: 300, level: 4, dmg: 0.9, cd: 0.7, speed: 1.3, color: '#fff26a' },
  staff_thorn:      { name: 'Thornwood Staff', desc: 'Roots foes you hit', price: 340, level: 5, dmg: 1.1, cd: 1, speed: 1, color: '#7cff6a', root: 1 },
  staff_star:       { name: 'Starlight Staff', desc: 'Huge damage, slower casts', price: 700, level: 7, dmg: 1.6, cd: 1.2, speed: 1.2, color: '#c58bff' },
  // boss battle weapons, bought with doubloons; they hit bosses much harder
  wand_warden:      { name: 'Warden Ember Wand', desc: 'Forged from an Ember Warden core. Strong vs bosses', price: 40, cur: 'doubloons', level: 5, dmg: 1.3, cd: 1, speed: 1.1, color: '#ff3b1f', boss: 1.6 },
  rod_colossus:     { name: 'Colossus Frost Rod', desc: 'Cold from the frozen north. Slows and hits bosses', price: 60, cur: 'doubloons', level: 6, dmg: 1.2, cd: 0.85, speed: 1.2, color: '#8ff0ff', slow: 1.5, boss: 1.6 },
  trident_tide:     { name: 'Tidecaller Trident', desc: 'Sea-forged. Double damage vs bosses', price: 120, cur: 'doubloons', level: 8, dmg: 1.5, cd: 1, speed: 1.1, color: '#4fd8ff', boss: 2 },
};
const DEFAULT_WEAPON = 'staff_apprentice';

const HATS = {
  hat_witch:  { name: 'Witch Hat',     desc: 'Tall, purple, and spooky', price: 200, level: 1 },
  hat_leaf:   { name: 'Leaf Crown',    desc: 'Woven from living vines', price: 220, level: 2 },
  hat_ember:  { name: 'Ember Crown',   desc: 'Flames dance on the points', price: 300, level: 2 },
  hat_horns:  { name: 'Dragon Horns',  desc: 'Curved, black, and sharp', price: 250, level: 3 },
  hat_frost:  { name: 'Frost Tiara',   desc: 'Cold to the touch', price: 350, level: 4 },
  hat_halo:   { name: 'Golden Halo',   desc: 'A ring of light above you', price: 600, level: 6 },
};

const SPELLS = {
  blink:          { name: 'Blink',           cost: 15, cd: 4,   kind: 'blink', dist: 5 },
  fireball:       { name: 'Fireball',        cost: 8,  cd: 0.5, kind: 'bolt', dmg: 14, speed: 7,  life: 1.0, color: '#ff7a2f', size: 3 },
  frostbolt:      { name: 'Frostbolt',       cost: 8,  cd: 0.5, kind: 'bolt', dmg: 10, speed: 7,  life: 1.0, color: '#8ff0ff', size: 3, slow: 2 },
  chainbolt:      { name: 'Chain Bolt',      cost: 9,  cd: 0.5, kind: 'bolt', dmg: 12, speed: 10, life: 0.7, color: '#fff26a', size: 2 },
  thornshot:      { name: 'Thornshot',       cost: 8,  cd: 0.5, kind: 'bolt', dmg: 11, speed: 7,  life: 1.0, color: '#7cff6a', size: 3, root: 1 },
  mend:           { name: 'Mend',            cost: 30, cd: 8,   kind: 'heal', amount: 35 },
  meteor:         { name: 'Meteor',          cost: 35, cd: 6,   kind: 'bolt', dmg: 55, speed: 4,  life: 1.5, color: '#ff3b1f', size: 5, splash: 1.8 },
  nova:           { name: 'Arcane Nova',     cost: 45, cd: 9,   kind: 'nova', dmg: 30, radius: 3.2, color: '#c58bff' },
  ember_dash:     { name: 'Ember Dash',      cost: 20, cd: 5,   kind: 'dash', dist: 4, dmg: 18, color: '#ff7a2f' },
  frost_shield:   { name: 'Frost Shield',    cost: 25, cd: 12,  kind: 'shield', amount: 40, dur: 6, color: '#8ff0ff' },
  vine_trap:      { name: 'Bramble Patch',   cost: 22, cd: 7,   kind: 'zone', style: 'bramble', radius: 1.3, dur: 8, dps: 6, root: 1.0, color: '#4cd94c' },
  thunder_strike: { name: 'Thunder Strike',  cost: 40, cd: 8,   kind: 'strike', dmg: 45, radius: 1.6, delay: 0.9, color: '#fff26a' },
  stone_skin:     { name: 'Stone Skin',      cost: 25, cd: 14,  kind: 'buff', dur: 6, color: '#c9a24a' },
  chain_lightning:{ name: 'Chain Lightning', cost: 25, cd: 6,   kind: 'chain', dmg: 16, range: 4, max: 3, color: '#fff26a' },
  gravity_well:   { name: 'Gravity Well',    cost: 30, cd: 9,   kind: 'zone', style: 'gravity', radius: 2.6, dur: 2.5, dps: 12, pull: 2.2, color: '#b58cff' },
  starfall:       { name: 'Starfall',        cost: 60, cd: 14,  kind: 'strike', dmg: 70, radius: 2.4, delay: 1.4, color: '#ffe14a' },
  blizzard:       { name: 'Blizzard',        cost: 40, cd: 12,  kind: 'zone', style: 'blizzard', radius: 3, dur: 5, dps: 6, slow: 1.5, color: '#bff4ff' },
  life_drain:     { name: 'Life Drain',      cost: 18, cd: 3,   kind: 'bolt', dmg: 16, speed: 6, life: 1.0, color: '#c03bff', size: 3, leech: true },
  earthquake:     { name: 'Earthquake',      cost: 45, cd: 12,  kind: 'strike', dmg: 35, radius: 3, delay: 1.2, root: 1.5, color: '#c9a24a' },
  // class powers (key 1)
  eruption:       { name: 'Eruption',        cost: 25, cd: 7,   kind: 'strike', dmg: 30, radius: 1.8, delay: 0.6, burn: true, color: '#ff7a2f' },
  ice_wall:       { name: 'Ice Wall',        cost: 30, cd: 12,  kind: 'wall', dur: 6, color: '#bff4ff' },
  thunderclap:    { name: 'Thunderclap',     cost: 25, cd: 8,   kind: 'push', radius: 3, dmg: 14, push: 2.2, root: 0.6, color: '#fff26a' },
  vine_lash:      { name: 'Vine Lash',       cost: 20, cd: 5,   kind: 'lash', range: 6, dmg: 14, pull: 1.2, root: 1.0, color: '#4cd94c' },
};

// Ships are bought with doubloons, the new currency earned at sea and from bosses
const SHIPS = {
  rowboat: { name: 'Rowboat', desc: 'Small and quick, one cannon', price: 60, level: 1, hp: 90, speed: 3.2, guns: 1, dmg: 12, cd: 0.9, cur: 'doubloons' },
  sloop:   { name: 'Sloop', desc: 'Two cannons and a sturdy hull', price: 220, level: 3, hp: 180, speed: 3.5, guns: 2, dmg: 14, cd: 1.0, cur: 'doubloons' },
  galleon: { name: 'Galleon', desc: 'Three cannons, the biggest hull', price: 650, level: 6, hp: 320, speed: 2.7, guns: 3, dmg: 16, cd: 1.3, cur: 'doubloons' },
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
    { id: 'blink',          name: 'Blink',          desc: 'Teleport a short way',          price: 80,  level: 1 },
    { id: 'mend',           name: 'Mend',           desc: 'Heal 35 HP',                    price: 150, level: 2 },
    { id: 'stone_skin',     name: 'Stone Skin',     desc: 'Take half damage for 6s',       price: 180, level: 2 },
    { id: 'ember_dash',     name: 'Ember Dash',     desc: 'Dash forward, burning foes',    price: 200, level: 3 },
    { id: 'frost_shield',   name: 'Frost Shield',   desc: 'Absorb 40 damage for 6s',       price: 220, level: 3 },
    { id: 'chain_lightning',name: 'Chain Lightning',desc: 'Lightning jumps to 3 foes',     price: 240, level: 3 },
    { id: 'life_drain',     name: 'Life Drain',     desc: 'Bolt that heals you',           price: 260, level: 3 },
    { id: 'vine_trap',      name: 'Bramble Patch',  desc: 'Roots and burns foes who enter',price: 260, level: 4 },
    { id: 'blizzard',       name: 'Blizzard',       desc: 'Snow zone that slows and chills',price: 340, level: 4 },
    { id: 'meteor',         name: 'Meteor',         desc: 'Huge splash blast',             price: 300, level: 4 },
    { id: 'gravity_well',   name: 'Gravity Well',   desc: 'Pulls and burns nearby foes',   price: 380, level: 5 },
    { id: 'nova',           name: 'Arcane Nova',    desc: 'Burst all foes nearby',         price: 400, level: 5 },
    { id: 'thunder_strike', name: 'Thunder Strike', desc: 'Delayed lightning, big damage', price: 450, level: 6 },
    { id: 'earthquake',     name: 'Earthquake',     desc: 'Quake that roots everything near', price: 480, level: 6 },
  ] },
  varg: { name: 'Armorer Varg', sign: 'ARMORY', kind: 'armory', color: '#d9a05a', x: 46, y: 58, items: Object.keys(WEAPONS)
    .filter((id) => WEAPONS[id].price > 0)
    .map((id) => ({ id, name: WEAPONS[id].name, desc: WEAPONS[id].desc, price: WEAPONS[id].price, level: WEAPONS[id].level, weapon: true, cur: WEAPONS[id].cur })) },
  pip: { name: 'Milliner Pip', sign: 'MILLINERY', kind: 'milliner', color: '#e0a0ff', x: 74, y: 57, items: Object.keys(HATS)
    .map((id) => ({ id, name: HATS[id].name, desc: HATS[id].desc, price: HATS[id].price, level: HATS[id].level, hat: true })) },
  harbor: { name: 'Harbormaster Dorn', sign: 'HARBOR', kind: 'harbor', color: '#3fa6c9', x: 82, y: 85, items: [
    ...Object.keys(SHIPS).map((id) => ({ id, name: SHIPS[id].name, desc: SHIPS[id].desc, price: SHIPS[id].price, level: SHIPS[id].level, ship: true, cur: 'doubloons' })),
    { id: 'patch', name: 'Patch Kit', desc: 'Repair your docked ship by 60 HP', price: 12, cur: 'doubloons', repeat: true, repair: 60 },
  ] },
};

// ---------- HELPERS ----------
const time = () => Date.now() / 1000;
const rnd = Math.random;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const round = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };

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
// The port sits on the sea's north-west shore; the pier runs out over the water
const HARBOR = {
  shop: 'harbor',
  pier: { x1: 86, x2: 97, y: 88 },
  base: { x: 86.5, y: 88.5 },
  launch: { x: 98.5, y: 88.5 },
};
// The open sea fills the south-east corner with a wobbly coastline
function inSea(x, y) {
  const ex = 92 + Math.round((valueNoise(y * 0.18, 3.3, 5) - 0.5) * 5);
  const ey = 84 + Math.round((valueNoise(x * 0.18, 8.1, 6) - 0.5) * 5);
  return x >= ex && y >= ey;
}

const CLEAR_AREAS = [
  { x1: 97, y1: 56, x2: 112, y2: 69 },  // ember boss arena
  { x1: 12, y1: 12, x2: 24, y2: 24 },   // frost boss arena
  { x1: 57, y1: 75, x2: 69, y2: 85 },   // Lira's camp
  { x1: 42, y1: 54, x2: 50, y2: 64 },   // Armorer Varg's stall
  { x1: 70, y1: 53, x2: 78, y2: 61 },   // Milliner Pip's stall
  { x1: 78, y1: 80, x2: 89, y2: 92 },   // the harbour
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
  for (let y = TOWN.y1 - 3; y <= TOWN.y2 + 3; y++) {
    for (let x = TOWN.x1 - 3; x <= TOWN.x2 + 3; x++) {
      if (y < 0 || x < 0 || y >= MAP_H || x >= MAP_W) continue;
      if (map[y][x] === TREE || map[y][x] === ROCK) map[y][x] = GRASS;
    }
  }
  for (const a of CLEAR_AREAS) {
    for (let y = a.y1; y <= a.y2; y++) {
      for (let x = a.x1; x <= a.x2; x++) {
        if (map[y][x] === TREE || map[y][x] === ROCK) map[y][x] = GRASS;
      }
    }
  }
  // the open sea, then the pier laid across its shore
  for (let y = 2; y < MAP_H - 2; y++) {
    for (let x = 2; x < MAP_W - 2; x++) {
      if (inSea(x, y)) map[y][x] = WATER;
    }
  }
  for (let x = HARBOR.pier.x1; x <= HARBOR.pier.x2; x++) {
    for (let y = HARBOR.pier.y; y <= HARBOR.pier.y + 1; y++) map[y][x] = DOCK;
  }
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
const mapRows = map.map((r) => r.map((v) => String.fromCharCode(48 + v)).join(''));

// Ice walls are tile barriers that block players and projectiles for a few seconds
let barriers = [];
let barrierKeys = new Set();

function tileAt(x, y) {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return WATER;
  return map[ty][tx];
}
const blocked = (x, y) => SOLID.has(tileAt(x, y)) || barrierKeys.has(Math.floor(x) + ',' + Math.floor(y));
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

// ---------- ACCOUNTS + SAVING ----------
let accounts = {};
const onlineKeys = new Set();
const USER_RE = /^[a-zA-Z0-9_]{3,12}$/;

function loadAccounts() {
  try {
    accounts = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8')) || {};
  } catch (e) {
    accounts = {};
  }
}
function saveNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = ACCOUNTS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(accounts));
    fs.renameSync(tmp, ACCOUNTS_FILE);
  } catch (e) {
    console.error('Save failed:', e.message);
  }
}
let saveQueued = false;
function queueSave() {
  if (saveQueued) return;
  saveQueued = true;
  setTimeout(() => { saveQueued = false; saveNow(); }, 1000);
}
function hashPw(pw, salt) {
  return crypto.scryptSync(pw, salt, 32).toString('hex');
}

function defaultLook(cls) {
  return { ...(CLASS_LOOK[cls] || CLASS_LOOK.pyromancer) };
}
function cleanLook(l, cls) {
  const d = defaultLook(cls);
  const o = {};
  for (const k in LOOK_COUNT) {
    const v = Number(l && l[k]);
    o[k] = Number.isInteger(v) && v >= 0 && v < LOOK_COUNT[k] ? v : d[k];
  }
  return o;
}

function handleAuth(ws, msg) {
  const user = String(msg.user || '').trim();
  const pass = String(msg.pass || '');
  const key = user.toLowerCase();
  if (!USER_RE.test(user)) return send(ws, { t: 'auth_err', text: 'Usernames are 3-12 letters, numbers or _' });
  if (pass.length < 4 || pass.length > 64) return send(ws, { t: 'auth_err', text: 'Password must be 4-64 characters' });

  if (msg.mode === 'register') {
    if (accounts[key]) return send(ws, { t: 'auth_err', text: 'That name is taken' });
    const salt = crypto.randomBytes(16).toString('hex');
    accounts[key] = { name: user, salt, hash: hashPw(pass, salt), char: null, created: Date.now() };
    queueSave();
  } else {
    const acc = accounts[key];
    if (!acc) return send(ws, { t: 'auth_err', text: 'No account with that name' });
    const h = Buffer.from(hashPw(pass, acc.salt), 'hex');
    if (!crypto.timingSafeEqual(h, Buffer.from(acc.hash, 'hex'))) return send(ws, { t: 'auth_err', text: 'Wrong password' });
  }
  if (onlineKeys.has(key)) return send(ws, { t: 'auth_err', text: 'That wizard is already in the realm' });

  ws.userKey = key;
  const acc = accounts[key];
  send(ws, {
    t: 'auth_ok', name: acc.name, hasChar: !!acc.char,
    cls: acc.char ? acc.char.cls : null,
    look: acc.char ? acc.char.look : null,
  });
}

function serialize(p) {
  return {
    cls: p.cls, look: p.look, weapon: p.weapon, weapons: [...p.weapons],
    hatItem: p.hatItem, hats: [...p.hats],
    doubloons: p.doubloons, ships: [...p.ships], shipType: p.shipType, shipHp: p.shipHp,
    lvl: p.lvl, xp: p.xp, gold: p.gold, kills: p.kills, deaths: p.deaths,
    bonusHp: p.bonusHp, bonusMp: p.bonusMp, power: p.power,
    owned: [...p.owned], loadout: p.loadout, quest: p.quest, questDone: p.questDone,
    slimeKills: p.slimeKills, bossKills: p.bossKills,
    x: p.sailing ? HARBOR.base.x : round(p.x), y: p.sailing ? HARBOR.base.y : round(p.y),
  };
}
function saveChar(p) {
  if (!p.key || !accounts[p.key]) return;
  accounts[p.key].char = serialize(p);
  queueSave();
}
function restoreChar(p, c) {
  p.lvl = c.lvl || 1;
  p.xp = c.xp || 0;
  p.gold = typeof c.gold === 'number' ? c.gold : 60;
  p.kills = c.kills || 0;
  p.deaths = c.deaths || 0;
  p.bonusHp = c.bonusHp || 0;
  p.bonusMp = c.bonusMp || 0;
  p.power = c.power || 1;
  p.owned = new Set((c.owned || []).filter((id) => SPELLS[id] || id === 'ring'));
  const lo = Array.isArray(c.loadout) && c.loadout.length === 3 ? c.loadout : [null, null, null];
  p.loadout = [CLASSES[p.cls].sig, null, null];
  for (let i = 1; i < 3; i++) p.loadout[i] = lo[i] && SPELLS[lo[i]] ? lo[i] : null;
  p.weapons = new Set((c.weapons || []).filter((id) => WEAPONS[id]));
  p.weapons.add(DEFAULT_WEAPON);
  p.weapon = p.weapons.has(c.weapon) ? c.weapon : DEFAULT_WEAPON;
  p.hats = new Set((c.hats || []).filter((id) => HATS[id]));
  p.hatItem = p.hats.has(c.hatItem) ? c.hatItem : null;
  p.doubloons = typeof c.doubloons === 'number' ? c.doubloons : 0;
  p.ships = new Set((c.ships || []).filter((id) => SHIPS[id]));
  p.shipType = p.ships.has(c.shipType) ? c.shipType : null;
  p.shipHp = p.shipType ? (typeof c.shipHp === 'number' ? Math.min(c.shipHp, SHIPS[p.shipType].hp) : SHIPS[p.shipType].hp) : 0;
  p.sailing = false;
  p.quest = c.quest && QUESTS[c.quest.id] ? c.quest : null;
  p.questDone = c.questDone || [];
  p.slimeKills = c.slimeKills || 0;
  p.bossKills = c.bossKills || 0;
  if (typeof c.x === 'number' && typeof c.y === 'number' && canStand(c.x, c.y)) { p.x = c.x; p.y = c.y; }
}

function saveAllNow() {
  for (const p of players.values()) {
    if (p.key && accounts[p.key]) accounts[p.key].char = serialize(p);
  }
  saveNow();
}

// ---------- STATE ----------
const players = new Map();
const slimes = [];
const mobs = [];
let projectiles = [];
let cannonballs = [];
let ballId = 1;
let traps = [];
let pending = [];
let zones = [];
let fxList = [];
let events = [];
let chatOut = [];
let castList = [];
let nextId = 1, projId = 1, trapId = 1, strikeId = 1, zoneId = 1, wallId = 1, mobId = 1;

for (let i = 0; i < SLIME_COUNT; i++) {
  const p = randomGrassTile();
  slimes.push({ id: i, x: p.x, y: p.y, hp: 30, mhp: 30, dir: 0, think: 0, nextHit: 0, respawnAt: 0 });
}

function spawnMob(type) {
  const d = MOB_TYPES[type];
  const spot = randomGrassTile();
  return { id: 'm' + mobId++, type, x: spot.x, y: spot.y, hp: d.hp, mhp: d.hp, dir: 0, think: 0, nextHit: 0, nextShot: 0, respawnAt: 0 };
}
for (const type of Object.keys(MOB_COUNTS)) {
  for (let i = 0; i < MOB_COUNTS[type]; i++) mobs.push(spawnMob(type));
}

const pirates = [];
for (let i = 0; i < PIRATE_COUNT; i++) {
  const s = randomSeaTile();
  pirates.push({ id: 'pi' + i, x: s.x, y: s.y, hp: PIRATE.hp, mhp: PIRATE.hp, home: { x: s.x, y: s.y }, wander: { x: s.x, y: s.y }, think: 0, nextShot: 0, respawnAt: 0 });
}
const chests = [];
for (let i = 0; i < CHEST_COUNT; i++) {
  const s = randomSeaTile();
  chests.push({ id: i, x: s.x, y: s.y, on: true, respawnAt: 0 });
}

const bosses = {};
for (const key of BOSS_KEYS) {
  const d = BOSSES[key];
  bosses[key] = {
    key, def: d, alive: false, x: d.home.x, y: d.home.y, hp: 0, mhp: d.hp, enraged: false,
    respawnAt: 0, cdA: 3, cdB: 4, windup: 0, windupKind: null, windupTotal: 1, dmgBy: new Map(),
  };
}

function createPlayer(id, ws, name, cls) {
  const c = CLASSES[cls];
  return {
    id, ws, name, cls, key: null,
    look: defaultLook(cls), weapon: DEFAULT_WEAPON, weapons: new Set([DEFAULT_WEAPON]),
    hatItem: null, hats: new Set(),
    doubloons: 0, ships: new Set(), shipType: null, shipHp: 0, sailing: false,
    x: SPAWN.x + 0.5, y: SPAWN.y + 0.5,
    xp: 0, lvl: 1, kills: 0, deaths: 0, gold: 60,
    hp: c.hp, mp: c.mp, mhp: c.hp, mmp: c.mp, bonusHp: 0, bonusMp: 0,
    power: 1, owned: new Set(), loadout: [c.sig, null, null],
    cd: { p: 0, k0: 0, k1: 0, k2: 0, cannon: 0 },
    slowUntil: 0, rootUntil: 0, stoneUntil: 0, shieldHp: 0, shieldUntil: 0,
    burnUntil: 0, burnBy: null, lastHurt: 0,
    dead: false, respawnAt: 0,
    quest: null, questDone: [], slimeKills: 0, bossKills: 0,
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

function notify(p, text) { send(p.ws, { t: 'note', text }); }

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

// ---------- QUESTS ----------
function questAdvance(p, track, arg) {
  if (!p.quest) return;
  const def = QUESTS[p.quest.id];
  const step = def.steps[p.quest.step];
  if (!step || step.track !== track) return;
  if (track === 'boss' && step.boss !== arg) return;
  if (track === 'visit' && dist(p.x, p.y, step.at.x, step.at.y) > step.at.r) return;
  p.quest.progress += track === 'visit' ? step.goal : 1;
  if (p.quest.progress < step.goal) return;
  p.quest.step++;
  p.quest.progress = 0;
  if (p.quest.step >= def.steps.length) notify(p, `Quest complete! Return to ${LIRA.name} for your reward.`);
  else notify(p, `Objective complete! Next: ${def.steps[p.quest.step].text}`);
  saveChar(p);
}

function questCmd(p, action) {
  if (p.dead) return;
  if (dist(p.x, p.y, LIRA.x + 0.5, LIRA.y + 0.5) > 3) return notify(p, `Walk closer to ${LIRA.name}`);
  if (action === 'accept') {
    if (p.quest || p.questDone.includes('frost_bounty')) return notify(p, 'You have no new quests right now');
    p.quest = { id: 'frost_bounty', step: 0, progress: 0 };
    notify(p, 'Quest accepted: The Frost Bounty');
    saveChar(p);
  } else if (action === 'claim') {
    if (!p.quest || p.quest.step < QUESTS[p.quest.id].steps.length) return notify(p, 'Not finished yet');
    const def = QUESTS[p.quest.id];
    p.gold += def.reward.gold;
    gainXp(p, def.reward.xp);
    p.owned.add(def.reward.spell);
    p.questDone.push(p.quest.id);
    p.quest = null;
    notify(p, `Reward: ${def.reward.gold} gold and the ${SPELLS[def.reward.spell].name} spell! Equip it at Sage Elowen.`);
    saveChar(p);
  }
}

function questInfo(p) {
  if (!p.quest) return null;
  const def = QUESTS[p.quest.id];
  const st = def.steps[p.quest.step];
  return {
    name: def.name, step: p.quest.step, steps: def.steps.length,
    progress: p.quest.progress, goal: st ? st.goal : 0,
    text: st ? st.text : `Return to ${LIRA.name}`, ready: !st,
  };
}

// ---------- BOSSES ----------
function spawnBoss(b) {
  b.alive = true;
  b.hp = b.mhp;
  b.x = b.def.home.x;
  b.y = b.def.home.y;
  b.cdA = 3;
  b.cdB = 4;
  b.windup = 0;
  b.dmgBy.clear();
  events.push(b.def.spawnMsg);
}

function hitBoss(b, dmg, attackerId) {
  if (!b.alive) return;
  b.hp -= dmg;
  if (attackerId) b.dmgBy.set(attackerId, (b.dmgBy.get(attackerId) || 0) + dmg);
  if (b.hp <= 0) bossDied(b);
}

function bossDied(b) {
  b.alive = false;
  b.hp = 0;
  b.windup = 0;
  b.respawnAt = time() + b.def.respawn;
  const total = [...b.dmgBy.values()].reduce((a, c) => a + c, 0) || 1;
  const names = [];
  for (const [id, dmg] of b.dmgBy) {
    const p = players.get(id);
    if (!p) continue;
    const share = dmg / total;
    p.gold += Math.floor(100 + 300 * share);
    p.doubloons += Math.floor(15 + 35 * share);
    gainXp(p, Math.floor(60 + 120 * share));
    p.bossKills++;
    names.push(p.name);
    questAdvance(p, 'boss', b.key);
    saveChar(p);
  }
  events.push(names.length
    ? `${b.def.name} has fallen! Slain by ${names.slice(0, 4).join(', ')}`
    : `${b.def.name} has fallen!`);
  b.dmgBy.clear();
}

function startWindup(b, kind, secs) {
  b.windup = secs;
  b.windupKind = kind;
  b.windupTotal = secs;
}

function executeBoss(b, kind) {
  const d = b.def;
  if (kind === 'slam') {
    damageArea(null, b.x, b.y, 2.6, 22, { color: d.color });
  } else if (kind === 'nova') {
    damageArea(null, b.x, b.y, 3.0, 20, { color: d.color, slow: 2 });
  } else {
    const frost = d.vol === 'frostbolt';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.2;
      const c = Math.cos(a), s = Math.sin(a);
      projectiles.push({
        id: projId++, sp: d.vol, owner: null,
        x: b.x + c * 1.4, y: b.y + s * 1.4, vx: c * 4.2, vy: s * 4.2,
        life: 2.6, dmg: 12, color: frost ? '#8ff0ff' : '#ffb13b', size: 3,
        splash: 0, slow: frost ? 1.5 : 0, root: 0, burn: false, leech: false,
      });
    }
  }
}

function updateBoss(b) {
  const t = time(), d = b.def;
  if (!b.alive) {
    if (t >= b.respawnAt) spawnBoss(b);
    return;
  }
  const enraged = b.hp < b.mhp * 0.4;
  b.enraged = enraged;
  if (b.windup > 0) {
    b.windup -= DT;
    if (b.windup <= 0) {
      b.windup = 0;
      executeBoss(b, b.windupKind);
    }
    return;
  }
  let target = null, best = 10;
  for (const p of players.values()) {
    if (p.dead || inTown(p.x, p.y)) continue;
    const dd = dist(p.x, p.y, b.x, b.y);
    if (dd < best) { best = dd; target = p; }
  }
  const speed = enraged ? 1.8 : 1.2;
  let mx, my;
  if (target) { mx = target.x - b.x; my = target.y - b.y; }
  else { mx = d.home.x - b.x; my = d.home.y - b.y; }
  const len = Math.hypot(mx, my);
  if (len > (target ? 2.2 : 0.5)) {
    const nx = b.x + (mx / len) * speed * DT;
    const ny = b.y + (my / len) * speed * DT;
    if (canStand(nx, b.y)) b.x = nx;
    if (canStand(b.x, ny)) b.y = ny;
  }
  b.cdA -= DT;
  b.cdB -= DT;
  if (target && best < 3.2 && b.cdA <= 0) {
    startWindup(b, d.melee, enraged ? 0.8 : 1.2);
    b.cdA = enraged ? 3 : 4.5;
  } else if (target && b.cdB <= 0) {
    startWindup(b, 'volley', enraged ? 1.0 : 1.4);
    b.cdB = enraged ? 3 : 5.5;
  }
}

// ---------- MOBS (enemies) ----------
function hitMob(m, dmg, attackerId) {
  if (m.hp <= 0) return;
  m.hp -= dmg;
  if (m.hp <= 0) {
    m.hp = 0;
    const d = MOB_TYPES[m.type];
    m.respawnAt = time() + d.respawn;
    const k = attackerId ? players.get(attackerId) : null;
    if (k) {
      k.gold += d.gold;
      gainXp(k, d.xp);
      k.kills += 0;
      saveChar(k);
    }
  }
}

function updateMobs() {
  const t = time();
  for (const m of mobs) {
    const d = MOB_TYPES[m.type];
    if (m.hp <= 0) {
      if (t >= m.respawnAt) {
        const spot = randomGrassTile();
        m.x = spot.x; m.y = spot.y; m.hp = m.mhp;
      }
      continue;
    }
    m.think -= DT;
    if (m.think <= 0) { m.think = 1 + rnd() * 2; m.dir = rnd() * Math.PI * 2; }

    let target = null, best = d.aggro;
    for (const p of players.values()) {
      if (p.dead || inTown(p.x, p.y)) continue;
      const dd = dist(p.x, p.y, m.x, m.y);
      if (dd < best) { best = dd; target = p; }
    }
    let mx = Math.cos(m.dir), my = Math.sin(m.dir), speed = d.speed * 0.4;
    if (d.ranged) {
      if (target) {
        if (best < 3) { mx = m.x - target.x; my = m.y - target.y; speed = d.speed; }
        else { speed = 0; }
        if (best <= d.ranged && t >= m.nextShot) {
          m.nextShot = t + d.rate;
          const sx = target.x - m.x, sy = target.y - m.y, sl = Math.hypot(sx, sy) || 1;
          projectiles.push({
            id: projId++, sp: 'wisp', owner: null,
            x: m.x, y: m.y, vx: (sx / sl) * 4, vy: (sy / sl) * 4,
            life: 1.6, dmg: d.dmg, color: '#b58cff', size: 3,
            splash: 0, slow: 0, root: 0, burn: false, leech: false,
          });
        }
      }
    } else if (target) {
      mx = target.x - m.x; my = target.y - m.y; speed = d.speed * 1.3;
    }
    const len = Math.hypot(mx, my) || 1;
    const nx = m.x + (mx / len) * speed * DT;
    const ny = m.y + (my / len) * speed * DT;
    if (canStand(nx, m.y)) m.x = nx;
    if (canStand(m.x, ny)) m.y = ny;

    if (!d.ranged && target && best < 1.2 && t >= m.nextHit) {
      m.nextHit = t + d.rate;
      hurtPlayer(target, d.dmg, null);
    }
  }
}

// ---------- COMBAT ----------
function hurtPlayer(t, amount, attackerId, opts = {}) {
  if (t.dead || inTown(t.x, t.y)) return;
  if (t.sailing) return damageShip(t, amount, attackerId);
  const now = time();
  if (now < t.stoneUntil) amount *= 0.5;
  if (t.cls === 'cryomancer' && t.hp / t.mhp < 0.3) amount *= 0.75;
  if (t.shieldHp > 0 && now < t.shieldUntil) {
    const absorbed = Math.min(t.shieldHp, amount);
    t.shieldHp -= absorbed;
    amount -= absorbed;
    if (amount <= 0) return;
  }
  t.lastHurt = now;
  t.hp -= amount;
  if (opts.slow) t.slowUntil = Math.max(t.slowUntil, now + opts.slow);
  if (opts.root) t.rootUntil = Math.max(t.rootUntil, now + opts.root);
  if (opts.burn) { t.burnUntil = now + 3; t.burnBy = attackerId; }
  if (t.hp <= 0) killPlayer(t, attackerId);
}

function killPlayer(v, killerId) {
  v.hp = 0;
  v.dead = true;
  v.deaths++;
  v.respawnAt = time() + 3;
  v.slowUntil = 0;
  v.rootUntil = 0;
  v.shieldHp = 0;
  v.burnUntil = 0;
  const loot = Math.floor(v.gold * 0.5);
  v.gold -= loot;
  const k = players.get(killerId);
  if (k && k !== v) {
    k.kills++;
    k.gold += 40 + loot;
    gainXp(k, 60);
    events.push(`${k.name} defeated ${v.name} the ${CLASSES[v.cls].name}`);
    saveChar(k);
  } else {
    events.push(`${v.name} fell in battle`);
  }
  saveChar(v);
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
      k.slimeKills++;
      questAdvance(k, 'slime');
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
  if (ownerId) {
    for (const m of mobs) {
      if (m.hp > 0 && dist(m.x, m.y, x, y) <= radius) hitMob(m, dmg, ownerId);
    }
    for (const b of Object.values(bosses)) {
      if (b.alive && dist(b.x, b.y, x, y) <= radius + 1.1) hitBoss(b, Math.round(dmg * (opts.boss || 1)), ownerId);
    }
  }
  fxList.push({ x: round(x), y: round(y), r: radius, color: opts.color || '#ffffff' });
}

function detonate(pr, direct) {
  const opts = { slow: pr.slow, root: pr.root, color: pr.color, burn: pr.burn, boss: pr.boss || 1 };
  if (pr.splash) damageArea(pr.owner, pr.x, pr.y, pr.splash, pr.dmg, opts);
  else if (direct) {
    damageArea(pr.owner, pr.x, pr.y, 0.7, pr.dmg, opts);
    if (pr.leech) {
      const o = players.get(pr.owner);
      if (o && !o.dead) o.hp = Math.min(o.mhp, o.hp + pr.dmg * 0.5);
    }
  }
  else fxList.push({ x: round(pr.x), y: round(pr.y), r: 0.3, color: pr.color });
}

function equip(p, spellId) {
  if (p.loadout[1] === null) p.loadout[1] = spellId;
  else p.loadout[2] = spellId;
}

// The main attack uses the equipped weapon and the class passive
function spellFor(p, spellId, key) {
  const base = SPELLS[spellId];
  if (key !== 'p' || base.kind !== 'bolt') return base;
  const w = WEAPONS[p.weapon] || WEAPONS[DEFAULT_WEAPON];
  const cls = CLASSES[p.cls];
  let cd = base.cd * w.cd;
  if (cls.passive === 'storm_charge') cd *= 0.9;
  return {
    ...base,
    dmg: Math.round(base.dmg * w.dmg),
    cd: round(cd),
    speed: base.speed * w.speed,
    color: w.color || base.color,
    slow: w.slow || base.slow || 0,
    root: w.root || base.root || 0,
    burn: cls.passive === 'burn',
    boss: w.boss || 1,
  };
}

function cast(p, slot, ax, ay) {
  if (p.dead) return;
  if (p.sailing) return fireCannons(p, slot, ax, ay);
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
  const s = spellFor(p, spellId, key);
  if (p.cd[key] > 0) return;
  if (p.mp < s.cost) return notify(p, 'Not enough mana');
  const harmful = ['bolt', 'nova', 'dash', 'zone', 'strike', 'chain', 'wall', 'push', 'lash'].includes(s.kind);
  if (harmful && inTown(p.x, p.y)) return notify(p, 'No fighting inside the town hall');

  p.mp -= s.cost;
  p.cd[key] = s.cd;

  let dx = ax - p.x, dy = ay - p.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const ox = p.x, oy = p.y;
  let targets = null;

  if (s.kind === 'bolt') {
    projectiles.push({
      id: projId++, sp: spellId, owner: p.id,
      x: p.x + dx * 0.6, y: p.y + dy * 0.6,
      vx: dx * s.speed, vy: dy * s.speed, life: s.life,
      dmg: s.dmg, color: s.color, size: s.size || 3,
      splash: s.splash || 0, slow: s.slow || 0, root: s.root || 0,
      burn: !!s.burn, leech: !!s.leech, boss: s.boss || 1,
    });
  } else if (s.kind === 'nova') {
    damageArea(p.id, p.x, p.y, s.radius, s.dmg, { color: s.color });
  } else if (s.kind === 'heal') {
    p.hp = Math.min(p.mhp, p.hp + s.amount);
  } else if (s.kind === 'shield') {
    p.shieldHp = s.amount;
    p.shieldUntil = time() + s.dur;
  } else if (s.kind === 'buff') {
    p.stoneUntil = time() + s.dur;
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
  } else if (s.kind === 'dash') {
    let nx = p.x, ny = p.y;
    const hit = new Set();
    for (let d = 0.25; d <= s.dist; d += 0.25) {
      const tx = p.x + dx * d, ty = p.y + dy * d;
      if (!canStand(tx, ty)) break;
      nx = tx;
      ny = ty;
      for (const t of players.values()) {
        if (t.id === p.id || hit.has(t.id) || t.dead) continue;
        if (dist(t.x, t.y, tx, ty) < 0.8) {
          hit.add(t.id);
          hurtPlayer(t, Math.round(s.dmg * p.power), p.id, { burn: true });
        }
      }
    }
    p.x = nx;
    p.y = ny;
  } else if (s.kind === 'zone') {
    // zones: bramble patches, blizzards, and gravity wells
    const reach = Math.min(len, 6);
    zones.push({
      id: zoneId++, owner: p.id, style: s.style,
      x: p.x + dx * reach, y: p.y + dy * reach,
      r: s.radius, until: time() + s.dur, dps: s.dps,
      pull: s.pull || 0, slow: s.slow || 0, root: s.root || 0,
      burn: s.style === 'bramble', color: s.color,
    });
  } else if (s.kind === 'strike') {
    const reach = Math.min(len, 8);
    pending.push({
      id: strikeId++, owner: p.id,
      x: p.x + dx * reach, y: p.y + dy * reach,
      at: time() + s.delay, total: s.delay, r: s.radius, dmg: s.dmg, c: s.color,
      root: s.root || 0, burn: !!s.burn,
    });
  } else if (s.kind === 'chain') {
    const cands = [...players.values()]
      .filter((t) => t.id !== p.id && !t.dead && !inTown(t.x, t.y) && dist(t.x, t.y, ax, ay) <= s.range)
      .sort((a, b) => dist(a.x, a.y, ax, ay) - dist(b.x, b.y, ax, ay))
      .slice(0, s.max);
    targets = cands.map((t) => ({ x: round(t.x), y: round(t.y) }));
    for (const t of cands) hurtPlayer(t, Math.round(s.dmg * p.power), p.id, {});
  } else if (s.kind === 'wall') {
    // ice wall: five ice blocks across the aim direction
    const reach = Math.min(len, 4);
    const cx = p.x + dx * reach, cy = p.y + dy * reach;
    const perpX = -dy, perpY = dx;
    for (let i = -2; i <= 2; i++) {
      const tx = Math.floor(cx + perpX * i), ty = Math.floor(cy + perpY * i);
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) continue;
      if (SOLID.has(map[ty][tx]) || inTown(tx + 0.5, ty + 0.5)) continue;
      barriers.push({ id: wallId++, tx, ty, until: time() + s.dur });
    }
    barrierKeys = new Set(barriers.map((b) => b.tx + ',' + b.ty));
  } else if (s.kind === 'push') {
    damageArea(p.id, p.x, p.y, s.radius, s.dmg, { root: s.root, color: s.color });
    for (const t of players.values()) {
      if (t.id === p.id || t.dead || inTown(t.x, t.y)) continue;
      const d0 = dist(t.x, t.y, p.x, p.y);
      if (d0 > s.radius) continue;
      const ux = (t.x - p.x) / (d0 || 1), uy = (t.y - p.y) / (d0 || 1);
      for (let k = 0; k < Math.round(s.push / 0.25); k++) {
        const nx = t.x + ux * 0.25, ny = t.y + uy * 0.25;
        if (canStand(nx, t.y)) t.x = nx;
        if (canStand(t.x, ny)) t.y = ny;
      }
    }
  } else if (s.kind === 'lash') {
    // vine lash: hooks the first foe along the line and pulls them to you
    let hitP = null;
    for (let d = 0.5; d <= s.range && !hitP; d += 0.25) {
      const tx = p.x + dx * d, ty = p.y + dy * d;
      if (blocked(tx, ty)) break;
      for (const t of players.values()) {
        if (t.id !== p.id && !t.dead && !inTown(t.x, t.y) && dist(t.x, t.y, tx, ty) < 0.7) { hitP = t; break; }
      }
    }
    if (hitP) {
      targets = [{ x: round(hitP.x), y: round(hitP.y) }];
      hurtPlayer(hitP, Math.round(s.dmg * p.power), p.id, { root: s.root });
      for (let k = 0; k < 10 && dist(hitP.x, hitP.y, p.x, p.y) > 1.2; k++) {
        const ddx = p.x - hitP.x, ddy = p.y - hitP.y, l = Math.hypot(ddx, ddy) || 1;
        const nx = hitP.x + (ddx / l) * 0.4, ny = hitP.y + (ddy / l) * 0.4;
        if (canStand(nx, hitP.y)) hitP.x = nx;
        if (canStand(hitP.x, ny)) hitP.y = ny;
      }
    }
  }

  castList.push({
    id: p.id, sp: spellId, kind: s.kind,
    x: round(ox), y: round(oy), ex: round(p.x), ey: round(p.y),
    dx: round(dx), dy: round(dy), c: s.color || null, targets,
  });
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

// ---------- SHOPS ----------
function nearShop(p, key, max = 3) {
  const sh = SHOP[key];
  return dist(p.x, p.y, sh.x + 0.5, sh.y + 0.5) <= max;
}

function buy(p, itemId) {
  if (p.dead) return;
  let item = null, shopKey = null;
  for (const k of Object.keys(SHOP)) {
    const found = SHOP[k].items.find((i) => i.id === itemId);
    if (found) { item = found; shopKey = k; break; }
  }
  if (!item) return;
  if (!nearShop(p, shopKey)) return notify(p, 'Walk closer to the shopkeeper');
  if (item.level && p.lvl < item.level) return notify(p, `Requires level ${item.level}`);
  if (item.ship) return buyShip(p, item);
  if (item.repair) return repairShip(p, item);

  if (item.weapon) {
    if (p.weapons.has(item.id)) return notify(p, 'You already own that weapon. Equip it below.');
    const cur = item.cur || 'gold';
    if (p[cur] < item.price) return notify(p, cur === 'gold' ? 'Not enough gold' : 'Not enough doubloons');
    p[cur] -= item.price;
    p.weapons.add(item.id);
    p.weapon = item.id;
    notify(p, `Purchased and equipped ${item.name}`);
    saveChar(p);
    return;
  }

  if (item.hat) {
    if (p.hats.has(item.id)) return notify(p, 'You already own that hat. Wear it below.');
    if (p.gold < item.price) return notify(p, 'Not enough gold');
    p.gold -= item.price;
    p.hats.add(item.id);
    p.hatItem = item.id;
    notify(p, `Bought and wearing the ${item.name}`);
    saveChar(p);
    return;
  }

  if (!item.repeat && p.owned.has(item.id)) return notify(p, 'You already have that');
  if (p.gold < item.price) return notify(p, 'Not enough gold');

  p.gold -= item.price;
  switch (item.id) {
    case 'potion_hp': p.hp = Math.min(p.mhp, p.hp + 50); break;
    case 'potion_mp': p.mp = Math.min(p.mmp, p.mp + 50); break;
    case 'tonic': p.bonusHp += 25; recalc(p); p.hp = Math.min(p.mhp, p.hp + 25); break;
    case 'focus': p.bonusMp += 25; recalc(p); p.mp = Math.min(p.mmp, p.mp + 25); break;
    case 'ring': p.power += 0.15; p.owned.add(item.id); break;
    default: p.owned.add(item.id); equip(p, item.id);
  }
  notify(p, `Purchased ${item.name}`);
  saveChar(p);
}

function equipSpell(p, itemId, slot) {
  if (p.dead || !p.owned.has(itemId) || !SPELLS[itemId]) return;
  if (slot !== 1 && slot !== 2) return;
  if (!nearShop(p, 'elowen')) return notify(p, 'Visit Sage Elowen to change spells');
  const other = p.loadout.indexOf(itemId);
  if (other > 0 && other !== slot) p.loadout[other] = p.loadout[slot];
  p.loadout[slot] = itemId;
  notify(p, `${SPELLS[itemId].name} equipped`);
  saveChar(p);
}

function equipWeapon(p, id) {
  if (p.dead || !WEAPONS[id] || !p.weapons.has(id)) return;
  if (!nearShop(p, 'varg')) return notify(p, 'Visit Armorer Varg to switch weapons');
  p.weapon = id;
  notify(p, `${WEAPONS[id].name} equipped`);
  saveChar(p);
}

function equipHat(p, id) {
  if (p.dead) return;
  if (!nearShop(p, 'pip')) return notify(p, 'Visit Milliner Pip to change hats');
  if (id === null) { p.hatItem = null; notify(p, 'Hat taken off'); }
  else if (p.hats.has(id)) { p.hatItem = id; notify(p, `Wearing the ${HATS[id].name}`); }
  else return;
  saveChar(p);
}

// ---------- SIMULATION ----------
// ---------- SHIPS AND THE SEA ----------
// A ship may only sail on open water, so it cannot slip onto the pier or the land
function shipCanStand(x, y) {
  const r = 0.4;
  if (x - r < 1 || y - r < 1 || x + r > MAP_W - 1 || y + r > MAP_H - 1) return false;
  for (const [cx, cy] of [[x - r, y - r], [x + r, y - r], [x - r, y + r], [x + r, y + r]]) {
    if (tileAt(cx, cy) !== WATER) return false;
  }
  return true;
}
function nearPier(x, y, max) {
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let dy = -max; dy <= max; dy++) {
    for (let dx = -max; dx <= max; dx++) {
      if (tileAt(cx + dx, cy + dy) === DOCK) return true;
    }
  }
  return false;
}
function randomSeaTile() {
  for (let i = 0; i < 3000; i++) {
    const x = 96 + Math.floor(rnd() * 20), y = 86 + Math.floor(rnd() * 24);
    if (tileAt(x + 0.5, y + 0.5) === WATER) return { x: x + 0.5, y: y + 0.5 };
  }
  return { x: 100.5, y: 100.5 };
}

function buyShip(p, item) {
  if (p.ships.has(item.id)) return notify(p, 'You already own that ship. Press SAIL to set out.');
  if (p.doubloons < item.price) return notify(p, 'Not enough doubloons');
  p.doubloons -= item.price;
  p.ships.add(item.id);
  p.shipType = item.id;
  p.shipHp = SHIPS[item.id].hp;
  notify(p, `Bought the ${item.name}. Press SAIL to set out.`);
  saveChar(p);
}
function repairShip(p, item) {
  if (!p.shipType) return notify(p, 'You need a ship before you need a repair kit');
  if (p.sailing) return notify(p, 'Dock first, then repair your ship');
  const mhp = SHIPS[p.shipType].hp;
  if (p.shipHp >= mhp) return notify(p, 'Your ship is already in good shape');
  if (p.doubloons < item.price) return notify(p, 'Not enough doubloons');
  p.doubloons -= item.price;
  p.shipHp = Math.min(mhp, p.shipHp + item.repair);
  notify(p, `Patched the hull: ${p.shipHp}/${mhp} HP`);
  saveChar(p);
}
function sailCmd(p, id) {
  if (p.dead) return;
  if (p.sailing) return notify(p, 'You are already at sea');
  if (!nearShop(p, HARBOR.shop)) return notify(p, 'Visit Harbormaster Dorn at the port to set sail');
  const ship = SHIPS[id];
  if (!ship || !p.ships.has(id)) return notify(p, 'You do not own that ship');
  if (p.shipType !== id) { p.shipType = id; p.shipHp = ship.hp; }
  p.sailing = true;
  p.x = HARBOR.launch.x;
  p.y = HARBOR.launch.y;
  p.input = { dx: 0, dy: 0 };
  notify(p, 'Sails up! SPACE fires cannons. Sail to the pier and press E to dock.');
  saveChar(p);
}
function dockShip(p) {
  if (!p.sailing) return;
  if (!nearPier(p.x, p.y, 2)) return notify(p, 'Sail up to the pier to dock');
  p.sailing = false;
  p.x = HARBOR.base.x;
  p.y = HARBOR.base.y;
  p.input = { dx: 0, dy: 0 };
  notify(p, 'Docked. Your ship is safe at the port.');
  saveChar(p);
}

function damageShip(t, amount, attackerId) {
  t.shipHp -= amount;
  if (t.shipHp <= 0) sinkPlayer(t, attackerId);
}
function sinkPlayer(p, killerId) {
  p.sailing = false;
  p.shipHp = SHIPS[p.shipType].hp;
  const loss = Math.floor(p.doubloons * 0.1);
  p.doubloons -= loss;
  p.x = HARBOR.base.x;
  p.y = HARBOR.base.y;
  p.input = { dx: 0, dy: 0 };
  const k = killerId ? players.get(killerId) : null;
  events.push(k && k !== p ? `${k.name} sank ${p.name}'s ship!` : `${p.name}'s ship sank`);
  notify(p, `Your ship sank! You lost ${loss} doubloons. The port rebuilt your ship.`);
  saveChar(p);
}

// Cannons: the main attack at sea. One ball per gun, spread in a fan toward the aim
function fireCannons(p, slot, ax, ay) {
  if (slot !== 'primary') return notify(p, 'Spells are off at sea. Press SPACE to fire the cannons');
  if (p.cd.cannon > 0) return;
  const ship = SHIPS[p.shipType];
  p.cd.cannon = ship.cd;
  let dx = ax - p.x, dy = ay - p.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const base = Math.atan2(dy, dx);
  const dmg = Math.round(ship.dmg * p.power);
  for (let i = 0; i < ship.guns; i++) {
    const a = base + (i - (ship.guns - 1) / 2) * 0.2;
    cannonballs.push({ id: ballId++, owner: p.id, fromPirate: false, x: p.x, y: p.y, vx: Math.cos(a) * 9, vy: Math.sin(a) * 9, life: 0.9, dmg });
  }
  castList.push({ id: p.id, sp: 'cannon', kind: 'bolt', x: round(p.x), y: round(p.y), ex: round(p.x), ey: round(p.y), dx: round(dx), dy: round(dy), c: '#ffe27a', targets: null });
}
function updateCannonballs() {
  const alive = [];
  for (const b of cannonballs) {
    b.life -= DT;
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    let done = b.life <= 0 || tileAt(b.x, b.y) !== WATER;
    if (!done && b.fromPirate) {
      for (const t of players.values()) {
        if (t.sailing && !t.dead && dist(t.x, t.y, b.x, b.y) < 0.6) { damageShip(t, b.dmg, null); done = true; break; }
      }
    } else if (!done) {
      const pi = pirates.find((q) => q.hp > 0 && dist(q.x, q.y, b.x, b.y) < 0.7);
      if (pi) {
        hitPirate(pi, b.dmg, b.owner);
        done = true;
      } else {
        for (const t of players.values()) {
          if (t.sailing && !t.dead && t.id !== b.owner && dist(t.x, t.y, b.x, b.y) < 0.6) { damageShip(t, b.dmg, b.owner); done = true; break; }
        }
      }
    }
    if (!done) alive.push(b);
  }
  cannonballs = alive;
}

// Pirate ships hunt player ships within reach, otherwise they cruise near home
function hitPirate(pi, dmg, attackerId) {
  if (pi.hp <= 0) return;
  pi.hp -= dmg;
  if (pi.hp > 0) return;
  pi.hp = 0;
  pi.respawnAt = time() + PIRATE.respawn;
  const k = attackerId ? players.get(attackerId) : null;
  if (k) {
    k.doubloons += PIRATE.dub;
    k.gold += PIRATE.gold;
    k.kills++;
    gainXp(k, PIRATE.xp);
    events.push(`${k.name} sank a ${PIRATE.name}! (+${PIRATE.dub} doubloons)`);
    saveChar(k);
  }
}
function updatePirates() {
  const t = time();
  for (const pi of pirates) {
    if (pi.hp <= 0) {
      if (t >= pi.respawnAt) {
        pi.x = pi.home.x;
        pi.y = pi.home.y;
        pi.hp = pi.mhp;
      }
      continue;
    }
    let target = null, best = PIRATE.aggro;
    for (const p of players.values()) {
      if (!p.sailing || p.dead) continue;
      const d = dist(p.x, p.y, pi.x, pi.y);
      if (d < best) { best = d; target = p; }
    }
    let mx, my, sp;
    if (target) {
      mx = target.x - pi.x;
      my = target.y - pi.y;
      sp = PIRATE.speed;
    } else {
      if (t >= pi.think) {
        pi.think = t + 4;
        pi.wander = { x: pi.home.x + (rnd() - 0.5) * 8, y: pi.home.y + (rnd() - 0.5) * 8 };
      }
      mx = pi.wander.x - pi.x;
      my = pi.wander.y - pi.y;
      sp = PIRATE.speed * 0.5;
    }
    const len = Math.hypot(mx, my);
    if (len > 0.6) {
      const nx = pi.x + (mx / len) * sp * DT, ny = pi.y + (my / len) * sp * DT;
      if (shipCanStand(nx, pi.y)) pi.x = nx;
      if (shipCanStand(pi.x, ny)) pi.y = ny;
    }
    if (target && best <= PIRATE.range && t >= pi.nextShot) {
      pi.nextShot = t + PIRATE.rate;
      const ang = Math.atan2(target.y - pi.y, target.x - pi.x);
      cannonballs.push({ id: ballId++, owner: null, fromPirate: true, x: pi.x, y: pi.y, vx: Math.cos(ang) * 8, vy: Math.sin(ang) * 8, life: 1.0, dmg: PIRATE.dmg });
    }
  }
}

// Treasure chests float on the sea; sail over one to pick it up
function updateChests() {
  const t = time();
  for (const c of chests) {
    if (!c.on) {
      if (t >= c.respawnAt) {
        const s = randomSeaTile();
        c.x = s.x;
        c.y = s.y;
        c.on = true;
      }
      continue;
    }
    for (const p of players.values()) {
      if (p.sailing && !p.dead && dist(p.x, p.y, c.x, c.y) < 1.0) {
        const amt = 10 + Math.floor(rnd() * 9);
        p.doubloons += amt;
        c.on = false;
        c.respawnAt = t + 45;
        events.push(`${p.name} found a treasure chest (+${amt} doubloons)`);
        saveChar(p);
        break;
      }
    }
  }
}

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
    if (t < p.burnUntil) hurtPlayer(p, 4 * DT, p.burnBy, {});
    if (p.cls === 'druid' && t - p.lastHurt > 5 && p.hp < p.mhp) p.hp = Math.min(p.mhp, p.hp + 2 * DT);
    if (p.sailing) {
      const sp = SHIPS[p.shipType].speed * (t < p.slowUntil ? 0.5 : 1);
      const sdx = p.input.dx, sdy = p.input.dy;
      if (sdx || sdy) {
        const nx = p.x + sdx * sp * DT, ny = p.y + sdy * sp * DT;
        if (shipCanStand(nx, p.y)) p.x = nx;
        if (shipCanStand(p.x, ny)) p.y = ny;
      }
      continue;
    }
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
      const hitMobNow = mobs.some((m) => m.hp > 0 && dist(m.x, m.y, pr.x, pr.y) < 0.6);
      const hitBossNow = pr.owner && Object.values(bosses).some((b) => b.alive && dist(b.x, b.y, pr.x, pr.y) < 1.3);
      if (hitPlayer || hitSlime || hitMobNow || hitBossNow) {
        detonate(pr, true);
        done = true;
      }
    }
    if (!done) alive.push(pr);
  }
  projectiles = alive;
}

function updateStrikes() {
  const t = time();
  pending = pending.filter((s) => {
    if (t < s.at) return true;
    damageArea(s.owner, s.x, s.y, s.r, s.dmg, { color: s.c, root: s.root, burn: s.burn });
    return false;
  });
}

function updateTraps() {
  traps = traps.filter((tr) => {
    tr.life -= DT;
    if (tr.life <= 0) return false;
    for (const p of players.values()) {
      if (p.id === tr.owner || p.dead || inTown(p.x, p.y)) continue;
      if (dist(p.x, p.y, tr.x, tr.y) < tr.r) {
        hurtPlayer(p, tr.dmg, tr.owner, { root: tr.root });
        fxList.push({ x: round(tr.x), y: round(tr.y), r: tr.r * 1.5, color: tr.c });
        return false;
      }
    }
    return true;
  });
}

function updateZones() {
  const t = time();
  zones = zones.filter((z) => t < z.until);
  for (const z of zones) {
    for (const p of players.values()) {
      if (p.dead || inTown(p.x, p.y) || p.id === z.owner) continue;
      const d = dist(p.x, p.y, z.x, z.y);
      if (d > z.r) continue;
      if (z.pull && d > 0.2) {
        const nx = p.x + ((z.x - p.x) / d) * z.pull * DT;
        const ny = p.y + ((z.y - p.y) / d) * z.pull * DT;
        if (canStand(nx, p.y)) p.x = nx;
        if (canStand(p.x, ny)) p.y = ny;
      }
      hurtPlayer(p, z.dps * DT, z.owner, { slow: z.slow || 0, root: z.root || 0, burn: !!z.burn });
    }
  }
}

function updateBarriers() {
  const t = time();
  barriers = barriers.filter((b) => t < b.until);
  barrierKeys = new Set(barriers.map((b) => b.tx + ',' + b.ty));
}

function checkVisits() {
  for (const p of players.values()) {
    if (p.quest && !p.dead) questAdvance(p, 'visit');
  }
}

// ---------- NETWORK ----------
function publicInfo(p) {
  const t = time();
  return {
    id: p.id, name: p.name, cls: p.cls, lvl: p.lvl, kills: p.kills,
    look: p.look, weapon: p.weapon, hat: p.hatItem,
    x: round(p.x), y: round(p.y), hp: Math.ceil(p.hp), mhp: p.mhp, dead: p.dead,
    slowed: t < p.slowUntil, rooted: t < p.rootUntil, stone: t < p.stoneUntil,
    burning: t < p.burnUntil,
    sail: p.sailing ? p.shipType : null,
    shield: t < p.shieldUntil ? Math.ceil(p.shieldHp) : 0,
  };
}

function selfInfo(p) {
  return {
    ...publicInfo(p),
    mp: Math.ceil(p.mp), mmp: p.mmp, xp: p.xp,
    need: p.lvl >= MAX_LEVEL ? 0 : p.lvl * 100,
    gold: p.gold, power: round(p.power),
    owned: [...p.owned], loadout: p.loadout, cd: p.cd,
    weapons: [...p.weapons], hats: [...p.hats],
    passive: PASSIVE_TEXT[CLASSES[p.cls].passive], sig: CLASSES[p.cls].sig,
    respawnIn: Math.max(0, round(p.respawnAt - time())),
    quest: questInfo(p), questDone: p.questDone,
    doubloons: p.doubloons, ships: [...p.ships], shipType: p.shipType, shipHp: p.shipHp,
    shipMhp: p.shipType ? SHIPS[p.shipType].hp : 0, sailing: p.sailing,
  };
}

function bossInfo(b) {
  return {
    key: b.key, name: b.def.name, color: b.def.color,
    x: round(b.x), y: round(b.y), hp: Math.ceil(b.hp), mhp: b.mhp,
    windup: round(b.windup), kind: b.windupKind, total: round(b.windupTotal), enraged: b.enraged,
  };
}

function broadcast() {
  const t = time();
  const list = [...players.values()].map(publicInfo);
  const proj = projectiles.map((p) => ({ id: p.id, sp: p.sp, x: round(p.x), y: round(p.y), c: p.color, s: p.size }));
  const sl = slimes.filter((s) => s.hp > 0).map((s) => ({ id: s.id, x: round(s.x), y: round(s.y), hp: s.hp, mhp: s.mhp }));
  const ml = mobs.filter((m) => m.hp > 0).map((m) => ({ id: m.id, type: m.type, x: round(m.x), y: round(m.y), hp: m.hp, mhp: m.mhp }));
  const pend = pending.map((s) => ({ id: s.id, x: round(s.x), y: round(s.y), left: round(Math.max(0, s.at - t)), total: s.total, r: s.r, c: s.c }));
  const tr = traps.map((x) => ({ id: x.id, x: round(x.x), y: round(x.y), life: round(x.life), r: x.r, c: x.c }));
  const zn = zones.map((z) => ({ id: z.id, x: round(z.x), y: round(z.y), r: z.r, left: round(z.until - t), c: z.color, style: z.style }));
  const bar = barriers.map((b) => ({ id: b.id, x: b.tx, y: b.ty, left: round(b.until - t) }));
  const bl = Object.values(bosses).filter((b) => b.alive).map(bossInfo);
  const pl = pirates.filter((q) => q.hp > 0).map((q) => ({ id: q.id, x: round(q.x), y: round(q.y), hp: q.hp, mhp: q.mhp }));
  const bls = cannonballs.map((b) => ({ id: b.id, x: round(b.x), y: round(b.y), pirate: b.fromPirate ? 1 : 0 }));
  const chl = chests.filter((c) => c.on).map((c) => ({ id: c.id, x: round(c.x), y: round(c.y) }));
  for (const p of players.values()) {
    send(p.ws, {
      t: 's', me: selfInfo(p), players: list, proj, slimes: sl, mobs: ml, bosses: bl, pirates: pl, balls: bls, chests: chl,
      pend, traps: tr, zones: zn, barriers: bar, fx: fxList, ev: events, ch: chatOut, casts: castList,
    });
  }
  fxList = [];
  events = [];
  chatOut = [];
  castList = [];
}

function tick() {
  updatePlayers();
  updateSlimes();
  updateMobs();
  for (const b of Object.values(bosses)) updateBoss(b);
  updateBarriers();
  updateProjectiles();
  updateCannonballs();
  updatePirates();
  updateChests();
  updateStrikes();
  updateTraps();
  updateZones();
  checkVisits();
  broadcast();
}

// ---------- JOINING ----------
function joinGame(ws, msg) {
  if (!ws.userKey || ws.player) return;
  if (players.size >= MAX_PLAYERS) return send(ws, { t: 'note', text: 'The realm is full, try again soon.' });
  if (onlineKeys.has(ws.userKey)) return send(ws, { t: 'note', text: 'Already in the realm' });
  const acc = accounts[ws.userKey];
  if (!acc) return;
  const cls = acc.char ? acc.char.cls : (CLASSES[msg.cls] ? msg.cls : 'pyromancer');
  const id = String(nextId++);
  const p = createPlayer(id, ws, acc.name, cls);
  p.key = ws.userKey;
  if (acc.char) restoreChar(p, acc.char);
  p.look = cleanLook(msg.look || (acc.char && acc.char.look), cls);
  recalc(p);
  ws.player = p;
  players.set(id, p);
  onlineKeys.add(p.key);
  saveChar(p);
  send(ws, {
    t: 'welcome', id, map: mapRows, mapW: MAP_W, mapH: MAP_H,
    town: TOWN, shops: SHOP, spells: SPELLS, classes: CLASSES, lira: LIRA, weapons: WEAPONS, hats: HATS, ships: SHIPS, port: HARBOR,
    bosses: Object.fromEntries(BOSS_KEYS.map((k) => [k, { name: BOSSES[k].name, color: BOSSES[k].color, mhp: BOSSES[k].hp }])),
  });
  events.push(`${acc.name} the ${CLASSES[cls].name} entered the realm`);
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
  ws.on('error', () => {});

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.t === 'auth') return handleAuth(ws, msg);
    if (msg.t === 'join') return joinGame(ws, msg);

    const p = ws.player;
    if (!p) return;
    switch (msg.t) {
      case 'input':
        p.input = { dx: clamp(Number(msg.dx) || 0, -1, 1), dy: clamp(Number(msg.dy) || 0, -1, 1) };
        break;
      case 'cast':
        cast(p, msg.slot, Number(msg.x) || 0, Number(msg.y) || 0);
        break;
      case 'buy':
        buy(p, String(msg.item));
        break;
      case 'equip':
        equipSpell(p, String(msg.item), Number(msg.slot));
        break;
      case 'weapon':
        equipWeapon(p, String(msg.item));
        break;
      case 'hat':
        equipHat(p, msg.item === null ? null : String(msg.item));
        break;
      case 'sail':
        sailCmd(p, String(msg.item));
        break;
      case 'dock':
        dockShip(p);
        break;
      case 'quest':
        questCmd(p, String(msg.action));
        break;
      case 'chat':
        chat(p, msg.text);
        break;
    }
  });

  ws.on('close', () => {
    const p = ws.player;
    if (!p) return;
    saveChar(p);
    players.delete(p.id);
    onlineKeys.delete(p.key);
    events.push(`${p.name} left the realm`);
  });
});

// ---------- START ----------
loadAccounts();
setInterval(tick, DT * 1000);
setInterval(() => { for (const p of players.values()) saveChar(p); }, 15000);
process.on('SIGTERM', () => { saveAllNow(); process.exit(0); });
process.on('SIGINT', () => { saveAllNow(); process.exit(0); });

server.listen(PORT, () => {
  console.log(`Wizard Realm running on port ${PORT}`);
  console.log(`Accounts file: ${ACCOUNTS_FILE}`);
  for (const b of Object.values(bosses)) spawnBoss(b);
});
