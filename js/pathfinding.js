// Dynamic BFS Flow-Field & Mazing Pathfinding Engine
import { GRID_COLS, GRID_ROWS } from './data.js';

const DIRS = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
];

export function keyOf(c, r) {
  return `${c},${r}`;
}

export function inBounds(c, r) {
  return c >= 0 && c < GRID_COLS && r >= 0 && r < GRID_ROWS;
}

/**
 * Computes distance-to-campfire BFS flow field for all walkable tiles.
 * blockedSet: Set of "c,r" strings (rocks + towers + optional preview tile).
 */
export function computeFlowField(campfire, blockedSet) {
  const dist = new Int16Array(GRID_COLS * GRID_ROWS).fill(-1);
  const q = [];
  const startIdx = campfire.r * GRID_COLS + campfire.c;
  dist[startIdx] = 0;
  q.push(campfire.c, campfire.r);

  let head = 0;
  while (head < q.length) {
    const c = q[head++];
    const r = q[head++];
    const d = dist[r * GRID_COLS + c];
    for (const [dc, dr] of DIRS) {
      const nc = c + dc;
      const nr = r + dr;
      if (!inBounds(nc, nr)) continue;
      const nIdx = nr * GRID_COLS + nc;
      if (dist[nIdx] !== -1) continue;
      if (blockedSet.has(keyOf(nc, nr))) continue;
      dist[nIdx] = d + 1;
      q.push(nc, nr);
    }
  }
  return dist;
}

/**
 * Validates that every portal (and optionally every living enemy) still has a valid path to the campfire.
 */
export function isMazeValid(campfire, portals, blockedSet, enemies = []) {
  const dist = computeFlowField(campfire, blockedSet);
  for (const p of portals) {
    if (dist[p.r * GRID_COLS + p.c] === -1) return { valid: false, dist };
  }
  for (const e of enemies) {
    if (e.dead) continue;
    const ec = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(e.x)));
    const er = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(e.y)));
    if (dist[er * GRID_COLS + ec] === -1) return { valid: false, dist };
  }
  return { valid: true, dist };
}

/**
 * Extracts a clean tile path from a portal to the campfire using the flow field (for glowing path preview).
 */
export function tracePathFrom(start, campfire, dist) {
  const path = [{ c: start.c, r: start.r }];
  let c = start.c;
  let r = start.r;
  let safety = GRID_COLS * GRID_ROWS + 5;

  while ((c !== campfire.c || r !== campfire.r) && safety-- > 0) {
    let bestC = c, bestR = r;
    let bestD = dist[r * GRID_COLS + c];
    if (bestD === -1) break;
    for (const [dc, dr] of DIRS) {
      const nc = c + dc, nr = r + dr;
      if (!inBounds(nc, nr)) continue;
      const nd = dist[nr * GRID_COLS + nc];
      if (nd !== -1 && nd < bestD) {
        bestD = nd;
        bestC = nc;
        bestR = nr;
      }
    }
    if (bestC === c && bestR === r) break;
    c = bestC;
    r = bestR;
    path.push({ c, r });
  }
  return path;
}
