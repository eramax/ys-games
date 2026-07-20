/**
 * Scotland Yard · Cairo — car-game style top-down city (2D canvas).
 * Same visual language as car-game.html: asphalt roads, sidewalks,
 * buildings, trees, detailed vehicles, people. Not 3D, not map tiles.
 */

const ROAD = '#42585c';
const SIDEWALK = '#d7c4a3';
const GRASS = '#1e3a24';
const GRASS2 = '#14532d';
const BUILDING = '#1e2535';
const LINE = 'rgba(255,255,255,0.4)';

const DET_HEX = Object.freeze({
  blue: '#3b82f6',
  red: '#ef4444',
  green: '#22c55e',
  purple: '#a855f7',
  x: '#d4af37',
});

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}
function easeOut(t) {
  return 1 - Math.pow(1 - t, 3);
}
function shadeColor(hex, pct) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  let r = ((n >> 16) & 255) + pct;
  let g = ((n >> 8) & 255) + pct;
  let b = (n & 255) + pct;
  r = Math.max(0, Math.min(255, r));
  g = Math.max(0, Math.min(255, g));
  b = Math.max(0, Math.min(255, b));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}
function seeded(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Muted-by-default audio */
function createSyAudio() {
  let ctx = null;
  let ambientNodes = null;
  let engineNodes = null;
  let muted = true;
  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  function tone(freq, dur, type = 'square', vol = 0.08, at = 0) {
    const c = ac();
    if (!c || muted) return;
    const t0 = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }
  function noiseBurst(dur, vol = 0.04, ff = 800) {
    const c = ac();
    if (!c || muted) return;
    const n = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = ff;
    const g = c.createGain();
    g.gain.value = vol;
    src.connect(f);
    f.connect(g);
    g.connect(c.destination);
    src.start();
  }
  return {
    unlock() {
      ac();
    },
    setMuted(m) {
      muted = !!m;
      if (muted) this.stopAmbient();
    },
    isMuted() {
      return muted;
    },
    doorOpen() {
      tone(420, 0.12, 'triangle', 0.06);
      noiseBurst(0.12, 0.03, 1100);
    },
    doorClose() {
      tone(180, 0.1, 'triangle', 0.07);
      noiseBurst(0.08, 0.04, 500);
    },
    footstep() {
      noiseBurst(0.04, 0.022, 350);
    },
    engineStart(kind) {
      if (kind === 'metro') tone(90, 0.35, 'sawtooth', 0.04);
      else if (kind === 'bus') tone(65, 0.3, 'sawtooth', 0.05);
      else tone(95, 0.22, 'sawtooth', 0.045);
    },
    startEngineLoop(kind) {
      this.stopEngineLoop();
      const c = ac();
      if (!c || muted) return;
      const o = c.createOscillator();
      const o2 = c.createOscillator();
      const g = c.createGain();
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      o.type = 'sawtooth';
      o2.type = 'sine';
      if (kind === 'metro') {
        o.frequency.value = 70;
        o2.frequency.value = 140;
        f.frequency.value = 380;
        g.gain.value = 0.026;
      } else if (kind === 'bus') {
        o.frequency.value = 55;
        o2.frequency.value = 28;
        f.frequency.value = 260;
        g.gain.value = 0.03;
      } else {
        o.frequency.value = 88;
        o2.frequency.value = 176;
        f.frequency.value = 480;
        g.gain.value = 0.024;
      }
      o.connect(f);
      o2.connect(f);
      f.connect(g);
      g.connect(c.destination);
      o.start();
      o2.start();
      engineNodes = { o, o2 };
    },
    stopEngineLoop() {
      if (!engineNodes) return;
      try {
        engineNodes.o.stop();
        engineNodes.o2.stop();
      } catch (_) {}
      engineNodes = null;
    },
    horn() {
      tone(420, 0.12, 'square', 0.05);
      tone(520, 0.1, 'square', 0.035, 0.07);
    },
    startAmbient() {
      if (ambientNodes || muted) return;
      const c = ac();
      if (!c) return;
      const len = c.sampleRate * 2;
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.35;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 360;
      const g = c.createGain();
      g.gain.value = 0.016;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = 46;
      const g2 = c.createGain();
      g2.gain.value = 0.01;
      src.connect(f);
      f.connect(g);
      g.connect(c.destination);
      o.connect(g2);
      g2.connect(c.destination);
      src.start();
      o.start();
      ambientNodes = { src, o };
    },
    stopAmbient() {
      if (!ambientNodes) return;
      try {
        ambientNodes.src.stop();
        ambientNodes.o.stop();
      } catch (_) {}
      ambientNodes = null;
      this.stopEngineLoop();
    },
  };
}

/** Car-game style vehicle (taxi / bus / metro / dark) */
function drawVehicle(ctx, x, y, angle, kind, color, doorOpen = 0, passenger = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const door = clamp(doorOpen, 0, 1);

  if (kind === 'bus') {
    const w = 28;
    const h = 52;
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    g.addColorStop(0, shadeColor('#1f9d66', 25));
    g.addColorStop(1, shadeColor('#1f9d66', -25));
    ctx.fillStyle = g;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, 5);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#14532d';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // windows
    ctx.fillStyle = '#1e293b';
    for (let i = 0; i < 4; i++) {
      roundRectPath(ctx, -w / 2 + 4, -h / 2 + 8 + i * 11, w - 8, 7, 2);
      ctx.fill();
    }
    // door open slide
    ctx.fillStyle = door > 0.05 ? 'rgba(200,240,210,0.55)' : 'rgba(255,255,255,0.2)';
    roundRectPath(ctx, w / 2 - 3 + door * 10, -4, 6, 18, 2);
    ctx.fill();
    // wheels
    ctx.fillStyle = '#111827';
    [[-w / 2 - 2, -14], [w / 2 - 1, -14], [-w / 2 - 2, 10], [w / 2 - 1, 10]].forEach(([wx, wy]) => {
      roundRectPath(ctx, wx, wy, 5, 12, 2);
      ctx.fill();
    });
    if (passenger) {
      ctx.fillStyle = '#e8c4a0';
      ctx.beginPath();
      ctx.arc(0, -6, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = '900 8px Cairo,sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BUS', 0, h / 2 - 6);
  } else if (kind === 'metro') {
    const w = 26;
    const h = 58;
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    g.addColorStop(0, '#f87171');
    g.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = g;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, 8);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#fecaca';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    for (let i = 0; i < 3; i++) {
      roundRectPath(ctx, -w / 2 + 4, -h / 2 + 10 + i * 16, w - 8, 10, 2);
      ctx.fill();
    }
    // doors gap
    ctx.fillStyle = `rgba(15,23,42,${0.4 + door * 0.5})`;
    roundRectPath(ctx, -4 - door * 6, -8, 8 + door * 12, 20, 2);
    ctx.fill();
    ctx.strokeStyle = '#fca5a5';
    ctx.stroke();
    if (passenger) {
      ctx.fillStyle = '#e8c4a0';
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = '900 8px Cairo,sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('METRO', 0, h / 2 - 6);
  } else {
    // taxi / black car — car-game style
    const col = kind === 'black' ? '#0a0a0f' : color || '#f5c518';
    const w = 22;
    const h = 38;
    const hw = w / 2;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 4;
    const bGrad = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    bGrad.addColorStop(0, shadeColor(col, 35));
    bGrad.addColorStop(0.35, col);
    bGrad.addColorStop(1, shadeColor(col, -30));
    ctx.fillStyle = bGrad;
    ctx.strokeStyle = shadeColor(col, -50);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.bezierCurveTo(hw * 0.9, -h / 2 + 4, hw, -h / 4, hw, 0);
    ctx.bezierCurveTo(hw, h / 4, hw * 0.85, h / 2 - 4, 0, h / 2);
    ctx.bezierCurveTo(-hw * 0.85, h / 2 - 4, -hw, h / 4, -hw, 0);
    ctx.bezierCurveTo(-hw, -h / 4, -hw * 0.9, -h / 2 + 4, 0, -h / 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    // cabin
    ctx.fillStyle = '#1e293b';
    roundRectPath(ctx, -7, -6, 14, 12, 3);
    ctx.fill();
    // door swing
    ctx.save();
    ctx.translate(hw - 2, 2);
    ctx.rotate(door * 1.2);
    ctx.fillStyle = shadeColor(col, -8);
    roundRectPath(ctx, 0, -8, 7, 16, 2);
    ctx.fill();
    ctx.strokeStyle = shadeColor(col, -40);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(30,41,59,0.75)';
    roundRectPath(ctx, 1, -5, 4, 6, 1);
    ctx.fill();
    ctx.restore();
    // taxi light
    if (kind !== 'black') {
      ctx.fillStyle = '#fbbf24';
      roundRectPath(ctx, -5, -h / 2 + 4, 10, 5, 1);
      ctx.fill();
      ctx.fillStyle = '#111';
      ctx.font = '900 5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('TAXI', 0, -h / 2 + 8);
    } else {
      ctx.strokeStyle = '#d4af37';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // wheels
    ctx.fillStyle = '#111827';
    [
      [-hw - 1, -10],
      [hw - 3, -10],
      [-hw - 1, 8],
      [hw - 3, 8],
    ].forEach(([wx, wy]) => {
      roundRectPath(ctx, wx, wy, 5, 10, 2);
      ctx.fill();
    });
    if (passenger) {
      ctx.fillStyle = '#e8c4a0';
      ctx.beginPath();
      ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Top-down person (car-game pedestrian style, clearer) */
function drawPerson(ctx, x, y, color, isX, walking, walkPhase, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const bob = walking ? Math.abs(Math.sin(walkPhase * 2)) * 1.2 : 0;
  ctx.translate(0, -bob);
  const swing = walking ? Math.sin(walkPhase) * 4 : 0;
  const swing2 = walking ? Math.sin(walkPhase + Math.PI) * 4 : 0;

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(1, 10, 8, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // legs
  ctx.strokeStyle = isX ? '#111' : shadeColor(color, -40);
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-3, 2);
  ctx.lineTo(-3 + swing * 0.2, 11 + swing * 0.1);
  ctx.moveTo(3, 2);
  ctx.lineTo(3 + swing2 * 0.2, 11 + swing2 * 0.1);
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.ellipse(-3 + swing * 0.2, 12, 2.5, 1.4, 0, 0, Math.PI * 2);
  ctx.ellipse(3 + swing2 * 0.2, 12, 2.5, 1.4, 0, 0, Math.PI * 2);
  ctx.fill();

  // body
  const g = ctx.createLinearGradient(0, -10, 0, 6);
  if (isX) {
    g.addColorStop(0, '#2a2a32');
    g.addColorStop(1, '#0c0c10');
  } else {
    g.addColorStop(0, shadeColor(color, 25));
    g.addColorStop(1, shadeColor(color, -25));
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.quadraticCurveTo(10, -2, 9, 5);
  ctx.lineTo(-9, 5);
  ctx.quadraticCurveTo(-10, -2, 0, -8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = isX ? '#d4af37' : shadeColor(color, -45);
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // arms
  const a1 = walking ? Math.sin(walkPhase + Math.PI) * 3 : 0;
  const a2 = walking ? Math.sin(walkPhase) * 3 : 0;
  ctx.strokeStyle = isX ? '#222' : shadeColor(color, -10);
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(-8, -2);
  ctx.lineTo(-11, 4 + a1);
  ctx.moveTo(8, -2);
  ctx.lineTo(11, 4 + a2);
  ctx.stroke();

  // head
  ctx.fillStyle = '#e8c4a0';
  ctx.beginPath();
  ctx.arc(0, -12, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.2)';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  if (isX) {
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.ellipse(0, -15.5, 7.5, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -17, 3.8, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-4, -15.2);
    ctx.lineTo(4, -15.2);
    ctx.stroke();
  } else {
    ctx.fillStyle = shadeColor(color, -50);
    ctx.beginPath();
    ctx.arc(0, -14, 5, Math.PI, 0);
    ctx.fill();
  }
  ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * @param {HTMLElement} host
 * @param {object} map
 */
export function createMapView(host, map) {
  if (!host) throw new Error('createMapView: host required');
  if (!map?.stations?.length) throw new Error('map.stations required');

  while (host.firstChild) host.removeChild(host.firstChild);
  host.classList.add('sy-map-host');
  host.style.cssText =
    'position:relative;overflow:hidden;touch-action:none;width:100%;height:100%;background:#0d1117;';

  const canvas = document.createElement('canvas');
  canvas.className = 'sy-city-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  const tip = document.createElement('div');
  tip.textContent = 'اسحب · عجلة للتكبير · اسحب المصغّرة ↙';
  tip.style.cssText =
    'position:absolute;top:8px;right:8px;z-index:5;font:700 11px Cairo,sans-serif;color:rgba(230,210,140,.9);background:rgba(13,17,23,.85);border:1px solid rgba(245,197,24,.3);padding:6px 12px;border-radius:999px;pointer-events:none;';
  host.appendChild(tip);

  const caption = document.createElement('div');
  caption.style.cssText =
    'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:6;font:800 13px Cairo,sans-serif;color:#0d1117;background:linear-gradient(135deg,#f5c518,#e0a800);padding:8px 16px;border-radius:12px;display:none;box-shadow:0 6px 20px rgba(0,0,0,.4);pointer-events:none;white-space:nowrap;';
  host.appendChild(caption);

  const audio = createSyAudio();
  host.addEventListener(
    'pointerdown',
    () => {
      audio.unlock();
    },
    { once: true },
  );

  const muteBtn = document.createElement('button');
  muteBtn.type = 'button';
  muteBtn.textContent = '🔇 مكتوم';
  muteBtn.style.cssText =
    'position:absolute;top:8px;left:8px;z-index:7;font:800 12px Cairo,sans-serif;color:#f5c518;background:rgba(13,17,23,.88);border:1px solid rgba(245,197,24,.35);padding:6px 12px;border-radius:999px;cursor:pointer;';
  muteBtn.onclick = (e) => {
    e.stopPropagation();
    audio.unlock();
    const next = !audio.isMuted();
    audio.setMuted(next);
    if (!next) audio.startAmbient();
    else audio.stopAmbient();
    muteBtn.textContent = next ? '🔇 مكتوم' : '🔊 صوت';
  };
  host.appendChild(muteBtn);

  const stationsById = new Map(map.stations.map((s) => [s.id, s]));
  // Tight world around stations (not empty 2048 void)
  let sbMinX = Infinity;
  let sbMinY = Infinity;
  let sbMaxX = -Infinity;
  let sbMaxY = -Infinity;
  for (const s of map.stations) {
    if (s.x < sbMinX) sbMinX = s.x;
    if (s.y < sbMinY) sbMinY = s.y;
    if (s.x > sbMaxX) sbMaxX = s.x;
    if (s.y > sbMaxY) sbMaxY = s.y;
  }
  const PAD = 140;
  const minX = sbMinX - PAD;
  const minY = sbMinY - PAD;
  const maxX = sbMaxX + PAD;
  const maxY = sbMaxY + PAD;
  const W = maxX - minX;
  const H = maxY - minY;
  const worldW = W;
  const worldH = H;
  // Nile through station bbox
  const nileX = sbMinX + (sbMaxX - sbMinX) * 0.38;

  const edges = (map.edges || [])
    .map((e) => {
      const a = stationsById.get(e.a);
      const b = stationsById.get(e.b);
      if (!a || !b) return null;
      return { ...e, ax: a.x, ay: a.y, bx: b.x, by: b.y };
    })
    .filter(Boolean);

  // Dense car-game style city blocks
  const buildings = [];
  const CELL = 36;
  for (let gy = minY + 20; gy < maxY - 20; gy += CELL) {
    for (let gx = minX + 20; gx < maxX - 20; gx += CELL) {
      const cx = gx + CELL / 2;
      const cy = gy + CELL / 2;
      if (Math.abs(cx - nileX) < 55) continue;
      let nearRoad = false;
      let onRoad = false;
      for (const e of edges) {
        const d = distToSeg(cx, cy, e.ax, e.ay, e.bx, e.by);
        if (d < 18) {
          onRoad = true;
          break;
        }
        if (d < 55) nearRoad = true;
      }
      for (const s of map.stations) {
        if (Math.hypot(s.x - cx, s.y - cy) < 36) {
          onRoad = true;
          break;
        }
      }
      if (onRoad) continue;
      const r = seeded(Math.floor(gx), Math.floor(gy));
      // denser near roads, some blocks farther
      if (!nearRoad && r < 0.55) continue;
      if (nearRoad && r < 0.12) continue;
      const bw = 22 + r * 16;
      const bh = 22 + ((r * 11) % 1) * 18;
      buildings.push({
        x: cx - bw / 2,
        y: cy - bh / 2,
        w: bw,
        h: bh,
        color: r > 0.75 ? '#2a3348' : r > 0.45 ? '#1e2535' : r > 0.25 ? '#252038' : '#1a2230',
        lit: r > 0.68,
      });
    }
  }

  // Trees / park props
  const trees = [];
  for (const p of map.parks || []) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + seeded(p.x, i) * 0.5;
      const rr = (p.r || 50) * (0.25 + seeded(i, p.y) * 0.6);
      trees.push({ x: p.x + Math.cos(a) * rr, y: p.y + Math.sin(a) * rr });
    }
  }
  // Extra street trees along roads
  for (const e of edges) {
    if (e.mode !== 'taxi') continue;
    if (seeded(e.a, e.b) < 0.4) continue;
    for (const t of [0.25, 0.5, 0.75]) {
      const x = e.ax + (e.bx - e.ax) * t;
      const y = e.ay + (e.by - e.ay) * t;
      const dx = e.bx - e.ax;
      const dy = e.by - e.ay;
      const len = Math.hypot(dx, dy) || 1;
      trees.push({ x: x + (-dy / len) * 20, y: y + (dx / len) * 20 });
    }
  }

  // Ambient traffic cars
  const traffic = [];
  for (const e of edges) {
    if (e.mode === 'river' || e.mode === 'metro') continue;
    if (seeded(e.a, e.b) < 0.55) continue;
    traffic.push({
      e,
      t: seeded(e.b, e.a),
      speed: 0.00008 + seeded(e.a * 3, e.b) * 0.00012,
      color: ['#94a3b8', '#64748b', '#475569', '#f5c518', '#38bdf8'][
        Math.floor(seeded(e.a + 1, e.b) * 5)
      ],
      kind: e.mode === 'bus' ? 'bus' : 'taxi',
    });
  }

  // Camera — user controlled, no auto zoom
  let camX = 0;
  let camY = 0;
  let zoom = 1;
  let cssW = 1;
  let cssH = 1;
  let dpr = 1;

  let onStationClick = null;
  let lastView = null;
  let highlights = new Set();
  let running = true;
  let raf = 0;

  const pieces = {};
  for (const k of ['x', 'blue', 'red', 'green', 'purple']) {
    pieces[k] = {
      sid: null,
      x: 0,
      y: 0,
      angle: 0,
      walking: false,
      walkPhase: 0,
      journey: null,
      color: DET_HEX[k] || '#d4af37',
    };
  }

  function setCaption(t) {
    if (!t) {
      caption.style.display = 'none';
      return;
    }
    caption.textContent = t;
    caption.style.display = 'block';
  }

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
    zoom = Math.min(zx, zy) * 0.98;
    camX = minX + worldW / 2 - cssW / (2 * zoom);
    camY = minY + worldH / 2 - cssH / (2 * zoom);
    clampCam();
  }

  function clampCam() {
    const vw = cssW / zoom;
    const vh = cssH / zoom;
    if (vw >= worldW) camX = minX - (vw - worldW) / 2;
    else camX = clamp(camX, minX, maxX - vw);
    if (vh >= worldH) camY = minY - (vh - worldH) / 2;
    else camY = clamp(camY, minY, maxY - vh);
  }

  function screenToWorld(sx, sy) {
    return { x: camX + sx / zoom, y: camY + sy / zoom };
  }
  function worldToScreen(wx, wy) {
    return { x: (wx - camX) * zoom, y: (wy - camY) * zoom };
  }

  function stationAt(sx, sy) {
    const w = screenToWorld(sx, sy);
    let best = null;
    let bd = Math.max(36 / zoom, 28);
    for (const s of map.stations) {
      const d = Math.hypot(s.x - w.x, s.y - w.y);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return best;
  }

  function stationScreenPos(id) {
    const s = stationsById.get(id);
    if (!s) return null;
    return worldToScreen(s.x, s.y);
  }

  function pathForMove(from, to, ticket) {
    const a = stationsById.get(from);
    const b = stationsById.get(to);
    if (!a || !b) return null;
    const edge =
      edges.find(
        (e) =>
          ((e.a === from && e.b === to) || (e.a === to && e.b === from)) &&
          (ticket === 'black' || e.mode === ticket || e.mode === 'river'),
      ) ||
      edges.find((e) => (e.a === from && e.b === to) || (e.a === to && e.b === from));
    const pts = [];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ox = (-dy / len) * (edge ? 18 : 6);
    const oy = (dx / len) * (edge ? 18 : 6);
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      const u = 1 - t;
      pts.push({
        x: u * u * a.x + 2 * u * t * (mx + ox) + t * t * b.x,
        y: u * u * a.y + 2 * u * t * (my + oy) + t * t * b.y,
      });
    }
    return pts;
  }

  function pointOnPath(pts, t) {
    const u = clamp(t, 0, 1) * (pts.length - 1);
    const i = Math.floor(u);
    const f = u - i;
    const p0 = pts[i];
    const p1 = pts[Math.min(i + 1, pts.length - 1)];
    return {
      x: p0.x + (p1.x - p0.x) * f,
      y: p0.y + (p1.y - p0.y) * f,
      angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
    };
  }

  function playMove(m) {
    if (!m) return;
    const key = m.actor === 'x' ? 'x' : m.actor;
    const p = pieces[key];
    if (!p) return;
    const fromS = stationsById.get(m.from);
    const toS = stationsById.get(m.to);
    if (!fromS || !toS) return;
    const ticket = m.ticket || 'taxi';
    const curb = 16;
    p.sid = m.from;
    p.x = fromS.x + curb;
    p.y = fromS.y + curb;
    p.journey = {
      ticket,
      path: pathForMove(m.from, m.to, ticket),
      from: m.from,
      to: m.to,
      phase: 'wait_vehicle',
      t0: performance.now(),
      dWait: 1000,
      dBoard: 1600,
      dRide: ticket === 'metro' ? 3600 : ticket === 'bus' ? 4400 : 5000,
      dAlight: 1600,
      dLeave: 1000,
      dDoor: 400,
      boarded: false,
      doorOpen: 0,
      lastFoot: 0,
      vx: fromS.x - 50,
      vy: fromS.y,
      vAngle: 0,
    };
    setCaption(ticketCaption(ticket, key));
    if (!audio.isMuted()) audio.engineStart(ticket === 'black' ? 'taxi' : ticket);
  }

  function ticketCaption(ticket, key) {
    const who = key === 'x' ? 'السيد X' : 'المحقق';
    const v =
      ticket === 'taxi' ? 'تاكسي' : ticket === 'bus' ? 'أتوبيس' : ticket === 'metro' ? 'مترو' : 'مركبة';
    return `${who} يستقل ال${v}…`;
  }

  function updateJourney(p, now) {
    const j = p.journey;
    if (!j) return;
    const elapsed = now - j.t0;
    const curb = 16;
    const fromS = stationsById.get(j.from);
    const toS = stationsById.get(j.to);
    const kind = j.ticket === 'black' ? 'black' : j.ticket;

    if (j.phase === 'wait_vehicle') {
      const u = easeOut(clamp(elapsed / j.dWait, 0, 1));
      j.vx = fromS.x - 55 + 55 * u;
      j.vy = fromS.y;
      j.vAngle = 0;
      j.doorOpen = 0;
      p.x = fromS.x + curb;
      p.y = fromS.y + curb;
      p.walking = false;
      if (elapsed >= j.dWait) {
        j.phase = 'door_open';
        j.t0 = now;
        if (!audio.isMuted()) audio.doorOpen();
        setCaption('الباب يُفتح…');
      }
      return;
    }
    if (j.phase === 'door_open') {
      j.doorOpen = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      if (elapsed >= j.dDoor) {
        j.phase = 'board';
        j.t0 = now;
        setCaption('يصعد…');
      }
      return;
    }
    if (j.phase === 'board') {
      const u = easeInOut(clamp(elapsed / j.dBoard, 0, 1));
      const x0 = fromS.x + curb;
      const y0 = fromS.y + curb;
      const x1 = j.vx + 10;
      const y1 = j.vy;
      p.x = x0 + (x1 - x0) * u;
      p.y = y0 + (y1 - y0) * u;
      p.angle = Math.atan2(y1 - y0, x1 - x0);
      p.walking = u < 0.9;
      p.walkPhase = (p.walkPhase || 0) + 0.32;
      j.doorOpen = 1;
      j.boarded = u > 0.9;
      if (p.walking && now - j.lastFoot > 200) {
        if (!audio.isMuted()) audio.footstep();
        j.lastFoot = now;
      }
      if (elapsed >= j.dBoard) {
        j.phase = 'door_close';
        j.t0 = now;
        j.boarded = true;
        p.walking = false;
        if (!audio.isMuted()) audio.doorClose();
        setCaption('الباب يُغلق…');
      }
      return;
    }
    if (j.phase === 'door_close') {
      j.doorOpen = 1 - easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.boarded = true;
      if (elapsed >= j.dDoor) {
        j.phase = 'ride';
        j.t0 = now;
        j.doorOpen = 0;
        if (!audio.isMuted()) {
          audio.startEngineLoop(kind === 'black' ? 'taxi' : kind);
          if (kind === 'taxi') audio.horn();
        }
        setCaption(kind === 'metro' ? 'المترو ينطلق…' : kind === 'bus' ? 'الأتوبيس يتحرك…' : 'التاكسي ينطلق…');
      }
      return;
    }
    if (j.phase === 'ride') {
      const u = easeInOut(clamp(elapsed / j.dRide, 0, 1));
      const pt = pointOnPath(j.path, u);
      j.vx = pt.x;
      j.vy = pt.y;
      j.vAngle = pt.angle + Math.PI / 2;
      p.x = pt.x;
      p.y = pt.y;
      j.boarded = true;
      p.walking = false;
      if (elapsed >= j.dRide) {
        audio.stopEngineLoop();
        j.phase = 'door_open2';
        j.t0 = now;
        if (!audio.isMuted()) audio.doorOpen();
        setCaption('وصل — الباب يُفتح…');
      }
      return;
    }
    if (j.phase === 'door_open2') {
      j.doorOpen = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.boarded = true;
      if (elapsed >= j.dDoor) {
        j.phase = 'alight';
        j.t0 = now;
        setCaption('ينزل…');
      }
      return;
    }
    if (j.phase === 'alight') {
      const u = easeInOut(clamp(elapsed / j.dAlight, 0, 1));
      const x0 = j.vx + 10;
      const y0 = j.vy;
      const x1 = toS.x + curb;
      const y1 = toS.y + curb;
      j.boarded = u < 0.12;
      j.doorOpen = 1;
      p.x = x0 + (x1 - x0) * u;
      p.y = y0 + (y1 - y0) * u;
      p.angle = Math.atan2(y1 - y0, x1 - x0);
      p.walking = u > 0.1 && u < 0.95;
      p.walkPhase = (p.walkPhase || 0) + 0.32;
      if (p.walking && now - j.lastFoot > 200) {
        if (!audio.isMuted()) audio.footstep();
        j.lastFoot = now;
      }
      if (elapsed >= j.dAlight) {
        j.phase = 'door_close2';
        j.t0 = now;
        j.boarded = false;
        p.walking = false;
        p.sid = j.to;
        p.x = x1;
        p.y = y1;
        if (!audio.isMuted()) audio.doorClose();
        setCaption('الباب يُغلق…');
      }
      return;
    }
    if (j.phase === 'door_close2') {
      j.doorOpen = 1 - easeOut(clamp(elapsed / j.dDoor, 0, 1));
      if (elapsed >= j.dDoor) {
        j.phase = 'leave';
        j.t0 = now;
        j.doorOpen = 0;
        setCaption('نزل في المحطة');
      }
      return;
    }
    if (j.phase === 'leave') {
      const u = easeOut(clamp(elapsed / j.dLeave, 0, 1));
      j.vx = toS.x + 10 + 70 * u;
      j.vy = toS.y - 8 + 25 * u;
      j.vAngle = 0.4;
      j.visible = u < 0.92;
      if (elapsed >= j.dLeave) {
        p.journey = null;
        p.sid = j.to;
        p.walking = false;
        setCaption(null);
        audio.stopEngineLoop();
      }
    }
  }

  function syncPieces(view) {
    if (!view) return;
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const d = view.detectives?.[c];
      const p = pieces[c];
      if (!d || d.pos == null || p.journey) continue;
      if (p.sid !== d.pos) {
        const s = stationsById.get(d.pos);
        if (!s) continue;
        p.sid = d.pos;
        p.x = s.x + 14;
        p.y = s.y + 14;
      }
    }
    const live = view.mrX?.pos;
    const p = pieces.x;
    if (p.journey) return;
    if (live != null) {
      if (p.sid !== live) {
        const s = stationsById.get(live);
        if (s) {
          p.sid = live;
          p.x = s.x + 14;
          p.y = s.y + 14;
        }
      }
    }
  }

  function drawWorld() {
    // grass base (car-game)
    ctx.fillStyle = GRASS;
    ctx.fillRect(minX, minY, worldW, worldH);
    // grass blades noise
    ctx.fillStyle = GRASS2;
    for (let i = 0; i < 400; i++) {
      const gx = minX + seeded(i, 1) * worldW;
      const gy = minY + seeded(i, 2) * worldH;
      ctx.fillRect(gx, gy, 2, 5);
    }

    // Nile (car-game water style)
    const nx = nileX;
    ctx.fillStyle = '#075985';
    ctx.fillRect(nx - 52, minY, 104, worldH);
    const ng = ctx.createLinearGradient(nx - 48, 0, nx + 48, 0);
    ng.addColorStop(0, '#075985');
    ng.addColorStop(0.5, '#38bdf8');
    ng.addColorStop(1, '#075985');
    ctx.fillStyle = ng;
    ctx.fillRect(nx - 44, minY, 88, worldH);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(nx - 20, minY, 8, worldH);

    // Parks with sidewalk edge
    for (const p of map.parks || []) {
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(p.x, p.y, (p.r || 50) + 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = GRASS2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r || 50, 0, Math.PI * 2);
      ctx.fill();
      const pg = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, (p.r || 50) * 0.4);
      pg.addColorStop(0, '#38bdf8');
      pg.addColorStop(0.5, '#0284c7');
      pg.addColorStop(1, '#075985');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (p.r || 50) * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }

    // Roads with sidewalks (car-game look)
    for (const e of edges) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (e.mode === 'taxi' || e.mode === 'bus') {
        // sidewalk under
        ctx.strokeStyle = SIDEWALK;
        ctx.lineWidth = e.mode === 'bus' ? 36 : 40;
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        // asphalt
        ctx.strokeStyle = ROAD;
        ctx.lineWidth = e.mode === 'bus' ? 22 : 26;
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        // curb dark edge
        ctx.strokeStyle = '#253335';
        ctx.lineWidth = e.mode === 'bus' ? 24 : 28;
        ctx.globalAlpha = 0.25;
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.globalAlpha = 1;
        // lane dashes
        ctx.strokeStyle = LINE;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([14, 12]);
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.setLineDash([]);
        if (e.mode === 'bus') {
          ctx.strokeStyle = 'rgba(34,197,94,0.55)';
          ctx.lineWidth = 3;
          ctx.setLineDash([10, 10]);
          ctx.beginPath();
          ctx.moveTo(e.ax, e.ay);
          ctx.lineTo(e.bx, e.by);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      } else if (e.mode === 'metro') {
        ctx.strokeStyle = '#7f1d1d';
        ctx.lineWidth = 12;
        ctx.setLineDash([16, 10]);
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(255,180,180,0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
      } else if (e.mode === 'river') {
        ctx.strokeStyle = 'rgba(56,189,248,0.65)';
        ctx.lineWidth = 12;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // Buildings (car-game dark blocks + sidewalk strip)
    for (const b of buildings) {
      // sidewalk apron
      ctx.fillStyle = SIDEWALK;
      ctx.fillRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      // building
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      // roof edge highlight
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(b.x, b.y, b.w, 3);
      if (b.lit) {
        ctx.fillStyle = 'rgba(255,220,100,0.55)';
        ctx.fillRect(b.x + 4, b.y + 6, 5, 5);
        ctx.fillRect(b.x + b.w - 10, b.y + 12, 4, 4);
        ctx.fillRect(b.x + 8, b.y + b.h - 10, 4, 4);
      }
    }

    // Trees (car-game style)
    for (const t of trees) {
      if (t.x < minX || t.y < minY || t.x > maxX || t.y > maxY) continue;
      ctx.fillStyle = '#78350f';
      ctx.beginPath();
      ctx.arc(t.x, t.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#15803d';
      ctx.beginPath();
      ctx.arc(t.x, t.y, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(t.x - 3, t.y - 3, 9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Stations
    for (const s of map.stations) {
      const hl = highlights.has(s.id);
      const r = hl ? 16 : 12;
      // sidewalk pad
      ctx.fillStyle = SIDEWALK;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ROAD;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fillStyle = hl ? 'rgba(250,220,80,0.85)' : '#1e2535';
      ctx.fill();
      ctx.lineWidth = hl ? 3 : 2;
      ctx.strokeStyle = hl ? '#ffe566' : '#f5c518';
      ctx.stroke();
      if (hl) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, r + 7 + Math.sin(performance.now() / 160) * 2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,220,80,0.55)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      ctx.font = `800 ${hl ? 12 : 11}px Cairo,sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.id), s.x, s.y);
      if (zoom > 0.55) {
        const label = s.nameAr || '';
        ctx.font = '700 11px Cairo,sans-serif';
        const tw = ctx.measureText(label).width;
        const ly = s.y + r + 14;
        ctx.fillStyle = 'rgba(13,17,23,0.8)';
        roundRectPath(ctx, s.x - tw / 2 - 6, ly - 8, tw + 12, 16, 6);
        ctx.fill();
        ctx.fillStyle = '#f5c518';
        ctx.fillText(label, s.x, ly);
      }
    }
  }

  function drawMinimap() {
    const mw = Math.min(150, cssW * 0.28);
    const mh = mw * (worldH / worldW);
    const mx = 10;
    const my = cssH - mh - 12;
    ctx.save();
    ctx.fillStyle = 'rgba(13,17,23,0.92)';
    ctx.strokeStyle = 'rgba(245,197,24,0.45)';
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, mx - 2, my - 2, mw + 4, mh + 4, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = GRASS;
    ctx.fillRect(mx, my, mw, mh);
    // nile
    ctx.fillStyle = 'rgba(2,132,199,0.55)';
    const nsx = ((nileX - minX) / worldW) * mw;
    ctx.fillRect(mx + nsx - 4, my, 8, mh);
    const sx = mw / worldW;
    const sy = mh / worldH;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    for (const e of edges) {
      if (e.mode === 'river') continue;
      ctx.beginPath();
      ctx.moveTo(mx + (e.ax - minX) * sx, my + (e.ay - minY) * sy);
      ctx.lineTo(mx + (e.bx - minX) * sx, my + (e.by - minY) * sy);
      ctx.stroke();
    }
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const p = pieces[c];
      if (p.sid == null && !p.journey) continue;
      ctx.fillStyle = DET_HEX[c];
      ctx.beginPath();
      ctx.arc(mx + (p.x - minX) * sx, my + (p.y - minY) * sy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (pieces.x.sid != null || pieces.x.journey) {
      ctx.fillStyle = '#f5c518';
      ctx.beginPath();
      ctx.arc(mx + (pieces.x.x - minX) * sx, my + (pieces.x.y - minY) * sy, 3.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (lastView?.mrX?.lastKnownPos != null) {
      const s = stationsById.get(lastView.mrX.lastKnownPos);
      if (s) {
        ctx.strokeStyle = '#f5c518';
        ctx.beginPath();
        ctx.arc(mx + (s.x - minX) * sx, my + (s.y - minY) * sy, 3.8, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgba(245,197,24,0.9)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(
      mx + (camX - minX) * sx,
      my + (camY - minY) * sy,
      (cssW / zoom) * sx,
      (cssH / zoom) * sy,
    );
    ctx.fillStyle = 'rgba(245,197,24,0.85)';
    ctx.font = '700 10px Cairo,sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('خريطة', mx + 4, my - 5);
    ctx.restore();
    return { x: mx, y: my, w: mw, h: mh };
  }

  function loop(now) {
    if (!running) return;
    for (const t of traffic) {
      t.t += t.speed * 16;
      if (t.t > 1) t.t = 0;
    }
    for (const k of Object.keys(pieces)) {
      if (pieces[k].journey) updateJourney(pieces[k], now);
    }

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);
    drawWorld();

    // ambient traffic
    for (const t of traffic) {
      const e = t.e;
      const x = e.ax + (e.bx - e.ax) * t.t;
      const y = e.ay + (e.by - e.ay) * t.t;
      const ang = Math.atan2(e.by - e.ay, e.bx - e.ax) + Math.PI / 2;
      drawVehicle(ctx, x, y, ang, t.kind === 'bus' ? 'bus' : 'taxi', t.color, 0, false);
    }

    // pieces
    for (const k of ['blue', 'red', 'green', 'purple', 'x']) {
      const p = pieces[k];
      const isX = k === 'x';
      if (isX && !p.journey && lastView?.mrX?.pos == null) {
        const lk = lastView?.mrX?.lastKnownPos;
        if (lk != null) {
          const s = stationsById.get(lk);
          if (s) {
            ctx.globalAlpha = 0.45;
            drawPerson(ctx, s.x + 14, s.y + 14, '#d4af37', true, false, 0, 0);
            ctx.globalAlpha = 1;
          }
        }
        continue;
      }
      const j = p.journey;
      if (j) {
        const kind = j.ticket === 'black' ? 'black' : j.ticket;
        const vcol =
          kind === 'taxi'
            ? isX
              ? '#d4af37'
              : p.color
            : kind === 'bus'
              ? '#1f9d66'
              : kind === 'metro'
                ? '#dc3d3d'
                : '#0a0a0f';
        if (j.visible !== false) {
          drawVehicle(ctx, j.vx, j.vy, j.vAngle || 0, kind, vcol, j.doorOpen || 0, j.boarded);
        }
        if (!j.boarded) {
          drawPerson(ctx, p.x, p.y, p.color, isX, p.walking, p.walkPhase || 0, p.angle || 0);
        }
      } else if (p.sid != null) {
        drawPerson(ctx, p.x, p.y, p.color, isX, false, 0, 0);
      }
    }
    ctx.restore();

    drawMinimap();
    raf = requestAnimationFrame(loop);
  }

  // Input
  let panLast = null;
  let dragStart = null;
  let dragMoved = false;
  let minimapDrag = false;
  const pointers = new Map();
  let pinch0 = 0;
  let pinchZ0 = 1;

  function minimapRect() {
    const mw = Math.min(150, cssW * 0.28);
    const mh = mw * (worldH / worldW);
    return { x: 10, y: cssH - mh - 12, w: mw, h: mh };
  }

  function panMinimap(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    const sx = cx - rect.left;
    const sy = cy - rect.top;
    const mm = minimapRect();
    const u = clamp((sx - mm.x) / mm.w, 0, 1);
    const v = clamp((sy - mm.y) / mm.h, 0, 1);
    const wx = minX + u * worldW;
    const wy = minY + v * worldH;
    camX = wx - cssW / (2 * zoom);
    camY = wy - cssH / (2 * zoom);
    clampCam();
  }

  function hitMini(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    const sx = cx - rect.left;
    const sy = cy - rect.top;
    const mm = minimapRect();
    return sx >= mm.x && sx <= mm.x + mm.w && sy >= mm.y && sy <= mm.y + mm.h;
  }

  canvas.addEventListener('pointerdown', (e) => {
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = false;
    dragStart = { x: e.clientX, y: e.clientY };
    minimapDrag = hitMini(e.clientX, e.clientY);
    if (minimapDrag) {
      panMinimap(e.clientX, e.clientY);
      return;
    }
    panLast = { x: e.clientX, y: e.clientY };
    canvas.style.cursor = 'grabbing';
  });

  canvas.addEventListener('pointermove', (e) => {
    if (minimapDrag) {
      dragMoved = true;
      panMinimap(e.clientX, e.clientY);
      return;
    }
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dragStart) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (dx * dx + dy * dy > 100) dragMoved = true;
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
      if (!pinch0) {
        pinch0 = d;
        pinchZ0 = zoom;
      } else {
        const rect = canvas.getBoundingClientRect();
        const mid = { x: (pts[0].x + pts[1].x) / 2 - rect.left, y: (pts[0].y + pts[1].y) / 2 - rect.top };
        const before = screenToWorld(mid.x, mid.y);
        zoom = clamp(pinchZ0 * (d / pinch0), 0.35, 3.5);
        camX = before.x - mid.x / zoom;
        camY = before.y - mid.y / zoom;
        clampCam();
      }
    }
  });

  function endPtr(e) {
    if (minimapDrag) {
      panMinimap(e.clientX, e.clientY);
      minimapDrag = false;
      pointers.delete(e.pointerId);
      panLast = null;
      dragStart = null;
      canvas.style.cursor = 'grab';
      return;
    }
    if (pointers.size === 1 && !dragMoved && dragStart) {
      const rect = canvas.getBoundingClientRect();
      const id = stationAt(e.clientX - rect.left, e.clientY - rect.top);
      if (id != null && typeof onStationClick === 'function') onStationClick(id);
    }
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      panLast = null;
      dragStart = null;
      pinch0 = 0;
      canvas.style.cursor = 'grab';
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
      zoom = clamp(zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.35, 3.5);
      camX = before.x - sx / zoom;
      camY = before.y - sy / zoom;
      clampCam();
    },
    { passive: false },
  );

  function onResize() {
    const cx = camX + cssW / (2 * zoom);
    const cy = camY + cssH / (2 * zoom);
    const z = zoom;
    resize();
    zoom = z;
    camX = cx - cssW / (2 * zoom);
    camY = cy - cssH / (2 * zoom);
    clampCam();
  }
  window.addEventListener('resize', onResize);

  fitToHost();
  raf = requestAnimationFrame(loop);

  return {
    render(opts = {}) {
      lastView = opts.view || lastView;
      highlights = new Set(opts.highlights || []);
      syncPieces(lastView);
    },
    fitToHost,
    focusStation(id) {
      const s = stationsById.get(id);
      if (!s) return;
      // pan only — no auto zoom
      camX = s.x - cssW / (2 * zoom);
      camY = s.y - cssH / (2 * zoom);
      clampCam();
    },
    destroy() {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      audio.stopAmbient();
      audio.stopEngineLoop();
      while (host.firstChild) host.removeChild(host.firstChild);
    },
    playMove,
    stationScreenPos,
    setOnStationClick(fn) {
      onStationClick = fn;
    },
    getScale: () => zoom,
    stationsById,
    isAnimating() {
      return Object.values(pieces).some((p) => p.journey);
    },
  };
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
