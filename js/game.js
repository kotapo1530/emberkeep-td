// EMBERKEEP: 深淵の灯火 — Core Game Engine, Mazing TD, Roguelike Draft, & Meta-Progression
import {
  GRID_COLS, GRID_ROWS, SPRITE_MANIFEST, TOWERS, TOWER_ORDER,
  HEROES, ENEMIES, STAGES, BUFF_CARDS, META_UPGRADES,
} from './data.js';
import { sound } from './audio.js';
import { keyOf, inBounds, isMazeValid, tracePathFrom } from './pathfinding.js';
import { GameRenderer } from './renderer.js';

const SAVE_KEY = 'emberkeep_td_save_v1';

class EmberkeepGame {
  constructor() {
    this.sprites = {};
    this.save = this.loadSave();

    // DOM Elements
    this.canvas = document.getElementById('game-canvas');
    this.canvasWrap = document.getElementById('canvas-wrap');
    this.renderer = new GameRenderer(this.canvas, this.sprites);

    // State
    this.screen = 'lobby'; // 'lobby' | 'playing'
    this.selectedStageIdx = 0;
    this.selectedHeroId = this.save.lastHero || 'ash';

    // Run state
    this.stage = STAGES[0];
    this.hp = 20;
    this.maxHp = 20;
    this.gold = 140;
    this.wave = 0;
    this.maxWaves = 15;
    this.endless = false;
    this.xp = 0;
    this.xpNeeded = 45;
    this.runLevel = 1;
    this.kills = 0;
    this.shardsEarned = 0;
    this.speedMult = 1;
    this.paused = false;
    this.gameOver = false;
    this.victory = false;

    this.towers = [];
    this.enemies = [];
    this.projectiles = [];
    this.bolts = [];
    this.particles = [];
    this.floatingTexts = [];
    this.hero = null;
    this.activeBuffs = [];

    this.mods = this.createBaseMods();

    // Pathfinding state
    this.flowField = null;
    this.paths = [];
    this.previewPaths = null;
    this.previewValid = false;

    // Input & UI selection
    this.selectedBuildType = null;
    this.selectedTower = null;
    this.hoverTile = null;
    this.invalidFlash = null;
    this.isPointerDown = false;
    this.dragHero = false;

    // Wave spawner
    this.waveState = 'prep'; // 'prep' | 'spawning' | 'clearing'
    this.prepTimer = 4.5;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.campfireShotTimer = 0;
    this.shake = 0;
    this.draftQueue = 0;
    this.draftOpen = false;
    this.currentDraftCards = [];

    this.time = 0;
    this.lastTs = 0;

    this.bindUI();
    this.preloadSprites().then(() => {
      this.renderLobby();
      this.handleResize();
      requestAnimationFrame((ts) => this.loop(ts));
    });
  }

