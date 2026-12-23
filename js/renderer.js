// High-DPI 2.5D Dark-Fantasy Canvas Renderer with Dynamic Torchlight & VFX
import { GRID_COLS, GRID_ROWS, TOWERS, HEROES } from './data.js';

export class GameRenderer {
  constructor(canvas, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = sprites;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 0;
    this.height = 0;
    this.tileSize = 40;
    this.boardX = 0;
    this.boardY = 0;
    this.boardW = 0;
    this.boardH = 0;

    // Offscreen darkness/lightmap buffer for smooth atmospheric torchlight
    this.lightCanvas = document.createElement('canvas');
    this.lightCtx = this.lightCanvas.getContext('2d');
  }

  resize(cssW, cssH) {
    this.width = cssW;
    this.height = cssH;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);

    // Fit 9x12 grid cleanly inside available canvas area with slight breathing margin
    const padX = Math.max(8, cssW * 0.025);
    const padY = Math.max(8, cssH * 0.02);
    const tsW = (cssW - padX * 2) / GRID_COLS;
    const tsH = (cssH - padY * 2) / GRID_ROWS;
    this.tileSize = Math.floor(Math.min(tsW, tsH));
    this.boardW = this.tileSize * GRID_COLS;
    this.boardH = this.tileSize * GRID_ROWS;
    this.boardX = Math.floor((cssW - this.boardW) / 2);
    this.boardY = Math.floor((cssH - this.boardH) / 2);

