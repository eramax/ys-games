/**
 * Scotland Yard · Cairo — real basemap + human boarding vehicles.
 *
 * Players are drawn as people. On a move:
 *  1) vehicle arrives at station
 *  2) person walks to door and boards
 *  3) vehicle drives along the pathway (camera follows)
 *  4) person gets off at destination, vehicle leaves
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
  tip.textContent = 'خريطة حقيقية لوسط القاهرة · اسحب · كبّر · الخريطة المصغّرة ↙';
  tip.style.cssText =
    'position:absolute;top:8px;right:8px;z-index:3;font:700 11px Cairo,sans-serif;color:rgba(232,212,139,.9);background:rgba(8,12,22,.78);border:1px solid rgba(212,175,55,.3);padding:6px 12px;border-radius:999px;pointer-events:none;max-width:70vw;';
  host.appendChild(tip);

  const caption = document.createElement('div');
  caption.id = 'sy-move-caption';
  caption.style.cssText =
    'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:4;font:800 13px Cairo,sans-serif;color:#1a1408;background:linear-gradient(135deg,#e8d48b,#d4af37);padding:8px 16px;border-radius:12px;pointer-events:none;display:none;box-shadow:0 6px 24px rgba(0,0,0,.4);white-space:nowrap;';
  host.appendChild(caption);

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
    const zx = cssW / worldW;
    const zy = cssH / worldH;
    zoom = Math.min(zx, zy) * 0.98;
    camX = minX + worldW / 2 - cssW / (2 * zoom);
    camY = minY + worldH / 2 - cssH / (2 * zoom);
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
    p.x = start.x;
    p.y = start.y;
    p.journey = {
      ticket,
      path,
      from: m.from,
      to: m.to,
      phase: 'wait_vehicle',
      t0: performance.now(),
      // durations ms
      dWait: 450,
      dBoard: 700,
      dRide: ticket === 'metro' ? 1600 : ticket === 'bus' ? 2000 : 2200,
      dAlight: 750,
      dLeave: 500,
      person: { x: start.x + curb, y: start.y + curb },
      vehicle: { x: start.x - 40, y: start.y - 10, angle: 0, visible: true },
      boarded: false,
      caption: captionFor(ticket, key),
    };
    setCaption(p.journey.caption);
    // zoom in on departure
    focusOn(start.x, start.y, Math.max(zoom, 1.35));
    followTarget = { x: start.x, y: start.y };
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

    if (j.phase === 'wait_vehicle') {
      // vehicle approaches from off-road
      const u = easeOut(clamp(elapsed / j.dWait, 0, 1));
      const start = stationsById.get(j.from);
      const curb = 14;
      j.vehicle.x = start.x - 55 + 55 * u;
      j.vehicle.y = start.y - 8;
      j.vehicle.angle = 0;
      j.vehicle.visible = true;
      p.x = start.x + curb;
      p.y = start.y + curb;
      j.person.x = p.x;
      j.person.y = p.y;
      followTarget = { x: start.x, y: start.y };
      if (elapsed >= j.dWait) {
        j.phase = 'board';
        j.t0 = now;
        setCaption(
          j.ticket === 'metro'
            ? 'يصعد إلى المترو…'
            : j.ticket === 'bus'
              ? 'يصعد إلى الأتوبيس…'
              : 'يفتح باب التاكسي ويصعد…',
        );
      }
      return;
    }

    if (j.phase === 'board') {
      const u = easeInOut(clamp(elapsed / j.dBoard, 0, 1));
      const start = stationsById.get(j.from);
      const curb = 14;
      // walk from curb to vehicle door
      const px0 = start.x + curb;
      const py0 = start.y + curb;
      const doorX = j.vehicle.x + 6;
      const doorY = j.vehicle.y;
      p.x = px0 + (doorX - px0) * u;
      p.y = py0 + (doorY - py0) * u;
      j.person.x = p.x;
      j.person.y = p.y;
      p.facing = Math.atan2(doorY - py0, doorX - px0);
      j.boarded = u > 0.85;
      followTarget = { x: (p.x + j.vehicle.x) / 2, y: (p.y + j.vehicle.y) / 2 };
      if (elapsed >= j.dBoard) {
        j.phase = 'ride';
        j.t0 = now;
        j.boarded = true;
        setCaption(
          j.ticket === 'metro'
            ? 'المترو ينطلق…'
            : j.ticket === 'bus'
              ? 'الأتوبيس يتحرك في الشارع…'
              : 'التاكسي ينطلق في القاهرة…',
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
      // person inside vehicle (slight offset)
      p.x = pt.x;
      p.y = pt.y;
      j.person.x = p.x;
      j.person.y = p.y;
      j.boarded = true;
      followTarget = { x: pt.x, y: pt.y };
      // keep camera tighter during ride
      if (zoom < 1.2) zoom = 1.2 + (1.45 - 1.2) * u;
      focusOn(pt.x, pt.y);
      if (elapsed >= j.dRide) {
        j.phase = 'alight';
        j.t0 = now;
        setCaption('وصل — ينزل من المركبة…');
      }
      return;
    }

    if (j.phase === 'alight') {
      const u = easeInOut(clamp(elapsed / j.dAlight, 0, 1));
      const end = stationsById.get(j.to);
      const curb = 14;
      const doorX = j.vehicle.x + 6;
      const doorY = j.vehicle.y;
      const px1 = end.x + curb;
      const py1 = end.y + curb;
      j.boarded = u < 0.2;
      p.x = doorX + (px1 - doorX) * u;
      p.y = doorY + (py1 - doorY) * u;
      j.person.x = p.x;
      j.person.y = p.y;
      p.facing = Math.atan2(py1 - doorY, px1 - doorX);
      followTarget = { x: p.x, y: p.y };
      focusOn(end.x, end.y, Math.max(zoom, 1.3));
      if (elapsed >= j.dAlight) {
        j.phase = 'leave';
        j.t0 = now;
        j.boarded = false;
        p.sid = j.to;
        p.x = px1;
        p.y = py1;
        setCaption('نزل في المحطة');
      }
      return;
    }

    if (j.phase === 'leave') {
      const u = easeOut(clamp(elapsed / j.dLeave, 0, 1));
      const end = stationsById.get(j.to);
      j.vehicle.x = end.x + 10 + 70 * u;
      j.vehicle.y = end.y - 6 + 20 * u;
      j.vehicle.angle = 0.3;
      j.vehicle.visible = u < 0.95;
      followTarget = { x: end.x, y: end.y };
      if (elapsed >= j.dLeave) {
        p.journey = null;
        p.sid = j.to;
        followTarget = null;
        setCaption(null);
      }
    }
  }

  // ——— Drawing helpers ———
  function drawHuman(c, x, y, color, isX, facing = 0, scale = 1) {
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    // soft shadow
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.beginPath();
    c.ellipse(1, 10, 7, 3, 0, 0, Math.PI * 2);
    c.fill();

    // legs
    c.strokeStyle = isX ? '#1a1a22' : shade(color, -40);
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-3, 4);
    c.lineTo(-4, 11);
    c.moveTo(3, 4);
    c.lineTo(5, 11);
    c.stroke();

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

    // arms
    c.strokeStyle = isX ? '#222' : shade(color, -15);
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(-6, -2);
    c.lineTo(-9, 3);
    c.moveTo(6, -2);
    c.lineTo(9, 3);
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
      // fedora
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
      // hair
      c.fillStyle = shade(color, -50);
      c.beginPath();
      c.arc(0, -12, 4, Math.PI, 0);
      c.fill();
    }

    c.restore();
  }

  function drawVehicle(c, x, y, angle, kind, color, withPassenger) {
    c.save();
    c.translate(x, y);
    c.rotate(angle + Math.PI / 2);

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
      // windows row
      c.fillStyle = '#0f172a';
      for (let i = 0; i < 4; i++) {
        c.fillRect(-9, -18 + i * 10, 18, 6);
      }
      // door
      c.fillStyle = 'rgba(255,255,255,0.2)';
      c.fillRect(5, 2, 5, 14);
      // headlight
      c.fillStyle = '#fde68a';
      c.fillRect(-4, -24, 8, 3);
      if (withPassenger) {
        c.fillStyle = '#e8c4a0';
        c.beginPath();
        c.arc(0, -8, 3, 0, Math.PI * 2);
        c.fill();
      }
      // bus sign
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
      // pantograph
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
      // cabin glass
      c.fillStyle = '#1e293b';
      roundRect(c, -6, -4, 12, 10, 2);
      c.fill();
      // taxi lamp
      c.fillStyle = '#fbbf24';
      c.fillRect(-3.5, -12, 7, 3.5);
      c.fillStyle = '#111';
      c.font = '900 5px sans-serif';
      c.textAlign = 'center';
      c.fillText('TAXI', 0, -9.5);
      // wheels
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
    const r = hl ? 11 : 8;
    // platform disc
    ctx.beginPath();
    ctx.arc(s.x, s.y, r + 3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8,12,22,0.55)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = hl ? 'rgba(240,213,106,0.35)' : 'rgba(255,255,255,0.12)';
    ctx.fill();
    ctx.lineWidth = hl || sel ? 2.6 : 1.6;
    ctx.strokeStyle = hl || sel ? '#f0d56a' : 'rgba(212,175,55,0.75)';
    ctx.stroke();
    if (hl) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 6 + Math.sin(performance.now() / 180) * 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(240,213,106,0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = '#fff8e7';
    ctx.font = `800 ${hl ? 9 : 8}px Cairo,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(s.id), s.x, s.y);
    if (zoom > 0.85) {
      ctx.fillStyle = 'rgba(255,245,220,0.92)';
      ctx.font = '700 8px Cairo,sans-serif';
      ctx.fillText(s.nameAr || '', s.x, s.y + r + 9);
    }
  }

  function drawPathways() {
    // soft walkable glow under taxi roads
    for (const e of edges) {
      ctx.save();
      ctx.lineCap = 'round';
      if (e.mode === 'taxi') {
        ctx.strokeStyle = 'rgba(245,197,24,0.22)';
        ctx.lineWidth = 7;
      } else if (e.mode === 'bus') {
        ctx.strokeStyle = 'rgba(31,157,102,0.35)';
        ctx.lineWidth = 5;
      } else if (e.mode === 'metro') {
        ctx.strokeStyle = 'rgba(220,61,61,0.4)';
        ctx.lineWidth = 4;
        ctx.setLineDash([10, 6]);
      } else if (e.mode === 'river') {
        ctx.strokeStyle = 'rgba(56,160,220,0.4)';
        ctx.lineWidth = 5;
        ctx.setLineDash([8, 5]);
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

    // smooth camera follow
    if (followTarget) {
      const tx = followTarget.x - cssW / (2 * zoom);
      const ty = followTarget.y - cssH / (2 * zoom);
      camX += (tx - camX) * 0.12;
      camY += (ty - camY) * 0.12;
      clampCam();
    }

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#0a1020';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    // Real Cairo basemap
    if (basemapReady) {
      ctx.drawImage(basemap, 0, 0, BW, BH);
      // slight night vignette
      const vg = ctx.createRadialGradient(BW / 2, BH / 2, BW * 0.2, BW / 2, BH / 2, BW * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(5,10,20,0.35)');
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
            drawHuman(ctx, s.x + 12, s.y + 12, '#d4af37', true, 0, 1);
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
          );
        }
        if (!j.boarded) {
          drawHuman(ctx, p.x, p.y, p.color, isX, p.facing, 1.05);
        }
      } else if (p.sid != null) {
        drawHuman(ctx, p.x, p.y, p.color, isX, p.facing, 1);
      }
    }

    ctx.restore();
    drawMinimap();

    raf = requestAnimationFrame(draw);
  }

  // Pointer handlers
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = false;
    dragStart = { x: e.clientX, y: e.clientY };
    if (pointers.size === 1) {
      panLast = { x: e.clientX, y: e.clientY };
      canvas.style.cursor = 'grabbing';
      followTarget = null; // user takes camera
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
        zoom = clamp(pinchZoom0 * (d / pinchDist0), 0.35, 3.2);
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
      const mm = minimapRect();
      if (sx >= mm.x && sx <= mm.x + mm.w && sy >= mm.y && sy <= mm.y + mm.h) {
        const u = (sx - mm.x) / mm.w;
        const v = (sy - mm.y) / mm.h;
        camX = minX + u * worldW - cssW / (2 * zoom);
        camY = minY + v * worldH - cssH / (2 * zoom);
        clampCam();
        followTarget = null;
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
    const s = stationsById.get(id);
    if (!s) return;
    const z = clamp(Math.max(zoom, 1.25), 1.25, 2.4);
    if (!animate) {
      focusOn(s.x, s.y, z, true);
      return;
    }
    const from = { zoom, camX, camY };
    const toZ = z;
    const toX = s.x - cssW / (2 * toZ);
    const toY = s.y - cssH / (2 * toZ);
    const t0 = performance.now();
    function step(now) {
      const u = clamp((now - t0) / 320, 0, 1);
      const e = easeOut(u);
      zoom = from.zoom + (toZ - from.zoom) * e;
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