  loadSave() {
    const fallback = {
      shards: 40,
      bestWave: 0,
      clears: {},
      lastHero: 'ash',
      upgrades: { towerDmg: 0, startGold: 0, campfireHp: 0, heroPower: 0 },
    };
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return {
        ...fallback,
        ...parsed,
        upgrades: { ...fallback.upgrades, ...(parsed.upgrades || {}) },
        clears: { ...(parsed.clears || {}) },
      };
    } catch {
      return fallback;
    }
  }

  persistSave() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.save));
    } catch {}
  }

  createBaseMods() {
    const u = this.save.upgrades;
    return {
      globalDmg: u.towerDmg * 0.08,
      globalSpd: 0,
      globalRange: 0,
      critChance: 0.08,
      critMult: 1.75,
      goldMult: 1.0,
      costMult: 1.0,
      ballistaExtra: 0,
      burnExplode: 0,
      infernoSplash: 0,
      burnDmgMult: 1.0,
      frostVuln: 0,
      frostSplit: 0,
      stormChain: 0,
      stormDmg: 0,
      sanctuaryMult: 1.0,
      heroDmg: u.heroPower * 0.12,
      heroCdMult: 1.0,
      heroAuraMult: 1.0,
      campfireTurret: 0,
      executePct: 0,
      bossDmg: 0,
    };
  }

  async preloadSprites() {
    const entries = Object.entries(SPRITE_MANIFEST);
    await Promise.all(
      entries.map(([key, src]) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => { this.sprites[key] = img; resolve(); };
        img.onerror = () => { this.sprites[key] = img; resolve(); };
        img.src = src;
      }))
    );
    const loader = document.getElementById('loading-overlay');
    if (loader) loader.classList.add('hidden');
  }

  // ==================== LOBBY & META UI ====================
  renderLobby() {
    document.getElementById('lobby-shards').textContent = this.save.shards;
    document.getElementById('lobby-best-wave').textContent = `最高 WAVE ${this.save.bestWave}`;

    // Hero cards
    const heroBox = document.getElementById('hero-select-list');
    heroBox.innerHTML = '';
    for (const h of Object.values(HEROES)) {
      const card = document.createElement('button');
      card.className = `hero-card ${this.selectedHeroId === h.id ? 'active' : ''}`;
      card.innerHTML = `
        <img src="${SPRITE_MANIFEST[h.sprite]}" alt="${h.name}" class="hero-thumb">
        <div class="hero-card-info">
          <div class="hero-card-name">${h.name}</div>
          <div class="hero-card-aura">${h.auraDesc}</div>
          <div class="hero-card-skill">奥義: ${h.skillName}</div>
        </div>
      `;
      card.onclick = () => {
        sound.unlock();
        sound.playPlace();
        this.selectedHeroId = h.id;
        this.save.lastHero = h.id;
        this.persistSave();
        this.renderLobby();
      };
      heroBox.appendChild(card);
    }

    // Stage cards
    const stageBox = document.getElementById('stage-select-list');
    stageBox.innerHTML = '';
    STAGES.forEach((st, idx) => {
      const cleared = !!this.save.clears[st.id];
      const btn = document.createElement('button');
      btn.className = `stage-card ${this.selectedStageIdx === idx ? 'active' : ''}`;
      btn.innerHTML = `
        <div class="stage-card-top">
          <span class="stage-name">${st.name}</span>
          <span class="stage-badge ${st.difficulty.toLowerCase()}">${cleared ? '★ CLEAR' : st.difficulty}</span>
        </div>
        <div class="stage-sub">${st.subtitle}</div>
      `;
      btn.onclick = () => {
        sound.unlock();
        sound.playPlace();
        this.selectedStageIdx = idx;
        this.renderLobby();
      };
      stageBox.appendChild(btn);
    });

    // Meta upgrades modal content
    this.renderMetaUpgrades();
  }

  renderMetaUpgrades() {
    const list = document.getElementById('meta-upgrade-list');
    document.getElementById('meta-shards-val').textContent = this.save.shards;
    list.innerHTML = '';
    for (const u of META_UPGRADES) {
      const lv = this.save.upgrades[u.id] || 0;
      const maxed = lv >= u.maxLv;
      const cost = Math.round(u.baseCost * Math.pow(1.45, lv));
      const canBuy = !maxed && this.save.shards >= cost;
      const row = document.createElement('div');
      row.className = 'meta-row';
      row.innerHTML = `
        <div class="meta-icon">${u.icon}</div>
        <div class="meta-info">
          <div class="meta-title">${u.name} <span class="meta-lv">Lv.${lv}/${u.maxLv}</span></div>
          <div class="meta-desc">${u.desc}</div>
        </div>
        <button class="meta-buy-btn ${canBuy ? '' : 'disabled'}" ${canBuy ? '' : 'disabled'}>
          ${maxed ? 'MAX' : `💎 ${cost}`}
        </button>
      `;
      const btn = row.querySelector('.meta-buy-btn');
      btn.onclick = () => {
        if (!canBuy) return;
        sound.unlock();
        sound.playUpgrade();
        this.save.shards -= cost;
        this.save.upgrades[u.id] = lv + 1;
        this.persistSave();
        this.renderLobby();
      };
      list.appendChild(row);
    }
  }

  // ==================== START RUN ====================
  startRun() {
    sound.unlock();
    sound.playDraft();
    this.screen = 'playing';
    document.getElementById('lobby-screen').classList.add('hidden');
    document.getElementById('game-screen').classList.remove('hidden');
    document.getElementById('result-modal').classList.add('hidden');
    document.getElementById('draft-modal').classList.add('hidden');

    this.stage = STAGES[this.selectedStageIdx];
    this.mods = this.createBaseMods();
    this.maxHp = 20 + this.save.upgrades.campfireHp * 3;
    this.hp = this.maxHp;
    this.gold = 140 + this.save.upgrades.startGold * 20;
    this.wave = 0;
    this.endless = false;
    this.xp = 0;
    this.xpNeeded = 42;
    this.runLevel = 1;
    this.kills = 0;
    this.shardsEarned = 0;
    this.paused = false;
    this.gameOver = false;
    this.victory = false;
    this.draftQueue = 0;
    this.draftOpen = false;
    this.activeBuffs = [];

    this.towers = [];
    this.enemies = [];
    this.projectiles = [];
    this.bolts = [];
    this.particles = [];
    this.floatingTexts = [];
    this.selectedBuildType = 'ballista';
    this.selectedTower = null;
    this.hoverTile = null;
    this.invalidFlash = null;

    // Place hero right beside campfire
    const cf = this.stage.campfire;
    this.hero = {
      id: this.selectedHeroId,
      x: cf.c + 0.5,
      y: Math.max(1.5, cf.r - 0.65),
      facing: 1,
      moveTarget: null,
      moving: false,
      fireCd: 0,
      skillCd: 2.5,
      attackAnim: 0,
    };

    this.recomputePaths();
    this.waveState = 'prep';
    this.prepTimer = 5.0;
    this.spawnQueue = [];

    this.handleResize();
    this.renderTowerDeck();
    this.updateHUD();
    this.showBanner('迷路を築き、灯火を守れ！', 'タワーを配置して敵の進路を操ろう', '#fbbf24');
  }

  returnToLobby() {
    this.screen = 'lobby';
    document.getElementById('game-screen').classList.add('hidden');
    document.getElementById('result-modal').classList.add('hidden');
    document.getElementById('draft-modal').classList.add('hidden');
    document.getElementById('lobby-screen').classList.remove('hidden');
    this.renderLobby();
  }

  // ==================== PATHFINDING & MAZING ====================
  buildBlockedSet(extraTile = null) {
    const set = new Set();
    for (const r of this.stage.rocks) set.add(keyOf(r.c, r.r));
    for (const t of this.towers) set.add(keyOf(t.c, t.r));
    if (extraTile) set.add(keyOf(extraTile.c, extraTile.r));
    return set;
  }

  canPlaceTileBasic(c, r) {
    if (!inBounds(c, r)) return false;
    const cf = this.stage.campfire;
    if (c === cf.c && r === cf.r) return false;
    for (const p of this.stage.portals) if (p.c === c && p.r === r) return false;
    for (const rock of this.stage.rocks) if (rock.c === c && rock.r === r) return false;
    for (const t of this.towers) if (t.c === c && t.r === r) return false;
    return true;
  }

  recomputePaths() {
    const blocked = this.buildBlockedSet();
    const res = isMazeValid(this.stage.campfire, this.stage.portals, blocked, []);
    this.flowField = res.dist;
    this.paths = this.stage.portals.map((p) => tracePathFrom(p, this.stage.campfire, this.flowField));
    this.recomputeAuras();
  }

  updatePlacementPreview(c, r) {
    if (!this.selectedBuildType || !inBounds(c, r)) {
      this.hoverTile = null;
      this.previewPaths = null;
      this.previewValid = false;
      return;
    }
    this.hoverTile = { c, r };
    if (!this.canPlaceTileBasic(c, r)) {
      this.previewValid = false;
      this.previewPaths = null;
      return;
    }
    const blocked = this.buildBlockedSet({ c, r });
    const res = isMazeValid(this.stage.campfire, this.stage.portals, blocked, this.enemies);
    this.previewValid = res.valid;
    this.previewPaths = res.valid
      ? this.stage.portals.map((p) => tracePathFrom(p, this.stage.campfire, res.dist))
      : this.paths;
  }

  getTowerCost(typeId) {
    return Math.max(10, Math.round(TOWERS[typeId].cost * this.mods.costMult));
  }

  getUpgradeCost(tower) {
    const base = TOWERS[tower.type].upgradeBase;
    return Math.max(15, Math.round(base * Math.pow(1.65, tower.level - 1) * this.mods.costMult));
  }

  tryPlaceTower(c, r) {
    if (!this.selectedBuildType) return false;
    const cost = this.getTowerCost(this.selectedBuildType);
    if (!this.canPlaceTileBasic(c, r)) return false;

    const blocked = this.buildBlockedSet({ c, r });
    const check = isMazeValid(this.stage.campfire, this.stage.portals, blocked, this.enemies);
    if (!check.valid) {
      sound.playError();
      this.invalidFlash = { c, r, timer: 0.7 };
      this.addFloatingText(c + 0.5, r + 0.3, '道を塞げません！', '#f87171', 13);
      return false;
    }

    if (this.gold < cost) {
      sound.playError();
      this.addFloatingText(c + 0.5, r + 0.3, 'ゴールド不足', '#fbbf24', 13);
      return false;
    }

    this.gold -= cost;
    const tower = {
      id: Math.random().toString(36).slice(2),
      type: this.selectedBuildType,
      c,
      r,
      level: 1,
      spent: cost,
      fireCd: 0.15,
      recoil: 0,
      sanctuaryBoosted: false,
      heroBoosted: false,
      kills: 0,
    };
    this.towers.push(tower);
    this.flowField = check.dist;
    this.paths = this.stage.portals.map((p) => tracePathFrom(p, this.stage.campfire, this.flowField));
    this.recomputeAuras();

    sound.playPlace();
    this.spawnBurst(c + 0.5, r + 0.5, TOWERS[tower.type].color, 10, 1.5);
    this.hoverTile = null;
    this.previewPaths = null;
    this.updateHUD();
    this.renderTowerDeck();
    return true;
  }

  recomputeAuras() {
    const sancRange = TOWERS.sanctuary.auraRange + (this.mods.sanctuaryMult - 1) * 0.6;
    const hDef = this.hero ? HEROES[this.hero.id] : null;
    for (const t of this.towers) {
      t.sanctuaryBoosted = false;
      t.sanctuaryPower = 0;
      t.heroBoosted = false;

      // Check Sanctuary towers
      for (const other of this.towers) {
        if (other === t || other.type !== 'sanctuary') continue;
        const d = Math.hypot(t.c - other.c, t.r - other.r);
        if (d <= sancRange) {
          t.sanctuaryBoosted = true;
          t.sanctuaryPower = Math.max(t.sanctuaryPower, 1 + (other.level - 1) * 0.25);
        }
      }

      // Check Hero proximity
      if (this.hero && hDef) {
        const d = Math.hypot(t.c + 0.5 - this.hero.x, t.r + 0.5 - this.hero.y);
        if (d <= hDef.auraRange) t.heroBoosted = true;
      }
    }
  }

  getTowerStats(t) {
    const def = TOWERS[t.type];
    const lvDmgMult = Math.pow(1.48, t.level - 1);
    const lvSpdMult = 1 + (t.level - 1) * 0.12;
    const lvRngBonus = (t.level - 1) * 0.18;

    let dmgMult = 1 + this.mods.globalDmg;
    let spdMult = 1 + this.mods.globalSpd;
    let critChance = this.mods.critChance;

    if (t.type === 'storm') dmgMult += this.mods.stormDmg;

    if (t.sanctuaryBoosted) {
      const p = t.sanctuaryPower * this.mods.sanctuaryMult;
      dmgMult += TOWERS.sanctuary.auraDmgBuff * p;
      spdMult += TOWERS.sanctuary.auraSpdBuff * p;
    }
    if (t.heroBoosted && this.hero) {
      const hDef = HEROES[this.hero.id];
      if (hDef.auraType === 'speed') spdMult += hDef.auraValue * this.mods.heroAuraMult;
      if (hDef.auraType === 'crit') critChance += hDef.auraValue * this.mods.heroAuraMult;
    }

    return {
      damage: Math.round(def.damage * lvDmgMult * dmgMult),
      fireRate: def.fireRate * lvSpdMult * spdMult,
      range: (def.range + lvRngBonus) * (1 + this.mods.globalRange),
      critChance,
    };
  }

  upgradeSelectedTower() {
    const t = this.selectedTower;
    if (!t || t.level >= 4) return;
    const cost = this.getUpgradeCost(t);
    if (this.gold < cost) {
      sound.playError();
      return;
    }
    this.gold -= cost;
    t.level += 1;
    t.spent += cost;
    this.recomputeAuras();
    sound.playUpgrade();
    this.spawnBurst(t.c + 0.5, t.r + 0.5, '#fde047', 16, 2.2);
    this.addFloatingText(t.c + 0.5, t.r + 0.15, `LV.${t.level} UP!`, '#fde047', 15);
    this.updateTowerInspector();
    this.updateHUD();
    this.renderTowerDeck();
  }

  sellSelectedTower() {
    const t = this.selectedTower;
    if (!t) return;
    const refund = Math.round(t.spent * 0.72);
    this.gold += refund;
    this.towers = this.towers.filter((x) => x !== t);
    this.selectedTower = null;
    this.recomputePaths();
    sound.playPlace();
    this.addFloatingText(t.c + 0.5, t.r + 0.3, `+${refund}G`, '#fbbf24', 14);
    this.updateTowerInspector();
    this.updateHUD();
    this.renderTowerDeck();
  }

  // ==================== WAVE DIRECTOR ====================
  startNextWave() {
    this.wave += 1;
    this.waveState = 'spawning';
    this.spawnQueue = [];
    this.spawnTimer = 0.2;

    const w = this.wave;
    const hpScale = Math.pow(1.22, w - 1) * this.stage.hpMult;
    const count = 8 + Math.floor(w * 2.6);

    const isSpiderBoss = w === 5 || (w > 15 && w % 5 === 0 && w % 10 !== 0);
    const isDragonBoss = w === 10 || w === 15 || (w > 15 && w % 10 === 0);

    for (let i = 0; i < count; i++) {
      let type = 'crawler';
      const roll = Math.random();
      if (w >= 4 && roll < 0.28) type = 'wraith';
      else if (w >= 2 && roll < 0.56) type = 'brute';
      this.spawnQueue.push({
        type,
        hpScale,
        delay: Math.max(0.24, 0.78 - w * 0.025) * (0.8 + Math.random() * 0.4),
        portalIdx: i % this.stage.portals.length,
      });
    }

    if (isSpiderBoss || isDragonBoss) {
      const bType = isDragonBoss ? 'boss_dragon' : 'boss_spider';
      this.spawnQueue.push({
        type: bType,
        hpScale: Math.pow(1.18, Math.max(0, w - 5)) * this.stage.hpMult,
        delay: 1.4,
        portalIdx: 0,
      });
      sound.playBossHorn();
      this.shake = 0.55;
      this.showBanner(`BOSS WAVE ${w}`, ENEMIES[bType].name + ' 襲来！', '#e879f9');
    } else {
      this.showBanner(`WAVE ${w}`, `深淵の群れが迫る…`, '#fb923c');
    }

    this.updateHUD();
  }

  spawnEnemy(entry) {
    const def = ENEMIES[entry.type];
    const portal = this.stage.portals[entry.portalIdx % this.stage.portals.length];
    const maxHp = Math.round(def.hp * entry.hpScale);
    this.enemies.push({
      id: Math.random().toString(36).slice(2),
      type: entry.type,
      name: def.name,
      sprite: def.sprite,
      x: portal.c + 0.5 + (Math.random() - 0.5) * 0.16,
      y: portal.r + 0.5 + (Math.random() - 0.5) * 0.16,
      hp: maxHp,
      maxHp,
      speed: def.speed * (1 + Math.min(0.4, (this.wave - 1) * 0.015)),
      gold: def.gold,
      xp: def.xp,
      dmg: def.dmg,
      scale: def.scale,
      armor: def.armor || 0,
      evade: def.evade || 0,
      isBoss: !!def.isBoss,
      facing: 1,
      phase: Math.random() * Math.PI * 2,
      slowTimer: 0,
      slowPct: 0,
      burnTimer: 0,
      burnDps: 0,
      stunTimer: 0,
      hitFlash: 0,
      dead: false,
    });
  }

  // ==================== HERO SKILL ====================
  triggerHeroSkill() {
    if (!this.hero || this.hero.skillCd > 0 || this.paused || this.gameOver) return;
    const h = this.hero;
    const hDef = HEROES[h.id];
    h.skillCd = hDef.skillCooldown * this.mods.heroCdMult;
    h.attackAnim = 1;
    sound.playSkill();
    this.shake = 0.45;

    const power = (1 + this.mods.globalDmg + this.mods.heroDmg) * (1 + (this.runLevel - 1) * 0.14);

    if (h.id === 'ash') {
      // Crimson Judgment: huge AoE meteor nova + stun + burn
      const radius = 3.2;
      const dmg = Math.round(135 * power);
      this.spawnRing(h.x, h.y, radius, '#fb923c', 5);
      this.spawnRing(h.x, h.y, radius * 0.65, '#fde047', 3);
      this.spawnBurst(h.x, h.y, '#fb923c', 30, 4.2);
      this.addFloatingText(h.x, h.y - 0.6, '紅蓮の審判！', '#fde047', 17);

      for (const e of this.enemies) {
        if (e.dead) continue;
        if (Math.hypot(e.x - h.x, e.y - h.y) <= radius) {
          this.damageEnemy(e, dmg, 'fire', true);
          e.stunTimer = Math.max(e.stunTimer, e.isBoss ? 0.8 : 1.9);
          e.burnTimer = Math.max(e.burnTimer, 4.0);
          e.burnDps = Math.max(e.burnDps, Math.round(28 * power));
        }
      }
    } else {
      // Starlight Volley: 14 homing moon arrows across the entire dungeon!
      this.spawnRing(h.x, h.y, 2.4, '#38bdf8', 4);
      this.addFloatingText(h.x, h.y - 0.6, '星屑の豪雨！', '#7dd3fc', 17);
      const alive = this.enemies.filter((e) => !e.dead);
      const dmg = Math.round(72 * power);
      for (let i = 0; i < 14; i++) {
        const target = alive.length > 0 ? alive[i % alive.length] : null;
        if (!target) break;
        const ang = (Math.PI * 2 * i) / 14;
        this.projectiles.push({
          kind: 'moonArrow',
          x: h.x + Math.cos(ang) * 0.35,
          y: h.y + Math.sin(ang) * 0.35,
          vx: Math.cos(ang) * 9,
          vy: Math.sin(ang) * 9,
          speed: 11.5,
          target,
          damage: dmg,
          slowPct: 0.4,
          slowDur: 2.5,
          homing: true,
        });
      }
    }
    this.updateHUD();
  }

  // ==================== COMBAT & DAMAGE ====================
  damageEnemy(e, rawDmg, elem = 'phys', forceCrit = false) {
    if (e.dead) return;
    if (e.evade > 0 && elem === 'phys' && !forceCrit && Math.random() < e.evade) {
      this.addFloatingText(e.x, e.y - 0.4, 'MISS', '#cbd5e1', 11);
      return;
    }

    let dmg = rawDmg;
    if (e.armor > 0 && elem === 'phys') dmg *= (1 - e.armor);
    if (e.slowTimer > 0 && this.mods.frostVuln > 0) dmg *= (1 + this.mods.frostVuln);
    if (e.isBoss && this.mods.bossDmg > 0) dmg *= (1 + this.mods.bossDmg);

    const isCrit = forceCrit || Math.random() < this.mods.critChance;
    if (isCrit) dmg *= this.mods.critMult;
    dmg = Math.max(1, Math.round(dmg));

    e.hp -= dmg;
    e.hitFlash = 0.09;

    // Legendary execution check
    if (!e.isBoss && this.mods.executePct > 0 && e.hp > 0 && e.hp / e.maxHp <= this.mods.executePct) {
      e.hp = 0;
      this.addFloatingText(e.x, e.y - 0.55, '処刑!', '#f43f5e', 14);
    } else {
      const col = isCrit ? '#fde047' : elem === 'fire' ? '#fb923c' : elem === 'frost' ? '#7dd3fc' : elem === 'storm' ? '#e879f9' : '#f8fafc';
      this.addFloatingText(
        e.x + (Math.random() - 0.5) * 0.25,
        e.y - 0.35,
        isCrit ? `${dmg}!` : `${dmg}`,
        col,
        isCrit ? 15 : 12
      );
    }

    if (e.hp <= 0) {
      this.killEnemy(e);
    }
  }

  killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    this.kills += 1;
    sound.playKill();

    const goldGain = Math.round(e.gold * this.mods.goldMult);
    this.gold += goldGain;
    this.xp += e.xp;

    if (e.isBoss) {
      this.shardsEarned += Math.round(18 * this.stage.rewardMult);
      this.shake = 0.6;
      this.spawnRing(e.x, e.y, 2.8, '#e879f9', 5);
      this.spawnBurst(e.x, e.y, '#e879f9', 36, 4.5);
      this.addFloatingText(e.x, e.y - 0.6, `BOSS撃破! +${goldGain}G`, '#fde047', 17);
      // Boss guarantees a bonus draft!
      this.draftQueue += 1;
    } else {
      this.spawnBurst(e.x, e.y, '#c084fc', 10, 2.0);
    }

    // Burn-explosion synergy!
    if (e.burnTimer > 0 && this.mods.burnExplode > 0) {
      const expDmg = Math.round((45 + this.wave * 12) * (1 + this.mods.globalDmg) * this.mods.burnExplode);
      this.spawnRing(e.x, e.y, 1.5, '#fb923c', 3);
      this.spawnBurst(e.x, e.y, '#fb923c', 12, 2.4);
      for (const other of this.enemies) {
        if (!other.dead && Math.hypot(other.x - e.x, other.y - e.y) <= 1.5) {
          this.damageEnemy(other, expDmg, 'fire', false);
        }
      }
    }

    // Level-up XP draft check
    while (this.xp >= this.xpNeeded) {
      this.xp -= this.xpNeeded;
      this.runLevel += 1;
      this.xpNeeded = Math.round(this.xpNeeded * 1.38 + 18);
      this.draftQueue += 1;
    }

    if (this.draftQueue > 0 && !this.draftOpen && !this.gameOver) {
      this.openDraftModal();
    }
  }

  // ==================== ROGUELIKE 3-CARD DRAFT ====================
  openDraftModal() {
    if (this.draftQueue <= 0 || this.gameOver) return;
    this.draftQueue -= 1;
    this.draftOpen = true;
    sound.playDraft();
    this.rollDraftCards();
    document.getElementById('draft-modal').classList.remove('hidden');
  }

  rollDraftCards() {
    // Weighted rarity pool
    const weights = { common: 48, rare: 32, epic: 15, legendary: 5 };
    const pool = [...BUFF_CARDS];
    const picked = [];
    for (let i = 0; i < 3 && pool.length > 0; i++) {
      const totalW = pool.reduce((s, c) => s + (weights[c.rarity] || 20), 0);
      let r = Math.random() * totalW;
      let idx = 0;
      for (let j = 0; j < pool.length; j++) {
        r -= (weights[pool[j].rarity] || 20);
        if (r <= 0) { idx = j; break; }
      }
      picked.push(pool.splice(idx, 1)[0]);
    }
    this.currentDraftCards = picked;
    this.renderDraftCards();
  }

  renderDraftCards() {
    const container = document.getElementById('draft-cards');
    const rerollBtn = document.getElementById('draft-reroll-btn');
    const rerollCost = 25;
    rerollBtn.textContent = `🎲 引き直す (${rerollCost}G)`;
    rerollBtn.disabled = this.gold < rerollCost;

    const rarityLabels = { common: 'COMMON', rare: 'RARE', epic: 'EPIC', legendary: 'LEGENDARY' };
    container.innerHTML = '';
    for (const card of this.currentDraftCards) {
      const el = document.createElement('button');
      el.className = `draft-card rarity-${card.rarity}`;
      el.innerHTML = `
        <div class="draft-card-head">
          <span class="draft-icon">${card.icon}</span>
          <div>
            <div class="draft-rarity">${rarityLabels[card.rarity]}</div>
            <div class="draft-name">${card.name}</div>
          </div>
        </div>
        <div class="draft-desc">${card.desc}</div>
      `;
      el.onclick = () => {
        sound.playUpgrade();
        card.apply(this.mods, this);
        this.activeBuffs.push(card);
        this.recomputeAuras();
        this.draftOpen = false;
        document.getElementById('draft-modal').classList.add('hidden');
        this.updateHUD();
        this.renderTowerDeck();
        if (this.draftQueue > 0) {
          setTimeout(() => this.openDraftModal(), 160);
        }
      };
      container.appendChild(el);
    }
  }

  // ==================== MAIN SIMULATION LOOP ====================
  loop(ts) {
    if (!this.lastTs) this.lastTs = ts;
    const rawDt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.time += rawDt;

    if (this.screen === 'playing') {
      if (!this.paused && !this.draftOpen && !this.gameOver) {
        const dt = rawDt * this.speedMult;
        this.update(dt);
      }
      this.renderer.render(this, this.time);
    }

    requestAnimationFrame((t) => this.loop(t));
  }

  update(dt) {
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 1.9);
    if (this.invalidFlash) {
      this.invalidFlash.timer -= dt;
      if (this.invalidFlash.timer <= 0) this.invalidFlash = null;
    }

    // Ambient campfire embers
    if (Math.random() < dt * 9) {
      const cf = this.stage.campfire;
      this.particles.push({
        x: cf.c + 0.5 + (Math.random() - 0.5) * 0.45,
        y: cf.r + 0.3,
        vx: (Math.random() - 0.5) * 0.35,
        vy: -0.6 - Math.random() * 0.8,
        size: 1.8 + Math.random() * 2.2,
        color: Math.random() < 0.5 ? '#fde047' : '#fb923c',
        life: 0.8 + Math.random() * 0.7,
        maxLife: 1.5,
      });
    }

    // Wave progression
    if (this.waveState === 'prep') {
      this.prepTimer -= dt;
      if (this.prepTimer <= 0) {
        this.startNextWave();
      }
    } else if (this.waveState === 'spawning') {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.spawnQueue.length > 0) {
        const next = this.spawnQueue.shift();
        this.spawnEnemy(next);
        this.spawnTimer = next.delay;
      }
      if (this.spawnQueue.length === 0) {
        this.waveState = 'clearing';
      }
    } else if (this.waveState === 'clearing') {
      if (this.enemies.every((e) => e.dead)) {
        // Wave cleared!
        const bonus = Math.round((28 + this.wave * 9) * this.mods.goldMult);
        this.gold += bonus;
        this.shardsEarned += Math.round((4 + Math.floor(this.wave * 0.8)) * this.stage.rewardMult);
        if (this.wave > this.save.bestWave) {
          this.save.bestWave = this.wave;
          this.persistSave();
        }
        this.addFloatingText(this.stage.campfire.c + 0.5, this.stage.campfire.r - 0.5, `WAVE ${this.wave} クリア! +${bonus}G`, '#fde047', 16);

        if (this.wave === this.maxWaves && !this.endless) {
          this.finishRun(true);
          return;
        }
        // Offer roguelike draft every 2 waves as well (on top of XP level ups)
        if (this.wave % 2 === 1) {
          this.draftQueue += 1;
          this.openDraftModal();
        }
        this.waveState = 'prep';
        this.prepTimer = 4.2;
      }
    }

    // Campfire auto-turret (if campfire_mend buff taken)
    if (this.mods.campfireTurret > 0) {
      this.campfireShotTimer -= dt;
      if (this.campfireShotTimer <= 0) {
        const cf = this.stage.campfire;
        const target = this.findNearestEnemy(cf.c + 0.5, cf.r + 0.5, 4.2);
        if (target) {
          this.campfireShotTimer = Math.max(0.32, 0.9 / this.mods.campfireTurret);
          const dx = target.x - (cf.c + 0.5);
          const dy = target.y - (cf.r + 0.5);
          const d = Math.hypot(dx, dy) || 1;
          this.projectiles.push({
            kind: 'campfire',
            x: cf.c + 0.5,
            y: cf.r + 0.35,
            vx: (dx / d) * 9,
            vy: (dy / d) * 9,
            speed: 9,
            target,
            damage: Math.round((26 + this.wave * 5) * (1 + this.mods.globalDmg)),
            burnDps: 10,
            burnDur: 2.5,
            homing: true,
          });
        }
      }
    }

    this.updateHero(dt);
    this.updateTowers(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateEffects(dt);
    this.updateHUD();
  }

  updateHero(dt) {
    const h = this.hero;
    if (!h) return;
    const hDef = HEROES[h.id];
    if (h.skillCd > 0) h.skillCd = Math.max(0, h.skillCd - dt);
    if (h.attackAnim > 0) h.attackAnim = Math.max(0, h.attackAnim - dt * 4.5);

    // Move hero toward tap/drag target
    if (h.moveTarget) {
      const dx = h.moveTarget.x - h.x;
      const dy = h.moveTarget.y - h.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.08) {
        h.moveTarget = null;
        h.moving = false;
      } else {
        const step = Math.min(dist, hDef.moveSpeed * dt);
        h.x = Math.max(0.4, Math.min(GRID_COLS - 0.4, h.x + (dx / dist) * step));
        h.y = Math.max(0.4, Math.min(GRID_ROWS - 0.4, h.y + (dy / dist) * step));
        if (Math.abs(dx) > 0.02) h.facing = dx >= 0 ? 1 : -1;
        h.moving = true;
        this.recomputeAuras();
      }
    } else {
      h.moving = false;
    }

    // Hero auto-attack
    h.fireCd -= dt;
    if (h.fireCd <= 0) {
      const target = this.findNearestEnemy(h.x, h.y, hDef.range);
      if (target) {
        h.fireCd = 1 / (hDef.fireRate * (1 + this.mods.globalSpd * 0.6));
        h.attackAnim = 1;
        h.facing = target.x >= h.x ? 1 : -1;
        const dmg = Math.round(hDef.damage * (1 + this.mods.globalDmg + this.mods.heroDmg) * (1 + (this.runLevel - 1) * 0.12));
        const dx = target.x - h.x;
        const dy = target.y - h.y;
        const d = Math.hypot(dx, dy) || 1;
        sound.playShot(h.id === 'ash' ? 'inferno' : 'ballista');
        this.projectiles.push({
          kind: hDef.projType,
          x: h.x,
          y: h.y - 0.1,
          vx: (dx / d) * 11,
          vy: (dy / d) * 11,
          speed: 11,
          target,
          damage: dmg,
          splash: h.id === 'ash' ? 0.95 : 0,
          slowPct: h.id === 'lyra' ? 0.22 : 0,
          slowDur: 1.5,
          homing: true,
        });
      }
    }
  }

  updateTowers(dt) {
    for (const t of this.towers) {
      if (t.recoil > 0) t.recoil = Math.max(0, t.recoil - dt * 5.5);
      t.fireCd -= dt;
      if (t.fireCd > 0) continue;

      const stats = this.getTowerStats(t);
      const tx = t.c + 0.5;
      const ty = t.r + 0.5;
      const target = this.findBestEnemy(tx, ty, stats.range);
      if (!target) continue;

      t.fireCd = 1 / stats.fireRate;
      t.recoil = 1;
      const def = TOWERS[t.type];
      sound.playShot(t.type);

      if (t.type === 'storm') {
        // Instant chain lightning!
        this.fireChainLightning(t, tx, ty - 0.25, target, stats);
      } else if (t.type === 'ballista') {
        const shots = Math.min(4, 1 + this.mods.ballistaExtra);
        const candidates = this.findEnemiesInRange(tx, ty, stats.range);
        for (let i = 0; i < shots; i++) {
          const tgt = candidates[i % candidates.length] || target;
          const spread = (i - (shots - 1) / 2) * 0.14;
          const dx = tgt.x - tx, dy = tgt.y - ty;
          const ang = Math.atan2(dy, dx) + spread;
          this.projectiles.push({
            kind: 'ballista',
            x: tx,
            y: ty - 0.15,
            vx: Math.cos(ang) * def.projSpeed,
            vy: Math.sin(ang) * def.projSpeed,
            speed: def.projSpeed,
            target: tgt,
            damage: stats.damage,
            critChance: stats.critChance,
            homing: true,
          });
        }
      } else if (t.type === 'frost') {
        const splits = def.splitCount + this.mods.frostSplit + (t.level >= 3 ? 1 : 0);
        const candidates = this.findEnemiesInRange(tx, ty, stats.range).slice(0, splits);
        for (const tgt of candidates) {
          const dx = tgt.x - tx, dy = tgt.y - ty;
          const d = Math.hypot(dx, dy) || 1;
          this.projectiles.push({
            kind: 'frost',
            x: tx,
            y: ty - 0.2,
            vx: (dx / d) * def.projSpeed,
            vy: (dy / d) * def.projSpeed,
            speed: def.projSpeed,
            target: tgt,
            damage: stats.damage,
            slowPct: Math.min(0.62, def.slowPct + (t.level - 1) * 0.05),
            slowDur: def.slowDur,
            homing: true,
          });
        }
      } else if (t.type === 'inferno') {
        const dx = target.x - tx, dy = target.y - ty;
        const d = Math.hypot(dx, dy) || 1;
        this.projectiles.push({
          kind: 'inferno',
          x: tx,
          y: ty - 0.25,
          vx: (dx / d) * def.projSpeed,
          vy: (dy / d) * def.projSpeed,
          speed: def.projSpeed,
          target,
          damage: stats.damage,
          splash: def.splash * (1 + this.mods.infernoSplash),
          burnDps: Math.round(def.burnDps * Math.pow(1.4, t.level - 1) * this.mods.burnDmgMult),
          burnDur: def.burnDur,
          homing: true,
        });
      } else if (t.type === 'sanctuary') {
        const dx = target.x - tx, dy = target.y - ty;
        const d = Math.hypot(dx, dy) || 1;
        this.projectiles.push({
          kind: 'sanctuary',
          x: tx,
          y: ty - 0.2,
          vx: (dx / d) * def.projSpeed,
          vy: (dy / d) * def.projSpeed,
          speed: def.projSpeed,
          target,
          damage: stats.damage,
          homing: true,
        });
      }
    }
  }

  fireChainLightning(tower, sx, sy, firstTarget, stats) {
    const def = TOWERS.storm;
    const maxChains = def.chains + this.mods.stormChain + (tower.level - 1);
    const hitSet = new Set();
    const pts = [{ x: sx, y: sy }];
    let cur = firstTarget;
    let dmg = stats.damage;

    for (let i = 0; i < maxChains && cur; i++) {
      hitSet.add(cur);
      // Add jagged midpoint
      const prev = pts[pts.length - 1];
      pts.push({
        x: (prev.x + cur.x) * 0.5 + (Math.random() - 0.5) * 0.35,
        y: (prev.y + cur.y) * 0.5 + (Math.random() - 0.5) * 0.35,
      });
      pts.push({ x: cur.x, y: cur.y });
      this.damageEnemy(cur, dmg, 'storm', Math.random() < stats.critChance);
      this.spawnBurst(cur.x, cur.y, '#c084fc', 5, 1.4);

      // Next closest unhit enemy
      let next = null;
      let bestD = def.chainRange;
      for (const e of this.enemies) {
        if (e.dead || hitSet.has(e)) continue;
        const d = Math.hypot(e.x - cur.x, e.y - cur.y);
        if (d < bestD) { bestD = d; next = e; }
      }
      cur = next;
      dmg *= 0.88;
    }

    this.bolts.push({ points: pts, life: 0.18, maxLife: 0.18 });
  }

  updateEnemies(dt) {
    const cf = this.stage.campfire;
    const cfx = cf.c + 0.5;
    const cfy = cf.r + 0.5;
    const dirs = [[0, 1], [1, 0], [-1, 0], [0, -1]];

    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.slowTimer > 0) {
        e.slowTimer -= dt;
        if (e.slowTimer <= 0) e.slowPct = 0;
      }
      if (e.burnTimer > 0) {
        e.burnTimer -= dt;
        e.hp -= e.burnDps * dt;
        if (Math.random() < dt * 6) {
          this.particles.push({
            x: e.x + (Math.random() - 0.5) * 0.25,
            y: e.y - 0.1,
            vx: (Math.random() - 0.5) * 0.4,
            vy: -0.9,
            size: 2.3,
            color: '#fb923c',
            life: 0.35,
            maxLife: 0.35,
          });
        }
        if (e.hp <= 0) {
          this.killEnemy(e);
          continue;
        }
      }
      if (e.stunTimer > 0) {
        e.stunTimer -= dt;
        continue;
      }

      // Follow BFS flow field toward campfire
      const c = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(e.x)));
      const r = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(e.y)));
      let targetX = cfx;
      let targetY = cfy;

      if (c !== cf.c || r !== cf.r) {
        let bestD = this.flowField ? this.flowField[r * GRID_COLS + c] : 999;
        let bestC = c, bestR = r;
        for (const [dc, dr] of dirs) {
          const nc = c + dc, nr = r + dr;
          if (!inBounds(nc, nr)) continue;
          const nd = this.flowField[nr * GRID_COLS + nc];
          if (nd !== -1 && (bestD === -1 || nd < bestD)) {
            bestD = nd;
            bestC = nc;
            bestR = nr;
          }
        }
        targetX = bestC + 0.5;
        targetY = bestR + 0.5;
      }

      const dx = targetX - e.x;
      const dy = targetY - e.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const curSpd = e.speed * (1 - e.slowPct);
      const step = curSpd * dt;
      e.x += (dx / dist) * step;
      e.y += (dy / dist) * step;
      if (Math.abs(dx) > 0.02) e.facing = dx >= 0 ? 1 : -1;

      // Reached the Eternal Campfire?
      if (Math.hypot(e.x - cfx, e.y - cfy) < 0.52) {
        e.dead = true;
        this.hp = Math.max(0, this.hp - e.dmg);
        sound.playCampHit();
        this.shake = Math.max(this.shake, e.isBoss ? 0.75 : 0.35);
        this.spawnBurst(cfx, cfy, '#ef4444', 18, 2.8);
        this.addFloatingText(cfx, cfy - 0.5, `-${e.dmg} HP`, '#ef4444', 17);
        if (this.hp <= 0) {
          this.finishRun(false);
          return;
        }
      }
    }

    // Prune dead enemies periodically
    if (this.enemies.length > 60) {
      this.enemies = this.enemies.filter((e) => !e.dead);
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.homing && p.target && !p.target.dead) {
        const dx = p.target.x - p.x;
        const dy = p.target.y - p.y;
        const d = Math.hypot(dx, dy) || 0.001;
        p.vx = (dx / d) * p.speed;
        p.vy = (dy / d) * p.speed;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Out of bounds cleanup
      if (p.x < -1 || p.x > GRID_COLS + 1 || p.y < -1 || p.y > GRID_ROWS + 1) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // Check impact
      let hitTarget = null;
      if (p.target && !p.target.dead && Math.hypot(p.target.x - p.x, p.target.y - p.y) < 0.42) {
        hitTarget = p.target;
      } else if (!p.target || p.target.dead) {
        for (const e of this.enemies) {
          if (!e.dead && Math.hypot(e.x - p.x, e.y - p.y) < 0.42) {
            hitTarget = e;
            break;
          }
        }
      }

      if (hitTarget) {
        const elem = p.kind === 'inferno' || p.kind === 'campfire' || p.kind === 'flameSlash' ? 'fire'
          : p.kind === 'frost' || p.kind === 'moonArrow' ? 'frost' : 'phys';
        const crit = p.critChance ? Math.random() < p.critChance : false;

        if (p.splash && p.splash > 0) {
          this.spawnRing(p.x, p.y, p.splash, '#fb923c', 3);
          this.spawnBurst(p.x, p.y, '#fb923c', 12, 2.2);
          for (const e of this.enemies) {
            if (!e.dead && Math.hypot(e.x - p.x, e.y - p.y) <= p.splash) {
              this.damageEnemy(e, p.damage, elem, crit);
              if (p.burnDps) {
                e.burnTimer = Math.max(e.burnTimer, p.burnDur);
                e.burnDps = Math.max(e.burnDps, p.burnDps);
              }
            }
          }
        } else {
          this.damageEnemy(hitTarget, p.damage, elem, crit);
          if (p.slowPct) {
            hitTarget.slowTimer = Math.max(hitTarget.slowTimer, p.slowDur);
            hitTarget.slowPct = Math.max(hitTarget.slowPct, p.slowPct);
            this.spawnBurst(hitTarget.x, hitTarget.y, '#7dd3fc', 5, 1.3);
          }
          if (p.burnDps) {
            hitTarget.burnTimer = Math.max(hitTarget.burnTimer, p.burnDur);
            hitTarget.burnDps = Math.max(hitTarget.burnDps, p.burnDps);
          }
        }
        this.projectiles.splice(i, 1);
      }
    }
  }

  updateEffects(dt) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      this.bolts[i].life -= dt;
      if (this.bolts[i].life <= 0) this.bolts.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (!p.ring) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
      }
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.life -= dt;
      f.y -= dt * 0.65;
      if (f.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  findBestEnemy(x, y, range) {
    let best = null;
    let bestDistToCamp = 9999;
    const cf = this.stage.campfire;
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (Math.hypot(e.x - x, e.y - y) > range) continue;
      const c = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(e.x)));
      const r = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(e.y)));
      const d = this.flowField ? this.flowField[r * GRID_COLS + c] : Math.hypot(e.x - cf.c, e.y - cf.r);
      const score = (d >= 0 ? d : 999) + Math.hypot(e.x - (c + 0.5), e.y - (r + 0.5));
      if (score < bestDistToCamp) {
        bestDistToCamp = score;
        best = e;
      }
    }
    return best;
  }

  findNearestEnemy(x, y, range) {
    let best = null;
    let bestD = range;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= bestD) { bestD = d; best = e; }
    }
    return best;
  }

  findEnemiesInRange(x, y, range) {
    return this.enemies
      .filter((e) => !e.dead && Math.hypot(e.x - x, e.y - y) <= range)
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
  }

  spawnBurst(x, y, color, count = 10, speed = 2.0) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.85) * speed;
      this.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.2 + Math.random() * 2.8,
        color,
        life: 0.32 + Math.random() * 0.25,
        maxLife: 0.55,
      });
    }
  }

  spawnRing(x, y, radius, color, lineWidth = 3) {
    this.particles.push({
      x, y, ring: true, ringRadius: radius, color, lineWidth,
      life: 0.34, maxLife: 0.34,
    });
  }

  addFloatingText(x, y, text, color = '#fff', size = 13) {
    this.floatingTexts.push({ x, y, text, color, size, life: 0.85, maxLife: 0.85 });
  }

  showBanner(title, sub, color = '#fbbf24') {
    const b = document.getElementById('wave-banner');
    document.getElementById('banner-title').textContent = title;
    document.getElementById('banner-title').style.color = color;
    document.getElementById('banner-sub').textContent = sub;
    b.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => b.classList.add('hidden'), 2400);
  }

  finishRun(isVictory) {
    this.gameOver = true;
    this.victory = isVictory;
    if (isVictory) {
      this.shardsEarned += Math.round(45 * this.stage.rewardMult);
      this.save.clears[this.stage.id] = true;
    }
    this.save.shards += this.shardsEarned;
    if (this.wave > this.save.bestWave) this.save.bestWave = this.wave;
    this.persistSave();

    document.getElementById('result-title').textContent = isVictory ? 'VICTORY! 灯火を守り抜いた！' : 'DEFEAT... 灯火が消えた';
    document.getElementById('result-title').className = isVictory ? 'result-title win' : 'result-title lose';
    document.getElementById('result-stats').innerHTML = `
      <div><span>到達ウェーブ</span><strong>WAVE ${this.wave}</strong></div>
      <div><span>撃破モンスター</span><strong>${this.kills} 体</strong></div>
      <div><span>獲得した深淵の欠片</span><strong class="gold">💎 +${this.shardsEarned}</strong></div>
    `;
    const endlessBtn = document.getElementById('btn-endless');
    endlessBtn.classList.toggle('hidden', !isVictory);
    document.getElementById('result-modal').classList.remove('hidden');
  }

  continueEndless() {
    this.endless = true;
    this.gameOver = false;
    this.victory = false;
    document.getElementById('result-modal').classList.add('hidden');
    this.waveState = 'prep';
    this.prepTimer = 3.5;
    this.showBanner('ENDLESS MODE', 'さらなる深淵へ挑め！', '#e879f9');
  }

  // ==================== HUD & DECK UI ====================
  renderTowerDeck() {
    const deck = document.getElementById('tower-deck');
    deck.innerHTML = '';

    // Hero Move Mode button
    const hDef = HEROES[this.selectedHeroId];
    const moveBtn = document.createElement('button');
    moveBtn.className = `deck-card hero-mode ${this.selectedBuildType === null ? 'selected' : ''}`;
    moveBtn.innerHTML = `
      <img src="${SPRITE_MANIFEST[hDef.sprite]}" alt="英雄移動">
      <div class="deck-name">英雄操作</div>
      <div class="deck-cost move-tag">移動/選択</div>
    `;
    moveBtn.onclick = () => {
      sound.unlock();
      this.selectedBuildType = null;
      this.hoverTile = null;
      this.previewPaths = null;
      this.renderTowerDeck();
    };
    deck.appendChild(moveBtn);

    for (const tid of TOWER_ORDER) {
      const def = TOWERS[tid];
      const cost = this.getTowerCost(tid);
      const affordable = this.gold >= cost;
      const btn = document.createElement('button');
      btn.className = `deck-card ${this.selectedBuildType === tid ? 'selected' : ''} ${affordable ? '' : 'unaffordable'}`;
      btn.innerHTML = `
        <img src="${SPRITE_MANIFEST[def.sprite]}" alt="${def.shortName}">
        <div class="deck-name">${def.shortName}</div>
        <div class="deck-cost">🪙${cost}</div>
      `;
      btn.onclick = () => {
        sound.unlock();
        this.selectedTower = null;
        this.updateTowerInspector();
        this.selectedBuildType = this.selectedBuildType === tid ? null : tid;
        this.hoverTile = null;
        this.previewPaths = null;
        this.renderTowerDeck();
      };
      deck.appendChild(btn);
    }
  }

  updateTowerInspector() {
    const panel = document.getElementById('tower-inspector');
    const t = this.selectedTower;
    if (!t) {
      panel.classList.add('hidden');
      return;
    }
    const def = TOWERS[t.type];
    const stats = this.getTowerStats(t);
    const upgCost = this.getUpgradeCost(t);
    const refund = Math.round(t.spent * 0.72);
    const maxed = t.level >= 4;

    document.getElementById('insp-img').src = SPRITE_MANIFEST[def.sprite];
    document.getElementById('insp-name').textContent = `${def.name} Lv.${t.level}`;
    document.getElementById('insp-stats').textContent = `攻撃 ${stats.damage} ・ 速度 ${stats.fireRate.toFixed(2)}/s ・ 射程 ${stats.range.toFixed(1)}`;
    const upgBtn = document.getElementById('insp-upgrade-btn');
    upgBtn.textContent = maxed ? 'MAX強化済' : `強化 🪙${upgCost}`;
    upgBtn.disabled = maxed || this.gold < upgCost;
    document.getElementById('insp-sell-btn').textContent = `撤去 +${refund}G`;
    panel.classList.remove('hidden');
  }

  updateHUD() {
    document.getElementById('hud-hp').textContent = `${this.hp}/${this.maxHp}`;
    document.getElementById('hud-gold').textContent = this.gold;
    document.getElementById('hud-wave').textContent = this.endless
      ? `WAVE ${this.wave} ∞`
      : `WAVE ${Math.max(1, this.wave)}/${this.maxWaves}`;

    const xpPct = Math.min(100, (this.xp / this.xpNeeded) * 100);
    document.getElementById('xp-bar-fill').style.width = `${xpPct}%`;
    document.getElementById('hud-level').textContent = `LV.${this.runLevel}`;

    // Early start wave button during prep
    const nextBtn = document.getElementById('btn-next-wave');
    if (this.waveState === 'prep' && !this.gameOver) {
      nextBtn.classList.remove('hidden');
      nextBtn.textContent = `⚔️ 次ウェーブ開始 (${Math.ceil(this.prepTimer)}s)`;
    } else {
      nextBtn.classList.add('hidden');
    }

    // Boss HP bar
    const boss = this.enemies.find((e) => !e.dead && e.isBoss);
    const bossBar = document.getElementById('boss-bar-wrap');
    if (boss) {
      bossBar.classList.remove('hidden');
      document.getElementById('boss-bar-name').textContent = boss.name;
      document.getElementById('boss-bar-fill').style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
    } else {
      bossBar.classList.add('hidden');
    }

    // Hero Skill button
    if (this.hero) {
      const hDef = HEROES[this.hero.id];
      const skillBtn = document.getElementById('btn-hero-skill');
      const ready = this.hero.skillCd <= 0;
      skillBtn.classList.toggle('ready', ready);
      skillBtn.disabled = !ready;
      skillBtn.innerHTML = ready
        ? `<span class="skill-glow">✦</span> ${hDef.skillName}`
        : `⏳ ${Math.ceil(this.hero.skillCd)}s`;
    }

    // Keep affordable states fresh on deck
    const cards = document.querySelectorAll('#tower-deck .deck-card[data-cost]');
    // (Light refresh only when gold changes significantly)
    if (this._lastGold !== this.gold) {
      this._lastGold = this.gold;
      this.renderTowerDeck();
      if (this.selectedTower) this.updateTowerInspector();
    }
  }

  // ==================== INPUT & EVENTS ====================
  bindUI() {
    window.addEventListener('resize', () => this.handleResize());

    document.getElementById('btn-start-game').onclick = () => this.startRun();
    document.getElementById('btn-open-meta').onclick = () => {
      sound.unlock();
      this.renderMetaUpgrades();
      document.getElementById('meta-modal').classList.remove('hidden');
    };
    document.getElementById('btn-close-meta').onclick = () => {
      document.getElementById('meta-modal').classList.add('hidden');
    };

    document.getElementById('btn-speed').onclick = (e) => {
      sound.unlock();
      this.speedMult = this.speedMult === 1 ? 2 : 1;
      e.currentTarget.textContent = `${this.speedMult}x`;
      e.currentTarget.classList.toggle('active', this.speedMult === 2);
    };

    document.getElementById('btn-pause').onclick = (e) => {
      sound.unlock();
      this.paused = !this.paused;
      e.currentTarget.textContent = this.paused ? '▶' : '⏸';
    };

    document.getElementById('btn-mute').onclick = (e) => {
      const m = sound.toggleMute();
      e.currentTarget.textContent = m ? '🔇' : '🔊';
    };

    document.getElementById('btn-home').onclick = () => {
      this.returnToLobby();
    };

    document.getElementById('btn-next-wave').onclick = () => {
      if (this.waveState === 'prep') {
        sound.unlock();
        this.gold += 8;
        this.prepTimer = 0;
      }
    };

    document.getElementById('btn-hero-skill').onclick = () => this.triggerHeroSkill();
    document.getElementById('insp-upgrade-btn').onclick = () => this.upgradeSelectedTower();
    document.getElementById('insp-sell-btn').onclick = () => this.sellSelectedTower();
    document.getElementById('insp-close-btn').onclick = () => {
      this.selectedTower = null;
      this.updateTowerInspector();
    };

    document.getElementById('draft-reroll-btn').onclick = () => {
      if (this.gold < 25) return;
      sound.playPlace();
      this.gold -= 25;
      this.rollDraftCards();
      this.updateHUD();
    };

    document.getElementById('btn-retry').onclick = () => this.startRun();
    document.getElementById('btn-endless').onclick = () => this.continueEndless();
    document.getElementById('btn-result-lobby').onclick = () => this.returnToLobby();

    // Pointer controls on Canvas (works seamlessly for iOS touch & desktop mouse)
    const getPos = (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    this.canvas.addEventListener('pointerdown', (ev) => {
      if (this.screen !== 'playing' || this.draftOpen || this.gameOver) return;
      sound.unlock();
      ev.preventDefault();
      this.isPointerDown = true;
      const pos = getPos(ev);
      const tile = this.renderer.screenToTile(pos.x, pos.y);
      const gpos = this.renderer.screenToGridPos(pos.x, pos.y);

      // Check if tapped an existing tower
      const existing = tile.inGrid ? this.towers.find((t) => t.c === tile.c && t.r === tile.r) : null;
      if (existing) {
        this.selectedTower = existing;
        this.selectedBuildType = null;
        this.hoverTile = null;
        this.previewPaths = null;
        this.renderTowerDeck();
        this.updateTowerInspector();
        return;
      }

      if (this.selectedBuildType && tile.inGrid) {
        this.updatePlacementPreview(tile.c, tile.r);
      } else if (tile.inGrid && this.hero) {
        // Move hero to tapped spot!
        this.selectedTower = null;
        this.updateTowerInspector();
        this.hero.moveTarget = {
          x: Math.max(0.4, Math.min(GRID_COLS - 0.4, gpos.x)),
          y: Math.max(0.4, Math.min(GRID_ROWS - 0.4, gpos.y)),
        };
        this.dragHero = true;
      }
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (this.screen !== 'playing') return;
      const pos = getPos(ev);
      const tile = this.renderer.screenToTile(pos.x, pos.y);
      const gpos = this.renderer.screenToGridPos(pos.x, pos.y);

      if (this.selectedBuildType) {
        if (tile.inGrid) this.updatePlacementPreview(tile.c, tile.r);
        else { this.hoverTile = null; this.previewPaths = null; }
      } else if (this.isPointerDown && this.dragHero && this.hero && tile.inGrid) {
        this.hero.moveTarget = {
          x: Math.max(0.4, Math.min(GRID_COLS - 0.4, gpos.x)),
          y: Math.max(0.4, Math.min(GRID_ROWS - 0.4, gpos.y)),
        };
      }
    });

    this.canvas.addEventListener('pointerup', (ev) => {
      if (this.screen !== 'playing') return;
      const pos = getPos(ev);
      const tile = this.renderer.screenToTile(pos.x, pos.y);
      if (this.isPointerDown && this.selectedBuildType && tile.inGrid) {
        this.tryPlaceTower(tile.c, tile.r);
      }
      this.isPointerDown = false;
      this.dragHero = false;
    });

    this.canvas.addEventListener('pointerleave', () => {
      this.isPointerDown = false;
      this.dragHero = false;
      this.hoverTile = null;
      this.previewPaths = null;
    });
  }

  handleResize() {
    if (!this.canvasWrap) return;
    const rect = this.canvasWrap.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.renderer.resize(rect.width, rect.height);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__game = new EmberkeepGame();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
