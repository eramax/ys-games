/**
 * Scotland Yard · Cairo — 3D city view (Three.js).
 * Extruded buildings, roads, Nile, human figures boarding vehicles.
 * Same public API as previous map view.
 */

const DET_COLORS = Object.freeze({
  blue: 0x3b82f6,
  red: 0xef4444,
  green: 0x22c55e,
  purple: 0xa855f7,
});
const DET_HEX = Object.freeze({
  blue: '#3b82f6',
  red: '#ef4444',
  green: '#22c55e',
  purple: '#a855f7',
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

function loadThree() {
  if (window.THREE) return Promise.resolve(window.THREE);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = './vendor/three.min.js';
    s.onload = () => (window.THREE ? resolve(window.THREE) : reject(new Error('THREE missing')));
    s.onerror = () => reject(new Error('Failed to load three.min.js'));
    document.head.appendChild(s);
  });
}

/** WebAudio SFX — muted by default */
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
  function noiseBurst(dur, vol = 0.04, filterFreq = 800) {
    const c = ac();
    if (!c || muted) return;
    const n = Math.floor(c.sampleRate * dur);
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
      } else if (kind === 'bus') tone(70, 0.35, 'sawtooth', 0.05);
      else tone(95, 0.25, 'sawtooth', 0.045);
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
        o2.frequency.value = 144;
        f.frequency.value = 400;
        g.gain.value = 0.028;
      } else if (kind === 'bus') {
        o.type = 'sawtooth';
        o.frequency.value = 58;
        o2.frequency.value = 29;
        f.frequency.value = 280;
        g.gain.value = 0.032;
      } else {
        o.type = 'sawtooth';
        o.frequency.value = 88;
        o2.frequency.value = 176;
        f.frequency.value = 500;
        g.gain.value = 0.026;
      }
      o2.type = 'sine';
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
      tone(420, 0.15, 'square', 0.05);
      tone(520, 0.12, 'square', 0.04, 0.08);
    },
    startAmbient() {
      if (ambientNodes || muted) return;
      const c = ac();
      if (!c) return;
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

/**
 * @param {HTMLElement} host
 * @param {object} map
 */
export function createMapView(host, map) {
  if (!host) throw new Error('createMapView: host required');
  if (!map?.stations?.length) throw new Error('createMapView: map.stations required');

  while (host.firstChild) host.removeChild(host.firstChild);
  host.classList.add('sy-map-host');
  host.style.cssText =
    'position:relative;overflow:hidden;touch-action:none;width:100%;height:100%;background:#0a1424;';

  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:absolute;inset:0;';
  host.appendChild(wrap);

  // Minimap 2D
  const mini = document.createElement('canvas');
  mini.width = 160;
  mini.height = 160;
  mini.style.cssText =
    'position:absolute;left:10px;bottom:12px;z-index:6;width:140px;height:140px;border-radius:10px;border:1.5px solid rgba(212,175,55,.45);background:rgba(8,12,22,.9);cursor:crosshair;touch-action:none;';
  host.appendChild(mini);
  const mctx = mini.getContext('2d');

  const caption = document.createElement('div');
  caption.style.cssText =
    'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:7;font:800 13px Cairo,sans-serif;color:#1a1408;background:linear-gradient(135deg,#e8d48b,#d4af37);padding:8px 16px;border-radius:12px;pointer-events:none;display:none;box-shadow:0 6px 24px rgba(0,0,0,.4);white-space:nowrap;max-width:90vw;';
  host.appendChild(caption);

  const tip = document.createElement('div');
  tip.textContent = 'مدينة ثلاثية الأبعاد · اسحب · عجلة للتقريب · اسحب المصغّرة';
  tip.style.cssText =
    'position:absolute;top:8px;right:8px;z-index:6;font:700 11px Cairo,sans-serif;color:rgba(232,212,139,.9);background:rgba(8,12,22,.78);border:1px solid rgba(212,175,55,.3);padding:6px 12px;border-radius:999px;pointer-events:none;max-width:70vw;';
  host.appendChild(tip);

  const audio = createSyAudio();
  const unlockAudio = () => {
    audio.unlock();
    host.removeEventListener('pointerdown', unlockAudio);
  };
  host.addEventListener('pointerdown', unlockAudio);

  const muteBtn = document.createElement('button');
  muteBtn.type = 'button';
  muteBtn.textContent = '🔇 مكتوم';
  muteBtn.style.cssText =
    'position:absolute;top:8px;left:8px;z-index:8;font:800 12px Cairo,sans-serif;color:#e8d48b;background:rgba(8,12,22,.82);border:1px solid rgba(212,175,55,.35);padding:6px 12px;border-radius:999px;cursor:pointer;';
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
  const BW = map.basemapWidth || 2048;
  const BH = map.basemapHeight || 2048;
  // Map pixel → 3D world (X right, Z down on map)
  const S = 0.045; // ~92 world units across
  const to3 = (x, y) => ({ x: (x - BW / 2) * S, z: (y - BH / 2) * S });

  let onStationClick = null;
  let lastView = null;
  let highlights = new Set();
  let running = true;
  let raf = 0;
  let THREE = null;
  let scene, camera, renderer, root;
  let raycaster, pointerNdc;
  let groundPlane;

  // Camera control (no auto zoom during moves)
  let camTarget = { x: 0, y: 0, z: 0 };
  let camDist = 48;
  let camPitch = 0.72; // radians from horizontal-ish top-down
  let camYaw = -0.4;
  let dragging = false;
  let dragMode = null; // 'pan' | 'orbit'
  let lastPtr = null;
  let minimapDrag = false;

  const pieces = {};
  for (const k of ['x', 'blue', 'red', 'green', 'purple']) {
    pieces[k] = {
      sid: null,
      x: 0,
      z: 0,
      angle: 0,
      walking: false,
      walkPhase: 0,
      journey: null,
      group: null,
      vehicle: null,
      color: k === 'x' ? 0xd4af37 : DET_COLORS[k],
    };
  }

  const stationMeshes = new Map(); // id -> mesh
  const edges3 = [];

  function setCaption(text) {
    if (!text) {
      caption.style.display = 'none';
      return;
    }
    caption.textContent = text;
    caption.style.display = 'block';
  }

  function pathForMove(fromSid, toSid, ticket) {
    const a = stationsById.get(fromSid);
    const b = stationsById.get(toSid);
    if (!a || !b) return null;
    const A = to3(a.x, a.y);
    const B = to3(b.x, b.y);
    const edge = (map.edges || []).find(
      (e) =>
        ((e.a === fromSid && e.b === toSid) || (e.a === toSid && e.b === fromSid)) &&
        (ticket === 'black' || e.mode === ticket || e.mode === 'river'),
    ) || (map.edges || []).find(
      (e) => (e.a === fromSid && e.b === toSid) || (e.a === toSid && e.b === fromSid),
    );
    const pts = [];
    const mx = (A.x + B.x) / 2;
    const mz = (A.z + B.z) / 2;
    const dx = B.x - A.x;
    const dz = B.z - A.z;
    const len = Math.hypot(dx, dz) || 1;
    const ox = (-dz / len) * (edge ? 0.8 : 0.3);
    const oz = (dx / len) * (edge ? 0.8 : 0.3);
    for (let i = 0; i <= 32; i++) {
      const t = i / 32;
      const u = 1 - t;
      pts.push({
        x: u * u * A.x + 2 * u * t * (mx + ox) + t * t * B.x,
        z: u * u * A.z + 2 * u * t * (mz + oz) + t * t * B.z,
      });
    }
    return pts;
  }

  function pointOnPath(points, t) {
    if (!points?.length) return { x: 0, z: 0, angle: 0 };
    const u = clamp(t, 0, 1) * (points.length - 1);
    const i = Math.floor(u);
    const f = u - i;
    const p0 = points[i];
    const p1 = points[Math.min(i + 1, points.length - 1)];
    const x = p0.x + (p1.x - p0.x) * f;
    const z = p0.z + (p1.z - p0.z) * f;
    const angle = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    return { x, z, angle };
  }

  function makeHuman(THREE, color, isX) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: isX ? 0x1a1a22 : color,
      roughness: 0.65,
      metalness: 0.1,
    });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe8c4a0, roughness: 0.8 });
    // legs (cylinder — CapsuleGeometry not in vendored three)
    const legGeo = new THREE.CylinderGeometry(0.08, 0.09, 0.4, 8);
    const legL = new THREE.Mesh(legGeo, bodyMat);
    const legR = new THREE.Mesh(legGeo, bodyMat);
    legL.position.set(-0.1, 0.22, 0);
    legR.position.set(0.1, 0.22, 0);
    legL.name = 'legL';
    legR.name = 'legR';
    g.add(legL, legR);
    // torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.45, 10), bodyMat);
    torso.position.y = 0.62;
    g.add(torso);
    // arms
    const armGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.36, 8);
    const armL = new THREE.Mesh(armGeo, bodyMat);
    const armR = new THREE.Mesh(armGeo, bodyMat);
    armL.position.set(-0.26, 0.7, 0);
    armR.position.set(0.26, 0.7, 0);
    armL.name = 'armL';
    armR.name = 'armR';
    g.add(armL, armR);
    // head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), skin);
    head.position.y = 1.02;
    g.add(head);
    if (isX) {
      const hat = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.18, 0.1, 12),
        new THREE.MeshStandardMaterial({ color: 0x111111 }),
      );
      hat.position.y = 1.14;
      g.add(hat);
      const brim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 0.03, 16),
        new THREE.MeshStandardMaterial({ color: 0x1a1a1a }),
      );
      brim.position.y = 1.1;
      g.add(brim);
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.15, 0.015, 6, 16),
        new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.6 }),
      );
      band.rotation.x = Math.PI / 2;
      band.position.y = 1.1;
      g.add(band);
    }
    g.scale.setScalar(1.65);
    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return g;
  }

  function makeVehicle(THREE, kind, color) {
    const g = new THREE.Group();
    let body;
    if (kind === 'bus') {
      body = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.7, 1.8),
        new THREE.MeshStandardMaterial({ color: 0x1f9d66, roughness: 0.5 }),
      );
      body.position.y = 0.4;
      const win = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 0.28, 1.5),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.4 }),
      );
      win.position.set(0, 0.55, 0);
      g.add(body, win);
    } else if (kind === 'metro') {
      body = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 0.75, 2.1),
        new THREE.MeshStandardMaterial({ color: 0xdc3d3d, roughness: 0.4, metalness: 0.3 }),
      );
      body.position.y = 0.45;
      g.add(body);
    } else {
      // taxi / black car
      const col = kind === 'black' ? 0x0a0a0f : color || 0xf5c518;
      body = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.4, 1.35),
        new THREE.MeshStandardMaterial({
          color: col,
          roughness: 0.45,
          metalness: kind === 'black' ? 0.5 : 0.2,
        }),
      );
      body.position.y = 0.28;
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.32, 0.7),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.3 }),
      );
      cabin.position.set(0, 0.52, -0.05);
      g.add(body, cabin);
      if (kind !== 'black') {
        const lamp = new THREE.Mesh(
          new THREE.BoxGeometry(0.22, 0.08, 0.12),
          new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 0.4 }),
        );
        lamp.position.set(0, 0.55, 0.35);
        g.add(lamp);
      }
    }
    // wheels
    const wMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
    const wGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.1, 10);
    for (const [x, z] of [
      [-0.38, 0.4],
      [0.38, 0.4],
      [-0.38, -0.4],
      [0.38, -0.4],
    ]) {
      const w = new THREE.Mesh(wGeo, wMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.12, z);
      g.add(w);
    }
    // door indicator (panel)
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.35, 0.45),
      new THREE.MeshStandardMaterial({
        color: kind === 'bus' ? 0x14532d : kind === 'metro' ? 0x7f1d1d : 0x333,
        metalness: 0.3,
      }),
    );
    door.position.set(0.4, 0.38, 0.1);
    door.name = 'door';
    g.add(door);
    g.userData.door = door;
    g.userData.doorClosed = { x: 0.4, rotY: 0 };
    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return g;
  }

  function setDoorOpen(vehicle, amount) {
    if (!vehicle?.userData?.door) return;
    const d = vehicle.userData.door;
    d.position.x = 0.4 + amount * 0.55;
    d.rotation.y = -amount * 1.1;
  }

  function buildCity(THREE) {
    root = new THREE.Group();
    scene.add(root);

    // Ground
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(BW * S * 1.15, BH * S * 1.15),
      new THREE.MeshStandardMaterial({ color: 0x1a2332, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    root.add(ground);
    groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Nile band (approximate center corridor of Cairo map)
    const nile = new THREE.Mesh(
      new THREE.PlaneGeometry(BW * S * 0.12, BH * S * 1.05),
      new THREE.MeshStandardMaterial({
        color: 0x1a6a9a,
        roughness: 0.25,
        metalness: 0.15,
        transparent: true,
        opacity: 0.92,
      }),
    );
    nile.rotation.x = -Math.PI / 2;
    nile.position.set((-0.05 * BW) * S, 0.02, 0);
    nile.receiveShadow = true;
    root.add(nile);

    // Parks
    for (const p of map.parks || []) {
      const c = to3(p.x, p.y);
      const park = new THREE.Mesh(
        new THREE.CircleGeometry((p.r || 60) * S, 20),
        new THREE.MeshStandardMaterial({ color: 0x1f6b3a, roughness: 0.9 }),
      );
      park.rotation.x = -Math.PI / 2;
      park.position.set(c.x, 0.03, c.z);
      root.add(park);
      // simple trees
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2;
        const tr = new THREE.Group();
        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.08, 0.4, 6),
          new THREE.MeshStandardMaterial({ color: 0x5c3a1e }),
        );
        trunk.position.y = 0.2;
        const leaves = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 8, 6),
          new THREE.MeshStandardMaterial({ color: 0x2d8a4e }),
        );
        leaves.position.y = 0.5;
        tr.add(trunk, leaves);
        tr.position.set(c.x + Math.cos(ang) * p.r * S * 0.45, 0, c.z + Math.sin(ang) * p.r * S * 0.45);
        root.add(tr);
      }
    }

    // Roads from edges
    for (const e of map.edges || []) {
      const a = stationsById.get(e.a);
      const b = stationsById.get(e.b);
      if (!a || !b) continue;
      const A = to3(a.x, a.y);
      const B = to3(b.x, b.y);
      const dx = B.x - A.x;
      const dz = B.z - A.z;
      const len = Math.hypot(dx, dz);
      const midX = (A.x + B.x) / 2;
      const midZ = (A.z + B.z) / 2;
      let color = 0x3a4555;
      let w = 0.55;
      let y = 0.04;
      if (e.mode === 'bus') {
        color = 0x1a5c3a;
        w = 0.45;
        y = 0.05;
      } else if (e.mode === 'metro') {
        color = 0x7a2020;
        w = 0.35;
        y = 0.06;
      } else if (e.mode === 'river') {
        color = 0x2a7aaa;
        w = 0.4;
        y = 0.03;
      } else {
        color = 0x3d4a5c;
      }
      const road = new THREE.Mesh(
        new THREE.BoxGeometry(w, 0.04, len),
        new THREE.MeshStandardMaterial({ color, roughness: 0.85 }),
      );
      road.position.set(midX, y, midZ);
      road.rotation.y = Math.atan2(dx, dz);
      road.receiveShadow = true;
      root.add(road);
      edges3.push({ a: e.a, b: e.b, mode: e.mode, A, B });
    }

    // Buildings — grid, avoid roads/stations
    const cell = 2.2;
    const halfW = (BW * S) / 2;
    const halfH = (BH * S) / 2;
    const bMat = [
      new THREE.MeshStandardMaterial({ color: 0x2a3548, roughness: 0.8 }),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 }),
      new THREE.MeshStandardMaterial({ color: 0x3b2f45, roughness: 0.8 }),
      new THREE.MeshStandardMaterial({ color: 0x243044, roughness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0x3d3428, roughness: 0.9 }),
    ];
    const litMat = new THREE.MeshStandardMaterial({
      color: 0xffe08a,
      emissive: 0xf5c518,
      emissiveIntensity: 0.35,
    });

    for (let gz = -halfH + cell; gz < halfH - cell; gz += cell) {
      for (let gx = -halfW + cell; gx < halfW - cell; gx += cell) {
        // skip nile
        if (Math.abs(gx - (-0.05 * BW) * S) < BW * S * 0.08) continue;
        let near = false;
        for (const s of map.stations) {
          const p = to3(s.x, s.y);
          if (Math.hypot(p.x - gx, p.z - gz) < 1.4) {
            near = true;
            break;
          }
        }
        if (near) continue;
        for (const e of edges3) {
          const d = distToSeg(gx, gz, e.A.x, e.A.z, e.B.x, e.B.z);
          if (d < 0.7) {
            near = true;
            break;
          }
        }
        if (near) continue;
        const h = 0.6 + Math.abs(Math.sin(gx * 12.3 + gz * 7.1)) * 3.2;
        if (Math.abs(Math.sin(gx * 3 + gz * 5)) < 0.35) continue;
        const mat = bMat[Math.floor(Math.abs(Math.sin(gx + gz * 2)) * bMat.length) % bMat.length];
        const bld = new THREE.Mesh(new THREE.BoxGeometry(1.1, h, 1.1), mat);
        bld.position.set(gx, h / 2, gz);
        bld.castShadow = true;
        bld.receiveShadow = true;
        root.add(bld);
        // window lights
        if (Math.sin(gx * 9 + gz) > 0.4) {
          const win = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.05), litMat);
          win.position.set(gx + 0.56, h * 0.6, gz);
          root.add(win);
        }
      }
    }

    // Stations
    for (const s of map.stations) {
      const p = to3(s.x, s.y);
      const plat = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.6, 0.12, 16),
        new THREE.MeshStandardMaterial({ color: 0x2a3348, metalness: 0.2, roughness: 0.6 }),
      );
      plat.position.set(p.x, 0.08, p.z);
      plat.receiveShadow = true;
      plat.userData.stationId = s.id;
      root.add(plat);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.58, 0.04, 6, 20),
        new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.5, roughness: 0.4 }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(p.x, 0.15, p.z);
      ring.userData.stationId = s.id;
      ring.userData.isRing = true;
      root.add(ring);

      // number sprite
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'rgba(15,22,38,0.85)';
      ctx.beginPath();
      ctx.arc(32, 32, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d4af37';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#fff8e7';
      ctx.font = 'bold 28px Cairo,sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.id), 32, 34);
      const tex = new THREE.CanvasTexture(canvas);
      const spr = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true }),
      );
      spr.scale.set(0.9, 0.9, 1);
      spr.position.set(p.x, 0.85, p.z);
      spr.userData.stationId = s.id;
      root.add(spr);

      stationMeshes.set(s.id, { plat, ring, spr, baseY: 0.15 });
    }

    // Piece groups
    for (const k of Object.keys(pieces)) {
      const isX = k === 'x';
      const hum = makeHuman(THREE, pieces[k].color, isX);
      pieces[k].group = hum;
      hum.visible = false;
      root.add(hum);
    }
  }

  function distToSeg(px, pz, x1, z1, x2, z2) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((px - x1) * dx + (pz - z1) * dz) / l2;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
  }

  function updateCamera() {
    const tx = camTarget.x;
    const tz = camTarget.z;
    const cp = Math.cos(camPitch);
    const sp = Math.sin(camPitch);
    camera.position.set(
      tx + Math.sin(camYaw) * camDist * cp,
      camDist * sp + 2,
      tz + Math.cos(camYaw) * camDist * cp,
    );
    camera.lookAt(tx, 0.5, tz);
  }

  function fitToHost() {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Full city overview — no auto zoom-in on player
    camTarget = { x: 0, y: 0, z: 0 };
    camDist = 55;
    camPitch = 0.85;
    camYaw = -0.35;
    updateCamera();
  }

  function focusStation(id) {
    const s = stationsById.get(id);
    if (!s) return;
    const p = to3(s.x, s.y);
    camTarget.x = p.x;
    camTarget.z = p.z;
    // pan only — keep current distance
    updateCamera();
  }

  function placePieceAtStation(p, sid) {
    const s = stationsById.get(sid);
    if (!s || !p.group) return;
    const w = to3(s.x, s.y);
    p.sid = sid;
    p.x = w.x + 0.4;
    p.z = w.z + 0.4;
    p.group.position.set(p.x, 0, p.z);
    p.group.visible = true;
  }

  function syncIdlePieces(view) {
    if (!view || !root) return;
    const dets = view.detectives || {};
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const d = dets[c];
      const p = pieces[c];
      if (!d || d.pos == null || p.journey) continue;
      if (!p.group) continue;
      if (p.sid !== d.pos) placePieceAtStation(p, d.pos);
      else p.group.visible = true;
    }
    const live = view.mrX?.pos;
    const p = pieces.x;
    if (!p.group || p.journey) return;
    if (live != null) {
      if (p.sid !== live) placePieceAtStation(p, live);
      else p.group.visible = true;
    } else {
      p.group.visible = false;
    }
  }

  function playMove(m) {
    if (!m || !THREE) return;
    const key = m.actor === 'x' ? 'x' : m.actor;
    const p = pieces[key];
    if (!p) return;
    const fromS = stationsById.get(m.from);
    const toS = stationsById.get(m.to);
    if (!fromS || !toS) return;
    const ticket = m.ticket || 'taxi';
    const path = pathForMove(m.from, m.to, ticket);
    const start = to3(fromS.x, fromS.y);
    const curb = 0.45;

    // cleanup old vehicle
    if (p.vehicle) {
      root.remove(p.vehicle);
      p.vehicle = null;
    }
    const kind = ticket === 'black' ? 'black' : ticket;
    const vcol = key === 'x' && kind === 'taxi' ? 0xd4af37 : key !== 'x' && kind === 'taxi' ? p.color : undefined;
    p.vehicle = makeVehicle(THREE, kind, vcol);
    root.add(p.vehicle);

    p.sid = m.from;
    p.x = start.x + curb;
    p.z = start.z + curb;
    p.group.visible = true;
    p.group.position.set(p.x, 0, p.z);
    p.walking = false;
    p.walkPhase = 0;
    p.journey = {
      ticket,
      path,
      from: m.from,
      to: m.to,
      phase: 'wait_vehicle',
      t0: performance.now(),
      dWait: 1100,
      dBoard: 1800,
      dRide: ticket === 'metro' ? 3800 : ticket === 'bus' ? 4800 : 5200,
      dAlight: 1800,
      dLeave: 1100,
      dDoor: 450,
      boarded: false,
      lastFoot: 0,
      doorOpen: 0,
      vx: start.x - 2.2,
      vz: start.z,
      vAngle: 0,
    };
    p.vehicle.position.set(p.journey.vx, 0, p.journey.vz);
    setDoorOpen(p.vehicle, 0);
    setCaption(captionFor(ticket, key));
    if (!audio.isMuted()) audio.engineStart(ticket === 'black' ? 'taxi' : ticket);
  }

  function captionFor(ticket, key) {
    const who = key === 'x' ? 'السيد X' : 'المحقق';
    const v =
      ticket === 'taxi' ? 'تاكسي' : ticket === 'bus' ? 'أتوبيس' : ticket === 'metro' ? 'مترو' : 'مركبة';
    return `${who} يستقل ال${v}…`;
  }

  function updateJourney(key, p, now) {
    const j = p.journey;
    if (!j) return;
    const elapsed = now - j.t0;
    const curb = 0.45;
    const fromS = stationsById.get(j.from);
    const toS = stationsById.get(j.to);
    const start = to3(fromS.x, fromS.y);
    const end = to3(toS.x, toS.y);

    const setHum = (x, z, ang) => {
      p.x = x;
      p.z = z;
      p.group.position.set(x, 0, z);
      if (ang != null) p.group.rotation.y = ang;
      // walk cycle
      const legL = p.group.getObjectByName('legL');
      const legR = p.group.getObjectByName('legR');
      const armL = p.group.getObjectByName('armL');
      const armR = p.group.getObjectByName('armR');
      if (p.walking) {
        p.walkPhase += 0.28;
        const s = Math.sin(p.walkPhase) * 0.45;
        if (legL) legL.rotation.x = s;
        if (legR) legR.rotation.x = -s;
        if (armL) armL.rotation.x = -s * 0.7;
        if (armR) armR.rotation.x = s * 0.7;
      } else {
        if (legL) legL.rotation.x = 0;
        if (legR) legR.rotation.x = 0;
        if (armL) armL.rotation.x = 0;
        if (armR) armR.rotation.x = 0;
      }
    };

    if (j.phase === 'wait_vehicle') {
      const u = easeOut(clamp(elapsed / j.dWait, 0, 1));
      j.vx = start.x - 2.5 + 2.5 * u;
      j.vz = start.z;
      p.vehicle.position.set(j.vx, 0, j.vz);
      p.vehicle.rotation.y = 0;
      setDoorOpen(p.vehicle, 0);
      p.walking = false;
      setHum(start.x + curb, start.z + curb, 0);
      if (elapsed >= j.dWait) {
        j.phase = 'door_open';
        j.t0 = now;
        if (!audio.isMuted()) audio.doorOpen();
        setCaption(j.ticket === 'metro' ? 'أبواب المترو تُفتح…' : 'الباب يُفتح…');
      }
      return;
    }
    if (j.phase === 'door_open') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      j.doorOpen = u;
      setDoorOpen(p.vehicle, u);
      if (elapsed >= j.dDoor) {
        j.phase = 'board';
        j.t0 = now;
        setCaption('يصعد…');
      }
      return;
    }
    if (j.phase === 'board') {
      const u = easeInOut(clamp(elapsed / j.dBoard, 0, 1));
      const x0 = start.x + curb;
      const z0 = start.z + curb;
      const x1 = j.vx + 0.35;
      const z1 = j.vz;
      p.walking = u < 0.9;
      setHum(x0 + (x1 - x0) * u, z0 + (z1 - z0) * u, Math.atan2(x1 - x0, z1 - z0));
      setDoorOpen(p.vehicle, 1);
      if (p.walking && now - j.lastFoot > 220) {
        if (!audio.isMuted()) audio.footstep();
        j.lastFoot = now;
      }
      j.boarded = u > 0.9;
      p.group.visible = !j.boarded;
      if (elapsed >= j.dBoard) {
        j.phase = 'door_close';
        j.t0 = now;
        j.boarded = true;
        p.group.visible = false;
        p.walking = false;
        if (!audio.isMuted()) audio.doorClose();
        setCaption('الباب يُغلق…');
      }
      return;
    }
    if (j.phase === 'door_close') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      setDoorOpen(p.vehicle, 1 - u);
      if (elapsed >= j.dDoor) {
        j.phase = 'ride';
        j.t0 = now;
        setDoorOpen(p.vehicle, 0);
        if (!audio.isMuted()) {
          audio.startEngineLoop(j.ticket === 'black' ? 'taxi' : j.ticket);
          if (j.ticket === 'taxi') audio.horn();
        }
        setCaption(
          j.ticket === 'metro'
            ? 'المترو ينطلق…'
            : j.ticket === 'bus'
              ? 'الأتوبيس يتحرك…'
              : 'التاكسي ينطلق…',
        );
      }
      return;
    }
    if (j.phase === 'ride') {
      const u = easeInOut(clamp(elapsed / j.dRide, 0, 1));
      const pt = pointOnPath(j.path, u);
      j.vx = pt.x;
      j.vz = pt.z;
      j.vAngle = pt.angle;
      p.vehicle.position.set(pt.x, 0, pt.z);
      p.vehicle.rotation.y = pt.angle;
      p.x = pt.x;
      p.z = pt.z;
      p.group.visible = false;
      if (elapsed >= j.dRide) {
        audio.stopEngineLoop();
        j.phase = 'door_open2';
        j.t0 = now;
        if (!audio.isMuted()) audio.doorOpen();
        setCaption('وصل — الأبواب تُفتح…');
      }
      return;
    }
    if (j.phase === 'door_open2') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      setDoorOpen(p.vehicle, u);
      if (elapsed >= j.dDoor) {
        j.phase = 'alight';
        j.t0 = now;
        p.group.visible = true;
        setCaption('ينزل من المركبة…');
      }
      return;
    }
    if (j.phase === 'alight') {
      const u = easeInOut(clamp(elapsed / j.dAlight, 0, 1));
      const x0 = j.vx + 0.35;
      const z0 = j.vz;
      const x1 = end.x + curb;
      const z1 = end.z + curb;
      j.boarded = u < 0.1;
      p.group.visible = true;
      p.walking = u > 0.1 && u < 0.95;
      setHum(x0 + (x1 - x0) * u, z0 + (z1 - z0) * u, Math.atan2(x1 - x0, z1 - z0));
      setDoorOpen(p.vehicle, 1);
      if (p.walking && now - j.lastFoot > 220) {
        if (!audio.isMuted()) audio.footstep();
        j.lastFoot = now;
      }
      if (elapsed >= j.dAlight) {
        j.phase = 'door_close2';
        j.t0 = now;
        j.boarded = false;
        p.walking = false;
        p.sid = j.to;
        setHum(x1, z1, 0);
        if (!audio.isMuted()) audio.doorClose();
        setCaption('الباب يُغلق…');
      }
      return;
    }
    if (j.phase === 'door_close2') {
      const u = easeOut(clamp(elapsed / j.dDoor, 0, 1));
      setDoorOpen(p.vehicle, 1 - u);
      if (elapsed >= j.dDoor) {
        j.phase = 'leave';
        j.t0 = now;
        setDoorOpen(p.vehicle, 0);
        setCaption('نزل في المحطة');
      }
      return;
    }
    if (j.phase === 'leave') {
      const u = easeOut(clamp(elapsed / j.dLeave, 0, 1));
      p.vehicle.position.set(end.x + 0.5 + 3 * u, 0, end.z - 0.3 + 1.2 * u);
      p.vehicle.rotation.y = 0.4;
      p.vehicle.visible = u < 0.92;
      if (elapsed >= j.dLeave) {
        root.remove(p.vehicle);
        p.vehicle = null;
        p.journey = null;
        p.sid = j.to;
        p.walking = false;
        setCaption(null);
        audio.stopEngineLoop();
      }
    }
  }

  function updateHighlights() {
    if (!THREE) return;
    for (const [id, m] of stationMeshes) {
      const hl = highlights.has(id);
      if (m.ring?.material) {
        m.ring.material.color.setHex(hl ? 0xffe566 : 0xd4af37);
        if (m.ring.material.emissive) {
          m.ring.material.emissive.setHex(hl ? 0x664400 : 0x000000);
        }
        if ('emissiveIntensity' in m.ring.material) {
          m.ring.material.emissiveIntensity = hl ? 0.45 : 0;
        }
      }
      if (m.spr) m.spr.scale.setScalar(hl ? 1.15 : 0.9);
    }
  }

  function drawMinimap() {
    const w = mini.width;
    const h = mini.height;
    mctx.clearRect(0, 0, w, h);
    mctx.fillStyle = 'rgba(10,16,28,0.95)';
    mctx.fillRect(0, 0, w, h);
    // simple ground
    mctx.fillStyle = '#1a2332';
    mctx.fillRect(4, 4, w - 8, h - 8);
    // nile
    mctx.fillStyle = 'rgba(40,120,170,0.5)';
    mctx.fillRect(w * 0.42, 4, w * 0.08, h - 8);
    // edges
    mctx.strokeStyle = 'rgba(255,255,255,0.12)';
    mctx.lineWidth = 1;
    for (const e of map.edges || []) {
      if (e.mode === 'river') continue;
      const a = stationsById.get(e.a);
      const b = stationsById.get(e.b);
      if (!a || !b) continue;
      mctx.beginPath();
      mctx.moveTo((a.x / BW) * w, (a.y / BH) * h);
      mctx.lineTo((b.x / BW) * w, (b.y / BH) * h);
      mctx.stroke();
    }
    // pieces
    for (const c of ['blue', 'red', 'green', 'purple']) {
      const p = pieces[c];
      if (!p.group?.visible && !p.journey) continue;
      const s = p.sid != null ? stationsById.get(p.sid) : null;
      let mx, my;
      if (p.journey) {
        mx = ((p.x / S + BW / 2) / BW) * w;
        my = ((p.z / S + BH / 2) / BH) * h;
      } else if (s) {
        mx = (s.x / BW) * w;
        my = (s.y / BH) * h;
      } else continue;
      mctx.fillStyle = DET_HEX[c];
      mctx.beginPath();
      mctx.arc(mx, my, 3.5, 0, Math.PI * 2);
      mctx.fill();
    }
    if (pieces.x.group?.visible || pieces.x.journey) {
      const p = pieces.x;
      let mx, my;
      if (p.journey) {
        mx = ((p.x / S + BW / 2) / BW) * w;
        my = ((p.z / S + BH / 2) / BH) * h;
      } else if (p.sid != null) {
        const s = stationsById.get(p.sid);
        mx = (s.x / BW) * w;
        my = (s.y / BH) * h;
      }
      if (mx != null) {
        mctx.fillStyle = '#d4af37';
        mctx.beginPath();
        mctx.arc(mx, my, 4, 0, Math.PI * 2);
        mctx.fill();
      }
    } else if (lastView?.mrX?.lastKnownPos != null) {
      const s = stationsById.get(lastView.mrX.lastKnownPos);
      if (s) {
        mctx.strokeStyle = '#d4af37';
        mctx.beginPath();
        mctx.arc((s.x / BW) * w, (s.y / BH) * h, 4, 0, Math.PI * 2);
        mctx.stroke();
      }
    }
    // camera footprint approx
    mctx.strokeStyle = 'rgba(240,213,106,0.85)';
    mctx.lineWidth = 1.5;
    const cx = ((camTarget.x / S + BW / 2) / BW) * w;
    const cy = ((camTarget.z / S + BH / 2) / BH) * h;
    const rw = clamp(28 * (40 / camDist), 12, 40);
    mctx.strokeRect(cx - rw / 2, cy - rw / 2, rw, rw);
    mctx.fillStyle = 'rgba(232,212,139,0.85)';
    mctx.font = 'bold 10px Cairo,sans-serif';
    mctx.fillText('3D', 8, 14);
  }

  function panMinimap(clientX, clientY) {
    const r = mini.getBoundingClientRect();
    const u = clamp((clientX - r.left) / r.width, 0, 1);
    const v = clamp((clientY - r.top) / r.height, 0, 1);
    camTarget.x = (u * BW - BW / 2) * S;
    camTarget.z = (v * BH - BH / 2) * S;
    updateCamera();
  }

  function loop(now) {
    if (!running) return;
    for (const k of Object.keys(pieces)) {
      if (pieces[k].journey) updateJourney(k, pieces[k], now);
    }
    updateHighlights();
    // gentle idle bob for humans
    for (const k of Object.keys(pieces)) {
      const p = pieces[k];
      if (p.group?.visible && !p.journey) {
        p.group.position.y = Math.sin(now / 500 + p.x) * 0.02;
      }
    }
    renderer.render(scene, camera);
    drawMinimap();
    raf = requestAnimationFrame(loop);
  }

  function pickStation(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    pointerNdc.x = (lx / rect.width) * 2 - 1;
    pointerNdc.y = -(ly / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(root.children, true);
    for (const h of hits) {
      let o = h.object;
      while (o) {
        if (o.userData?.stationId != null) return o.userData.stationId;
        o = o.parent;
      }
    }
    // Screen-space nearest station (reliable for fat-finger taps)
    let best = null;
    let bd = 48; // px
    for (const s of map.stations) {
      const sp = stationScreenPos(s.id);
      if (!sp || sp.x < -20 || sp.y < -20 || sp.x > rect.width + 20 || sp.y > rect.height + 20)
        continue;
      const d = Math.hypot(sp.x - lx, sp.y - ly);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    if (best != null) return best;
    // Ground plane nearest
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(groundPlane, hit)) {
      let bd2 = 1.6;
      for (const s of map.stations) {
        const p = to3(s.x, s.y);
        const d = Math.hypot(p.x - hit.x, p.z - hit.z);
        if (d < bd2) {
          bd2 = d;
          best = s.id;
        }
      }
    }
    return best;
  }

  function stationScreenPos(id) {
    const s = stationsById.get(id);
    if (!s || !camera || !renderer) return null;
    const p = to3(s.x, s.y);
    const v = new THREE.Vector3(p.x, 0.5, p.z);
    v.project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: ((v.x + 1) / 2) * rect.width,
      y: ((-v.y + 1) / 2) * rect.height,
    };
  }

  // Input on 3D canvas
  function bindInput(el) {
    let downPos = null;
    let didDrag = false;
    el.addEventListener('pointerdown', (e) => {
      if (minimapDrag) return;
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {
        /* ignore */
      }
      dragging = true;
      didDrag = false;
      dragMode = e.button === 2 || e.shiftKey ? 'orbit' : 'pan';
      lastPtr = { x: e.clientX, y: e.clientY };
      downPos = { x: e.clientX, y: e.clientY, t: Date.now() };
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging || !lastPtr) return;
      const dx = e.clientX - lastPtr.x;
      const dy = e.clientY - lastPtr.y;
      if (Math.hypot(dx, dy) > 4) didDrag = true;
      lastPtr = { x: e.clientX, y: e.clientY };
      if (dragMode === 'orbit') {
        camYaw -= dx * 0.008;
        camPitch = clamp(camPitch + dy * 0.006, 0.25, 1.35);
      } else {
        const sens = camDist * 0.0022;
        const cos = Math.cos(camYaw);
        const sin = Math.sin(camYaw);
        camTarget.x -= (dx * cos + dy * sin) * sens;
        camTarget.z -= (-dx * sin + dy * cos) * sens;
      }
      updateCamera();
    });
    el.addEventListener('pointerup', (e) => {
      if (downPos && !didDrag && Date.now() - downPos.t < 600) {
        const id = pickStation(e.clientX, e.clientY);
        if (id != null && typeof onStationClick === 'function') onStationClick(id);
      }
      downPos = null;
      dragging = false;
      lastPtr = null;
      didDrag = false;
    });
    el.addEventListener('pointercancel', () => {
      downPos = null;
      dragging = false;
      lastPtr = null;
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        camDist = clamp(camDist * (e.deltaY > 0 ? 1.08 : 0.92), 12, 90);
        updateCamera();
      },
      { passive: false },
    );
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  mini.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    minimapDrag = true;
    mini.setPointerCapture(e.pointerId);
    panMinimap(e.clientX, e.clientY);
  });
  mini.addEventListener('pointermove', (e) => {
    if (!minimapDrag) return;
    panMinimap(e.clientX, e.clientY);
  });
  mini.addEventListener('pointerup', (e) => {
    if (minimapDrag) panMinimap(e.clientX, e.clientY);
    minimapDrag = false;
  });
  mini.addEventListener('pointercancel', () => {
    minimapDrag = false;
  });

  function onResize() {
    if (!renderer) return;
    fitToHost();
  }
  window.addEventListener('resize', onResize);

  // Boot async
  const ready = loadThree().then((T) => {
    THREE = T;
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1528);
    scene.fog = new THREE.Fog(0x0b1528, 40, 120);

    camera = new THREE.PerspectiveCamera(50, 1, 0.1, 300);
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    wrap.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;cursor:grab;';

    const amb = new THREE.AmbientLight(0xb0c4de, 0.45);
    scene.add(amb);
    const sun = new THREE.DirectionalLight(0xfff0d0, 1.05);
    sun.position.set(30, 50, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 150;
    sun.shadow.camera.left = -60;
    sun.shadow.camera.right = 60;
    sun.shadow.camera.top = 60;
    sun.shadow.camera.bottom = -60;
    scene.add(sun);
    const hemi = new THREE.HemisphereLight(0x6080a0, 0x1a2030, 0.35);
    scene.add(hemi);

    raycaster = new THREE.Raycaster();
    pointerNdc = new THREE.Vector2();

    buildCity(THREE);
    bindInput(renderer.domElement);
    fitToHost();
    if (lastView) syncIdlePieces(lastView);
    raf = requestAnimationFrame(loop);
    return true;
  });

  function render(opts = {}) {
    lastView = opts.view || lastView;
    highlights = new Set(opts.highlights || []);
    if (THREE) syncIdlePieces(lastView);
  }

  function destroy() {
    running = false;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    audio.stopAmbient();
    audio.stopEngineLoop();
    if (renderer) {
      renderer.dispose();
      renderer.domElement.remove();
    }
    while (host.firstChild) host.removeChild(host.firstChild);
  }

  function isAnimating() {
    return Object.values(pieces).some((p) => p.journey);
  }

  // Public API (sync shell; 3D ready async)
  const api = {
    render,
    fitToHost() {
      ready.then(() => fitToHost());
    },
    focusStation(id, animate) {
      ready.then(() => focusStation(id, animate));
    },
    destroy,
    playMove(m) {
      ready.then(() => playMove(m));
    },
    stationScreenPos(id) {
      return stationScreenPos(id);
    },
    setOnStationClick(fn) {
      onStationClick = fn;
    },
    getScale: () => camDist,
    stationsById,
    isAnimating,
    ready,
  };
  return api;
}