    // Low-res lightmap (1/2 scale) for silky 60fps mobile performance
    this.lightCanvas.width = Math.max(64, Math.floor(cssW * 0.5));
    this.lightCanvas.height = Math.max(64, Math.floor(cssH * 0.5));
  }

  gridToScreen(gx, gy) {
    return {
      x: this.boardX + gx * this.tileSize,
      y: this.boardY + gy * this.tileSize,
    };
  }

  screenToTile(sx, sy) {
    const c = Math.floor((sx - this.boardX) / this.tileSize);
    const r = Math.floor((sy - this.boardY) / this.tileSize);
    return { c, r, inGrid: c >= 0 && c < GRID_COLS && r >= 0 && r < GRID_ROWS };
  }

  screenToGridPos(sx, sy) {
    return {
      x: (sx - this.boardX) / this.tileSize,
      y: (sy - this.boardY) / this.tileSize,
    };
  }

  render(game, time) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Screen shake offset
    let sx = 0, sy = 0;
    if (game.shake > 0.01) {
      sx = (Math.random() - 0.5) * game.shake * 14;
      sy = (Math.random() - 0.5) * game.shake * 14;
      ctx.translate(sx, sy);
    }

    // 1. Background illustration (cover fit)
    ctx.fillStyle = '#090b14';
    ctx.fillRect(-20, -20, this.width + 40, this.height + 40);

    const bg = this.sprites.dungeon_bg;
    if (bg && bg.complete && bg.naturalWidth > 0) {
      const scale = Math.max(this.width / bg.naturalWidth, this.height / bg.naturalHeight);
      const dw = bg.naturalWidth * scale;
      const dh = bg.naturalHeight * scale;
      ctx.drawImage(bg, (this.width - dw) / 2, (this.height - dh) / 2, dw, dh);
      // Slight darkening scrim so sprites pop vividly
      ctx.fillStyle = 'rgba(8, 10, 22, 0.28)';
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // 2. Subtle carved board frame & tactical grid
    this.drawBoardGrid(ctx, game, time);

    // 3. Path previews (active paths + preview reroute if placing a tower)
    this.drawPaths(ctx, game, time);

    // 4. Abyssal Portals
    this.drawPortals(ctx, game, time);

    // 5. Sanctuary & Hero Aura Rings (under entities)
    this.drawAuras(ctx, game, time);

    // 6. Placement preview / Selected tower range indicator
    this.drawPlacementAndSelection(ctx, game, time);

    // 7. Depth-sorted 2.5D entities (rocks, campfire, towers, enemies, hero)
    this.drawDepthSortedEntities(ctx, game, time);

    // 8. Projectiles & Lightning Bolts
    this.drawProjectiles(ctx, game, time);
    this.drawLightningBolts(ctx, game);

    // 9. Atmospheric Underdark Torchlight Overlay
    this.drawTorchlightOverlay(ctx, game, time);

    // 10. Bright Particles, Shockwaves, & Floating Damage Numbers (above lighting so they glow!)
    this.drawParticles(ctx, game);
    this.drawFloatingTexts(ctx, game);

    ctx.restore();
  }

  drawBoardGrid(ctx, game, time) {
    const ts = this.tileSize;
    const isPlacing = !!game.selectedBuildType;

    // Outer recessed frame glow
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 166, 66, 0.18)';
    ctx.lineWidth = 2;
    ctx.strokeRect(this.boardX - 1, this.boardY - 1, this.boardW + 2, this.boardH + 2);

    // Individual tile highlights
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const x = this.boardX + c * ts;
        const y = this.boardY + r * ts;
        if (isPlacing) {
          const valid = game.canPlaceTileBasic(c, r);
          ctx.fillStyle = valid ? 'rgba(250, 204, 120, 0.055)' : 'rgba(12, 14, 26, 0.25)';
          ctx.fillRect(x + 1, y + 1, ts - 2, ts - 2);
          ctx.strokeStyle = valid ? 'rgba(251, 191, 36, 0.22)' : 'rgba(255, 255, 255, 0.04)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 1, y + 1, ts - 2, ts - 2);
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.065)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, ts - 1, ts - 1);
        }
      }
    }

    // Highlight invalid flash tile if player tried to block maze
    if (game.invalidFlash && game.invalidFlash.timer > 0) {
      const { c, r, timer } = game.invalidFlash;
      const x = this.boardX + c * ts;
      const y = this.boardY + r * ts;
      ctx.fillStyle = `rgba(239, 68, 68, ${Math.min(0.65, timer * 1.1)})`;
      ctx.fillRect(x + 2, y + 2, ts - 4, ts - 4);
      ctx.strokeStyle = `rgba(254, 202, 202, ${Math.min(1, timer * 1.4)})`;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x + 2, y + 2, ts - 4, ts - 4);
    }

    // Hero move destination marker
    if (game.hero && game.hero.moveTarget) {
      const p = this.gridToScreen(game.hero.moveTarget.x, game.hero.moveTarget.y);
      const pulse = 0.5 + 0.5 * Math.sin(time * 8);
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.45 + pulse * 0.4})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, ts * (0.22 + pulse * 0.1), 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawPaths(ctx, game, time) {
    const ts = this.tileSize;
    const isPreview = !!(game.hoverTile && game.selectedBuildType && game.previewPaths);
    const pathsToDraw = isPreview ? game.previewPaths : game.paths;
    if (!pathsToDraw) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const path of pathsToDraw) {
      if (path.length < 2) continue;

      // Soft under-glow ribbon
      ctx.beginPath();
      path.forEach((pt, idx) => {
        const x = this.boardX + (pt.c + 0.5) * ts;
        const y = this.boardY + (pt.r + 0.5) * ts;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = isPreview
        ? (game.previewValid ? 'rgba(56, 189, 248, 0.28)' : 'rgba(239, 68, 68, 0.35)')
        : 'rgba(192, 132, 252, 0.16)';
      ctx.lineWidth = ts * 0.34;
      ctx.stroke();

      // Animated flowing directional dash line
      ctx.setLineDash([ts * 0.22, ts * 0.26]);
      ctx.lineDashOffset = -time * ts * 1.15;
      ctx.strokeStyle = isPreview
        ? (game.previewValid ? 'rgba(125, 211, 252, 0.85)' : 'rgba(248, 113, 113, 0.9)')
        : 'rgba(232, 121, 249, 0.52)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawPortals(ctx, game, time) {
    const ts = this.tileSize;
    ctx.save();
    for (const p of game.stage.portals) {
      const cx = this.boardX + (p.c + 0.5) * ts;
      const cy = this.boardY + (p.r + 0.5) * ts;
      const r = ts * 0.48;

      // Outer swirling abyssal glow
      const grad = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r * 1.35);
      grad.addColorStop(0, 'rgba(217, 70, 239, 0.85)');
      grad.addColorStop(0.5, 'rgba(126, 34, 206, 0.55)');
      grad.addColorStop(1, 'rgba(88, 28, 135, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
      ctx.fill();

      // Dark void center
      ctx.fillStyle = '#090414';
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.62, r * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotating arcane portal rings
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.72, time * 2.2, time * 2.2 + Math.PI * 1.35);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(168, 85, 247, 0.75)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.52, -time * 3.1, -time * 3.1 + Math.PI * 1.2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawAuras(ctx, game, time) {
    const ts = this.tileSize;
    ctx.save();

    // Sanctuary tower buff zones
    for (const t of game.towers) {
      if (t.type !== 'sanctuary') continue;
      const cx = this.boardX + (t.c + 0.5) * ts;
      const cy = this.boardY + (t.r + 0.5) * ts;
      const auraR = (TOWERS.sanctuary.auraRange + (game.mods.sanctuaryMult - 1) * 0.6) * ts;
      const pulse = 0.5 + 0.5 * Math.sin(time * 3.2 + t.c);
      const grad = ctx.createRadialGradient(cx, cy, ts * 0.2, cx, cy, auraR);
      grad.addColorStop(0, 'rgba(253, 224, 71, 0.14)');
      grad.addColorStop(0.75, 'rgba(250, 204, 21, 0.08)');
      grad.addColorStop(1, 'rgba(250, 204, 21, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(253, 224, 71, ${0.22 + pulse * 0.16})`;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Hero proximity aura ring
    if (game.hero) {
      const h = game.hero;
      const hDef = HEROES[h.id];
      const hx = this.boardX + h.x * ts;
      const hy = this.boardY + h.y * ts;
      const r = hDef.auraRange * ts;
      ctx.strokeStyle = h.id === 'ash' ? 'rgba(251, 146, 60, 0.34)' : 'rgba(56, 189, 248, 0.34)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = time * 18;
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Subtle glowing tether lines to towers actively boosted by hero
      for (const t of game.towers) {
        if (!t.heroBoosted) continue;
        const tx = this.boardX + (t.c + 0.5) * ts;
        const ty = this.boardY + (t.r + 0.5) * ts;
        ctx.strokeStyle = h.id === 'ash' ? 'rgba(251, 146, 60, 0.24)' : 'rgba(56, 189, 248, 0.24)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  drawPlacementAndSelection(ctx, game, time) {
    const ts = this.tileSize;
    ctx.save();

    // Selected existing tower range ring
    if (game.selectedTower) {
      const t = game.selectedTower;
      const cx = this.boardX + (t.c + 0.5) * ts;
      const cy = this.boardY + (t.r + 0.5) * ts;
      const stats = game.getTowerStats(t);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.08)';
      ctx.beginPath();
      ctx.arc(cx, cy, stats.range * ts, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.62)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, stats.range * ts, 0, Math.PI * 2);
      ctx.stroke();

      // Tile highlight
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(this.boardX + t.c * ts + 2, this.boardY + t.r * ts + 2, ts - 4, ts - 4);
    }

    // Hover/drag preview while placing a new tower
    if (game.selectedBuildType && game.hoverTile) {
      const { c, r } = game.hoverTile;
      const def = TOWERS[game.selectedBuildType];
      const cx = this.boardX + (c + 0.5) * ts;
      const cy = this.boardY + (r + 0.5) * ts;
      const ok = game.previewValid;

      const rangePx = def.range * (1 + game.mods.globalRange) * ts;
      ctx.fillStyle = ok ? 'rgba(56, 189, 248, 0.11)' : 'rgba(239, 68, 68, 0.14)';
      ctx.beginPath();
      ctx.arc(cx, cy, rangePx, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ok ? 'rgba(125, 211, 252, 0.72)' : 'rgba(248, 113, 113, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rangePx, 0, Math.PI * 2);
      ctx.stroke();

      // Ghost tower sprite
      const img = this.sprites[def.sprite];
      if (img && img.complete) {
        ctx.globalAlpha = ok ? 0.8 : 0.45;
        const size = ts * 1.18;
        ctx.drawImage(img, cx - size / 2, cy - size * 0.58, size, size);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = ok ? '#38bdf8' : '#ef4444';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(this.boardX + c * ts + 2, this.boardY + r * ts + 2, ts - 4, ts - 4);
    }

    ctx.restore();
  }

  drawDepthSortedEntities(ctx, game, time) {
    const ts = this.tileSize;
    const renderList = [];

    // Rocks
    for (const rock of game.stage.rocks) {
      renderList.push({ sortY: rock.r + 0.5, kind: 'rock', data: rock });
    }
    // Campfire
    renderList.push({ sortY: game.stage.campfire.r + 0.55, kind: 'campfire', data: game.stage.campfire });
    // Towers
    for (const t of game.towers) {
      renderList.push({ sortY: t.r + 0.52, kind: 'tower', data: t });
    }
    // Enemies
    for (const e of game.enemies) {
      if (!e.dead) renderList.push({ sortY: e.y + 0.05, kind: 'enemy', data: e });
    }
    // Hero
    if (game.hero) {
      renderList.push({ sortY: game.hero.y + 0.08, kind: 'hero', data: game.hero });
    }

    renderList.sort((a, b) => a.sortY - b.sortY);

    for (const item of renderList) {
      if (item.kind === 'rock') this.drawRock(ctx, item.data, ts, time);
      else if (item.kind === 'campfire') this.drawCampfire(ctx, game, ts, time);
      else if (item.kind === 'tower') this.drawTower(ctx, game, item.data, ts, time);
      else if (item.kind === 'enemy') this.drawEnemy(ctx, item.data, ts, time);
      else if (item.kind === 'hero') this.drawHero(ctx, game, item.data, ts, time);
    }
  }

  drawRock(ctx, rock, ts, time) {
    const cx = this.boardX + (rock.c + 0.5) * ts;
    const cy = this.boardY + (rock.r + 0.5) * ts;
    ctx.save();
    // Contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.25, ts * 0.42, ts * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Stylized dark-obsidian cavern boulder
    const grad = ctx.createLinearGradient(cx - ts * 0.35, cy - ts * 0.35, cx + ts * 0.35, cy + ts * 0.35);
    grad.addColorStop(0, '#334155');
    grad.addColorStop(0.5, '#1e293b');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#090d16';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - ts * 0.38, cy + ts * 0.22);
    ctx.lineTo(cx - ts * 0.32, cy - ts * 0.16);
    ctx.lineTo(cx - ts * 0.06, cy - ts * 0.36);
    ctx.lineTo(cx + ts * 0.26, cy - ts * 0.22);
    ctx.lineTo(cx + ts * 0.38, cy + ts * 0.16);
    ctx.lineTo(cx + ts * 0.12, cy + ts * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing bioluminescent crystal shard embedded in rock
    const glow = 0.65 + 0.35 * Math.sin(time * 2.5 + rock.c * 1.7 + rock.r);
    ctx.fillStyle = `rgba(56, 189, 248, ${glow * 0.9})`;
    ctx.beginPath();
    ctx.moveTo(cx + ts * 0.02, cy - ts * 0.34);
    ctx.lineTo(cx + ts * 0.14, cy - ts * 0.06);
    ctx.lineTo(cx + ts * 0.02, cy + ts * 0.02);
    ctx.lineTo(cx - ts * 0.09, cy - ts * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawCampfire(ctx, game, ts, time) {
    const cf = game.stage.campfire;
    const cx = this.boardX + (cf.c + 0.5) * ts;
    const cy = this.boardY + (cf.r + 0.5) * ts;
    const flicker = 1 + Math.sin(time * 11) * 0.025 + Math.cos(time * 17) * 0.018;

    ctx.save();
    // Warm sacred sanctuary stone ring under campfire
    const glowGrad = ctx.createRadialGradient(cx, cy, ts * 0.1, cx, cy, ts * 1.35);
    glowGrad.addColorStop(0, 'rgba(255, 180, 60, 0.55)');
    glowGrad.addColorStop(0.55, 'rgba(249, 115, 22, 0.22)');
    glowGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, ts * 1.35 * flicker, 0, Math.PI * 2);
    ctx.fill();

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.28, ts * 0.54, ts * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();

    const img = this.sprites.campfire;
    const size = ts * 1.48 * flicker;
    if (img && img.complete) {
      ctx.drawImage(img, cx - size / 2, cy - size * 0.58, size, size);
    }

    // Compact Campfire HP bar below brazier
    const bw = ts * 1.25;
    const bh = 7;
    const bx = cx - bw / 2;
    const by = cy + ts * 0.4;
    const ratio = Math.max(0, game.hp / game.maxHp);
    ctx.fillStyle = 'rgba(10, 10, 18, 0.85)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    ctx.fillStyle = ratio > 0.45 ? '#f59e0b' : '#ef4444';
    ctx.fillRect(bx, by, bw * ratio, bh);
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
    ctx.restore();
  }

  drawTower(ctx, game, t, ts, time) {
    const def = TOWERS[t.type];
    const cx = this.boardX + (t.c + 0.5) * ts;
    const cy = this.boardY + (t.r + 0.5) * ts;

    ctx.save();
    // Contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.26, ts * 0.42, ts * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Level tier pedestal glow ring for Lv.2+
    if (t.level >= 2) {
      const ringCol = t.level >= 4 ? '#f472b6' : t.level === 3 ? '#fbbf24' : '#38bdf8';
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy + ts * 0.22, ts * 0.44, ts * 0.24, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Buff indicator ring (Sanctuary or Hero aura)
    if (t.sanctuaryBoosted || t.heroBoosted) {
      ctx.strokeStyle = t.sanctuaryBoosted ? 'rgba(253, 224, 71, 0.7)' : 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy + ts * 0.22, ts * 0.5, ts * 0.28, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Recoil & floating animation
    const recoil = t.recoil > 0 ? Math.sin(t.recoil * Math.PI) * 0.14 : 0;
    const bob = (t.type === 'frost' || t.type === 'sanctuary') ? Math.sin(time * 3.8 + t.c) * 2.2 : 0;
    const scaleX = 1 + recoil * 0.6;
    const scaleY = 1 - recoil * 0.5;
    const size = ts * (1.16 + (t.level - 1) * 0.05);

    const img = this.sprites[def.sprite];
    if (img && img.complete) {
      ctx.translate(cx, cy + ts * 0.2 + bob);
      ctx.scale(scaleX, scaleY);
      ctx.drawImage(img, -size / 2, -size * 0.78, size, size);
    }

    ctx.restore();

    // Level stars badge at bottom-right of tile
    if (t.level > 1) {
      ctx.save();
      ctx.font = `bold ${Math.max(9, Math.floor(ts * 0.24))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090b14';
      const stars = '★'.repeat(t.level - 1);
      ctx.fillText(stars, cx + 1, cy + ts * 0.44 + 1);
      ctx.fillStyle = t.level >= 4 ? '#f472b6' : '#fde047';
      ctx.fillText(stars, cx, cy + ts * 0.44);
      ctx.restore();
    }
  }

  drawHero(ctx, game, h, ts, time) {
    const hDef = HEROES[h.id];
    const hx = this.boardX + h.x * ts;
    const hy = this.boardY + h.y * ts;
    const bob = h.moving ? Math.abs(Math.sin(time * 14)) * 4.5 : Math.sin(time * 3.5) * 1.5;

    ctx.save();
    // Hero glowing ground seal
    const sealGrad = ctx.createRadialGradient(hx, hy + ts * 0.18, 2, hx, hy + ts * 0.18, ts * 0.52);
    sealGrad.addColorStop(0, h.id === 'ash' ? 'rgba(251, 146, 60, 0.5)' : 'rgba(56, 189, 248, 0.5)');
    sealGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sealGrad;
    ctx.beginPath();
    ctx.ellipse(hx, hy + ts * 0.18, ts * 0.52, ts * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();

    // Contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.ellipse(hx, hy + ts * 0.2, ts * 0.34, ts * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();

    const img = this.sprites[hDef.sprite];
    const size = ts * 1.24;
    if (img && img.complete) {
      ctx.translate(hx, hy - bob);
      const atkScale = h.attackAnim > 0 ? 1 + Math.sin(h.attackAnim * Math.PI) * 0.16 : 1;
      ctx.scale((h.facing < 0 ? -1 : 1) * atkScale, atkScale);
      ctx.drawImage(img, -size / 2, -size * 0.65, size, size);
    }
    ctx.restore();
  }

  drawEnemy(ctx, e, ts, time) {
    const ex = this.boardX + e.x * ts;
    const ey = this.boardY + e.y * ts;
    const bob = Math.abs(Math.sin(time * (e.isBoss ? 5 : 10) + e.phase)) * (e.isBoss ? 4 : 2.8);
    const size = ts * e.scale * 1.05;

    ctx.save();
    // Ground shadow
    ctx.fillStyle = e.isBoss ? 'rgba(139, 92, 246, 0.35)' : 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(ex, ey + size * 0.22, size * 0.34, size * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Boss menacing aura
    if (e.isBoss) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 5);
      ctx.strokeStyle = `rgba(217, 70, 239, ${0.4 + pulse * 0.4})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(ex, ey + size * 0.22, size * 0.46, size * 0.24, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const img = this.sprites[e.sprite];
    if (img && img.complete) {
      ctx.save();
      ctx.translate(ex, ey - bob);
      if (e.facing < 0) ctx.scale(-1, 1);
      if (e.hitFlash > 0) {
        ctx.filter = 'brightness(2.3) contrast(1.1)';
      } else if (e.slowTimer > 0) {
        ctx.filter = 'hue-rotate(155deg) saturate(1.35) brightness(1.15)';
      }
      ctx.drawImage(img, -size / 2, -size * 0.62, size, size);
      ctx.restore();
    }

    // Status indicators (burn flame / stun stars)
    if (e.burnTimer > 0) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.85)';
      ctx.beginPath();
      ctx.arc(ex + size * 0.22, ey - size * 0.32 - (time * 24 % 8), 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (e.stunTimer > 0) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(ex, ey - size * 0.6, size * 0.24, size * 0.08, time * 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Slim enemy HP bar (shown when damaged or boss)
    if (e.hp < e.maxHp || e.isBoss) {
      const bw = e.isBoss ? ts * 1.4 : ts * 0.72;
      const bh = e.isBoss ? 6 : 4;
      const bx = ex - bw / 2;
      const by = ey - size * 0.68;
      const ratio = Math.max(0, e.hp / e.maxHp);
      ctx.fillStyle = 'rgba(8, 8, 16, 0.85)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = e.isBoss ? '#e879f9' : (ratio > 0.45 ? '#ef4444' : '#f97316');
      ctx.fillRect(bx, by, bw * ratio, bh);
    }

    ctx.restore();
  }

  drawProjectiles(ctx, game) {
    const ts = this.tileSize;
    ctx.save();
    for (const p of game.projectiles) {
      const x = this.boardX + p.x * ts;
      const y = this.boardY + p.y * ts;
      const angle = Math.atan2(p.vy, p.vx);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      if (p.kind === 'ballista') {
        // Steel bolt with amber trail
        const grad = ctx.createLinearGradient(-16, 0, 8, 0);
        grad.addColorStop(0, 'rgba(251, 191, 36, 0)');
        grad.addColorStop(1, '#fef08a');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-16, 0);
        ctx.lineTo(8, 0);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(3, -3);
        ctx.lineTo(3, 3);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'inferno' || p.kind === 'campfire') {
        // Blazing fireball
        const r = p.kind === 'inferno' ? 7.5 : 5;
        const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, r * 1.6);
        grad.addColorStop(0, '#fef9c3');
        grad.addColorStop(0.45, '#fb923c');
        grad.addColorStop(1, 'rgba(234, 88, 12, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.6, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'frost') {
        // Sharp ice shard
        ctx.fillStyle = '#bae6fd';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-2, -4.5);
        ctx.lineTo(-8, 0);
        ctx.lineTo(-2, 4.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'sanctuary') {
        // Radiant golden star orb
        const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, 9);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.5, '#fde047');
        grad.addColorStop(1, 'rgba(234, 179, 8, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, 9, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'flameSlash') {
        // Hero Ash crescent flame slash
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(-4, 0, 12, -0.9, 0.9);
        ctx.stroke();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(-2, 0, 11, -0.7, 0.7);
        ctx.stroke();
      } else if (p.kind === 'moonArrow') {
        // Hero Lyra starlight arrow
        const grad = ctx.createLinearGradient(-18, 0, 10, 0);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
        grad.addColorStop(1, '#e0f2fe');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(-18, 0);
        ctx.lineTo(10, 0);
        ctx.stroke();
      }

      ctx.restore();
    }
    ctx.restore();
  }

  drawLightningBolts(ctx, game) {
    const ts = this.tileSize;
    ctx.save();
    for (const b of game.bolts) {
      const alpha = Math.max(0, b.life / b.maxLife);
      ctx.strokeStyle = `rgba(192, 132, 252, ${alpha * 0.65})`;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      this.strokeJagged(ctx, b.points, ts);
      ctx.strokeStyle = `rgba(243, 232, 255, ${alpha})`;
      ctx.lineWidth = 2.2;
      this.strokeJagged(ctx, b.points, ts);
    }
    ctx.restore();
  }

  strokeJagged(ctx, pts, ts) {
    if (pts.length < 2) return;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = this.boardX + pts[i].x * ts;
      const y = this.boardY + pts[i].y * ts;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  drawTorchlightOverlay(ctx, game, time) {
    const lctx = this.lightCtx;
    const lw = this.lightCanvas.width;
    const lh = this.lightCanvas.height;
    const sx = lw / this.width;
    const sy = lh / this.height;
    const ts = this.tileSize;

    lctx.save();
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, lw, lh);
    // Cozy-dark subterranean shadow blanket (not too dark so gameplay stays super readable!)
    lctx.fillStyle = 'rgba(7, 9, 24, 0.44)';
    lctx.fillRect(0, 0, lw, lh);

    // Punch warm holes of light with destination-out
    lctx.globalCompositeOperation = 'destination-out';

    const punchLight = (gx, gy, radiusTiles, strength = 1.0) => {
      const px = (this.boardX + gx * ts) * sx;
      const py = (this.boardY + gy * ts) * sy;
      const r = radiusTiles * ts * sx;
      const g = lctx.createRadialGradient(px, py, r * 0.08, px, py, r);
      g.addColorStop(0, `rgba(0,0,0,${strength})`);
      g.addColorStop(0.55, `rgba(0,0,0,${strength * 0.62})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = g;
      lctx.beginPath();
      lctx.arc(px, py, r, 0, Math.PI * 2);
      lctx.fill();
    };

    // Campfire main light (flickers warmly!)
    const flick = 1 + Math.sin(time * 9) * 0.04;
    punchLight(game.stage.campfire.c + 0.5, game.stage.campfire.r + 0.5, 4.3 * flick, 1.0);

    // Hero torch light
    if (game.hero) {
      punchLight(game.hero.x, game.hero.y, 2.7, 0.92);
    }

    // Tower lights
    for (const t of game.towers) {
      const def = TOWERS[t.type];
      punchLight(t.c + 0.5, t.r + 0.5, def.lightRadius * 1.15, 0.88);
    }

    // Portals faint light
    for (const p of game.stage.portals) {
      punchLight(p.c + 0.5, p.r + 0.5, 1.9, 0.7);
    }

    lctx.restore();

    // Composite darkness map onto main canvas
    ctx.save();
    ctx.drawImage(this.lightCanvas, 0, 0, this.width, this.height);

    // Additive warm firelight wash around campfire & inferno/sanctuary towers
    ctx.globalCompositeOperation = 'lighter';
    const cf = game.stage.campfire;
    const cfx = this.boardX + (cf.c + 0.5) * ts;
    const cfy = this.boardY + (cf.r + 0.5) * ts;
    const warmGrad = ctx.createRadialGradient(cfx, cfy, ts * 0.2, cfx, cfy, ts * 3.4 * flick);
    warmGrad.addColorStop(0, 'rgba(255, 165, 60, 0.22)');
    warmGrad.addColorStop(0.5, 'rgba(249, 115, 22, 0.08)');
    warmGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = warmGrad;
    ctx.beginPath();
    ctx.arc(cfx, cfy, ts * 3.4 * flick, 0, Math.PI * 2);
    ctx.fill();

    for (const t of game.towers) {
      const def = TOWERS[t.type];
      const tx = this.boardX + (t.c + 0.5) * ts;
      const ty = this.boardY + (t.r + 0.5) * ts;
      const r = def.lightRadius * ts * 0.9;
      const g = ctx.createRadialGradient(tx, ty, 2, tx, ty, r);
      g.addColorStop(0, def.lightColor);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tx, ty, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  drawParticles(ctx, game) {
    const ts = this.tileSize;
    ctx.save();
    for (const p of game.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      const x = this.boardX + p.x * ts;
      const y = this.boardY + p.y * ts;
      if (p.ring) {
        const curR = p.ringRadius * ts * (1 - alpha * 0.72);
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = alpha * 0.85;
        ctx.lineWidth = p.lineWidth || 3;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2, curR), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(x, y, p.size * (0.45 + alpha * 0.55), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawFloatingTexts(ctx, game) {
    const ts = this.tileSize;
    ctx.save();
    ctx.textAlign = 'center';
    for (const ft of game.floatingTexts) {
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.6);
      const x = this.boardX + ft.x * ts;
      const y = this.boardY + ft.y * ts;
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${ft.size}px "Noto Sans JP", system-ui, sans-serif`;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(8, 10, 20, 0.9)';
      ctx.strokeText(ft.text, x, y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, x, y);
    }
    ctx.restore();
  }
}
