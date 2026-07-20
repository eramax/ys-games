/**
 * Scotland Yard · Cairo — live city canvas view (car-game style).
 * Top-down night city, roads, buildings, animated taxi/bus/metro,
 * pan/zoom whole map + minimap. Same public API as previous SVG map.
 */

const SCALE = 3.4; // map coords → world px
const DET_COLORS = Object.freeze({
  blue: '#3b82f6',
  red: '#ef4444',
  green: '#22c55e',
  purple: '#a855f7',
});
const TICKET_VEHICLE = Object.freeze({
  taxi: 'taxi',
  bus: 'bus',
  metro: 'metro',
  black: 'black',
});

function shade(hex, pct) {
  const n = hex.replace('#', '');
  const num = parseInt(n.length === 3 ? n.split('').map((c) => c + c).join('') : n, 16);
  let r = (num >> 16) & 255;
  let g = (num >> 8) & 255;
  let b = num & 255;
  r = Math.max(0, Math.min(255, Math.round(r + (pct / 100) * 255)));
  g = Math.max(0, Math.min(255, Math.round(g + (pct / 100) * 255)));
  b = Math.max(0, Math.min(255, Math.round(b + (pct / 100) * 255)));
  return `rgb(${r},${g},${b})`;
}

function seeded(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * @param {HTMLElement} host
 * @param {object} map
 */
export function createMapView(host, map) {
  if (!host) throw new Error('createMapView: host required');
  if (!map?.stations?.length) throw new Error('createMapView: map.stations required');

  while (host.firstChild) host.removeChild(host.firstChild);
  host.classList.add('sy-map-host');
  host.style.position = 'relative';
  host.style.overflow = 'hidden';
  host.style.touchAction = 'none';

  const canvas = document.createElement('canvas');
  canvas.className = 'sy-city-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  // Minimap tip
  const tip = document.createElement('div');
  tip.className = 'sy-map-tip';
  tip.textContent = 'اسحب للتحريك · عجلة/قرص للتكبير · الخريطة المصغّرة أسفل اليسار';
  tip.style.cssText =
    'position:absolute;top:8px;right:8px;z-index:2;font:700 11px Cairo,sans-serif;color:rgba(232,212,139,.85);background:rgba(8,12,22,.72);border:1px solid rgba(212,175,55,.25);padding:5px 10px;border-radius:999px;pointer-events:none;';
  host.appendChild(tip);

  const stationsById = new Map(map.stations.map((s) => [s.id, s]));
  const worldOf = (s) => ({ x: s.x * SCALE, y: s.y * SCALE });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of map.stations) {
    const w = worldOf(s);
    if (w.x < minX) minX = w.x;
    if (w.y < minY) minY = w.y;
    if (w.x > maxX) maxX = w.x;
    if (w.y > maxY) maxY = w.y;
  }
  const PAD = 120;
  minX -= PAD;
  minY -= PAD;
  maxX += PAD;
  maxY += PAD;
  const worldW = maxX - minX;
  const worldH = maxY - minY;

  // Precompute edges with world endpoints
  const edges = (map.edges || []).map((e) => {
    const a = stationsById.get(e.a);
    const b = stationsById.get(e.b);
    if (!a || !b) return null;
    const A = worldOf(a);
    const B = worldOf(b);
    return { ...e, ax: A.x, ay: A.y, bx: B.x, by: B.y };
  }).filter(Boolean);

  // Buildings: grid cells not too close to roads
  const buildings = [];
  const cell = 48;
  for (let gy = minY; gy < maxY; gy += cell) {
    for (let gx = minX; gx < maxX; gx += cell) {
      const cx = gx + cell / 2;
      const cy = gy + cell / 2;
      // skip near Nile band (map col ~4 => x~420*SCALE)
      const nileX = 420 * SCALE;
      if (Math.abs(cx - nileX) < 55) continue;
      let near = false;
      for (const e of edges) {
        const d = distToSeg(cx, cy, e.ax, e.ay, e.bx, e.by);
        if (d < 28) {
          near = true;
          break;
        }
      }
      for (const s of map.stations) {
        const w = worldOf(s);
        if (Math.hypot(cx - w.x, cy - w.y) < 36) {
          near = true;
          break;
        }
      }
      if (near) continue;
      const r = seeded(Math.floor(gx), Math.floor(gy));
      if (r < 0.42) continue;
      const bw = 22 + r * 18;
      const bh = 22 + ((r * 7) % 1) * 20;
      const palette = ['#1a2740', '#1e2d4a', '#243352', '#182438', '#2a1f38'];
      buildings.push({
        x: cx - bw / 2,
        y: cy - bh / 2,
        w: bw,
        h: bh,
        color: palette[Math.floor(r * palette.length) % palette.length],
        lit: r > 0.72,
      });
    }
  }

  // Ambient traffic on long edges
  const ambient = [];
  for (const e of edges) {
    if (e.mode === 'river') continue;
    const len = Math.hypot(e.bx - e.ax, e.by - e.ay);
    if (len < 80) continue;
    const n = e.mode === 'metro' ? 0 : e.mode === 'bus' ? 1 : seeded(e.a, e.b) > 0.55 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      ambient.push({
        edge: e,
        t: seeded(e.a * 10 + i, e.b) ,
        speed: 0.04 + seeded(e.b, e.a + i) * 0.05,
        kind: e.mode === 'bus' ? 'bus' : 'taxi',
        dir: seeded(i, e.a) > 0.5 ? 1 : -1,
      });
    }
  }

  // Camera
  let camX = minX;
  let camY = minY;
  let zoom = 1;
  let cssW = 1;
  let cssH = 1;
  let dpr = 1;

  // Interaction
  let onStationClick = null;
  const pointers = new Map();
  let panLast = null;
  let dragMoved = false;
  let dragStart = null;
  let pinchDist0 = 0;
  let pinchZoom0 = 1;
  const DRAG_PX = 12;

  // Piece state + animations
  /** @type {Record<string, {sid:number|null, x:number, y:number, angle:number, ticket:string, anim:any}>} */
  const pieces = {
    x: { sid: null, x: 0, y: 0, angle: 0, ticket: 'taxi', anim: null },
    blue: { sid: null, x: 0, y: 0, angle: 0, ticket: 'taxi', anim: null },
    red: { sid: null, x: 0, y: 0, angle: 0, ticket: 'taxi', anim: null },
    green: { sid: null, x: 0, y: 0, angle: 0, ticket: 'taxi', anim: null },
    purple: { sid: null, x: 0, y: 0, angle: 0, ticket: 'taxi', anim: null },
  };

  let lastView = null;
  let highlights = new Set();
  let selectedStation = null;
  let raf = 0;
  let running = true;
  let lastTs = 0;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = host.getBoundingClientRect();
    cssW = Math.max(1, r.width);
    cssH = Math.max(1, r.height);
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function fitToHost() {
    resize();
    const zx = cssW / worldW;
    const zy = cssH / worldH;
    zoom = Math.min(zx, zy) * 0.92;
    camX = minX + worldW / 2 - cssW / (2 * zoom);
    camY = minY + worldH / 2 - cssH / (2 * zoom);
  }

  function screenToWorld(sx, sy) {
    return {
      x: camX + sx / zoom,
      y: camY + sy / zoom,
    };
  }

  function stationAt(sx, sy) {
    const w = screenToWorld(sx, sy);
    let best = null;
    // Generous hit target so fat-finger / low-zoom city view still works
    let bd = Math.max(36 / zoom, 40);
    for (const s of map.stations) {
      const p = worldOf(s);
      const d = Math.hypot(p.x - w.x, p.y - w.y);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return best;
  }

  /** Screen position of a station (for focus/tests). */
  function stationScreenPos(id) {
    const s = stationsById.get(id);
    if (!s) return null;
    const p = worldOf(s);
    return {
      x: (p.x - camX) * zoom,
      y: (p.y - camY) * zoom,
    };
  }

  // Pointer
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = false;
    dragStart = { x: e.clientX, y: e.clientY };
    if (pointers.size === 1) {
      panLast = { x: e.clientX, y: e.clientY };
      canvas.style.cursor = 'grabbing';
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinchDist0 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchZoom0 = zoom;
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dragStart) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (dx * dx + dy * dy > DRAG_PX * DRAG_PX) dragMoved = true;
    }
    if (pointers.size === 1 && panLast) {
      const p = pointers.get(e.pointerId);
      camX -= (p.x - panLast.x) / zoom;
      camY -= (p.y - panLast.y) / zoom;
      panLast = { x: p.x, y: p.y };
      clampCam();
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchDist0 > 0) {
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const rect = canvas.getBoundingClientRect();
        const before = screenToWorld(mid.x - rect.left, mid.y - rect.top);
        zoom = clamp(pinchZoom0 * (d / pinchDist0), 0.25, 2.8);
        camX = before.x - (mid.x - rect.left) / zoom;
        camY = before.y - (mid.y - rect.top) / zoom;
        clampCam();
      }
    }
  });

  function endPtr(e) {
    if (pointers.size === 1 && !dragMoved && dragStart) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      // Minimap click?
      const mm = minimapRect();
      if (sx >= mm.x && sx <= mm.x + mm.w && sy >= mm.y && sy <= mm.y + mm.h) {
        const u = (sx - mm.x) / mm.w;
        const v = (sy - mm.y) / mm.h;
        camX = minX + u * worldW - cssW / (2 * zoom);
        camY = minY + v * worldH - cssH / (2 * zoom);
        clampCam();
      } else {
        const id = stationAt(sx, sy);
        if (id != null && typeof onStationClick === 'function') onStationClick(id);
      }
    }
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      panLast = null;
      canvas.style.cursor = 'grab';
      dragStart = null;
    } else if (pointers.size === 1) {
      const only = [...pointers.values()][0];
      panLast = { x: only.x, y: only.y };
    }
  }
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = screenToWorld(sx, sy);
      const factor = e.deltaY > 0 ? 0.9 : 1.1;
      zoom = clamp(zoom * factor, 0.25, 2.8);
      camX = before.x - sx / zoom;
      camY = before.y - sy / zoom;
      clampCam();
    },
    { passive: false },
  );

  function clampCam() {
    const vw = cssW / zoom;
    const vh = cssH / zoom;
    if (vw >= worldW) camX = minX - (vw - worldW) / 2;
    else camX = clamp(camX, minX, maxX - vw);
    if (vh >= worldH) camY = minY - (vh - worldH) / 2;
    else camY = clamp(camY, minY, maxY - vh);
  }

  function minimapRect() {
    const w = Math.min(148, cssW * 0.32);
    const h = w * (worldH / worldW);
    return { x: 10, y: cssH - h - 12, w, h };
  }

  function startAnim(key, fromSid, toSid, ticket) {
    const a = stationsById.get(fromSid);
    const b = stationsById.get(toSid);
    if (!a || !b) return;
    const A = worldOf(a);
    const B = worldOf(b);
    const p = pieces[key];
    if (!p) return;
    p.ticket = ticket || p.ticket || 'taxi';
    p.anim = {
      x0: A.x,
      y0: A.y,
      x1: B.x,
      y1: B.y,
      t0: performance.now(),
      dur: ticket === 'metro' ? 700 : ticket === 'bus' ? 900 : 1100,
      ticket: p.ticket,
      toSid,
    };
    p.x = A.x;
    p.y = A.y;
    p.angle = Math.atan2(B.y - A.y, B.x - A.x);
  }

  /**
   * Explicit move animation (preferred from game loop).
   * @param {{actor:string, from:number, to:number, ticket:string}} m
   */
  function playMove(m) {
    if (!m) return;
    const key = m.actor === 'x' ? 'x' : m.actor;
    if (!pieces[key]) return;
    startAnim(key, m.from, m.to, m.ticket);
  }

  function syncPiecesFromView(view) {
    if (!view) return;
    // Detectives always visible
    const dets = view.detectives || {};
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const d = dets[c];
      const p = pieces[c];
      if (!d || d.pos == null) continue;
      if (p.anim) continue;
      if (p.sid == null) {
        const w = worldOf(stationsById.get(d.pos));
        p.sid = d.pos;
        p.x = w.x;
        p.y = w.y;
      } else if (p.sid !== d.pos) {
        // Auto-animate if host didn't call playMove
        startAnim(c, p.sid, d.pos, p.ticket);
      }
    }
    // Mr X
    const live = view.mrX?.pos;
    const ghost = view.mrX?.lastKnownPos;
    const p = pieces.x;
    if (p.anim) return;
    if (live != null) {
      if (p.sid == null) {
        const w = worldOf(stationsById.get(live));
        p.sid = live;
        p.x = w.x;
        p.y = w.y;
      } else if (p.sid !== live) {
        const ticket =
          (view.mrX.log && view.mrX.log.length && view.mrX.log[view.mrX.log.length - 1].ticket) ||
          p.ticket;
        startAnim('x', p.sid, live, ticket);
      }
    } else if (ghost != null && p.sid !== ghost && !p.anim) {
      // Snap ghost without vehicle if never seen
      if (p.sid == null) {
        const w = worldOf(stationsById.get(ghost));
        p.sid = ghost;
        p.x = w.x;
        p.y = w.y;
      }
    }
  }

  function updateAnims(now) {
    for (const key of Object.keys(pieces)) {
      const p = pieces[key];
      if (!p.anim) continue;
      const u = Math.min(1, (now - p.anim.t0) / p.anim.dur);
      const e = 1 - Math.pow(1 - u, 3);
      p.x = p.anim.x0 + (p.anim.x1 - p.anim.x0) * e;
      p.y = p.anim.y0 + (p.anim.y1 - p.anim.y0) * e;
      p.angle = Math.atan2(p.anim.y1 - p.anim.y0, p.anim.x1 - p.anim.x0);
      // Exhaust particles style: slight bob
      if (u >= 1) {
        p.sid = p.anim.toSid;
        p.x = p.anim.x1;
        p.y = p.anim.y1;
        p.ticket = p.anim.ticket;
        p.anim = null;
      }
    }
    // Ambient
    for (const a of ambient) {
      a.t += a.speed * a.dir * 0.016;
      if (a.t > 1) a.t = 0;
      if (a.t < 0) a.t = 1;
    }
  }

  function draw() {
    if (!running) return;
    const now = performance.now();
    if (!lastTs) lastTs = now;
    lastTs = now;
    updateAnims(now);

    ctx.clearRect(0, 0, cssW, cssH);

    // Sky night gradient
    const sky = ctx.createLinearGradient(0, 0, 0, cssH);
    sky.addColorStop(0, '#0a1020');
    sky.addColorStop(1, '#121a2e');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    // Ground
    ctx.fillStyle = '#152033';
    ctx.fillRect(minX, minY, worldW, worldH);

    // Nile
    const nileX = 420 * SCALE;
    const nileGrad = ctx.createLinearGradient(nileX - 50, 0, nileX + 50, 0);
    nileGrad.addColorStop(0, 'rgba(20,60,90,0.15)');
    nileGrad.addColorStop(0.5, 'rgba(40,110,160,0.55)');
    nileGrad.addColorStop(1, 'rgba(20,60,90,0.15)');
    ctx.fillStyle = nileGrad;
    ctx.fillRect(nileX - 48, minY, 96, worldH);
    // water shimmer
    ctx.strokeStyle = 'rgba(120,190,230,0.12)';
    ctx.lineWidth = 2;
    for (let y = minY; y < maxY; y += 40) {
      ctx.beginPath();
      ctx.moveTo(nileX - 30, y + (now / 80) % 40);
      ctx.quadraticCurveTo(nileX, y + 20, nileX + 30, y + (now / 80) % 40);
      ctx.stroke();
    }

    // Buildings
    for (const b of buildings) {
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      if (b.lit) {
        ctx.fillStyle = 'rgba(255,220,120,0.35)';
        const wx = b.x + 4;
        const wy = b.y + 4;
        ctx.fillRect(wx, wy, 4, 4);
        ctx.fillRect(wx + 8, wy + 6, 3, 3);
      }
    }

    // Roads by mode (draw order)
    drawEdges('taxi');
    drawEdges('bus');
    drawEdges('metro');
    drawEdges('river');

    // Station platforms
    for (const s of map.stations) {
      const p = worldOf(s);
      const hl = highlights.has(s.id);
      const sel = selectedStation === s.id;

      // Platform
      ctx.beginPath();
      ctx.arc(p.x, p.y, hl ? 16 : 13, 0, Math.PI * 2);
      ctx.fillStyle = hl ? 'rgba(240,213,106,0.25)' : 'rgba(20,28,44,0.92)';
      ctx.fill();
      ctx.lineWidth = hl || sel ? 3.2 : 2;
      ctx.strokeStyle = hl || sel ? '#f0d56a' : '#c9a227';
      ctx.stroke();

      if (hl) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 20 + Math.sin(now / 200) * 2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(240,213,106,0.45)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Number
      ctx.fillStyle = '#f5e6b0';
      ctx.font = `800 ${hl ? 11 : 10}px Cairo,sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.id), p.x, p.y);

      // Name when zoomed
      if (zoom > 0.7) {
        ctx.fillStyle = 'rgba(232,212,139,0.88)';
        ctx.font = '700 9px Cairo,sans-serif';
        ctx.fillText(s.nameAr || '', p.x, p.y + 20);
      }
    }

    // Ambient traffic
    for (const a of ambient) {
      const e = a.edge;
      const t = a.t;
      const x = e.ax + (e.bx - e.ax) * t;
      const y = e.ay + (e.by - e.ay) * t;
      const ang = Math.atan2(e.by - e.ay, e.bx - e.ax) + (a.dir < 0 ? Math.PI : 0);
      drawVehicle(ctx, x, y, ang, a.kind, a.kind === 'bus' ? '#1f9d66' : '#e6c84a', 0.75);
    }

    // Pieces
    const view = lastView || {};
    // Ghost last known
    const lastKnown = view.mrX?.lastKnownPos;
    const liveX = view.mrX?.pos;
    if (lastKnown != null && liveX == null) {
      const s = stationsById.get(lastKnown);
      if (s) {
        const w = worldOf(s);
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.arc(w.x, w.y, 18, 0, Math.PI * 2);
        ctx.strokeStyle = '#d4af37';
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = 'rgba(10,10,16,0.5)';
        ctx.fill();
        ctx.setLineDash([]);
        ctx.fillStyle = '#d4af37';
        ctx.font = '900 12px Cairo,sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('؟', w.x, w.y);
        ctx.restore();
      }
    }

    for (const c of ['blue', 'red', 'green', 'purple']) {
      const p = pieces[c];
      if (p.sid == null && !p.anim) continue;
      drawVehicle(ctx, p.x, p.y, p.angle, p.ticket || 'taxi', DET_COLORS[c], 1, c);
    }

    // Mr X live vehicle
    if (liveX != null || pieces.x.anim) {
      const p = pieces.x;
      if (p.sid != null || p.anim) {
        drawVehicle(ctx, p.x, p.y, p.angle, p.ticket || 'black', '#0a0a0f', 1, 'x');
      }
    }

    ctx.restore();

    // Minimap
    drawMinimap(view);

    raf = requestAnimationFrame(draw);
  }

  function drawEdges(mode) {
    for (const e of edges) {
      if (e.mode !== mode) continue;
      ctx.save();
      if (mode === 'taxi') {
        ctx.strokeStyle = '#2a3344';
        ctx.lineWidth = 18;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        // lane dash
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (mode === 'bus') {
        ctx.strokeStyle = 'rgba(31,157,102,0.75)';
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
      } else if (mode === 'metro') {
        ctx.strokeStyle = 'rgba(220,60,60,0.9)';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.setLineDash([12, 6]);
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.setLineDash([]);
        // rails twin
        ctx.strokeStyle = 'rgba(255,180,180,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
      } else if (mode === 'river') {
        ctx.strokeStyle = 'rgba(80,160,210,0.55)';
        ctx.lineWidth = 6;
        ctx.setLineDash([8, 6]);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
  }

  function drawVehicle(c, x, y, angle, kind, color, alpha = 1, label = '') {
    c.save();
    c.translate(x, y);
    c.rotate(angle + Math.PI / 2);
    c.globalAlpha = alpha;

    // shadow
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.beginPath();
    c.ellipse(2, 4, 11, 16, 0, 0, Math.PI * 2);
    c.fill();

    if (kind === 'bus') {
      // Bus body
      const grd = c.createLinearGradient(-10, -18, 10, 18);
      grd.addColorStop(0, shade(color, 25));
      grd.addColorStop(1, shade(color, -25));
      c.fillStyle = grd;
      roundRect(c, -10, -20, 20, 40, 4);
      c.fill();
      c.strokeStyle = shade(color, -40);
      c.lineWidth = 1.2;
      c.stroke();
      // windows
      c.fillStyle = '#1e293b';
      for (let i = 0; i < 3; i++) {
        c.fillRect(-7, -14 + i * 10, 14, 6);
      }
      // door
      c.fillStyle = 'rgba(255,255,255,0.15)';
      c.fillRect(4, 4, 4, 12);
    } else if (kind === 'metro') {
      // Tram/metro
      const grd = c.createLinearGradient(-9, -22, 9, 22);
      grd.addColorStop(0, shade(color === '#0a0a0f' ? '#444' : color, 20));
      grd.addColorStop(1, shade(color === '#0a0a0f' ? '#222' : color, -30));
      c.fillStyle = grd;
      roundRect(c, -9, -22, 18, 44, 6);
      c.fill();
      c.strokeStyle = '#fca5a5';
      c.lineWidth = 1.4;
      c.stroke();
      c.fillStyle = '#0f172a';
      c.fillRect(-6, -16, 12, 8);
      c.fillRect(-6, -4, 12, 8);
      c.fillRect(-6, 8, 12, 8);
      // pantograph
      c.strokeStyle = '#94a3b8';
      c.beginPath();
      c.moveTo(0, -22);
      c.lineTo(0, -28);
      c.stroke();
    } else if (kind === 'black') {
      // Dark stealth car / river boat-ish
      c.fillStyle = '#111';
      roundRect(c, -9, -16, 18, 32, 5);
      c.fill();
      c.strokeStyle = '#d4af37';
      c.lineWidth = 1.6;
      c.stroke();
      c.fillStyle = '#1e293b';
      c.fillRect(-6, -6, 12, 10);
    } else {
      // Taxi / detective car
      const body = color || '#e6c84a';
      const grd = c.createLinearGradient(-9, -15, 9, 15);
      grd.addColorStop(0, shade(body, 30));
      grd.addColorStop(0.5, body);
      grd.addColorStop(1, shade(body, -25));
      c.fillStyle = grd;
      // body
      c.beginPath();
      c.moveTo(0, -16);
      c.quadraticCurveTo(10, -12, 9, 0);
      c.quadraticCurveTo(10, 14, 0, 16);
      c.quadraticCurveTo(-10, 14, -9, 0);
      c.quadraticCurveTo(-10, -12, 0, -16);
      c.closePath();
      c.fill();
      c.strokeStyle = shade(body, -45);
      c.lineWidth = 1.2;
      c.stroke();
      // cabin
      c.fillStyle = '#1e293b';
      roundRect(c, -6, -4, 12, 10, 2);
      c.fill();
      // taxi light
      if (kind === 'taxi' || body === '#e6c84a') {
        c.fillStyle = '#f5c518';
        c.fillRect(-3, -12, 6, 3);
      }
      // wheels
      c.fillStyle = '#111';
      c.fillRect(-11, -8, 3, 7);
      c.fillRect(8, -8, 3, 7);
      c.fillRect(-11, 4, 3, 7);
      c.fillRect(8, 4, 3, 7);
    }

    // Label badge
    if (label) {
      c.rotate(-(angle + Math.PI / 2));
      c.fillStyle = label === 'x' ? '#d4af37' : '#fff';
      c.font = '900 11px Cairo,sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const letter =
        label === 'x' ? 'X' : { blue: 'أ', red: 'ح', green: 'خ', purple: 'ب' }[label] || '';
      c.strokeStyle = 'rgba(0,0,0,0.55)';
      c.lineWidth = 3;
      c.strokeText(letter, 0, -26);
      c.fillText(letter, 0, -26);
    }

    // Motion lines when animating
    c.restore();
  }

  function drawMinimap(view) {
    const mm = minimapRect();
    ctx.save();
    // panel
    ctx.fillStyle = 'rgba(8,12,22,0.88)';
    ctx.strokeStyle = 'rgba(212,175,55,0.4)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, mm.x - 2, mm.y - 2, mm.w + 4, mm.h + 4, 8);
    ctx.fill();
    ctx.stroke();

    const sx = mm.w / worldW;
    const sy = mm.h / worldH;

    // roads
    ctx.save();
    ctx.translate(mm.x, mm.y);
    ctx.beginPath();
    for (const e of edges) {
      if (e.mode === 'river') continue;
      ctx.moveTo((e.ax - minX) * sx, (e.ay - minY) * sy);
      ctx.lineTo((e.bx - minX) * sx, (e.by - minY) * sy);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // nile
    const nx = (420 * SCALE - minX) * sx;
    ctx.fillStyle = 'rgba(50,120,180,0.35)';
    ctx.fillRect(nx - 3, 0, 6, mm.h);

    // pieces
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const p = pieces[c];
      if (p.sid == null && !p.anim) continue;
      ctx.fillStyle = DET_COLORS[c];
      ctx.beginPath();
      ctx.arc((p.x - minX) * sx, (p.y - minY) * sy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (view?.mrX?.pos != null || pieces.x.anim) {
      const p = pieces.x;
      ctx.fillStyle = '#d4af37';
      ctx.beginPath();
      ctx.arc((p.x - minX) * sx, (p.y - minY) * sy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (view?.mrX?.lastKnownPos != null) {
      const s = stationsById.get(view.mrX.lastKnownPos);
      if (s) {
        const w = worldOf(s);
        ctx.strokeStyle = '#d4af37';
        ctx.beginPath();
        ctx.arc((w.x - minX) * sx, (w.y - minY) * sy, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // viewport
    ctx.strokeStyle = 'rgba(240,213,106,0.85)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(
      (camX - minX) * sx,
      (camY - minY) * sy,
      (cssW / zoom) * sx,
      (cssH / zoom) * sy,
    );
    ctx.restore();

    // label
    ctx.fillStyle = 'rgba(232,212,139,0.75)';
    ctx.font = '700 10px Cairo,sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('خريطة', mm.x + 4, mm.y - 6);
    ctx.restore();
  }

  function render(opts = {}) {
    lastView = opts.view || lastView;
    highlights = new Set(opts.highlights || []);
    selectedStation = opts.selectedStation ?? null;
    if (opts.showMrXLive === false && lastView?.mrX) {
      // keep fog as projection already does
    }
    // Mid-double override pos for X
    if (lastView?.mrX?.pos != null) {
      syncPiecesFromView(lastView);
    } else {
      syncPiecesFromView(lastView);
    }
  }

  function focusStation(id, animate = true) {
    const s = stationsById.get(id);
    if (!s) return;
    const w = worldOf(s);
    const targetZoom = clamp(Math.max(zoom, 1.1), 1.1, 2.2);
    const tx = w.x - cssW / (2 * targetZoom);
    const ty = w.y - cssH / (2 * targetZoom);
    if (!animate) {
      zoom = targetZoom;
      camX = tx;
      camY = ty;
      clampCam();
      return;
    }
    const from = { zoom, camX, camY };
    const t0 = performance.now();
    const dur = 320;
    function step(now) {
      const u = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - u, 3);
      zoom = from.zoom + (targetZoom - from.zoom) * e;
      camX = from.camX + (tx - from.camX) * e;
      camY = from.camY + (ty - from.camY) * e;
      clampCam();
      if (u < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function destroy() {
    running = false;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    while (host.firstChild) host.removeChild(host.firstChild);
  }

  function onResize() {
    const z = zoom;
    const cx = camX + cssW / (2 * zoom);
    const cy = camY + cssH / (2 * zoom);
    resize();
    zoom = z;
    camX = cx - cssW / (2 * zoom);
    camY = cy - cssH / (2 * zoom);
    clampCam();
  }
  window.addEventListener('resize', onResize);

  fitToHost();
  raf = requestAnimationFrame(draw);

  return {
    render,
    fitToHost,
    focusStation,
    destroy,
    playMove,
    stationScreenPos,
    setOnStationClick(fn) {
      onStationClick = fn;
    },
    getScale: () => zoom,
    stationsById,
  };
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  const nx = x1 + t * dx;
  const ny = y1 + t * dy;
  return Math.hypot(px - nx, py - ny);
}
