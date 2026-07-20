/**
 * Scotland Yard · Cairo — real basemap + human boarding vehicles.
 *
 * Players are people with walking cycles. On a move:
 *  1) vehicle arrives (door closed)
 *  2) door opens, person walks (leg cycle), boards, door closes
 *  3) vehicle drives (engine/metro sounds, camera follows)
 *  4) door opens, person alights (walk cycle), door closes, vehicle leaves
 * Ambient city noise plays in the background.
 */

const DET_COLORS = Object.freeze({
  blue: '#3b82f6',
  red: '#ef4444',
  green: '#22c55e',
  purple: '#a855f7',
});

const VEHICLE_COLORS = Object.freeze({
  taxi: '#f5c518',
  bus: '#1f9d66',
  metro: '#dc3d3d',
  black: '#1a1a22',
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

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function easeOut(t) {
  return 1 - Math.pow(1 - t, 3);
}

/** Lightweight WebAudio SFX + ambient (no asset files). */
function createSyAudio() {
  let ctx = null;
  let ambientNodes = null;
  let engineNodes = null;
  let muted = true; // default muted — user must unmute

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

  function noiseBurst(dur, vol = 0.04, filterFreq = 800) {
    const c = ac();
    if (!c || muted) return;
    const n = c.sampleRate * dur;
    const buf = c.createBuffer(1, n, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterFreq;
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
      tone(280, 0.18, 'sine', 0.04, 0.05);
      noiseBurst(0.15, 0.03, 1200);
    },
    doorClose() {
      tone(180, 0.1, 'triangle', 0.07);
      noiseBurst(0.08, 0.045, 600);
    },
    footstep() {
      noiseBurst(0.05, 0.025, 400);
    },
    engineStart(kind) {
      if (kind === 'metro') {
        tone(90, 0.4, 'sawtooth', 0.04);
        tone(180, 0.5, 'sine', 0.03, 0.1);
        noiseBurst(0.3, 0.03, 500);
      } else if (kind === 'bus') {
        tone(70, 0.35, 'sawtooth', 0.05);
        tone(55, 0.4, 'square', 0.02, 0.05);
      } else {
        tone(95, 0.25, 'sawtooth', 0.045);
        tone(140, 0.2, 'triangle', 0.03, 0.08);
      }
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
      if (kind === 'metro') {
        o.type = 'sawtooth';
        o.frequency.value = 72;
        o2.type = 'sine';
        o2.frequency.value = 144;
        f.frequency.value = 400;
        g.gain.value = 0.028;
      } else if (kind === 'bus') {
        o.type = 'sawtooth';
        o.frequency.value = 58;
        o2.type = 'square';
        o2.frequency.value = 29;
        f.frequency.value = 280;
        g.gain.value = 0.032;
      } else {
        o.type = 'sawtooth';
        o.frequency.value = 88;
        o2.type = 'triangle';
        o2.frequency.value = 176;
        f.frequency.value = 500;
        g.gain.value = 0.026;
      }
      o.connect(f);
      o2.connect(f);
      f.connect(g);
      g.connect(c.destination);
      o.start();
      o2.start();
      engineNodes = { o, o2, g, f };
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
      tone(420, 0.15, 'square', 0.05);
      tone(520, 0.12, 'square', 0.04, 0.08);
    },
    startAmbient() {
      if (ambientNodes || muted) return;
      const c = ac();
      if (!c) return;
      // soft city hum: filtered noise + slow pulse
      const len = c.sampleRate * 2;
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.4;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 380;
      const g = c.createGain();
      g.gain.value = 0.018;
      // distant traffic tone
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = 48;
      const g2 = c.createGain();
      g2.gain.value = 0.012;
      src.connect(f);
      f.connect(g);
      g.connect(c.destination);
      o.connect(g2);
      g2.connect(c.destination);
      src.start();
      o.start();
      ambientNodes = { src, o, g, g2, f };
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

/**
 * @param {HTMLElement} host
 * @param {object} map - cairo-map.json (basemap + stations + edges + parks)
 */
export function createMapView(host, map) {
  if (!host) throw new Error('createMapView: host required');
  if (!map?.stations?.length) throw new Error('createMapView: map.stations required');

  while (host.firstChild) host.removeChild(host.firstChild);
  host.classList.add('sy-map-host');
  host.style.cssText =
    'position:relative;overflow:hidden;touch-action:none;width:100%;height:100%;';

  const canvas = document.createElement('canvas');
  canvas.className = 'sy-city-canvas';
  canvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  const tip = document.createElement('div');
  tip.textContent = 'اسحب الخريطة · عجلة للتكبير · اسحب المصغّرة للتنقل ↙';
  tip.style.cssText =
    'position:absolute;top:8px;right:8px;z-index:3;font:700 11px Cairo,sans-serif;color:rgba(232,212,139,.9);background:rgba(8,12,22,.78);border:1px solid rgba(212,175,55,.3);padding:6px 12px;border-radius:999px;pointer-events:none;max-width:70vw;';
  host.appendChild(tip);

  const caption = document.createElement('div');
  caption.id = 'sy-move-caption';
  caption.style.cssText =
    'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:4;font:800 13px Cairo,sans-serif;color:#1a1408;background:linear-gradient(135deg,#e8d48b,#d4af37);padding:8px 16px;border-radius:12px;pointer-events:none;display:none;box-shadow:0 6px 24px rgba(0,0,0,.4);white-space:nowrap;';
  host.appendChild(caption);

  const audio = createSyAudio();
  // Prepare AudioContext on first gesture (stays muted until user unmutes)
  const unlockAudio = () => {
    audio.unlock();
    host.removeEventListener('pointerdown', unlockAudio);
  };
  host.addEventListener('pointerdown', unlockAudio);

  // Mute toggle (default muted)
  const muteBtn = document.createElement('button');
  muteBtn.type = 'button';
  muteBtn.className = 'sy-mute-btn';
  muteBtn.setAttribute('aria-label', 'كتم الصوت');
  muteBtn.textContent = '🔇 مكتوم';
  muteBtn.style.cssText =
    'position:absolute;top:8px;left:8px;z-index:5;font:800 12px Cairo,sans-serif;color:#e8d48b;background:rgba(8,12,22,.82);border:1px solid rgba(212,175,55,.35);padding:6px 12px;border-radius:999px;cursor:pointer;';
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
  const worldOf = (s) => ({ x: s.x, y: s.y }); // already pixel coords on basemap

  const BW = map.basemapWidth || 1280;
  const BH = map.basemapHeight || 1280;
  const PAD = 40;
  const minX = -PAD;
  const minY = -PAD;
  const maxX = BW + PAD;
  const maxY = BH + PAD;
  const worldW = maxX - minX;
  const worldH = maxY - minY;

  // Load basemap
  const basemap = new Image();
  let basemapReady = false;
  basemap.onload = () => {
    basemapReady = true;
  };
  basemap.onerror = () => {
    console.warn('basemap failed to load');
  };
  // path relative to HTML at games/scotland-yard.html
  basemap.src = `./scotland-yard/${map.basemap || 'cairo-basemap.jpg'}`;

  const edges = (map.edges || [])
    .map((e) => {
      const a = stationsById.get(e.a);
      const b = stationsById.get(e.b);
      if (!a || !b) return null;
      return {
        ...e,
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
      };
    })
    .filter(Boolean);

  const parks = map.parks || [];

  // Camera
  let camX = 0;
  let camY = 0;
  let zoom = 1;
  let cssW = 1;
  let cssH = 1;
  let dpr = 1;
  let followTarget = null; // {x,y} during ride

  // Interaction
  let onStationClick = null;
  const pointers = new Map();
  let panLast = null;
  let dragMoved = false;
  let dragStart = null;
  let pinchDist0 = 0;
  let pinchZoom0 = 1;
  const DRAG_PX = 12;

  // Pieces: humans at stations + optional journey anim
  /** @type {Record<string, Piece>} */
  const pieces = {};
  for (const k of ['x', 'blue', 'red', 'green', 'purple']) {
    pieces[k] = {
      sid: null,
      x: 0,
      y: 0,
      facing: 0,
      color: k === 'x' ? '#d4af37' : DET_COLORS[k],
      journey: null,
    };
  }

  /**
   * Journey phases:
   * wait_vehicle | board | ride | alight | done
   */
  let lastView = null;
  let highlights = new Set();
  let selectedStation = null;
  let raf = 0;
  let running = true;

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
    // Show the full city square — no auto zoom-in
    const zx = cssW / worldW;
    const zy = cssH / worldH;
    zoom = Math.min(zx, zy) * 0.98;
    camX = minX + worldW / 2 - cssW / (2 * zoom);
    camY = minY + worldH / 2 - cssH / (2 * zoom);
    clampCam();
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
    let bd = Math.max(28 / zoom, 22);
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

  function clampCam() {
    const vw = cssW / zoom;
    const vh = cssH / zoom;
    if (vw >= worldW) camX = minX - (vw - worldW) / 2;
    else camX = clamp(camX, minX, maxX - vw);
    if (vh >= worldH) camY = minY - (vh - worldH) / 2;
    else camY = clamp(camY, minY, maxY - vh);
  }

  function focusOn(wx, wy, z = null, hard = false) {
    if (z != null) zoom = clamp(z, 0.4, 3.2);
    camX = wx - cssW / (2 * zoom);
    camY = wy - cssH / (2 * zoom);
    clampCam();
  }

  // ——— Journey path ———
  function pathForMove(fromSid, toSid, ticket) {
    const a = stationsById.get(fromSid);
    const b = stationsById.get(toSid);
    if (!a || !b) return null;
    // Prefer edge matching ticket mode, else any edge, else straight
    let edge =
      edges.find(
        (e) =>
          ((e.a === fromSid && e.b === toSid) || (e.a === toSid && e.b === fromSid)) &&
          (ticket === 'black' || e.mode === ticket || (ticket === 'black' && e.mode === 'river')),
      ) ||
      edges.find(
        (e) => (e.a === fromSid && e.b === toSid) || (e.a === toSid && e.b === fromSid),
      );
    const points = [];
    if (edge) {
      // slight curve for visual interest
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * 18;
      const oy = (dx / len) * 18;
      // sample quadratic bezier
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const u = 1 - t;
        points.push({
          x: u * u * a.x + 2 * u * t * (mx + ox) + t * t * b.x,
          y: u * u * a.y + 2 * u * t * (my + oy) + t * t * b.y,
        });
      }
    } else {
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    return points;
  }

  function pointOnPath(points, t) {
    if (!points?.length) return { x: 0, y: 0, angle: 0 };
    const u = clamp(t, 0, 1) * (points.length - 1);
    const i = Math.floor(u);
    const f = u - i;
    const p0 = points[i];
    const p1 = points[Math.min(i + 1, points.length - 1)];
    const x = p0.x + (p1.x - p0.x) * f;
    const y = p0.y + (p1.y - p0.y) * f;
    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    return { x, y, angle };
  }

  /**
   * Start a full board → ride → alight sequence.
   * @param {{actor:string, from:number, to:number, ticket:string}} m
   */
  function playMove(m) {
    if (!m) return;
    const key = m.actor === 'x' ? 'x' : m.actor;
    const p = pieces[key];
    if (!p) return;
    const fromS = stationsById.get(m.from);
    const toS = stationsById.get(m.to);
    if (!fromS || !toS) return;

    const ticket = m.ticket || 'taxi';
    const path = pathForMove(m.from, m.to, ticket);
    const start = worldOf(fromS);
    const end = worldOf(toS);
    // curb offsets (person stands beside road)
    const curb = 14;

    p.sid = m.from;
    p.x = start.x + curb;
    p.y = start.y + curb;
    p.walkPhase = 0;
    p.walking = false;
    p.journey = {
      ticket,
      path,
      from: m.from,
      to: m.to,
      phase: 'wait_vehicle',
      t0: performance.now(),
      // slower cinematic timings (ms)
      dWait: 1100,
      dBoard: 1800,
      dRide: ticket === 'metro' ? 3800 : ticket === 'bus' ? 4800 : 5200,
      dAlight: 1800,
      dLeave: 1100,
      person: { x: start.x + curb, y: start.y + curb },
      vehicle: {
        x: start.x - 70,
        y: start.y - 10,
        angle: 0,
        visible: true,
        doorOpen: 0, // 0 closed … 1 open
      },
      boarded: false,
      lastFoot: 0,
      caption: captionFor(ticket, key),
    };
    setCaption(p.journey.caption);
    if (!audio.isMuted()) audio.engineStart(ticket === 'black' ? 'taxi' : ticket);
    // Do not auto-zoom — user controls camera; optional soft pan only
    followTarget = null;
  }

  function captionFor(ticket, key) {
    const who = key === 'x' ? 'السيد X' : 'المحقق';
    const v =
      ticket === 'taxi'
        ? 'تاكسي'
        : ticket === 'bus'
          ? 'أتوبيس'
          : ticket === 'metro'
            ? 'مترو'
            : 'مركبة سرية';
    return `${who} يستقل ال${v}…`;
  }

  function setCaption(text) {
    if (!text) {
      caption.style.display = 'none';
      return;
    }
    caption.textContent = text;
    caption.style.display = 'block';
  }

  function updateJourney(p, now) {
    const j = p.journey;
    if (!j) return;
    const elapsed = now - j.t0;
    const curb = 16;

    if (j.phase === 'wait_vehicle') {
      // vehicle approaches; door closed
      const u = easeOut(clamp(elapsed / j.dWait, 0, 1));
      const start = stationsById.get(j.from);
      j.vehicle.x = start.x - 80 + 80 * u;
      j.vehicle.y = start.y - 8;
      j.vehicle.angle = 0;
      j.vehicle.visible = true;
      j.vehicle.doorOpen = 0;
      p.x = start.x + curb;
      p.y = start.y + curb;
      p.walking = false;
      j.person.x = p.x;
      j.person.y = p.y;
      if (elapsed >= j.dWait) {
        j.phase = 'door_open';
        j.t0 = now;
        j.dDoor = 450;
        if (!audio.isMuted()) audio.doorOpen();
        setCaption(
          j.ticket === 'metro'
            ? 'أبواب المترو تُفتح…'
            : j.ticket === 'bus'
              ? 'باب الأتوبيس يُفتح…'
              : 'باب التاكسي يُفتح…',
        );
      }
      return;
    }

    if (j.phase === 'door_open') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.vehicle.doorOpen = u;
      p.walking = false;
      if (elapsed >= j.dDoor) {
        j.phase = 'board';
        j.t0 = now;
        setCaption(
          j.ticket === 'metro'
            ? 'يصعد إلى المترو…'
            : j.ticket === 'bus'
              ? 'يصعد إلى الأتوبيس…'
              : 'يمشي نحو التاكسي ويصعد…',
        );
      }
      return;
    }

    if (j.phase === 'board') {
      const u = easeInOut(clamp(elapsed / j.dBoard, 0, 1));
      const start = stationsById.get(j.from);
      const px0 = start.x + curb;
      const py0 = start.y + curb;
      const doorX = j.vehicle.x + 8;
      const doorY = j.vehicle.y;
      p.x = px0 + (doorX - px0) * u;
      p.y = py0 + (doorY - py0) * u;
      j.person.x = p.x;
      j.person.y = p.y;
      p.facing = Math.atan2(doorY - py0, doorX - px0);
      p.walking = u < 0.92;
      p.walkPhase = (p.walkPhase || 0) + 0.35;
      j.vehicle.doorOpen = 1;
      j.boarded = u > 0.9;
      // footsteps
      if (p.walking && now - (j.lastFoot || 0) > 220) {
        if (!audio.isMuted()) audio.footstep();
        j.lastFoot = now;
      }
      if (elapsed >= j.dBoard) {
        j.phase = 'door_close';
        j.t0 = now;
        j.dDoor = 400;
        j.boarded = true;
        p.walking = false;
        if (!audio.isMuted()) audio.doorClose();
        setCaption('الباب يُغلق…');
      }
      return;
    }

    if (j.phase === 'door_close') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.vehicle.doorOpen = 1 - u;
      j.boarded = true;
      if (elapsed >= j.dDoor) {
        j.phase = 'ride';
        j.t0 = now;
        j.vehicle.doorOpen = 0;
        if (!audio.isMuted()) {
          audio.startEngineLoop(j.ticket === 'black' ? 'taxi' : j.ticket);
          if (j.ticket === 'taxi') audio.horn();
        }
        setCaption(
          j.ticket === 'metro'
            ? 'المترو ينطلق في القاهرة…'
            : j.ticket === 'bus'
              ? 'الأتوبيس يتحرك في الشارع…'
              : 'التاكسي ينطلق…',
        );
      }
      return;
    }

    if (j.phase === 'ride') {
      const u = easeInOut(clamp(elapsed / j.dRide, 0, 1));
      const pt = pointOnPath(j.path, u);
      j.vehicle.x = pt.x;
      j.vehicle.y = pt.y;
      j.vehicle.angle = pt.angle;
      j.vehicle.doorOpen = 0;
      p.x = pt.x;
      p.y = pt.y;
      j.person.x = p.x;
      j.person.y = p.y;
      j.boarded = true;
      p.walking = false;
      // no auto zoom / follow — user pans via map or minimap
      if (elapsed >= j.dRide) {
        audio.stopEngineLoop();
        j.phase = 'door_open2';
        j.t0 = now;
        j.dDoor = 450;
        if (!audio.isMuted()) audio.doorOpen();
        setCaption('وصل — الأبواب تُفتح…');
      }
      return;
    }

    if (j.phase === 'door_open2') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.vehicle.doorOpen = u;
      j.boarded = true;
      if (elapsed >= j.dDoor) {
        j.phase = 'alight';
        j.t0 = now;
        setCaption('ينزل من المركبة…');
      }
      return;
    }

    if (j.phase === 'alight') {
      const u = easeInOut(clamp(elapsed / j.dAlight, 0, 1));
      const end = stationsById.get(j.to);
      const doorX = j.vehicle.x + 8;
      const doorY = j.vehicle.y;
      const px1 = end.x + curb;
      const py1 = end.y + curb;
      j.boarded = u < 0.12;
      j.vehicle.doorOpen = 1;
      p.x = doorX + (px1 - doorX) * u;
      p.y = doorY + (py1 - doorY) * u;
      j.person.x = p.x;
      j.person.y = p.y;
      p.facing = Math.atan2(py1 - doorY, px1 - doorX);
      p.walking = u > 0.1 && u < 0.95;
      p.walkPhase = (p.walkPhase || 0) + 0.35;
      if (p.walking && now - (j.lastFoot || 0) > 220) {
        if (!audio.isMuted()) audio.footstep();
        j.lastFoot = now;
      }
      if (elapsed >= j.dAlight) {
        j.phase = 'door_close2';
        j.t0 = now;
        j.dDoor = 400;
        j.boarded = false;
        p.walking = false;
        p.sid = j.to;
        p.x = px1;
        p.y = py1;
        if (!audio.isMuted()) audio.doorClose();
        setCaption('الباب يُغلق…');
      }
      return;
    }

    if (j.phase === 'door_close2') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.vehicle.doorOpen = 1 - u;
      if (elapsed >= j.dDoor) {
        j.phase = 'leave';
        j.t0 = now;
        j.vehicle.doorOpen = 0;
        setCaption('نزل في المحطة');
      }
      return;
    }

    if (j.phase === 'leave') {
      const u = easeOut(clamp(elapsed / j.dLeave, 0, 1));
      const end = stationsById.get(j.to);
      j.vehicle.x = end.x + 10 + 90 * u;
      j.vehicle.y = end.y - 6 + 25 * u;
      j.vehicle.angle = 0.25;
      j.vehicle.visible = u < 0.92;
      if (elapsed >= j.dLeave) {
        p.journey = null;
        p.sid = j.to;
        p.walking = false;
        followTarget = null;
        setCaption(null);
        audio.stopEngineLoop();
      }
    }
  }

  // ——— Drawing helpers ———
  function drawHuman(c, x, y, color, isX, facing = 0, scale = 1, walking = false, walkPhase = 0) {
    c.save();
    c.translate(x, y);
    // Base characters larger so they read on the real map
    const s = scale * 1.85;
    c.scale(s, s);
    // soft shadow
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.beginPath();
    c.ellipse(1, 10, 7, 3, 0, 0, Math.PI * 2);
    c.fill();

    // walking leg cycle
    const swing = walking ? Math.sin(walkPhase) * 5.5 : 0;
    const swing2 = walking ? Math.sin(walkPhase + Math.PI) * 5.5 : 0;
    const bob = walking ? Math.abs(Math.sin(walkPhase * 2)) * 1.2 : 0;
    c.translate(0, -bob);

    // legs
    c.strokeStyle = isX ? '#1a1a22' : shade(color, -40);
    c.lineWidth = 2.6;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-2.5, 3);
    c.lineTo(-3 + swing * 0.15, 11 + swing * 0.08);
    c.moveTo(2.5, 3);
    c.lineTo(3 + swing2 * 0.15, 11 + swing2 * 0.08);
    c.stroke();
    // shoes
    c.fillStyle = isX ? '#111' : shade(color, -55);
    c.beginPath();
    c.ellipse(-3 + swing * 0.15, 12 + swing * 0.08, 2.2, 1.1, 0, 0, Math.PI * 2);
    c.ellipse(3 + swing2 * 0.15, 12 + swing2 * 0.08, 2.2, 1.1, 0, 0, Math.PI * 2);
    c.fill();

    // body / coat
    const bodyGrad = c.createLinearGradient(0, -8, 0, 6);
    if (isX) {
      bodyGrad.addColorStop(0, '#2a2a32');
      bodyGrad.addColorStop(1, '#0c0c10');
    } else {
      bodyGrad.addColorStop(0, shade(color, 20));
      bodyGrad.addColorStop(1, shade(color, -25));
    }
    c.fillStyle = bodyGrad;
    c.beginPath();
    c.moveTo(0, -6);
    c.quadraticCurveTo(8, -2, 7, 5);
    c.lineTo(-7, 5);
    c.quadraticCurveTo(-8, -2, 0, -6);
    c.closePath();
    c.fill();
    c.strokeStyle = isX ? '#d4af37' : shade(color, -45);
    c.lineWidth = 1.1;
    c.stroke();

    // arms (swing opposite to legs when walking)
    const armS = walking ? Math.sin(walkPhase + Math.PI) * 4 : 0;
    const armS2 = walking ? Math.sin(walkPhase) * 4 : 0;
    c.strokeStyle = isX ? '#222' : shade(color, -15);
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(-6, -2);
    c.lineTo(-9 + armS * 0.2, 3 + armS * 0.3);
    c.moveTo(6, -2);
    c.lineTo(9 + armS2 * 0.2, 3 + armS2 * 0.3);
    c.stroke();

    // head
    c.fillStyle = '#e8c4a0';
    c.beginPath();
    c.arc(0, -10, 4.2, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.25)';
    c.lineWidth = 0.8;
    c.stroke();

    if (isX) {
      c.fillStyle = '#1a1a22';
      c.beginPath();
      c.ellipse(0, -13, 6.5, 2.2, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#111';
      c.beginPath();
      c.arc(0, -14.5, 3.2, Math.PI, 0);
      c.fill();
      c.strokeStyle = '#d4af37';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(-3.5, -13);
      c.lineTo(3.5, -13);
      c.stroke();
    } else {
      c.fillStyle = shade(color, -50);
      c.beginPath();
      c.arc(0, -12, 4, Math.PI, 0);
      c.fill();
    }

    c.restore();
  }

  function drawVehicle(c, x, y, angle, kind, color, withPassenger, doorOpen = 0) {
    c.save();
    c.translate(x, y);
    c.rotate(angle + Math.PI / 2);
    c.scale(1.55, 1.55);
    const door = clamp(doorOpen, 0, 1);

    // shadow
    c.fillStyle = 'rgba(0,0,0,0.4)';
    c.beginPath();
    c.ellipse(2, 6, 12, 18, 0, 0, Math.PI * 2);
    c.fill();

    if (kind === 'bus') {
      const g = c.createLinearGradient(-12, -24, 12, 24);
      g.addColorStop(0, shade(color, 25));
      g.addColorStop(1, shade(color, -30));
      c.fillStyle = g;
      roundRect(c, -12, -24, 24, 48, 5);
      c.fill();
      c.strokeStyle = '#0f3d28';
      c.lineWidth = 1.4;
      c.stroke();
      c.fillStyle = '#0f172a';
      for (let i = 0; i < 4; i++) {
        c.fillRect(-9, -18 + i * 10, 18, 6);
      }
      // hinged door (slides open to the right)
      c.save();
      c.translate(7 + door * 8, 4);
      c.fillStyle = door > 0.05 ? 'rgba(200,230,210,0.55)' : 'rgba(255,255,255,0.22)';
      c.fillRect(-2, 0, 5, 14);
      c.strokeStyle = '#14532d';
      c.lineWidth = 1;
      c.strokeRect(-2, 0, 5, 14);
      c.restore();
      c.fillStyle = '#fde68a';
      c.fillRect(-4, -24, 8, 3);
      if (withPassenger) {
        c.fillStyle = '#e8c4a0';
        c.beginPath();
        c.arc(0, -8, 3, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = '#fff';
      c.font = '900 7px Cairo,sans-serif';
      c.textAlign = 'center';
      c.fillText('أتوبيس', 0, 20);
    } else if (kind === 'metro') {
      const g = c.createLinearGradient(-11, -26, 11, 26);
      g.addColorStop(0, '#f87171');
      g.addColorStop(1, '#7f1d1d');
      c.fillStyle = g;
      roundRect(c, -11, -26, 22, 52, 7);
      c.fill();
      c.strokeStyle = '#fecaca';
      c.lineWidth = 1.5;
      c.stroke();
      c.fillStyle = '#0f172a';
      for (let i = 0; i < 3; i++) c.fillRect(-7, -16 + i * 12, 14, 8);
      // metro doors open as gap
      c.fillStyle = `rgba(15,23,42,${0.3 + door * 0.6})`;
      c.fillRect(-3 - door * 4, -8, 6 + door * 8, 16);
      c.strokeStyle = '#fca5a5';
      c.strokeRect(-3 - door * 4, -8, 6 + door * 8, 16);
      c.strokeStyle = '#cbd5e1';
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(0, -26);
      c.lineTo(0, -34);
      c.lineTo(6, -30);
      c.stroke();
      if (withPassenger) {
        c.fillStyle = '#e8c4a0';
        c.beginPath();
        c.arc(0, -4, 3, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = '#fff';
      c.font = '900 7px Cairo,sans-serif';
      c.textAlign = 'center';
      c.fillText('مترو', 0, 22);
    } else if (kind === 'black') {
      c.fillStyle = '#0a0a0f';
      roundRect(c, -10, -18, 20, 36, 6);
      c.fill();
      c.strokeStyle = '#d4af37';
      c.lineWidth = 1.8;
      c.stroke();
      c.fillStyle = '#1e293b';
      roundRect(c, -7, -6, 14, 12, 2);
      c.fill();
      // door
      c.save();
      c.translate(8 + door * 6, 0);
      c.rotate(door * 0.9);
      c.fillStyle = '#151515';
      c.fillRect(-2, -5, 4, 12);
      c.strokeStyle = '#d4af37';
      c.strokeRect(-2, -5, 4, 12);
      c.restore();
      if (withPassenger) {
        c.fillStyle = '#e8c4a0';
        c.beginPath();
        c.arc(0, -2, 2.5, 0, Math.PI * 2);
        c.fill();
      }
    } else {
      // taxi / car
      const body = color || VEHICLE_COLORS.taxi;
      const g = c.createLinearGradient(-10, -16, 10, 16);
      g.addColorStop(0, shade(body, 35));
      g.addColorStop(0.5, body);
      g.addColorStop(1, shade(body, -30));
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, -17);
      c.bezierCurveTo(11, -12, 10, 0, 10, 6);
      c.bezierCurveTo(10, 14, 4, 17, 0, 17);
      c.bezierCurveTo(-4, 17, -10, 14, -10, 6);
      c.bezierCurveTo(-10, 0, -11, -12, 0, -17);
      c.closePath();
      c.fill();
      c.strokeStyle = shade(body, -50);
      c.lineWidth = 1.2;
      c.stroke();
      c.fillStyle = '#1e293b';
      roundRect(c, -6, -4, 12, 10, 2);
      c.fill();
      // door swings open
      c.save();
      c.translate(8, 1);
      c.rotate(door * 1.15);
      c.fillStyle = shade(body, -10);
      c.fillRect(-1, -6, 5, 13);
      c.strokeStyle = shade(body, -40);
      c.lineWidth = 1;
      c.strokeRect(-1, -6, 5, 13);
      c.fillStyle = 'rgba(30,41,59,0.7)';
      c.fillRect(0, -4, 3, 5);
      c.restore();
      c.fillStyle = '#fbbf24';
      c.fillRect(-3.5, -12, 7, 3.5);
      c.fillStyle = '#111';
      c.font = '900 5px sans-serif';
      c.textAlign = 'center';
      c.fillText('TAXI', 0, -9.5);
      c.fillStyle = '#111';
      c.fillRect(-12, -7, 3, 8);
      c.fillRect(9, -7, 3, 8);
      c.fillRect(-12, 5, 3, 8);
      c.fillRect(9, 5, 3, 8);
      if (withPassenger) {
        c.fillStyle = '#e8c4a0';
        c.beginPath();
        c.arc(0, 0, 2.8, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.restore();
  }

  function drawStationMarker(s, hl, sel) {
    const r = hl ? 14 : 10;
    // platform disc with shadow
    ctx.beginPath();
    ctx.arc(s.x + 1, s.y + 2, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = hl ? 'rgba(250,220,80,0.55)' : 'rgba(15,22,38,0.78)';
    ctx.fill();
    ctx.lineWidth = hl || sel ? 3 : 2;
    ctx.strokeStyle = hl || sel ? '#ffe566' : 'rgba(230,200,100,0.9)';
    ctx.stroke();
    if (hl) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 8 + Math.sin(performance.now() / 180) * 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,220,80,0.55)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.fillStyle = '#fffdf5';
    ctx.font = `800 ${hl ? 11 : 10}px Cairo,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(s.id), s.x, s.y);
    // name label with pill
    if (zoom > 0.9) {
      const label = s.nameAr || '';
      ctx.font = '700 10px Cairo,sans-serif';
      const tw = ctx.measureText(label).width;
      const ly = s.y + r + 12;
      ctx.fillStyle = 'rgba(8,12,22,0.72)';
      roundRect(ctx, s.x - tw / 2 - 5, ly - 7, tw + 10, 14, 6);
      ctx.fill();
      ctx.fillStyle = '#f5e6b0';
      ctx.fillText(label, s.x, ly);
    }
  }

  function drawPathways() {
    // Subtle route hints on top of real streets (not thick neon lines)
    for (const e of edges) {
      ctx.save();
      ctx.lineCap = 'round';
      if (e.mode === 'taxi') {
        ctx.strokeStyle = 'rgba(245,197,24,0.14)';
        ctx.lineWidth = 4;
      } else if (e.mode === 'bus') {
        ctx.strokeStyle = 'rgba(31,157,102,0.22)';
        ctx.lineWidth = 3.5;
      } else if (e.mode === 'metro') {
        ctx.strokeStyle = 'rgba(220,61,61,0.28)';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 5]);
      } else if (e.mode === 'river') {
        ctx.strokeStyle = 'rgba(56,160,220,0.25)';
        ctx.lineWidth = 3.5;
        ctx.setLineDash([6, 4]);
      }
      ctx.beginPath();
      ctx.moveTo(e.ax, e.ay);
      ctx.lineTo(e.bx, e.by);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawParks() {
    for (const p of parks) {
      ctx.save();
      const g = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.r);
      g.addColorStop(0, 'rgba(34,120,70,0.28)');
      g.addColorStop(0.7, 'rgba(22,90,50,0.16)');
      g.addColorStop(1, 'rgba(22,90,50,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      if (zoom > 0.7) {
        ctx.fillStyle = 'rgba(180,230,190,0.75)';
        ctx.font = '700 9px Cairo,sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.nameAr, p.x, p.y);
      }
      ctx.restore();
    }
  }

  function minimapRect() {
    const w = Math.min(150, cssW * 0.3);
    const h = w * (worldH / worldW);
    return { x: 10, y: cssH - h - 12, w, h };
  }

  function drawMinimap() {
    const mm = minimapRect();
    ctx.save();
    ctx.fillStyle = 'rgba(8,12,22,0.9)';
    ctx.strokeStyle = 'rgba(212,175,55,0.45)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, mm.x - 2, mm.y - 2, mm.w + 4, mm.h + 4, 8);
    ctx.fill();
    ctx.stroke();

    // basemap thumbnail
    if (basemapReady) {
      ctx.globalAlpha = 0.85;
      ctx.drawImage(basemap, mm.x, mm.y, mm.w, mm.h);
      ctx.globalAlpha = 1;
    }

    const sx = mm.w / BW;
    const sy = mm.h / BH;
    ctx.save();
    ctx.translate(mm.x, mm.y);
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const p = pieces[c];
      if (p.sid == null && !p.journey) continue;
      ctx.fillStyle = DET_COLORS[c];
      ctx.beginPath();
      ctx.arc(p.x * sx, p.y * sy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (pieces.x.sid != null || pieces.x.journey) {
      ctx.fillStyle = '#d4af37';
      ctx.beginPath();
      ctx.arc(pieces.x.x * sx, pieces.x.y * sy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (lastView?.mrX?.lastKnownPos != null) {
      const s = stationsById.get(lastView.mrX.lastKnownPos);
      if (s) {
        ctx.strokeStyle = '#d4af37';
        ctx.beginPath();
        ctx.arc(s.x * sx, s.y * sy, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgba(240,213,106,0.9)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(camX * sx, camY * sy, (cssW / zoom) * sx, (cssH / zoom) * sy);
    ctx.restore();
    ctx.fillStyle = 'rgba(232,212,139,0.85)';
    ctx.font = '700 10px Cairo,sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('القاهرة', mm.x + 4, mm.y - 5);
    ctx.restore();
  }

  function syncIdlePieces(view) {
    if (!view) return;
    const dets = view.detectives || {};
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const d = dets[c];
      const p = pieces[c];
      if (!d || d.pos == null) continue;
      if (p.journey) continue;
      if (p.sid !== d.pos) {
        // snap if no anim scheduled (e.g. game start)
        const s = stationsById.get(d.pos);
        if (s) {
          p.sid = d.pos;
          p.x = s.x + 12;
          p.y = s.y + 12;
        }
      }
    }
    const live = view.mrX?.pos;
    const p = pieces.x;
    if (!p.journey && live != null) {
      if (p.sid !== live) {
        const s = stationsById.get(live);
        if (s) {
          p.sid = live;
          p.x = s.x + 12;
          p.y = s.y + 12;
        }
      }
    }
  }

  function draw() {
    if (!running) return;
    const now = performance.now();

    for (const k of Object.keys(pieces)) {
      if (pieces[k].journey) updateJourney(pieces[k], now);
    }

    // No auto camera follow / zoom — user controls view via pan, wheel, minimap

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#0a1020';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    // Real Cairo basemap
    if (basemapReady) {
      ctx.drawImage(basemap, 0, 0, BW, BH);
      // light vignette only — keep streets readable
      const vg = ctx.createRadialGradient(BW / 2, BH / 2, BW * 0.35, BW / 2, BH / 2, BW * 0.85);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(5,10,20,0.18)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, BW, BH);
    } else {
      ctx.fillStyle = '#1a2740';
      ctx.fillRect(0, 0, BW, BH);
      ctx.fillStyle = 'rgba(232,212,139,0.7)';
      ctx.font = '700 18px Cairo,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('جارٍ تحميل خريطة القاهرة…', BW / 2, BH / 2);
    }

    drawParks();
    drawPathways();

    // Stations
    for (const s of map.stations) {
      drawStationMarker(s, highlights.has(s.id), selectedStation === s.id);
    }

    // Draw vehicles & people
    // Order: vehicles first, then unboarded people, then boarded (passenger drawn in vehicle)
    for (const k of ['blue', 'red', 'green', 'purple', 'x']) {
      const p = pieces[k];
      const j = p.journey;
      const isX = k === 'x';
      // fog: hide live X without journey if not revealed
      if (isX && !j && lastView?.mrX?.pos == null) {
        // ghost at last known
        const lk = lastView?.mrX?.lastKnownPos;
        if (lk != null) {
          const s = stationsById.get(lk);
          if (s) {
            ctx.save();
            ctx.globalAlpha = 0.5;
            drawHuman(ctx, s.x + 12, s.y + 12, '#d4af37', true, 0, 1, false, 0);
            ctx.restore();
          }
        }
        continue;
      }

      if (j) {
        const kind = j.ticket === 'black' ? 'black' : j.ticket;
        const vcol =
          kind === 'taxi'
            ? VEHICLE_COLORS.taxi
            : kind === 'bus'
              ? VEHICLE_COLORS.bus
              : kind === 'metro'
                ? VEHICLE_COLORS.metro
                : VEHICLE_COLORS.black;
        if (j.vehicle.visible) {
          drawVehicle(
            ctx,
            j.vehicle.x,
            j.vehicle.y,
            j.vehicle.angle,
            kind,
            isX && kind === 'taxi' ? '#d4af37' : k !== 'x' && kind === 'taxi' ? p.color : vcol,
            j.boarded,
            j.vehicle.doorOpen || 0,
          );
        }
        if (!j.boarded) {
          drawHuman(
            ctx,
            p.x,
            p.y,
            p.color,
            isX,
            p.facing,
            1.1,
            !!p.walking,
            p.walkPhase || 0,
          );
        }
      } else if (p.sid != null) {
        drawHuman(ctx, p.x, p.y, p.color, isX, p.facing, 1, false, 0);
      }
    }

    ctx.restore();
    drawMinimap();

    raf = requestAnimationFrame(draw);
  }

  let minimapDrag = false;

  function panToMinimapClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const mm = minimapRect();
    // Allow slight outside drag while still controlling minimap
    const u = clamp((sx - mm.x) / mm.w, 0, 1);
    const v = clamp((sy - mm.y) / mm.h, 0, 1);
    // Center main camera on that world point
    const wx = minX + u * worldW;
    const wy = minY + v * worldH;
    camX = wx - cssW / (2 * zoom);
    camY = wy - cssH / (2 * zoom);
    clampCam();
    followTarget = null;
  }

  function hitMinimap(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const mm = minimapRect();
    return sx >= mm.x && sx <= mm.x + mm.w && sy >= mm.y && sy <= mm.y + mm.h;
  }

  // Pointer handlers
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = false;
    dragStart = { x: e.clientX, y: e.clientY };
    minimapDrag = hitMinimap(e.clientX, e.clientY);
    if (minimapDrag) {
      panToMinimapClient(e.clientX, e.clientY);
      canvas.style.cursor = 'crosshair';
      return;
    }
    if (pointers.size === 1) {
      panLast = { x: e.clientX, y: e.clientY };
      canvas.style.cursor = 'grabbing';
      followTarget = null;
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinchDist0 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchZoom0 = zoom;
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) && !minimapDrag) return;
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (minimapDrag) {
      dragMoved = true;
      panToMinimapClient(e.clientX, e.clientY);
      return;
    }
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
        zoom = clamp(pinchZoom0 * (d / pinchDist0), 0.35, 3.2);
        camX = before.x - (mid.x - rect.left) / zoom;
        camY = before.y - (mid.y - rect.top) / zoom;
        clampCam();
      }
    }
  });

  function endPtr(e) {
    if (minimapDrag) {
      panToMinimapClient(e.clientX, e.clientY);
      minimapDrag = false;
      pointers.delete(e.pointerId);
      panLast = null;
      dragStart = null;
      canvas.style.cursor = 'grab';
      return;
    }
    if (pointers.size === 1 && !dragMoved && dragStart) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const id = stationAt(sx, sy);
      if (id != null && typeof onStationClick === 'function') onStationClick(id);
    }
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      panLast = null;
      canvas.style.cursor = 'grab';
      dragStart = null;
      minimapDrag = false;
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
      zoom = clamp(zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.35, 3.2);
      camX = before.x - sx / zoom;
      camY = before.y - sy / zoom;
      clampCam();
      followTarget = null;
    },
    { passive: false },
  );

  function render(opts = {}) {
    lastView = opts.view || lastView;
    highlights = new Set(opts.highlights || []);
    selectedStation = opts.selectedStation ?? null;
    syncIdlePieces(lastView);
  }

  function focusStation(id, animate = true) {
    // Pan only — never change zoom (user request: no auto zoom-in)
    const s = stationsById.get(id);
    if (!s) return;
    const toX = s.x - cssW / (2 * zoom);
    const toY = s.y - cssH / (2 * zoom);
    if (!animate) {
      camX = toX;
      camY = toY;
      clampCam();
      return;
    }
    const from = { camX, camY };
    const t0 = performance.now();
    function step(now) {
      const u = clamp((now - t0) / 280, 0, 1);
      const e = easeOut(u);
      camX = from.camX + (toX - from.camX) * e;
      camY = from.camY + (toY - from.camY) * e;
      clampCam();
      if (u < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function destroy() {
    running = false;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    setCaption(null);
    audio.stopAmbient();
    audio.stopEngineLoop();
    while (host.firstChild) host.removeChild(host.firstChild);
  }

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
    /** true while any piece is mid journey */
    isAnimating() {
      return Object.values(pieces).some((p) => p.journey);
    },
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
