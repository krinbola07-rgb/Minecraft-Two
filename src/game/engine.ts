import * as THREE from 'three';
import { createPlayerCharacter } from './character';
import { createBlockResources } from './textures';
import type {
  CameraMode,
  CharacterAppearance,
  EngineCallbacks,
  GameOptions,
  HoldSlot,
  QualityTier,
} from './types';
import { DEFAULT_APPEARANCE } from './types';

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export interface GameEngine {
  play: () => void;
  openPause: () => void;
  saveAndQuitToTitle: () => void;
  newWorld: () => void;
  updateOptions: (opt: GameOptions) => void;
  setAppearance: (appearance: CharacterAppearance) => void;
  setPreviewElement: (el: HTMLElement | null) => void;
  rotatePreview: (deltaYaw: number) => void;
  setPreviewFocus: (focus: 'full' | 'face') => void;
  setHold: (slot: HoldSlot) => void;
  cycleHold: (delta: number) => void;
  cycleCameraMode: () => void;
  setCameraMode: (mode: CameraMode) => void;
  setJoy: (x: number, y: number) => void;
  setJump: (down: boolean) => void;
  setMining: (down: boolean) => void;
  triggerPlace: () => void;
  isTouchMode: () => boolean;
  dispose: () => void;
}

export function createGameEngine(
  canvas: HTMLCanvasElement,
  initialOpt: GameOptions,
  initialAppearance: CharacterAppearance,
  callbacks: EngineCallbacks,
): GameEngine {
  const isSoftwareGl = detectSoftwareGl();
  const LOW = matchMedia('(pointer:coarse)').matches;
  const W = LOW ? 96 : 128;
  const H = 40;
  const OY = 3;
  const CAP = LOW ? 24000 : 40000;
  const SEA = 3;
  const WMAX = 200000;

  let opt: GameOptions = { ...initialOpt };
  let autoQ = opt.q === 0;
  let ql = autoQ ? (LOW ? 1 : 3) : Math.max(0, Math.min(3, opt.q - 1));

  const QT: QualityTier[] = [
    { sh: 0, ed: 0, gr: 0, cl: 10, cs: 0.22, pr: 0.7, gR: 8 },
    { sh: 6, ed: 0, gr: 0, cl: 14, cs: 0.28, pr: 0.85, gR: 12 },
    { sh: 10, ed: 1, gr: 14, cl: 22, cs: 0.34, pr: 1, gR: LOW ? 16 : 20 },
    { sh: 16, ed: 1, gr: 26, cl: 30, cs: 0.45, pr: 1, gR: LOW ? 20 : 26 },
  ];

  const blocks = new Uint8Array(W * H * W);
  const wl = new Uint8Array(W * H * W);
  const wset = new Set<number>();
  const wq: number[] = [];
  const wqf = new Uint8Array(W * H * W);
  const seen = new Uint32Array(W * H * W);
  const stk = new Int32Array(W * H * W);
  const topY = new Int8Array(W * W);

  let wh = 0;
  let waterDirty = true;
  let evt = 1;
  let dirty = false;
  let lastRB = 0;
  let panoCap = false;

  const QU = {
    qS: { value: QT[ql].sh },
    qE: { value: QT[ql].ed },
  };
  const cuTime = { value: 0 };

  let ox = 0;
  let oz = 0;
  const org = { value: new THREE.Vector2() };
  const edits = new Map<string, number>();

  const idx = (x: number, y: number, z: number) =>
    ((y + OY) * W + z - oz) * W + x - ox;
  const inb = (x: number, y: number, z: number) =>
    x >= ox && x < ox + W && z >= oz && z < oz + W && y >= -OY && y < H - OY;
  const get = (x: number, y: number, z: number) =>
    inb(x, y, z) ? blocks[idx(x, y, z)] : 0;

  const wEnq = (i: number) => {
    if (!wqf[i]) {
      wqf[i] = 1;
      wq.push(i);
    }
  };

  const setW = (i: number, v: number) => {
    const o = wl[i];
    if (o === v) return;
    if (v && !o) wset.add(i);
    else if (!v && o) wset.delete(i);
    wl[i] = v;
    waterDirty = true;
  };

  const put = (x: number, y: number, z: number, b: number) => {
    if (inb(x, y, z)) {
      const i = idx(x, y, z);
      const c = (z - oz) * W + x - ox;
      blocks[i] = b;
      if (b) {
        if (wl[i]) setW(i, 0);
        if (y + OY > topY[c]) topY[c] = y + OY;
      } else if (y + OY === topY[c]) {
        let t = y + OY - 1;
        while (t >= 0 && !blocks[t * W * W + c]) t--;
        topY[c] = t;
      }
    }
    edits.set(`${x},${y},${z}`, b);
  };

  // Procedural terrain noise
  const h2 = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const n2 = (x: number, z: number) => {
    const i = Math.floor(x);
    const j = Math.floor(z);
    let u = x - i;
    let v = z - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    return (
      (h2(i, j) * (1 - u) + h2(i + 1, j) * u) * (1 - v) +
      (h2(i, j + 1) * (1 - u) + h2(i + 1, j + 1) * u) * v
    );
  };
  const sm = (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  let SX = 0;
  let SZ = 0;
  const hAt = (x: number, z: number) => {
    const px = x + SX;
    const pz = z + SZ;
    const r = 1 - Math.abs(2 * n2(px / 55 + 7, pz / 55 + 3) - 1);
    const h =
      5 +
      (n2(px / 90, pz / 90) - 0.5) * 16 +
      (n2(px / 28, pz / 28) - 0.5) * 9 +
      (n2(px / 9, pz / 9) - 0.5) * 3 +
      sm(0.45, 0.72, n2(px / 120 + 20, pz / 120 + 5)) * r * r * r * 28;
    return Math.max(0, Math.min(H - OY - 6, Math.floor(h)));
  };
  const surf = (g: number) => (g > 17 ? 3 : g <= SEA ? 2 : 1);

  const gen = () => {
    org.value.set(ox, oz);
    blocks.fill(0);
    wl.fill(0);
    wset.clear();
    wq.length = 0;
    wh = 0;
    wqf.fill(0);
    topY.fill(-1);
    const L = W * W;
    for (let z = 0; z < W; z++) {
      for (let x = 0; x < W; x++) {
        const g = hAt(x + ox, z + oz);
        const c = z * W + x;
        for (let y = 0; y <= g + OY; y++) {
          const wy = y - OY;
          blocks[y * L + c] = !y
            ? 5
            : wy === g
              ? surf(g)
              : wy > g - 3 && g <= 17
                ? 2
                : 3;
        }
        topY[c] = g + OY;
        if (g < SEA) {
          for (let wy = g + 1; wy <= SEA; wy++) {
            const i = (wy + OY) * L + c;
            wl[i] = 8;
            wset.add(i);
          }
        }
      }
    }
    const leaf = (x: number, y: number, z: number, b: number) => {
      if (inb(x, y, z) && !blocks[idx(x, y, z)]) {
        blocks[idx(x, y, z)] = b;
        const c = (z - oz) * W + x - ox;
        if (y + OY > topY[c]) topY[c] = y + OY;
      }
    };
    for (let z = oz - 2; z < oz + W + 2; z++) {
      for (let x = ox - 2; x < ox + W + 2; x++) {
        if (
          h2(x * 3.1 + 5, z * 7.7 + 1) >
          (n2(x / 40, z / 40) > 0.55 ? 0.025 : 0.003)
        ) {
          continue;
        }
        const g = hAt(x, z);
        if (surf(g) !== 1) continue;
        const th = 4 + ((h2(z, x) * 3) | 0);
        for (let y = 1; y <= th; y++) leaf(x, g + y, z, 6);
        for (let dy = -2; dy <= 1; dy++) {
          const r = dy < 0 ? 2 : 1;
          for (let a = -r; a <= r; a++) {
            for (let b = -r; b <= r; b++) {
              if (Math.abs(a) + Math.abs(b) < r * 2) {
                leaf(x + a, g + th + dy, z + b, 7);
              }
            }
          }
        }
      }
    }
    edits.forEach((b, k) => {
      const [x, y, z] = k.split(',').map(Number);
      if (inb(x, y, z)) put(x, y, z, b);
    });
    for (const i of wset) {
      const y = (i / L) | 0;
      const r = i - y * L;
      const z = (r / W) | 0;
      const x = r - z * W;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= W) continue;
        const j = y * L + nz * W + nx;
        if (!blocks[j] && !wl[j]) wEnq(j);
      }
      if (y > 0 && !blocks[i - L] && !wl[i - L]) wEnq(i - L);
    }
  };

  let savedPos: { x: number; y: number; z: number; yaw: number; pitch: number; hold: HoldSlot } | null =
    null;
  try {
    const rawSave = localStorage.getItem('mc2world');
    if (rawSave) {
      const parsed = JSON.parse(rawSave) as {
        SX?: number;
        SZ?: number;
        ox?: number;
        oz?: number;
        x?: number;
        y?: number;
        z?: number;
        yaw?: number;
        pitch?: number;
        hold?: HoldSlot;
        edits?: [string, number][];
      };
      if (typeof parsed.SX === 'number' && typeof parsed.SZ === 'number') {
        SX = parsed.SX;
        SZ = parsed.SZ;
        ox = parsed.ox ?? 0;
        oz = parsed.oz ?? 0;
        if (Array.isArray(parsed.edits)) {
          for (const [k, v] of parsed.edits) edits.set(k, v);
        }
        if (
          typeof parsed.x === 'number' &&
          typeof parsed.y === 'number' &&
          typeof parsed.z === 'number'
        ) {
          savedPos = {
            x: parsed.x,
            y: parsed.y,
            z: parsed.z,
            yaw: parsed.yaw ?? 0,
            pitch: parsed.pitch ?? 0,
            hold: parsed.hold ?? 0,
          };
        }
      }
    }
  } catch {
    // ignore corrupt save
  }

  gen();

  const res = createBlockResources(W, H, OY, org, QU, cuTime);
  res.updateArmAppearance(initialAppearance);
  const {
    T,
    physT,
    occData,
    occT,
    crackT,
    HARD,
    PC,
    arm,
    itemGeo,
    particleGeo,
    blockGeo,
  } = res;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xb8d4f2, (W / 2 - 8) * 0.6, W / 2 - 6);

  // Scene lights for the lit 3D character (world terrain/water shaders ignore Three.js lights)
  const worldHemiLight = new THREE.HemisphereLight(0xfff4e6, 0x5a4a3c, 0.95);
  scene.add(worldHemiLight);
  const worldKeyLight = new THREE.DirectionalLight(0xfff0dd, 1.25);
  worldKeyLight.position.set(-4.5, 6.0, 3.5);
  scene.add(worldKeyLight);
  const worldRimLight = new THREE.DirectionalLight(0x9fd0ff, 0.5);
  worldRimLight.position.set(4, 2, -3);
  scene.add(worldRimLight);

  const character = createPlayerCharacter(res.armFns, physT, initialAppearance);
  character.setVisible(false);
  scene.add(character.group);

  // Interactive 3D Character Preview Scene (Title & Customizer)
  const previewScene = new THREE.Scene();
  const previewCam = new THREE.PerspectiveCamera(36, 1, 0.1, 20);
  previewScene.add(new THREE.HemisphereLight(0xfff6ea, 0x5c4d3e, 1.05));
  const prevKeyLight = new THREE.DirectionalLight(0xfff0dd, 1.35);
  prevKeyLight.position.set(-2.5, 3.8, 3.5);
  previewScene.add(prevKeyLight);
  const prevRimLight = new THREE.DirectionalLight(0x9fd0ff, 0.6);
  prevRimLight.position.set(2.8, 1.5, -2.5);
  previewScene.add(prevRimLight);

  const previewChar = createPlayerCharacter(res.armFns, physT, initialAppearance);
  previewScene.add(previewChar.group);

  let previewEl: HTMLElement | null = null;
  let previewYaw = Math.PI - 0.35;
  let previewFocus: 'full' | 'face' = 'full';
  let prevCamY = 1.05;
  let prevCamZ = 3.15;
  let prevLookY = 0.92;

  // Flowing water mesh & shader
  const waterU = { gt: { value: 0 } };
  let wasWet = false;
  const wgeo = new THREE.BufferGeometry();
  const wP = new Float32Array(WMAX * 3);
  const wD = new Float32Array(WMAX);
  const wV = new Float32Array(WMAX);
  let wn = 0;

  for (const [n, a, k] of [
    ['position', wP, 3],
    ['dp', wD, 1],
    ['wv', wV, 1],
  ] as const) {
    const at = new THREE.BufferAttribute(a, k);
    at.setUsage(THREE.DynamicDrawUsage);
    wgeo.setAttribute(n, at);
  }
  wgeo.setDrawRange(0, 0);

  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterU,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader:
      'uniform float gt;attribute float dp;attribute float wv;varying vec3 wp;varying float vd,vf;void main(){vec3 q=position;q.y+=(sin(q.x*1.3+gt*1.8)*.05+sin(q.z*1.7+gt*1.4)*.045+sin((q.x+q.z)*.7-gt)*.05-.06)*wv;wp=q;vd=dp;vec4 m=viewMatrix*vec4(q,1.);vf=-m.z;gl_Position=projectionMatrix*m;}',
    fragmentShader: `uniform float gt;varying vec3 wp;varying float vd,vf;
void main(){float r=cos(wp.x*4.1+wp.z*2.3+gt*3.)*.05,r2=cos(wp.z*3.7-wp.x*1.9+gt*2.4)*.05;
float gx=cos(wp.x*1.3+gt*1.8)*.065+cos((wp.x+wp.z)*.7-gt)*.035+r,gz=cos(wp.z*1.7+gt*1.4)*.076+cos((wp.x+wp.z)*.7-gt)*.035+r2;
vec3 n=normalize(vec3(-gx,1.,-gz)),V=normalize(cameraPosition-wp),L=normalize(vec3(-.45,.6,.35));
float fr=.04+.96*pow(1.-abs(dot(n,V)),4.);vec3 col=mix(vec3(.18,.6,.64),vec3(.02,.17,.36),smoothstep(0.,4.,vd));
col=mix(col,vec3(.66,.8,.98),fr)+vec3(1.,.92,.75)*pow(max(dot(reflect(-V,n),L),0.),140.)*1.6;
float fo=smoothstep(1.,.15,vd)*smoothstep(.55,.9,sin(vd*13.-gt*2.4+sin(wp.x*2.7)+cos(wp.z*3.1))*.5+.5);
col=mix(col,vec3(.95),fo*.85);float al=mix(.55,.9,smoothstep(0.,3.,vd))+fr*.2+fo*.3;
col=mix(col,vec3(.72,.83,.95),smoothstep(${((W / 2 - 8) * 0.6).toFixed(1)},${(W / 2 - 6).toFixed(1)},vf));gl_FragColor=vec4(col,al);}`,
  });
  const water = new THREE.Mesh(wgeo, waterMat);
  water.frustumCulled = false;
  scene.add(water);

  const lvH = (l: number) => (l >= 8 ? 0.88 : 0.1 + l * 0.1);
  const D6 = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0, 1, 0],
    [0, -1, 0],
  ];
  const wPoke = (x: number, y: number, z: number) => {
    if (inb(x, y, z)) wEnq(idx(x, y, z));
    for (const d of D6) {
      const a = x + d[0];
      const b = y + d[1];
      const c = z + d[2];
      if (inb(a, b, c)) wEnq(idx(a, b, c));
    }
  };
  const wUpd = (i: number, dep: number) => {
    if (blocks[i]) return;
    const o = wl[i];
    if (o === 8) return;
    const L = W * W;
    const y = (i / L) | 0;
    const r = i - y * L;
    const z = (r / W) | 0;
    const x = r - z * W;
    let d = 0;
    if (y < H - 1 && wl[i + L]) {
      d = 7;
    } else {
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const nz = z + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < 0 || nx >= W || nz < 0 || nz >= W) continue;
        const j = y * L + nz * W + nx;
        const ln = wl[j];
        if (ln > 1 && (y === 0 || blocks[j - L] || wl[j - L]) && ln - 1 > d) {
          d = ln - 1;
        }
      }
    }
    if (d === o) return;
    setW(i, d);
    if (x < W - 1) wEnq(i + 1);
    if (x > 0) wEnq(i - 1);
    if (z < W - 1) wEnq(i + W);
    if (z > 0) wEnq(i - W);
    if (y < H - 1) wEnq(i + L);
    if (y > 0) {
      wEnq(i - L);
      if (dep < 40) wUpd(i - L, dep + 1);
    }
  };
  const wStep = (budget: number) => {
    const end = wq.length;
    let c = 0;
    while (wh < end && c++ < budget) {
      const i = wq[wh++];
      wqf[i] = 0;
      wUpd(i, 0);
    }
    if (wh >= wq.length) {
      wq.length = 0;
      wh = 0;
    } else if (wh > 4096) {
      wq.splice(0, wh);
      wh = 0;
    }
  };

  const wIs = (x: number, y: number, z: number) =>
    inb(x, y, z) && wl[idx(x, y, z)] > 0;
  const wTop = (x: number, y: number, z: number) =>
    wIs(x, y, z) && !wIs(x, y + 1, z);
  const wSurf = (x: number, y: number, z: number) => {
    if (!wIs(x, y, z)) return -1e9;
    let yy = y;
    while (wIs(x, yy + 1, z)) yy++;
    return yy + lvH(wl[idx(x, yy, z)]);
  };
  const cH = (cx: number, y: number, cz: number) => {
    let s = 0;
    let n = 0;
    for (let a = -1; a <= 0; a++) {
      for (let b = -1; b <= 0; b++) {
        if (wTop(cx + a, y, cz + b)) {
          s += lvH(wl[idx(cx + a, y, cz + b)]);
          n++;
        }
      }
    }
    return n ? s / n : 0;
  };
  const wDep = (x: number, y: number, z: number) => {
    let k = 0;
    while (k < 6 && wIs(x, y - k, z)) k++;
    return k;
  };
  const cD = (cx: number, y: number, cz: number) => {
    let s = 0;
    for (let a = -1; a <= 0; a++) {
      for (let b = -1; b <= 0; b++) {
        if (wIs(cx + a, y, cz + b)) s += wDep(cx + a, y, cz + b);
      }
    }
    return s / 4;
  };

  const Q6 = [0, 1, 2, 0, 2, 3];
  const qs = new Float32Array(20);
  const qv = (
    n: number,
    x: number,
    y: number,
    z: number,
    d: number,
    w: number,
  ) => {
    const o = n * 5;
    qs[o] = x;
    qs[o + 1] = y;
    qs[o + 2] = z;
    qs[o + 3] = d;
    qs[o + 4] = w;
  };
  const emit = () => {
    if (wn + 6 > WMAX) return;
    for (let k = 0; k < 6; k++) {
      const o = Q6[k] * 5;
      wP[wn * 3] = qs[o];
      wP[wn * 3 + 1] = qs[o + 1];
      wP[wn * 3 + 2] = qs[o + 2];
      wD[wn] = qs[o + 3];
      wV[wn] = qs[o + 4];
      wn++;
    }
  };
  const buildWater = () => {
    wn = 0;
    const L = W * W;
    for (const i of wset) {
      const y0 = (i / L) | 0;
      const r = i - y0 * L;
      const z0 = (r / W) | 0;
      const x0 = r - z0 * W;
      const x = x0 + ox;
      const y = y0 - OY;
      const z = z0 + oz;
      const up = y0 < H - 1 && wl[i + L] > 0;
      if (!up) {
        qv(0, x, y + cH(x, y, z), z, cD(x, y, z), 1);
        qv(1, x + 1, y + cH(x + 1, y, z), z, cD(x + 1, y, z), 1);
        qv(2, x + 1, y + cH(x + 1, y, z + 1), z + 1, cD(x + 1, y, z + 1), 1);
        qv(3, x, y + cH(x, y, z + 1), z + 1, cD(x, y, z + 1), 1);
        emit();
      }
      for (let k = 0; k < 4; k++) {
        const dx = k === 0 ? 1 : k === 1 ? -1 : 0;
        const dz = k === 2 ? 1 : k === 3 ? -1 : 0;
        const nx = x + dx;
        const nz = z + dz;
        if (!inb(nx, y, nz) || blocks[idx(nx, y, nz)]) continue;
        const nw = wIs(nx, y, nz);
        const nUp = nw && wIs(nx, y + 1, nz);
        const c0x = dx === 1 ? x + 1 : x;
        const c0z = dz === 1 ? z + 1 : z;
        const c1x = dx !== 0 ? c0x : x + 1;
        const c1z = dx !== 0 ? z + 1 : c0z;
        if (!nw) {
          const t0 = up ? 1 : cH(c0x, y, c0z);
          const t1 = up ? 1 : cH(c1x, y, c1z);
          const tw = up ? 0 : 1;
          qv(0, c0x, y, c0z, 1.5, 0);
          qv(1, c1x, y, c1z, 1.5, 0);
          qv(2, c1x, y + t1, c1z, 1.5, tw);
          qv(3, c0x, y + t0, c0z, 1.5, tw);
          emit();
        } else if (up && !nUp) {
          qv(0, c0x, y + cH(c0x, y, c0z), c0z, 1.5, 1);
          qv(1, c1x, y + cH(c1x, y, c1z), c1z, 1.5, 1);
          qv(2, c1x, y + 1, c1z, 1.5, 0);
          qv(3, c0x, y + 1, c0z, 1.5, 0);
          emit();
        }
      }
    }
    wgeo.setDrawRange(0, wn);
    for (const a of ['position', 'dp', 'wv'] as const) {
      const at = wgeo.getAttribute(a) as THREE.BufferAttribute;
      at.clearUpdateRanges();
      at.addUpdateRange(0, wn * at.itemSize);
      at.needsUpdate = true;
    }
  };

  const camera = new THREE.PerspectiveCamera(opt.fov, 1, 0.05, 100);
  camera.rotation.order = 'YXZ';

  const inst: Record<number, THREE.InstancedMesh> = {};
  for (let t = 1; t <= 7; t++) {
    const m = new THREE.InstancedMesh(blockGeo, T[t], CAP);
    m.frustumCulled = false;
    m.count = 0;
    scene.add(m);
    inst[t] = m;
  }
  const dummy = new THREE.Object3D();

  // 3D Wind Grass
  const tuft = (n: number, h0: number, h1: number, w: number, S: number) => {
    const v: number[] = [];
    const c: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 0.9 - 0.45;
      const z = Math.random() * 0.9 - 0.45;
      const a = Math.random() * 3.14;
      const cx = Math.cos(a) * w;
      const cz = Math.sin(a) * w;
      const hh = h0 + Math.random() * (h1 - h0);
      const lx = (Math.random() - 0.5) * hh * 0.32;
      const lz = (Math.random() - 0.5) * hh * 0.32;
      for (let j = 0; j < S; j++) {
        const t = j / S;
        const u = (j + 1) / S;
        for (const [q, s] of [
          [t, -1],
          [t, 1],
          [u, 1],
          [t, -1],
          [u, 1],
          [u, -1],
        ]) {
          const wd = 1 - q * q * 0.9;
          v.push(
            x + lx * q * q + cx * wd * s,
            hh * q,
            z + lz * q * q + cz * wd * s,
          );
          c.push(0.14 + 0.5 * q, 0.25 + 0.56 * q, 0.07 + 0.24 * q);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    return g;
  };

  const gg = tuft(LOW ? 6 : 12, 0.22, 0.5, 0.032, 2);
  const tg = tuft(LOW ? 7 : 13, 1.45, 2, 0.046, 5);
  const gm = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const tm = gm.clone();
  const gu = {
    pp: { value: new THREE.Vector3() },
    tr: { value: Array.from({ length: 6 }, () => new THREE.Vector3(0, 0, -99)) },
  };
  let ti = 0;
  let tl = 0;
  const bend =
    (heightStr: string) =>
    (s: THREE.WebGLProgramParametersWithUniforms) => {
      s.uniforms.gt = cuTime;
      s.uniforms.pp = gu.pp;
      s.uniforms.tr = gu.tr;
      s.vertexShader =
        'uniform float gt;uniform vec3 pp;uniform vec3 tr[6];\n' +
        s.vertexShader.replace(
          '#include <project_vertex>',
          `vec4 w=instanceMatrix*vec4(transformed,1.);float k=clamp(position.y/${heightStr},0.,1.);k*=k;
vec2 push=vec2(0.);if(abs(instanceMatrix[3].y-pp.y)<1.2){vec2 d=w.xz-pp.xz;float l=length(d);push=d/max(l,.001)*smoothstep(1.,.1,l)*.75;}
for(int i=0;i<6;i++){float g=gt-tr[i].z;if(g<1.6){vec2 d=w.xz-tr[i].xy;float l=length(d);push+=d/max(l,.001)*smoothstep(.85,.1,l)*exp(-g*2.5)*cos(g*11.)*.22;}}
float pl=length(push);if(pl>.75){push*=.75/pl;pl=.75;}
vec2 wind=vec2(sin(gt*1.8+w.x*.6+w.z*.4),cos(gt*1.4+w.z*.7))*.11+vec2(sin(gt*4.3+w.x*2.)*.025);
w.xz+=(push+wind)*k;w.y-=pl*k*.55;
vec4 mvPosition=modelViewMatrix*w;gl_Position=projectionMatrix*mvPosition;`,
        );
    };
  gm.onBeforeCompile = bend('.55');
  gm.customProgramCacheKey = () => 'grass.55';
  tm.onBeforeCompile = bend('2.0');
  tm.customProgramCacheKey = () => 'grass2.0';

  const grass = new THREE.InstancedMesh(gg, gm, CAP);
  const tall = new THREE.InstancedMesh(tg, tm, CAP);
  grass.frustumCulled = false;
  tall.frustumCulled = false;
  scene.add(grass, tall);

  const rebuild = () => {
    occData.fill(0);
    const n = [0, 0, 0, 0, 0, 0, 0, 0];
    const L = W * W;
    const R = QT[ql].gR * (panoCap ? 1.8 : 1);
    let q = 0;
    let qt = 0;
    for (let z = 0; z < W; z++) {
      for (let x = 0; x < W; x++) {
        const c = z * W + x;
        const top = topY[c];
        for (let y = 0; y <= top; y++) {
          const i = y * L + c;
          const b = blocks[i];
          if (!b) continue;
          const o = (((y >> 3) * W + z) * 8 * W + (y & 7) * W + x) * 4;
          occData[o] = 255;
          occData[o + 1] = b;
          const wx = x + ox;
          const wy = y - OY;
          const wz = z + oz;
          const up = y < H - 1 ? blocks[i + L] : 0;
          if (
            b === 1 &&
            !up &&
            wy + 1 > SEA + 1 &&
            Math.abs(x - W / 2) < R &&
            Math.abs(z - W / 2) < R
          ) {
            dummy.position.set(wx + 0.5, wy + 1, wz + 0.5);
            dummy.rotation.y = ((wx * 7 + wz * 13) & 3) * (Math.PI / 2);
            dummy.updateMatrix();
            if (
              Math.sin(wx * 0.23) +
                Math.sin(wz * 0.31) +
                Math.sin((wx + wz) * 0.17) >
                0.7 &&
              !get(wx, wy + 2, wz)
            ) {
              if (qt < CAP) tall.setMatrixAt(qt++, dummy.matrix);
            } else if (q < CAP) {
              grass.setMatrixAt(q++, dummy.matrix);
            }
            dummy.rotation.y = 0;
          }
          const occl = (v: number) => v && (v !== 7 || b === 7);
          if (
            occl(up) &&
            (!x || occl(blocks[i - 1])) &&
            (x === W - 1 || occl(blocks[i + 1])) &&
            (!z || occl(blocks[i - W])) &&
            (z === W - 1 || occl(blocks[i + W])) &&
            (!y || occl(blocks[i - L]))
          ) {
            continue;
          }
          if (n[b] < CAP) {
            dummy.position.set(wx + 0.5, wy + 0.5, wz + 0.5);
            dummy.updateMatrix();
            inst[b].setMatrixAt(n[b]++, dummy.matrix);
          }
        }
      }
    }
    occT.needsUpdate = true;
    waterDirty = true;
    for (let t = 1; t <= 7; t++) {
      inst[t].count = n[t];
      inst[t].instanceMatrix.needsUpdate = true;
    }
    grass.count = q;
    tall.count = qt;
    grass.instanceMatrix.needsUpdate = true;
    tall.instanceMatrix.needsUpdate = true;
  };

  rebuild();
  wStep(1e9);
  buildWater();
  waterDirty = false;

  const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
  const outlineMat = new THREE.LineBasicMaterial({ color: 0x000000 });
  const outline = new THREE.LineSegments(outlineGeo, outlineMat);
  outline.visible = false;
  scene.add(outline);

  const crackGeo = new THREE.BoxGeometry(1.006, 1.006, 1.006);
  const crackMat = new THREE.MeshBasicMaterial({
    map: crackT[0],
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const crack = new THREE.Mesh(crackGeo, crackMat);
  crack.visible = false;
  scene.add(crack);

  // Hand scene
  const hs = new THREE.Scene();
  const hc = new THREE.PerspectiveCamera(70, 1, 0.05, 10);
  hs.add(new THREE.HemisphereLight(0xfff4e6, 0x5a4a3c, 0.85));
  const keyLight = new THREE.DirectionalLight(0xfff0dd, 1.25);
  keyLight.position.set(-1.5, 2.2, 1.4);
  hs.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x9fd0ff, 0.55);
  rimLight.position.set(2, 0.6, -1.5);
  hs.add(rimLight);
  hs.add(arm);

  const item = new THREE.Mesh(itemGeo, T[1]);
  hs.add(item);
  const BASE = {
    arm: { p: [1.15, -0.95, -0.6] as const, r: [0.5, 0.25, -0.1] as const },
    item: { p: [0.78, -0.7, -1.15] as const, r: [0.38, 0.75, 0] as const },
  };

  let hold: HoldSlot = savedPos?.hold ?? 0;
  let equipT = 1;
  let cameraMode: CameraMode = 'first';
  const CAMERA_ORDER: CameraMode[] = ['first', 'third', 'front'];
  const setCameraMode = (mode: CameraMode) => {
    cameraMode = mode;
    callbacks.onCameraModeChange(mode);
  };
  const cycleCameraMode = () => {
    const next = CAMERA_ORDER[(CAMERA_ORDER.indexOf(cameraMode) + 1) % CAMERA_ORDER.length];
    setCameraMode(next);
  };

  const setHold = (h: HoldSlot) => {
    if (h === hold) return;
    hold = h;
    equipT = 0;
    if (h) item.material = T[h];
    character.setHold(h, physT);
    previewChar.setHold(h, physT);
    callbacks.onHoldChange(h);
  };
  if (hold) {
    item.material = T[hold];
    character.setHold(hold, physT);
    previewChar.setHold(hold, physT);
  }
  const cycleHold = (d: number) => {
    setHold((((hold + d) % 5 + 5) % 5) as HoldSlot);
  };

  const setAppearance = (appearance: CharacterAppearance) => {
    res.updateArmAppearance(appearance);
    character.applyAppearance(appearance);
    previewChar.applyAppearance(appearance);
  };

  const pose = (
    g: THREE.Object3D,
    b: { p: readonly [number, number, number]; r: readonly [number, number, number] },
    bobVal: number,
    wdVal: number,
    swingPVal: number,
    isSwinging: boolean,
  ) => {
    g.position.set(b.p[0], b.p[1], b.p[2]);
    g.rotation.set(b.r[0], b.r[1], b.r[2]);
    const e = 1 - Math.pow(1 - equipT, 3);
    g.position.y -= (1 - e) * 0.7;
    g.position.x += Math.sin(wdVal * Math.PI) * bobVal * 0.8;
    g.position.y -= Math.abs(Math.cos(wdVal * Math.PI)) * bobVal * 1.6;
    g.rotation.z += Math.sin(wdVal * Math.PI) * bobVal * 1.2;
    g.rotation.x += Math.abs(Math.cos(wdVal * Math.PI - 0.2)) * bobVal * 1.5;
    if (isSwinging) {
      const p = swingPVal;
      const s = Math.sqrt(p);
      const f1 = Math.sin(s * Math.PI);
      const f2 = Math.sin(s * Math.PI * 2);
      const f = Math.sin(p * p * Math.PI);
      const f3 = Math.sin(p * Math.PI);
      g.position.x += -0.4 * f1;
      g.position.y += 0.2 * f2;
      g.position.z += -0.2 * f3;
      g.rotation.x += -f1 * 0.85;
      g.rotation.y += f1 * 0.7;
      g.rotation.z += -f * 0.35;
    }
  };

  // Player state
  const pos = new THREE.Vector3();
  const hit = (px: number, py: number, pz: number) => {
    const r = 0.3;
    for (let x = Math.floor(px - r); x <= Math.floor(px + r); x++) {
      for (let y = Math.floor(py); y <= Math.floor(py + 1.79); y++) {
        for (let z = Math.floor(pz - r); z <= Math.floor(pz + r); z++) {
          if (get(x, y, z)) return true;
        }
      }
    }
    return false;
  };
  const spawn = () => {
    let q = W / 2;
    while (hAt(q, W / 2) <= SEA && q < W - 10) q++;
    pos.set(q + 0.5, Math.max(hAt(q, W / 2), SEA) + 1.01, W / 2 + 0.5);
    let guard = 0;
    while (hit(pos.x, pos.y, pos.z) && guard++ < 20) {
      pos.y += 1;
    }
  };
  if (savedPos) {
    pos.set(savedPos.x, savedPos.y, savedPos.z);
  } else {
    spawn();
  }

  let vx = 0;
  let vy = 0;
  let vz = 0;
  let onGround = false;
  let yaw = savedPos?.yaw ?? 0;
  let pitch = savedPos?.pitch ?? 0;
  let wd = 0;
  let bob = 0;
  let fov = opt.fov;
  const keys: Record<string, boolean> = {};
  const joy = { x: 0, y: 0 };
  let active = false;
  let menuKind: 'title' | 'pause' | 'none' = 'title';
  let started = false;
  let mining = false;
  let mining2 = false;
  let placeCd = 0;
  let desktopFallbackMode = false;

  interface RigidBlock {
    mesh: THREE.Mesh;
    b: number;
    p: THREE.Vector3;
    q: THREE.Quaternion;
    v: THREE.Vector3;
    w: THREE.Vector3;
    sleeping: boolean;
    sleepT: number;
    wasWet: boolean;
    age: number;
  }

  const MAX_RIGID = LOW ? 110 : 180;
  const rigidBlocks: RigidBlock[] = [];

  const spawnRigidBlock = (
    b: number,
    p: THREE.Vector3,
    v: THREE.Vector3,
    q?: THREE.Quaternion,
    w?: THREE.Vector3,
  ) => {
    if (rigidBlocks.length >= MAX_RIGID) {
      const oldest = rigidBlocks.shift()!;
      scene.remove(oldest.mesh);
    }
    const mesh = new THREE.Mesh(blockGeo, physT[b] || physT[1]);
    mesh.position.copy(p);
    if (q) mesh.quaternion.copy(q);
    scene.add(mesh);
    rigidBlocks.push({
      mesh,
      b,
      p: p.clone(),
      q: q ? q.clone() : new THREE.Quaternion(),
      v: v.clone(),
      w: w
        ? w.clone()
        : new THREE.Vector3(
            (Math.random() - 0.5) * 4.5,
            (Math.random() - 0.5) * 3.5,
            (Math.random() - 0.5) * 4.5,
          ),
      sleeping: false,
      sleepT: 0,
      wasWet: false,
      age: 0,
    });
  };

  const wakeNear = (wx: number, wy: number, wz: number, radius = 2.4) => {
    const r2 = radius * radius;
    for (const B of rigidBlocks) {
      const dx = B.p.x - wx;
      const dy = B.p.y - wy;
      const dz = B.p.z - wz;
      if (dx * dx + dy * dy + dz * dz <= r2) {
        B.sleeping = false;
        B.sleepT = 0;
      }
    }
  };

  type RayHit =
    | {
        kind: 'voxel';
        x: number;
        y: number;
        z: number;
        nx: number;
        ny: number;
        nz: number;
        dist: number;
      }
    | {
        kind: 'rigid';
        rb: RigidBlock;
        nx: number;
        ny: number;
        nz: number;
        dist: number;
      };

  const _rayInvQ = new THREE.Quaternion();
  const _rayLo = new THREE.Vector3();
  const _rayLd = new THREE.Vector3();
  const _rayLn = new THREE.Vector3();
  const _rayWn = new THREE.Vector3();

  const raycast = (o: THREE.Vector3, d: THREE.Vector3, max: number): RayHit | null => {
    let best: RayHit | null = null;
    let bestDist = max;

    // 1. Voxel grid DDA
    let x = Math.floor(o.x);
    let y = Math.floor(o.y);
    let z = Math.floor(o.z);
    const sx = Math.sign(d.x);
    const sy = Math.sign(d.y);
    const sz = Math.sign(d.z);
    const dx = d.x ? Math.abs(1 / d.x) : Infinity;
    const dy = d.y ? Math.abs(1 / d.y) : Infinity;
    const dz = d.z ? Math.abs(1 / d.z) : Infinity;
    let tx = d.x > 0 ? (x + 1 - o.x) * dx : d.x < 0 ? (o.x - x) * dx : Infinity;
    let ty = d.y > 0 ? (y + 1 - o.y) * dy : d.y < 0 ? (o.y - y) * dy : Infinity;
    let tz = d.z > 0 ? (z + 1 - o.z) * dz : d.z < 0 ? (o.z - z) * dz : Infinity;
    let t = 0;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    while (t <= bestDist) {
      if (get(x, y, z)) {
        best = { kind: 'voxel', x, y, z, nx, ny, nz, dist: t };
        bestDist = t;
        break;
      }
      if (tx < ty && tx < tz) {
        x += sx;
        t = tx;
        tx += dx;
        nx = -sx;
        ny = nz = 0;
      } else if (ty < tz) {
        y += sy;
        t = ty;
        ty += dy;
        ny = -sy;
        nx = nz = 0;
      } else {
        z += sz;
        t = tz;
        tz += dz;
        nz = -sz;
        nx = ny = 0;
      }
    }

    // 2. Oriented off-grid rigid blocks
    for (const B of rigidBlocks) {
      if (B.p.distanceToSquared(o) > (bestDist + 1.2) * (bestDist + 1.2)) continue;
      _rayInvQ.copy(B.q).invert();
      _rayLo.copy(o).sub(B.p).applyQuaternion(_rayInvQ);
      _rayLd.copy(d).applyQuaternion(_rayInvQ);

      let tMin = 0;
      let tMax = bestDist;
      let hitAxis = -1;
      let hitSign = 0;
      let missed = false;

      for (let a = 0; a < 3; a++) {
        const orig = _rayLo.getComponent(a);
        const dirC = _rayLd.getComponent(a);
        if (Math.abs(dirC) < 1e-8) {
          if (orig < -0.5 || orig > 0.5) {
            missed = true;
            break;
          }
        } else {
          let t1 = (-0.5 - orig) / dirC;
          let t2 = (0.5 - orig) / dirC;
          let sign = -1;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
            sign = 1;
          }
          if (t1 > tMin) {
            tMin = t1;
            hitAxis = a;
            hitSign = sign;
          }
          if (t2 < tMax) {
            tMax = t2;
          }
          if (tMin > tMax) {
            missed = true;
            break;
          }
        }
      }

      if (!missed && hitAxis >= 0 && tMin < bestDist) {
        _rayLn.set(0, 0, 0);
        _rayLn.setComponent(hitAxis, hitSign);
        _rayWn.copy(_rayLn).applyQuaternion(B.q).normalize();
        bestDist = tMin;
        best = {
          kind: 'rigid',
          rb: B,
          nx: _rayWn.x,
          ny: _rayWn.y,
          nz: _rayWn.z,
          dist: tMin,
        };
      }
    }

    return best;
  };

  // Actions
  let swinging = false;
  let swingP = 0;
  let swingDur = 0.3;
  let target: RayHit | null = null;
  let bt = 0;
  let bk = '';

  interface Particle {
    m: THREE.Mesh;
    v: THREE.Vector3;
    life: number;
  }
  const parts: Particle[] = [];
  const burst = (x: number, y: number, z: number, b: number) => {
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(
        particleGeo,
        new THREE.MeshBasicMaterial({ color: PC[b] }),
      );
      m.position.set(
        x + 0.2 + Math.random() * 0.6,
        y + 0.2 + Math.random() * 0.6,
        z + 0.2 + Math.random() * 0.6,
      );
      scene.add(m);
      parts.push({
        m,
        v: new THREE.Vector3(
          (Math.random() - 0.5) * 3,
          Math.random() * 3,
          (Math.random() - 0.5) * 3,
        ),
        life: 0.7 + Math.random() * 0.4,
      });
    }
  };
  const startSwing = (d = 0.3) => {
    if (!swinging) {
      swinging = true;
      swingP = 0;
      swingDur = d;
    }
  };
  const place = () => {
    startSwing(0.25);
    if (!hold || !target) return;

    if (target.kind === 'rigid') {
      const pNew = target.rb.p
        .clone()
        .addScaledVector(new THREE.Vector3(target.nx, target.ny, target.nz), 1.02);
      const r = 0.35;
      if (
        pNew.x - 0.5 < pos.x + r &&
        pNew.x + 0.5 > pos.x - r &&
        pNew.y - 0.5 < pos.y + 1.8 &&
        pNew.y + 0.5 > pos.y &&
        pNew.z - 0.5 < pos.z + r &&
        pNew.z + 0.5 > pos.z - r
      ) {
        return;
      }
      target.rb.sleeping = false;
      target.rb.sleepT = 0;
      spawnRigidBlock(
        hold,
        pNew,
        new THREE.Vector3(target.nx * 0.8, 0.4, target.nz * 0.8),
        target.rb.q,
      );
      return;
    }

    const x = target.x + target.nx;
    const y = target.y + target.ny;
    const z = target.z + target.nz;
    if (!inb(x, y, z) || get(x, y, z)) return;
    const r = 0.3;
    if (
      x < pos.x + r &&
      x + 1 > pos.x - r &&
      y < pos.y + 1.8 &&
      y + 1 > pos.y &&
      z < pos.z + r &&
      z + 1 > pos.z - r
    ) {
      return;
    }
    put(x, y, z, hold);
    wPoke(x, y, z);
    wakeNear(x + 0.5, y + 0.5, z + 0.5, 2.2);
    rebuild();
  };

  // Clouds & Godrays
  let cs = QT[ql].cs;
  const rt = new THREE.WebGLRenderTarget(2, 2);
  scene.background = rt.texture;
  const cu = {
    cq: { value: QT[ql].cl },
    time: cuTime,
    inv: { value: camera.projectionMatrixInverse },
    cam: { value: camera.matrixWorld },
  };
  const cloudScene = new THREE.Scene();
  const cloudCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: cu,
    depthTest: false,
    depthWrite: false,
    vertexShader:
      'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `precision highp float;varying vec2 u;uniform float time;uniform mat4 inv,cam;
#define STEPS 32
uniform float cq;
float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float no(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
float dens(vec3 p,bool fine){float y=(p.y-100.)/60.;if(y<0.||y>1.)return 0.;vec3 q=(p+vec3(time*3.,0.,time))*.014;
float f=.55*no(q)+.27*no(q*2.03)+.13*no(q*4.01);if(fine)f+=.065*no(q*8.1)+.035*no(q*17.);else f+=.05;
return clamp((f*smoothstep(0.,.12,y)*smoothstep(1.,.35,y)-.43)*4.,0.,1.);}
void main(){vec4 v=inv*vec4(u*2.-1.,1.,1.);vec3 d=normalize(mat3(cam)*(v.xyz/v.w)),sun=normalize(vec3(-.45,.6,.35));
float mu=max(dot(d,sun),0.);vec3 sky=mix(vec3(.72,.83,.95),vec3(.22,.45,.86),pow(max(d.y,0.),.55));
sky+=vec3(1.,.9,.7)*(pow(mu,900.)*1.5+pow(mu,12.)*.18);
if(d.y>.02){float a=100./d.y,len=min(60./d.y,320.),st=len/cq,T=1.;vec3 col=vec3(0.);
float t=a+st*fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
for(int i=0;i<STEPS;i++){if(float(i)>=cq)break;vec3 p=d*t;float k=dens(p,true);if(k>.01){float s=0.;for(int j=1;j<4;j++)s+=dens(p+sun*float(j)*8.,false);
float lt=exp(-s*.9),y=(p.y-100.)/60.;vec3 c=mix(vec3(.48,.56,.72),vec3(.78,.82,.9),y)+vec3(1.,.94,.82)*lt*(.45+pow(mu,6.)*.7);
float al=1.-exp(-k*st*.11);col+=T*al*c;T*=1.-al;if(T<.03)break;}t+=st;}
float fade=smoothstep(.02,.22,d.y);sky=mix(sky,sky*T+col,fade);}
gl_FragColor=vec4(sky,1.);}`,
  });
  cloudScene.add(new THREE.Mesh(quadGeo, cloudMat));

  const depthT = new THREE.DepthTexture(2, 2);
  depthT.type = THREE.UnsignedIntType;
  const scr = new THREE.WebGLRenderTarget(2, 2, { depthTexture: depthT });
  const gr = {
    c: { value: scr.texture },
    d: { value: depthT },
    sun: { value: new THREE.Vector2() },
    k: { value: 0 },
    asp: { value: 1 },
    gN: { value: Math.max(1, QT[ql].gr) },
  };
  const postScene = new THREE.Scene();
  const postMat = new THREE.ShaderMaterial({
    uniforms: gr,
    depthTest: false,
    depthWrite: false,
    vertexShader:
      'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `precision highp float;varying vec2 u;uniform sampler2D c,d;uniform vec2 sun;uniform float k,asp;
#define N 32
uniform float gN;
void main(){vec3 col=texture2D(c,u).rgb;if(k>.01){vec2 st=(sun-u)/gN,p=u+st*fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);float a=0.,w=1.;
for(int i=0;i<N;i++){if(float(i)>=gN)break;a+=step(.99999,texture2D(d,p).x)*w*smoothstep(.5,0.,length((p-sun)*vec2(asp,1.)));p+=st;w*=.97;}
col+=vec3(1.,.87,.58)*a/gN*k*1.9;}gl_FragColor=vec4(col,1.);}`,
  });
  postScene.add(new THREE.Mesh(quadGeo, postMat));

  const SUN = new THREE.Vector3(-0.45, 0.6, 0.35).normalize();
  const sv3 = new THREE.Vector3();
  const fw = new THREE.Vector3();

  const resize = () => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const maxPr = isSoftwareGl ? 1 : LOW ? 1.25 : 1.5;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPr) * QT[ql].pr);
    renderer.setSize(w, h, false);
    rt.setSize(Math.ceil(w * cs), Math.ceil(h * cs));
    const pr = renderer.getPixelRatio();
    scr.setSize(Math.floor(w * pr), Math.floor(h * pr));
    gr.asp.value = w / h;
    camera.aspect = hc.aspect = w / h;
    camera.updateProjectionMatrix();
    hc.updateProjectionMatrix();
  };
  resize();

  // Structural collapse + off-grid rigid body physics
  interface FallingGroup {
    g: THREE.Group;
    P: THREE.Vector3;
    T: THREE.Vector3;
    vT: THREE.Vector3;
    axis: THREE.Vector3;
    th: number;
    om: number;
    hinge: boolean;
    dropHinge: boolean;
    h: number;
    ms: { b: number; l: THREE.Vector3 }[];
    age: number;
  }

  const groups: FallingGroup[] = [];
  const tv = new THREE.Vector3();

  const explore = (i0: number): number[] | null => {
    const L = W * W;
    const list: number[] = [];
    let sp = 0;
    let gnd = false;
    stk[sp++] = i0;
    seen[i0] = evt;
    while (sp > 0) {
      const i = stk[--sp];
      list.push(i);
      const y = (i / L) | 0;
      const r = i - y * L;
      const z = (r / W) | 0;
      const x = r - z * W;
      if (
        y === 0 ||
        x === 0 ||
        z === 0 ||
        x === W - 1 ||
        z === W - 1 ||
        list.length > 2500
      ) {
        gnd = true;
        break;
      }
      const m = blocks[i] === 7 ? 6 : 1;
      if (m === 6 && y > 0) {
        const bb = blocks[i - L];
        if (bb > 0 && bb < 6) {
          gnd = true;
          break;
        }
      }
      let j: number;
      if (y < H - 1) {
        j = i + L;
        if (blocks[j] >= m && seen[j] !== evt) {
          seen[j] = evt;
          stk[sp++] = j;
        }
      }
      j = i + 1;
      if (blocks[j] >= m && seen[j] !== evt) {
        seen[j] = evt;
        stk[sp++] = j;
      }
      j = i - 1;
      if (blocks[j] >= m && seen[j] !== evt) {
        seen[j] = evt;
        stk[sp++] = j;
      }
      j = i + W;
      if (blocks[j] >= m && seen[j] !== evt) {
        seen[j] = evt;
        stk[sp++] = j;
      }
      j = i - W;
      if (blocks[j] >= m && seen[j] !== evt) {
        seen[j] = evt;
        stk[sp++] = j;
      }
      j = i - L;
      if (blocks[j] >= m && seen[j] !== evt) {
        seen[j] = evt;
        stk[sp++] = j;
      }
    }
    return gnd ? null : list;
  };

  const spawnFall = (list: number[]) => {
    const L = W * W;
    const bl: { x: number; y: number; z: number; b: number }[] = [];
    let mnx = 1e9;
    let mxx = -1e9;
    let mny = 1e9;
    let mxy = -1e9;
    let mnz = 1e9;
    let mxz = -1e9;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const i of list) {
      const y = (i / L) | 0;
      const r = i - y * L;
      const z = (r / W) | 0;
      const x = r - z * W;
      const q = { x: x + ox, y: y - OY, z: z + oz, b: blocks[i] };
      bl.push(q);
      mnx = Math.min(mnx, q.x);
      mxx = Math.max(mxx, q.x);
      mny = Math.min(mny, q.y);
      mxy = Math.max(mxy, q.y);
      mnz = Math.min(mnz, q.z);
      mxz = Math.max(mxz, q.z);
      sx += q.x + 0.5;
      sy += q.y + 0.5;
      sz += q.z + 0.5;
    }
    for (const q of bl) {
      put(q.x, q.y, q.z, 0);
      wPoke(q.x, q.y, q.z);
    }
    dirty = true;
    const n = bl.length;
    if (n === 1) {
      const q = bl[0];
      spawnRigidBlock(
        q.b,
        new THREE.Vector3(q.x + 0.5, q.y + 0.5, q.z + 0.5),
        new THREE.Vector3(
          (Math.random() - 0.5) * 0.8,
          0.15,
          (Math.random() - 0.5) * 0.8,
        ),
        undefined,
        new THREE.Vector3(
          (Math.random() - 0.5) * 2.2,
          (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.5) * 2.2,
        ),
      );
      return;
    }
    const h = mxy - mny + 1;
    const span = Math.max(mxx - mnx, mxz - mnz) + 1;
    const dxv = sx / n - pos.x;
    const dzv = sz / n - pos.z;
    let dx = 0;
    let dz = 0;
    if (Math.abs(dxv) > Math.abs(dzv)) {
      dx = Math.sign(dxv);
      dz = 0;
    } else {
      dx = 0;
      dz = Math.sign(dzv) || 1;
    }
    const touchesBelow = bl.some(
      (q) => q.y === mny && get(q.x, mny - 1, q.z) > 0,
    );
    const nearGround = bl.some(
      (q) => q.y === mny && get(q.x, mny - 2, q.z) > 0,
    );
    const hinge = h >= 3 && span <= 5 && (touchesBelow || nearGround);
    const dropHinge = hinge && !touchesBelow;
    const P = new THREE.Vector3();
    if (hinge) {
      let bx0 = 1e9;
      let bx1 = -1e9;
      let bz0 = 1e9;
      let bz1 = -1e9;
      for (const q of bl) {
        if (q.y === mny) {
          bx0 = Math.min(bx0, q.x);
          bx1 = Math.max(bx1, q.x);
          bz0 = Math.min(bz0, q.z);
          bz1 = Math.max(bz1, q.z);
        }
      }
      P.y = mny;
      if (dx) {
        P.x = dx > 0 ? bx1 + 1 : bx0;
        P.z = (bz0 + bz1 + 1) / 2;
      } else {
        P.z = dz > 0 ? bz1 + 1 : bz0;
        P.x = (bx0 + bx1 + 1) / 2;
      }
    } else {
      P.set(sx / n, sy / n, sz / n);
    }
    const axis = hinge
      ? new THREE.Vector3(dz, 0, -dx)
      : new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
    const g = new THREE.Group();
    g.position.copy(P);
    scene.add(g);
    const ms = bl.map((q) => {
      const m = new THREE.Mesh(blockGeo, physT[q.b] || physT[1]);
      m.position.set(q.x + 0.5 - P.x, q.y + 0.5 - P.y, q.z + 0.5 - P.z);
      g.add(m);
      return { b: q.b, l: m.position.clone() };
    });
    groups.push({
      g,
      P,
      T: new THREE.Vector3(),
      vT: hinge ? new THREE.Vector3() : new THREE.Vector3(dx * 1.1, 1.2, dz * 1.1),
      axis,
      th: hinge ? 0.04 : 0,
      om: hinge ? 0.25 : (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 1.3),
      hinge,
      dropHinge,
      h,
      ms,
      age: 0,
    });
  };

  const detachAround = (x: number, y: number, z: number) => {
    evt++;
    const comps: number[][] = [];
    for (const d of D6) {
      const a = x + d[0];
      const b = y + d[1];
      const c = z + d[2];
      if (!inb(a, b, c)) continue;
      const i = idx(a, b, c);
      if (!blocks[i] || seen[i] === evt) continue;
      const resList = explore(i);
      if (resList) comps.push(resList);
    }
    for (const l of comps) spawnFall(l);
  };

  const _shatterQ = new THREE.Quaternion();
  const _shatterW = new THREE.Vector3();
  const shatter = (G: FallingGroup) => {
    _shatterQ.setFromAxisAngle(G.axis, G.th);
    _shatterW.copy(G.axis).multiplyScalar(G.om);
    for (const m of G.ms) {
      const r = m.l.clone().applyAxisAngle(G.axis, G.th);
      const wp = r.clone().add(G.P).add(G.T);
      const v = new THREE.Vector3()
        .crossVectors(_shatterW, r)
        .add(G.vT)
        .multiplyScalar(G.hinge ? 0.45 : 0.6);
      v.x += (Math.random() - 0.5) * 1.8;
      v.z += (Math.random() - 0.5) * 1.8;
      v.y += Math.random() * 1.2;
      const wSpin = _shatterW
        .clone()
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 2.5,
            (Math.random() - 0.5) * 2.5,
            (Math.random() - 0.5) * 2.5,
          ),
        );
      spawnRigidBlock(m.b, wp, v, _shatterQ, wSpin);
    }
    for (let k = 0; k < Math.min(4, G.ms.length); k++) {
      const m = G.ms[(Math.random() * G.ms.length) | 0];
      const wp = m.l.clone().applyAxisAngle(G.axis, G.th).add(G.P).add(G.T);
      burst(Math.floor(wp.x), Math.floor(wp.y), Math.floor(wp.z), m.b);
    }
    scene.remove(G.g);
  };

  const stepGroups = (dt: number) => {
    for (let gi = groups.length - 1; gi >= 0; gi--) {
      const G = groups[gi];
      const n = Math.max(1, Math.ceil(dt / 0.012));
      const hh = dt / n;
      let hasHit = false;
      for (let s = 0; s < n && !hasHit; s++) {
        if (G.hinge) {
          G.om += (30 / G.h) * Math.sin(G.th) * hh;
          G.th += G.om * hh;
          if (G.dropHinge) {
            G.vT.y -= 24 * hh;
            G.T.addScaledVector(G.vT, hh);
          }
        } else {
          G.vT.y -= 24 * hh;
          G.T.addScaledVector(G.vT, hh);
          G.th += G.om * hh;
        }
        for (const m of G.ms) {
          tv.copy(m.l).applyAxisAngle(G.axis, G.th).add(G.P).add(G.T);
          if (
            get(Math.floor(tv.x), Math.floor(tv.y), Math.floor(tv.z)) ||
            tv.y < -OY + 0.2
          ) {
            hasHit = true;
            break;
          }
        }
        if (G.hinge && G.th > 1.45) hasHit = true;
      }
      G.age += dt;
      if (hasHit || G.age > 8) {
        shatter(G);
        groups.splice(gi, 1);
      } else {
        G.g.position.copy(G.P).add(G.T);
        G.g.quaternion.setFromAxisAngle(G.axis, G.th);
      }
    }
  };

  // Pre-allocated rigid-body solver scratch buffers (zero GC per frame)
  const CUBE_SAMPLES = [
    new THREE.Vector3(-0.5, -0.5, -0.5),
    new THREE.Vector3(0.5, -0.5, -0.5),
    new THREE.Vector3(-0.5, 0.5, -0.5),
    new THREE.Vector3(0.5, 0.5, -0.5),
    new THREE.Vector3(-0.5, -0.5, 0.5),
    new THREE.Vector3(0.5, -0.5, 0.5),
    new THREE.Vector3(-0.5, 0.5, 0.5),
    new THREE.Vector3(0.5, 0.5, 0.5),
    new THREE.Vector3(-0.5, 0, 0),
    new THREE.Vector3(0.5, 0, 0),
    new THREE.Vector3(0, -0.5, 0),
    new THREE.Vector3(0, 0.5, 0),
    new THREE.Vector3(0, 0, -0.5),
    new THREE.Vector3(0, 0, 0.5),
  ];
  const BLOCK_DENSITY: Record<number, number> = {
    1: 1.55,
    2: 1.5,
    3: 2.35,
    4: 0.62,
    5: 3.0,
    6: 0.65,
    7: 0.42,
  };

  interface TerrainContact {
    r: THREE.Vector3;
    n: THREE.Vector3;
    pen: number;
  }
  const tContacts: TerrainContact[] = Array.from({ length: 14 }, () => ({
    r: new THREE.Vector3(),
    n: new THREE.Vector3(),
    pen: 0,
  }));

  const _dq = new THREE.Quaternion();
  const _rWorld = new THREE.Vector3();
  const _wp = new THREE.Vector3();
  const _vcp = new THREE.Vector3();
  const _wxR = new THREE.Vector3();
  const _rn = new THREE.Vector3();
  const _vt = new THREE.Vector3();
  const _tDir = new THREE.Vector3();
  const _rt = new THREE.Vector3();
  const _imp = new THREE.Vector3();
  const _bestN = new THREE.Vector3();

  // OBB SAT scratch buffers
  const _axA = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const _axB = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const _R = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const _AbsR = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const _tVec = new THREE.Vector3();
  const _tA = [0, 0, 0];
  const _tB = [0, 0, 0];
  const _satAxis = new THREE.Vector3();
  const _satBestN = new THREE.Vector3();
  const _satC = new THREE.Vector3();
  const _satInvQ = new THREE.Quaternion();
  const _satLocal = new THREE.Vector3();
  const _satContact = new THREE.Vector3();
  const _rA = new THREE.Vector3();
  const _rB = new THREE.Vector3();
  const _vAcp = new THREE.Vector3();
  const _vBcp = new THREE.Vector3();
  const _vRel = new THREE.Vector3();
  const _rnA = new THREE.Vector3();
  const _rnB = new THREE.Vector3();
  const _rtA = new THREE.Vector3();
  const _rtB = new THREE.Vector3();

  const applyTerrainContacts = (B: RigidBlock, count: number) => {
    const invM = 1;
    const invI = 6; // Unit cube: I = 1/6 * m * s^2
    const restBase = B.b === 7 ? 0.06 : B.b === 3 ? 0.24 : 0.16;
    const mu = 0.65;
    const iters = count > 1 ? 2 : 1;

    for (let it = 0; it < iters; it++) {
      for (let c = 0; c < count; c++) {
        const ct = tContacts[c];
        _wxR.crossVectors(B.w, ct.r);
        _vcp.copy(B.v).add(_wxR);
        const vn = _vcp.dot(ct.n);
        if (vn < 0) {
          const e = vn < -1.6 ? restBase : 0;
          _rn.crossVectors(ct.r, ct.n);
          const denom = invM + invI * _rn.lengthSq();
          const jn = (-(1 + e) * vn) / denom / (count > 2 ? 1.35 : 1);
          _imp.copy(ct.n).multiplyScalar(jn);
          B.v.addScaledVector(_imp, invM);
          _wxR.crossVectors(ct.r, _imp);
          B.w.addScaledVector(_wxR, invI);

          // Coulomb friction
          _wxR.crossVectors(B.w, ct.r);
          _vcp.copy(B.v).add(_wxR);
          const vn2 = _vcp.dot(ct.n);
          _vt.copy(_vcp).addScaledVector(ct.n, -vn2);
          const vtLenSq = _vt.lengthSq();
          if (vtLenSq > 1e-6) {
            _tDir.copy(_vt).multiplyScalar(1 / Math.sqrt(vtLenSq));
            _rt.crossVectors(ct.r, _tDir);
            const denomT = invM + invI * _rt.lengthSq();
            const jtMax = mu * jn;
            const jt = Math.max(
              -jtMax,
              Math.min(jtMax, -_vcp.dot(_tDir) / denomT),
            );
            _imp.copy(_tDir).multiplyScalar(jt);
            B.v.addScaledVector(_imp, invM);
            _wxR.crossVectors(ct.r, _imp);
            B.w.addScaledVector(_wxR, invI);
          }
        }
      }
    }

    // Positional projection (use max penetration per normal direction to avoid over-pushing)
    let maxPen = 0;
    let maxIdx = -1;
    for (let c = 0; c < count; c++) {
      if (tContacts[c].pen > maxPen) {
        maxPen = tContacts[c].pen;
        maxIdx = c;
      }
    }
    if (maxIdx >= 0 && maxPen > 0.002) {
      B.p.addScaledVector(tContacts[maxIdx].n, (maxPen - 0.002) * 0.52);
    }
  };

  const resolveRigidPair = (A: RigidBlock, B: RigidBlock) => {
    _tVec.copy(B.p).sub(A.p);
    if (_tVec.lengthSq() > 3.1) return;
    if (A.sleeping && B.sleeping) return;

    _axA[0].set(1, 0, 0).applyQuaternion(A.q);
    _axA[1].set(0, 1, 0).applyQuaternion(A.q);
    _axA[2].set(0, 0, 1).applyQuaternion(A.q);

    _axB[0].set(1, 0, 0).applyQuaternion(B.q);
    _axB[1].set(0, 1, 0).applyQuaternion(B.q);
    _axB[2].set(0, 0, 1).applyQuaternion(B.q);

    for (let i = 0; i < 3; i++) {
      _tA[i] = _tVec.dot(_axA[i]);
      _tB[i] = _tVec.dot(_axB[i]);
      for (let j = 0; j < 3; j++) {
        _R[i][j] = _axA[i].dot(_axB[j]);
        _AbsR[i][j] = Math.abs(_R[i][j]) + 1e-5;
      }
    }

    const h = 0.5;
    let minOverlap = 1e9;
    let bestIdx = -1;

    // 3 axes of A
    for (let i = 0; i < 3; i++) {
      const ra = h;
      const rb = h * (_AbsR[i][0] + _AbsR[i][1] + _AbsR[i][2]);
      const overlap = ra + rb - Math.abs(_tA[i]);
      if (overlap < 0) return;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestIdx = i;
        _satBestN.copy(_axA[i]);
      }
    }

    // 3 axes of B
    for (let j = 0; j < 3; j++) {
      const ra = h * (_AbsR[0][j] + _AbsR[1][j] + _AbsR[2][j]);
      const rb = h;
      const overlap = ra + rb - Math.abs(_tB[j]);
      if (overlap < 0) return;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestIdx = 3 + j;
        _satBestN.copy(_axB[j]);
      }
    }

    // 9 cross-product edge axes
    for (let i = 0; i < 3; i++) {
      const i1 = (i + 1) % 3;
      const i2 = (i + 2) % 3;
      for (let j = 0; j < 3; j++) {
        const j1 = (j + 1) % 3;
        const j2 = (j + 2) % 3;
        _satAxis.crossVectors(_axA[i], _axB[j]);
        const lenSq = _satAxis.lengthSq();
        if (lenSq < 1e-5) continue;
        const len = Math.sqrt(lenSq);
        const ra = h * (_AbsR[i1][j] + _AbsR[i2][j]);
        const rb = h * (_AbsR[i][j1] + _AbsR[i][j2]);
        const dist = Math.abs(_tA[i2] * _R[i1][j] - _tA[i1] * _R[i2][j]);
        const overlap = (ra + rb - dist) / len;
        if (overlap < 0) return;
        if (overlap * 1.04 < minOverlap) {
          minOverlap = overlap;
          bestIdx = 6 + i * 3 + j;
          _satBestN.copy(_satAxis).multiplyScalar(1 / len);
        }
      }
    }

    if (bestIdx < 0) return;
    if (_satBestN.dot(_tVec) < 0) _satBestN.negate();

    // Wake sleeping partner only on meaningful impact or separation
    if (A.sleeping || B.sleeping) {
      const relSpeedSq = _vRel.copy(B.v).sub(A.v).lengthSq();
      if (relSpeedSq > 0.12 || minOverlap > 0.04) {
        A.sleeping = false;
        A.sleepT = 0;
        B.sleeping = false;
        B.sleepT = 0;
      } else {
        return;
      }
    }

    // Contact manifold point estimation (average penetrating corners for flat stability)
    _satContact.set(0, 0, 0);
    let cpCount = 0;
    if (bestIdx < 3) {
      _satInvQ.copy(A.q).invert();
      for (let k = 0; k < 8; k++) {
        _satC.copy(CUBE_SAMPLES[k]).applyQuaternion(B.q).add(B.p);
        _satLocal.copy(_satC).sub(A.p).applyQuaternion(_satInvQ);
        if (
          Math.abs(_satLocal.x) <= 0.56 &&
          Math.abs(_satLocal.y) <= 0.56 &&
          Math.abs(_satLocal.z) <= 0.56
        ) {
          _satContact.add(_satC);
          cpCount++;
        }
      }
    } else if (bestIdx < 6) {
      _satInvQ.copy(B.q).invert();
      for (let k = 0; k < 8; k++) {
        _satC.copy(CUBE_SAMPLES[k]).applyQuaternion(A.q).add(A.p);
        _satLocal.copy(_satC).sub(B.p).applyQuaternion(_satInvQ);
        if (
          Math.abs(_satLocal.x) <= 0.56 &&
          Math.abs(_satLocal.y) <= 0.56 &&
          Math.abs(_satLocal.z) <= 0.56
        ) {
          _satContact.add(_satC);
          cpCount++;
        }
      }
    }
    if (cpCount > 0) {
      _satContact.multiplyScalar(1 / cpCount);
    } else {
      _satContact.copy(A.p).add(B.p).multiplyScalar(0.5);
    }

    // Positional separation
    const sep = Math.max(0, minOverlap - 0.002) * 0.45;
    A.p.addScaledVector(_satBestN, -sep);
    B.p.addScaledVector(_satBestN, sep);

    // Rigid-body normal + Coulomb friction impulse
    _rA.copy(_satContact).sub(A.p);
    _rB.copy(_satContact).sub(B.p);
    _wxR.crossVectors(A.w, _rA);
    _vAcp.copy(A.v).add(_wxR);
    _wxR.crossVectors(B.w, _rB);
    _vBcp.copy(B.v).add(_wxR);
    _vRel.copy(_vBcp).sub(_vAcp);

    const vn = _vRel.dot(_satBestN);
    if (vn >= 0) return;

    const invM = 1;
    const invI = 6;
    const e = vn < -1.5 ? 0.16 : 0;
    _rnA.crossVectors(_rA, _satBestN);
    _rnB.crossVectors(_rB, _satBestN);
    const denom = 2 * invM + invI * (_rnA.lengthSq() + _rnB.lengthSq());
    const jn = (-(1 + e) * vn) / denom;

    _imp.copy(_satBestN).multiplyScalar(jn);
    A.v.addScaledVector(_imp, -invM);
    B.v.addScaledVector(_imp, invM);
    _wxR.crossVectors(_rA, _imp);
    A.w.addScaledVector(_wxR, -invI);
    _wxR.crossVectors(_rB, _imp);
    B.w.addScaledVector(_wxR, invI);

    // Friction
    _wxR.crossVectors(A.w, _rA);
    _vAcp.copy(A.v).add(_wxR);
    _wxR.crossVectors(B.w, _rB);
    _vBcp.copy(B.v).add(_wxR);
    _vRel.copy(_vBcp).sub(_vAcp);
    const vn2 = _vRel.dot(_satBestN);
    _vt.copy(_vRel).addScaledVector(_satBestN, -vn2);
    const vtLenSq = _vt.lengthSq();
    if (vtLenSq > 1e-6) {
      _tDir.copy(_vt).multiplyScalar(1 / Math.sqrt(vtLenSq));
      _rtA.crossVectors(_rA, _tDir);
      _rtB.crossVectors(_rB, _tDir);
      const denomT = 2 * invM + invI * (_rtA.lengthSq() + _rtB.lengthSq());
      const mu = 0.6;
      const jt = Math.max(
        -mu * jn,
        Math.min(mu * jn, -_vRel.dot(_tDir) / denomT),
      );
      _imp.copy(_tDir).multiplyScalar(jt);
      A.v.addScaledVector(_imp, -invM);
      B.v.addScaledVector(_imp, invM);
      _wxR.crossVectors(_rA, _imp);
      A.w.addScaledVector(_wxR, -invI);
      _wxR.crossVectors(_rB, _imp);
      B.w.addScaledVector(_wxR, invI);
    }
  };

  const stepRigidBlocks = (dt: number) => {
    const substeps = Math.min(4, Math.max(1, Math.ceil(dt / 0.01)));
    const h = dt / substeps;

    for (let s = 0; s < substeps; s++) {
      // 1. Integrate & collide against voxel terrain + water
      for (let i = rigidBlocks.length - 1; i >= 0; i--) {
        const B = rigidBlocks[i];
        if (s === 0) B.age += dt;
        if (B.p.y < -OY - 8) {
          scene.remove(B.mesh);
          rigidBlocks.splice(i, 1);
          continue;
        }
        if (B.sleeping) continue;

        B.v.y -= 24 * h;

        // Water buoyancy & hydrodynamic drag
        const wTopY = wSurf(
          Math.floor(B.p.x),
          Math.floor(B.p.y + 0.5),
          Math.floor(B.p.z),
        );
        const sub = Math.max(0, Math.min(1, wTopY - (B.p.y - 0.5)));
        if (sub > 0) {
          if (!B.wasWet && B.v.y < -3.5) {
            burst(Math.floor(B.p.x), Math.floor(wTopY - 0.1), Math.floor(B.p.z), 8);
          }
          B.wasWet = true;
          const density = BLOCK_DENSITY[B.b] ?? 1.5;
          B.v.y += (24 / density) * sub * h;
          const linDrag = Math.exp(-3.8 * sub * h);
          const angDrag = Math.exp(-4.5 * sub * h);
          B.v.multiplyScalar(linDrag);
          B.w.multiplyScalar(angDrag);
          if (density < 1 && sub > 0.1 && sub < 0.95) {
            B.w.x += Math.sin(waterU.gt.value * 2.1 + B.p.x) * 0.45 * h;
            B.w.z += Math.cos(waterU.gt.value * 1.8 + B.p.z) * 0.45 * h;
          }
        } else {
          B.wasWet = false;
        }

        B.p.addScaledVector(B.v, h);

        // Quaternion integration
        const wLenSq = B.w.lengthSq();
        if (wLenSq > 1e-10) {
          _dq.set(
            0.5 * h * B.w.x,
            0.5 * h * B.w.y,
            0.5 * h * B.w.z,
            0,
          );
          _dq.multiply(B.q);
          B.q.x += _dq.x;
          B.q.y += _dq.y;
          B.q.z += _dq.z;
          B.q.w += _dq.w;
          B.q.normalize();
        }

        // Terrain 14-point contact check (8 corners + 6 face centers)
        let contactCount = 0;
        for (let k = 0; k < 14; k++) {
          _rWorld.copy(CUBE_SAMPLES[k]).applyQuaternion(B.q);
          _wp.copy(B.p).add(_rWorld);
          const vx = Math.floor(_wp.x);
          const vy = Math.floor(_wp.y);
          const vz = Math.floor(_wp.z);

          if (vy < -OY) {
            const ct = tContacts[contactCount++];
            ct.r.copy(_rWorld);
            ct.n.set(0, 1, 0);
            ct.pen = -OY - _wp.y;
            continue;
          }

          if (!get(vx, vy, vz)) continue;

          let bestPen = 1e9;
          let found = false;
          _bestN.set(0, 1, 0);

          if (!get(vx, vy + 1, vz)) {
            const d = vy + 1 - _wp.y;
            if (d < bestPen) {
              bestPen = d;
              _bestN.set(0, 1, 0);
              found = true;
            }
          }
          if (!get(vx, vy - 1, vz)) {
            const d = _wp.y - vy;
            if (d < bestPen) {
              bestPen = d;
              _bestN.set(0, -1, 0);
              found = true;
            }
          }
          if (!get(vx + 1, vy, vz)) {
            const d = vx + 1 - _wp.x;
            if (d < bestPen) {
              bestPen = d;
              _bestN.set(1, 0, 0);
              found = true;
            }
          }
          if (!get(vx - 1, vy, vz)) {
            const d = _wp.x - vx;
            if (d < bestPen) {
              bestPen = d;
              _bestN.set(-1, 0, 0);
              found = true;
            }
          }
          if (!get(vx, vy, vz + 1)) {
            const d = vz + 1 - _wp.z;
            if (d < bestPen) {
              bestPen = d;
              _bestN.set(0, 0, 1);
              found = true;
            }
          }
          if (!get(vx, vy, vz - 1)) {
            const d = _wp.z - vz;
            if (d < bestPen) {
              bestPen = d;
              _bestN.set(0, 0, -1);
              found = true;
            }
          }

          if (found && bestPen > 0) {
            const ct = tContacts[contactCount++];
            ct.r.copy(_rWorld);
            ct.n.copy(_bestN);
            ct.pen = bestPen;
          }
        }

        if (contactCount > 0) {
          applyTerrainContacts(B, contactCount);
          if (contactCount >= 3) {
            B.w.multiplyScalar(Math.exp(-5 * h));
          }
        }
      }

      // 2. Pairwise off-grid block-to-block OBB collisions
      const count = rigidBlocks.length;
      for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
          resolveRigidPair(rigidBlocks[i], rigidBlocks[j]);
        }
      }
    }

    // 3. Air damping, sleep detection, and mesh sync
    for (const B of rigidBlocks) {
      if (!B.sleeping) {
        B.v.multiplyScalar(Math.exp(-0.12 * dt));
        B.w.multiplyScalar(Math.exp(-0.45 * dt));

        const floatingLight =
          B.wasWet && (BLOCK_DENSITY[B.b] ?? 1.5) < 1;
        if (
          !floatingLight &&
          B.v.lengthSq() < 0.025 &&
          B.w.lengthSq() < 0.04
        ) {
          B.sleepT += dt;
          B.v.multiplyScalar(Math.exp(-6 * dt));
          B.w.multiplyScalar(Math.exp(-8 * dt));
          if (B.sleepT > 0.45) {
            B.sleeping = true;
            B.v.set(0, 0, 0);
            B.w.set(0, 0, 0);
          }
        } else {
          B.sleepT = 0;
        }
      }
      B.mesh.position.copy(B.p);
      B.mesh.quaternion.copy(B.q);
    }
  };

  // Adaptive quality governor
  let uwOn = false;
  let fAcc = 0;
  let fN = 0;
  let lastDown = 0;
  let lastUp = 0;
  let holdUp = 25000;
  let wAcc = 0;
  let cloudN = 0;

  const setQ = (q: number) => {
    ql = q;
    const t = QT[q];
    QU.qS.value = t.sh;
    QU.qE.value = t.ed;
    gr.gN.value = Math.max(1, t.gr);
    cu.cq.value = t.cl;
    cs = t.cs;
    resize();
    rebuild();
  };

  const governor = (raw: number, now: number) => {
    if (raw < 250) {
      fAcc += raw;
      fN++;
    }
    if (fAcc >= 1500) {
      const avg = fAcc / fN;
      callbacks.onFpsChange(`${Math.round(1000 / avg)} fps · Q${ql}`);
      if (autoQ && now > 6000) {
        if (avg > 27 && ql > 0) {
          setQ(ql - 1);
          lastDown = now;
          holdUp = Math.min(holdUp * 2, 150000);
        } else if (
          avg < 19 &&
          ql < QT.length - 1 &&
          now - lastDown > holdUp &&
          now - lastUp > 8000
        ) {
          setQ(ql + 1);
          lastUp = now;
        }
      }
      fAcc = 0;
      fN = 0;
    }
  };

  // Panorama Skybox (with open-air clearance check so trees never block the camera)
  let panoReady = false;
  let panoWait = 0;
  const PF = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0, 1, 0],
    [0, -1, 0],
  ];
  const PU = [
    [0, 1, 0],
    [0, 1, 0],
    [0, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  const FS = LOW ? 512 : 768;
  const FOVF = 92;
  const faceRT: THREE.WebGLRenderTarget[] = [];
  const panoU = {
    t0: { value: null as THREE.Texture | null },
    t1: { value: null as THREE.Texture | null },
    t2: { value: null as THREE.Texture | null },
    t3: { value: null as THREE.Texture | null },
    t4: { value: null as THREE.Texture | null },
    t5: { value: null as THREE.Texture | null },
    rot: { value: new THREE.Matrix3() },
    asp: { value: 1 },
    tf: { value: 0.6 },
    ft: { value: Math.tan((FOVF * Math.PI) / 360) },
  };
  const panoScene = new THREE.Scene();
  const panoMat = new THREE.ShaderMaterial({
    uniforms: panoU,
    depthTest: false,
    depthWrite: false,
    vertexShader:
      'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `precision highp float;varying vec2 u;uniform sampler2D t0,t1,t2,t3,t4,t5;uniform mat3 rot;uniform float asp,tf,ft;
vec2 fc(vec3 d,vec3 f,vec3 r,vec3 up){return clamp(.5+.5*vec2(dot(d,r),dot(d,up))/dot(d,f)/ft,.003,.997);}
void main(){vec2 n=u*2.-1.;vec3 d=normalize(rot*vec3(n.x*asp*tf,n.y*tf,-1.)),a=abs(d),c;
if(a.x>=a.y&&a.x>=a.z){if(d.x>0.)c=texture2D(t0,fc(d,vec3(1,0,0),vec3(0,0,1),vec3(0,1,0))).rgb;else c=texture2D(t1,fc(d,vec3(-1,0,0),vec3(0,0,-1),vec3(0,1,0))).rgb;}
else if(a.z>=a.y){if(d.z>0.)c=texture2D(t2,fc(d,vec3(0,0,1),vec3(-1,0,0),vec3(0,1,0))).rgb;else c=texture2D(t3,fc(d,vec3(0,0,-1),vec3(1,0,0),vec3(0,1,0))).rgb;}
else{if(d.y>0.)c=texture2D(t4,fc(d,vec3(0,1,0),vec3(1,0,0),vec3(0,0,1))).rgb;else c=texture2D(t5,fc(d,vec3(0,-1,0),vec3(1,0,0),vec3(0,0,-1))).rgb;}
gl_FragColor=vec4(c,1.);}`,
  });
  panoScene.add(new THREE.Mesh(quadGeo, panoMat));

  const m4 = new THREE.Matrix4();
  const eu = new THREE.Euler();

  const hasClearBubble = (ex: number, ey: number, ez: number, rad: number) => {
    const bx = Math.floor(ex);
    const by = Math.floor(ey);
    const bz = Math.floor(ez);
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dz = -rad; dz <= rad; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (get(bx + dx, by + dy, bz + dz)) return false;
        }
      }
    }
    return true;
  };

  const panoSpot = () => {
    const L = W * W;
    let best: [number, number, number] | null = null;
    let bs = -1e9;
    for (let cz = W / 2 - 14; cz <= W / 2 + 14; cz += 4) {
      for (let cx = W / 2 - 14; cx <= W / 2 + 14; cx += 4) {
        const g = hAt(cx + ox, cz + oz);
        if (g < SEA) continue;
        let wc = 0;
        let tot = 0;
        let mn = 99;
        let mx = -99;
        let lv = 0;
        for (let z = -18; z <= 18; z += 3) {
          for (let x = -18; x <= 18; x += 3) {
            const gx = cx + x;
            const gz = cz + z;
            if (gx < 2 || gz < 2 || gx >= W - 2 || gz >= W - 2) continue;
            const h = hAt(gx + ox, gz + oz);
            tot++;
            if (h < SEA) wc++;
            mn = Math.min(mn, h);
            mx = Math.max(mx, h);
            const c = gz * W + gx;
            const tp = topY[c];
            if (tp >= 0 && blocks[tp * L + c] === 7) lv++;
          }
        }
        if (!tot) continue;
        const openAtSpot = hasClearBubble(cx + ox + 0.5, g + 4.2, cz + oz + 0.5, 2)
          ? 1.5
          : -1.5;
        const wf = wc / tot;
        const sc =
          1 -
          Math.abs(wf - 0.3) * 2.6 +
          Math.min(1, (mx - mn) / 14) * 0.9 +
          Math.min(1, lv / 14) * 0.9 +
          openAtSpot +
          Math.random() * 0.15;
        if (sc > bs) {
          bs = sc;
          best = [cx, cz, g];
        }
      }
    }
    best = best || [W / 2, W / 2, hAt(W / 2 + ox, W / 2 + oz)];
    const ex = best[0] + ox + 0.5;
    const ez = best[1] + oz + 0.5;
    let ey = best[2] + 4.2;
    // Guarantee open clearance around the panorama camera so no tree canopy blocks the lens
    while (!hasClearBubble(ex, ey, ez, 2) && ey < H - OY - 3) {
      ey += 1;
    }
    return new THREE.Vector3(ex, ey, ez);
  };

  const capturePano = () => {
    const e = panoSpot();
    const sv = {
      fov: camera.fov,
      qs: QU.qS.value,
      qe: QU.qE.value,
      cq: cu.cq.value,
      gt: waterU.gt.value,
      ct: cu.time.value,
    };
    panoCap = true;
    character.setVisible(false);
    rebuild();
    buildWater();
    QU.qS.value = 16;
    QU.qE.value = 1;
    cu.cq.value = 44;
    waterU.gt.value = 7.3;
    cu.time.value = 23;
    outline.visible = false;
    crack.visible = false;
    rt.setSize(FS, FS);
    camera.fov = FOVF;
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    for (let i = 0; i < 6; i++) {
      camera.position.copy(e);
      camera.up.set(PU[i][0], PU[i][1], PU[i][2]);
      camera.lookAt(e.x + PF[i][0], e.y + PF[i][1], e.z + PF[i][2]);
      camera.updateMatrixWorld();
      renderer.setRenderTarget(rt);
      renderer.render(cloudScene, cloudCam);
      const ft = (faceRT[i] =
        faceRT[i] ||
        new THREE.WebGLRenderTarget(FS, FS, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: true,
          stencilBuffer: false,
        }));
      renderer.setRenderTarget(ft);
      renderer.clear();
      renderer.render(scene, camera);
      (panoU[`t${i}` as keyof typeof panoU] as { value: THREE.Texture | null }).value =
        ft.texture;
    }
    renderer.setRenderTarget(null);
    panoCap = false;
    camera.up.set(0, 1, 0);
    camera.fov = sv.fov;
    QU.qS.value = sv.qs;
    QU.qE.value = sv.qe;
    cu.cq.value = sv.cq;
    waterU.gt.value = sv.gt;
    cu.time.value = sv.ct;
    resize();
    rebuild();
    waterDirty = true;
  };

  const panoFrame = (now: number) => {
    if (!panoReady) {
      if (++panoWait < 3) {
        renderer.setRenderTarget(null);
        renderer.clear();
        return;
      }
      try {
        capturePano();
      } catch (err) {
        console.warn('Panorama capture fallback:', err);
      }
      panoReady = true;
      callbacks.onPanoReady();
    }
    const t = now / 1000;
    const asp = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
    eu.set(0.07 * Math.sin(t * 0.23) - 0.03, t * 0.05, 0, 'YXZ');
    m4.makeRotationFromEuler(eu);
    panoU.rot.value.setFromMatrix4(m4);
    panoU.asp.value = asp;
    panoU.tf.value = Math.max(0.577, 0.7 / asp);
    renderer.setRenderTarget(null);
    renderer.render(panoScene, cloudCam);

    // Render interactive 3D player character inside DOM preview box when visible
    if (panoReady && previewEl) {
      const rect = previewEl.getBoundingClientRect();
      if (rect.width > 8 && rect.height > 8) {
        const vpX = rect.left;
        const vpY = window.innerHeight - rect.bottom;
        const vpW = rect.width;
        const vpH = rect.height;

        const targetY = previewFocus === 'face' ? 1.52 : 1.05;
        const targetZ = previewFocus === 'face' ? 1.55 : 3.15;
        const targetLookY = previewFocus === 'face' ? 1.46 : 0.92;
        prevCamY += (targetY - prevCamY) * 0.14;
        prevCamZ += (targetZ - prevCamZ) * 0.14;
        prevLookY += (targetLookY - prevLookY) * 0.14;

        previewCam.aspect = vpW / vpH;
        previewCam.position.set(0, prevCamY, prevCamZ);
        previewCam.lookAt(0, prevLookY, 0);
        previewCam.updateProjectionMatrix();

        previewChar.setVisible(true);
        previewChar.update({
          dt: 1 / 60,
          time: t,
          x: 0,
          y: 0,
          z: 0,
          yaw: previewYaw,
          pitch: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          onGround: true,
          wet: false,
          sprint: false,
          swinging: false,
          swingP: 0,
          hold,
          mining: false,
          groundY: 0,
          onWater: false,
          shadeFactor: 1,
          isPreview: true,
        });

        renderer.setScissorTest(true);
        renderer.setScissor(vpX, vpY, vpW, vpH);
        renderer.setViewport(vpX, vpY, vpW, vpH);
        renderer.clearDepth();
        renderer.render(previewScene, previewCam);
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      }
    }
  };

  // Input listeners
  const openPause = () => {
    if (menuKind === 'title') return;
    menuKind = 'pause';
    active = false;
    desktopFallbackMode = false;
    mining = false;
    mining2 = false;
    joy.x = 0;
    joy.y = 0;
    for (const k in keys) keys[k] = false;
    callbacks.onActiveChange(false);
    callbacks.onPauseOpen();
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  };

  const saveAndQuitToTitle = () => {
    try {
      localStorage.setItem(
        'mc2world',
        JSON.stringify({
          SX,
          SZ,
          ox,
          oz,
          x: pos.x,
          y: pos.y,
          z: pos.z,
          yaw,
          pitch,
          hold,
          edits: Array.from(edits.entries()),
        }),
      );
    } catch {
      // ignore quota errors
    }
    menuKind = 'title';
    active = false;
    started = false;
    desktopFallbackMode = false;
    mining = false;
    mining2 = false;
    joy.x = 0;
    joy.y = 0;
    for (const k in keys) keys[k] = false;
    callbacks.onActiveChange(false);
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    keys[e.code] = true;
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'F5') e.preventDefault();
    if (/^Digit[1-4]$/.test(e.code)) {
      setHold(Number(e.code[5]) as HoldSlot);
    }
    if (e.code === 'Digit5' || e.code === 'Digit0') setHold(0);
    if ((e.code === 'KeyV' || e.code === 'KeyC' || e.code === 'F5') && menuKind === 'none') {
      cycleCameraMode();
    }
    if (e.code === 'Escape' && menuKind === 'none') {
      openPause();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys[e.code] = false;
  };
  const onBlur = () => {
    for (const k in keys) keys[k] = false;
    mining = false;
    mining2 = false;
  };
  const onContextMenu = (e: MouseEvent) => e.preventDefault();

  let lid: number | null = null;
  let lastLookX = 0;
  let lastLookY = 0;
  let mouseDragging = false;
  let mouseDragDist = 0;

  const onPointerLockChange = () => {
    const locked = document.pointerLockElement === canvas;
    if (locked) {
      active = true;
      menuKind = 'none';
      desktopFallbackMode = false;
      callbacks.onActiveChange(true);
    } else if (!desktopFallbackMode) {
      active = false;
      mining = false;
      mining2 = false;
      callbacks.onActiveChange(false);
      if (started && menuKind === 'none') {
        openPause();
      }
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!active || LOW) return;
    if (document.pointerLockElement === canvas) {
      yaw -= e.movementX * 0.0022 * opt.sens;
      pitch = Math.max(
        -1.55,
        Math.min(1.55, pitch - e.movementY * 0.0022 * opt.sens),
      );
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    if (!active || LOW) return;
    if (document.pointerLockElement === canvas) {
      if (e.button === 0) {
        mining = true;
        startSwing();
      }
      if (e.button === 2) {
        place();
        placeCd = 0.28;
        mining2 = true;
      }
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) mining = false;
    if (e.button === 2) mining2 = false;
  };

  const onWheel = (e: WheelEvent) => {
    if (active) cycleHold(e.deltaY > 0 ? 1 : -1);
  };

  // Unified Pointer Look for Touch AND Fallback Desktop Drag-Look (e.g. inside sandboxed iframes)
  const onCanvasPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || LOW) {
      if (lid === null && active) {
        lid = e.pointerId;
        lastLookX = e.clientX;
        lastLookY = e.clientY;
        try {
          canvas.setPointerCapture(lid);
        } catch {
          // ignore
        }
      }
    } else if (active && desktopFallbackMode) {
      if (e.button === 0) {
        mouseDragging = true;
        mouseDragDist = 0;
        lastLookX = e.clientX;
        lastLookY = e.clientY;
        mining = true;
        startSwing();
      } else if (e.button === 2) {
        place();
        placeCd = 0.28;
        mining2 = true;
      }
    }
  };

  const onCanvasPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || LOW) {
      if (e.pointerId !== lid || !active) return;
      const dx = e.clientX - lastLookX;
      const dy = e.clientY - lastLookY;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
      yaw -= dx * 0.0055 * opt.sens;
      pitch = Math.max(-1.55, Math.min(1.55, pitch - dy * 0.0055 * opt.sens));
    } else if (active && desktopFallbackMode && mouseDragging) {
      const dx = e.clientX - lastLookX;
      const dy = e.clientY - lastLookY;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
      mouseDragDist += Math.hypot(dx, dy);
      if (mouseDragDist > 6) {
        mining = false;
      }
      yaw -= dx * 0.003 * opt.sens;
      pitch = Math.max(-1.55, Math.min(1.55, pitch - dy * 0.003 * opt.sens));
    }
  };

  const onCanvasPointerUp = (e: PointerEvent) => {
    if (e.pointerId === lid) {
      lid = null;
    }
    if (e.pointerType !== 'touch' && desktopFallbackMode) {
      mouseDragging = false;
      mining = false;
      mining2 = false;
    }
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    callbacks.onContextLost(true);
  };
  const onContextRestored = () => {
    callbacks.onContextLost(false);
    resize();
    rebuild();
    waterDirty = true;
  };

  window.addEventListener('resize', resize);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('wheel', onWheel, { passive: true });
  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerup', onCanvasPointerUp);
  canvas.addEventListener('pointercancel', onCanvasPointerUp);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const play = () => {
    if (!panoReady) return;
    started = true;
    menuKind = 'none';
    if (LOW) {
      active = true;
      callbacks.onActiveChange(true);
      return;
    }
    try {
      const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise
          .then(() => {
            menuKind = 'none';
          })
          .catch(() => {
            desktopFallbackMode = true;
            menuKind = 'none';
            active = true;
            callbacks.onActiveChange(true);
          });
      } else {
        menuKind = 'none';
        window.setTimeout(() => {
          if (menuKind === 'none' && document.pointerLockElement !== canvas) {
            desktopFallbackMode = true;
            active = true;
            callbacks.onActiveChange(true);
          }
        }, 160);
      }
    } catch {
      desktopFallbackMode = true;
      menuKind = 'none';
      active = true;
      callbacks.onActiveChange(true);
    }
  };

  const newWorld = () => {
    try {
      localStorage.removeItem('mc2world');
    } catch {
      // ignore
    }
    SX = Math.floor(Math.random() * 9000) + 100;
    SZ = Math.floor(Math.random() * 9000) + 100;
    edits.clear();
    ox = 0;
    oz = 0;
    for (const G of groups) scene.remove(G.g);
    groups.length = 0;
    for (const B of rigidBlocks) scene.remove(B.mesh);
    rigidBlocks.length = 0;
    gen();
    spawn();
    vx = vy = vz = 0;
    yaw = Math.random() * 6.28;
    pitch = 0;
    rebuild();
    wStep(1e9);
    buildWater();
    waterDirty = false;
  };

  const updateOptions = (next: GameOptions) => {
    const qChanged = next.q !== opt.q;
    opt = { ...next };
    autoQ = opt.q === 0;
    if (qChanged && !autoQ) {
      setQ(Math.max(0, Math.min(3, opt.q - 1)));
    }
  };

  // Main render/simulation loop
  const dir = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const camDesired = new THREE.Vector3();
  const camStep = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  let last = performance.now();
  let lastWB = 0;
  let frameId = 0;
  let disposed = false;
  let playerWet = false;
  let playerSprint = false;
  let charShade = 1;

  const afterDraw = (cb: () => void) => {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    } else {
      frameId = window.setTimeout(cb, 80);
    }
  };

  const scheduleNext = () => {
    if (disposed) return;
    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }
  };

  const tick = () => {
    if (disposed) return;
    const now = performance.now();
    const raw = now - last;
    const dt = Math.min(0.05, Math.max(0.001, raw / 1000));
    last = now;

    if (menuKind === 'title') {
      panoFrame(now);
      scheduleNext();
      return;
    }

    governor(raw, now);

    if (active) {
      let f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) + joy.y;
      let s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + joy.x;
      const l = Math.hypot(f, s);
      if (l > 1) {
        f /= l;
        s /= l;
      }
      const sprint =
        (keys.ShiftLeft || keys.ShiftRight || (LOW && joy.y > 0.9)) && f > 0.5;
      playerSprint = sprint;
      const sfx = Math.floor(pos.x);
      const sfz = Math.floor(pos.z);
      const sf = wSurf(sfx, Math.floor(pos.y + 0.35), sfz);
      const wdep = sf - pos.y;
      const wet = wdep > 0.45;
      playerWet = wet;
      if (wet && !wasWet && vy < -4) burst(sfx, Math.floor(sf - 0.2), sfz, 8);
      wasWet = wet;

      const sp = (sprint ? 5.6 : 4.3) * (wet ? 0.55 : wdep > 0.05 ? 0.85 : 1);
      const wx = (-Math.sin(yaw) * f + Math.cos(yaw) * s) * sp;
      const wz = (-Math.cos(yaw) * f - Math.sin(yaw) * s) * sp;
      const k = Math.min(1, dt * (onGround ? 12 : 3));
      vx += (wx - vx) * k;
      vz += (wz - vz) * k;

      if (keys.Space && onGround && !wet) vy = 9;
      if (wet) {
        const dep = wdep;
        vy += (Math.max(-7, Math.min(9, (dep - 1.25) * 12)) - vy * 3) * dt;
        if (keys.Space) {
          vy = Math.min(3.5, vy + 22 * dt);
          if (hit(pos.x - Math.sin(yaw) * 0.45, pos.y, pos.z - Math.cos(yaw) * 0.45)) {
            vy = 7;
          }
        }
      } else {
        vy = Math.max(-50, vy - 32 * dt);
      }

      onGround = false;
      const n = Math.ceil(dt / 0.01);
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        pos.x += vx * h;
        if (hit(pos.x, pos.y, pos.z)) {
          pos.x -= vx * h;
          vx = 0;
        }
        pos.z += vz * h;
        if (hit(pos.x, pos.y, pos.z)) {
          pos.z -= vz * h;
          vz = 0;
        }
        pos.y += vy * h;
        if (hit(pos.x, pos.y, pos.z)) {
          pos.y -= vy * h;
          if (vy < 0) onGround = true;
          vy = 0;
        }
      }

      // Player interaction with off-grid rigid blocks (step on top or push)
      for (const B of rigidBlocks) {
        const dx = B.p.x - pos.x;
        const dz = B.p.z - pos.z;
        if (Math.abs(dx) > 1.1 || Math.abs(dz) > 1.1) continue;
        if (pos.y > B.p.y + 0.12 && pos.y < B.p.y + 0.65 && vy <= 0) {
          if (Math.abs(dx) < 0.72 && Math.abs(dz) < 0.72) {
            pos.y = B.p.y + 0.51;
            vy = 0;
            onGround = true;
          }
        } else if (pos.y + 1.7 > B.p.y - 0.45 && pos.y < B.p.y + 0.45) {
          const dist = Math.hypot(dx, dz);
          if (dist < 0.78 && dist > 1e-4) {
            const nx = dx / dist;
            const nz = dz / dist;
            const pushSpeed = Math.max(1.8, Math.hypot(vx, vz) * 1.15);
            B.sleeping = false;
            B.sleepT = 0;
            B.v.x += nx * pushSpeed * dt * 10;
            B.v.z += nz * pushSpeed * dt * 10;
            B.w.x += nz * pushSpeed * dt * 4;
            B.w.z -= nx * pushSpeed * dt * 4;
            const overlap = 0.78 - dist;
            pos.x -= nx * overlap * 0.35;
            pos.z -= nz * overlap * 0.35;
          }
        }
      }

      if (pos.y < -10) {
        pos.set(W / 2, 2, W / 2);
        vy = 0;
      }

      const hs_ = Math.hypot(vx, vz);
      const bt_ = onGround ? Math.min(hs_ / 5.6, 1) * (sprint ? 0.13 : 0.09) : 0;
      bob += (bt_ - bob) * Math.min(1, dt * 10);
      if (onGround) wd += hs_ * dt * 0.6;
      fov += ((sprint && hs_ > 3 ? opt.fov + 9 : opt.fov) - fov) * Math.min(1, dt * 8);
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    }

    if (Math.abs(pos.x - ox - W / 2) > 8 || Math.abs(pos.z - oz - W / 2) > 8) {
      ox = Math.floor(pos.x) - W / 2;
      oz = Math.floor(pos.z) - W / 2;
      gen();
      rebuild();
    }

    if (menuKind === 'none') {
      waterU.gt.value = now / 1000;
      wAcc += dt;
      if (wAcc >= 0.14) {
        wAcc = 0;
        wStep(LOW ? 500 : 900);
      }
      if (groups.length) stepGroups(dt);
      if (rigidBlocks.length) stepRigidBlocks(dt);
      if (dirty && (now - lastRB > 80 || !groups.length)) {
        dirty = false;
        lastRB = now;
        rebuild();
      }
      if (waterDirty && now - lastWB > 90) {
        waterDirty = false;
        lastWB = now;
        buildWater();
      }
    }

    eye.set(pos.x, pos.y + 1.62, pos.z);
    dir.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    );

    const resolveCamCollision = (from: THREE.Vector3, to: THREE.Vector3) => {
      const steps = 18;
      let lastFreeX = from.x;
      let lastFreeY = from.y;
      let lastFreeZ = from.z;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const cx = from.x + (to.x - from.x) * t;
        const cy = from.y + (to.y - from.y) * t;
        const cz = from.z + (to.z - from.z) * t;
        if (get(Math.floor(cx), Math.floor(cy), Math.floor(cz))) {
          camStep.set(lastFreeX, lastFreeY, lastFreeZ);
          return camStep;
        }
        lastFreeX = cx;
        lastFreeY = cy;
        lastFreeZ = cz;
      }
      return to;
    };

    if (cameraMode === 'first') {
      camera.position.set(
        eye.x,
        eye.y - Math.abs(Math.cos(wd * Math.PI)) * bob * 0.5,
        eye.z,
      );
      camera.rotation.set(pitch, yaw, Math.sin(wd * Math.PI) * bob * 0.5);
      character.setVisible(false);
    } else if (cameraMode === 'third') {
      camRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
      camDesired
        .copy(eye)
        .addScaledVector(dir, -3.4)
        .addScaledVector(camRight, 0.34);
      camDesired.y += 0.28;
      const safePos = resolveCamCollision(eye, camDesired);
      camera.position.copy(safePos);
      camera.rotation.set(pitch, yaw, 0);
      character.setVisible(true);
    } else {
      // 'front' selfie / inspect view looking directly at character face & eyes
      camDesired.copy(eye).addScaledVector(dir, 2.85);
      camDesired.y += 0.08;
      const safePos = resolveCamCollision(eye, camDesired);
      camera.position.copy(safePos);
      camera.lookAt(eye.x, eye.y - 0.22, eye.z);
      character.setVisible(true);
    }

    const un =
      wSurf(
        Math.floor(camera.position.x),
        Math.floor(camera.position.y),
        Math.floor(camera.position.z),
      ) > camera.position.y;
    if (un !== uwOn) {
      uwOn = un;
      callbacks.onUnderwaterChange(un);
    }

    if (active) {
      if (cameraMode === 'third') {
        const camBackDist = camera.position.distanceTo(eye);
        const cand = raycast(camera.position, dir, 5.2 + camBackDist);
        if (cand && cand.dist >= camBackDist * 0.45) {
          target = cand;
        } else {
          target = raycast(eye, dir, 5);
        }
      } else {
        target = raycast(eye, dir, 5);
      }
    } else {
      target = null;
    }

    if (target) {
      outline.visible = true;
      if (target.kind === 'voxel') {
        outline.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
        outline.quaternion.identity();
      } else {
        outline.position.copy(target.rb.p);
        outline.quaternion.copy(target.rb.q);
      }
    } else {
      outline.visible = false;
    }

    const tKey = target
      ? target.kind === 'voxel'
        ? `v:${target.x},${target.y},${target.z}`
        : `r:${target.rb.mesh.id}`
      : '';
    const targetHard =
      target === null
        ? 0
        : target.kind === 'voxel'
          ? HARD[get(target.x, target.y, target.z)]
          : HARD[target.rb.b];

    if (mining && target && targetHard > 0) {
      if (tKey !== bk) {
        bk = tKey;
        bt = 0;
      }
      bt += dt;
      if (bt >= targetHard) {
        if (target.kind === 'voxel') {
          const b = get(target.x, target.y, target.z);
          burst(target.x, target.y, target.z, b);
          put(target.x, target.y, target.z, 0);
          wPoke(target.x, target.y, target.z);
          wakeNear(target.x + 0.5, target.y + 0.5, target.z + 0.5, 2.4);
          detachAround(target.x, target.y, target.z);
          rebuild();
        } else {
          const rb = target.rb;
          burst(
            Math.floor(rb.p.x),
            Math.floor(rb.p.y),
            Math.floor(rb.p.z),
            rb.b,
          );
          wakeNear(rb.p.x, rb.p.y, rb.p.z, 2.4);
          scene.remove(rb.mesh);
          const idxRb = rigidBlocks.indexOf(rb);
          if (idxRb !== -1) rigidBlocks.splice(idxRb, 1);
        }
        bt = 0;
        bk = '';
        crack.visible = false;
      } else {
        crack.visible = true;
        if (target.kind === 'voxel') {
          crack.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
          crack.quaternion.identity();
        } else {
          crack.position.copy(target.rb.p);
          crack.quaternion.copy(target.rb.q);
        }
        crackMat.map = crackT[Math.min(9, Math.floor((bt / targetHard) * 10))];
      }
    } else {
      bt = 0;
      bk = '';
      crack.visible = false;
    }

    if (mining && !swinging) startSwing();
    placeCd -= dt;
    if (mining2 && placeCd <= 0 && active) {
      place();
      placeCd = 0.28;
    }

    if (swinging) {
      swingP += dt / swingDur;
      if (swingP >= 1) {
        swinging = false;
        swingP = 0;
      }
    }
    equipT = Math.min(1, equipT + dt * 4);

    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      p.v.y -= 20 * dt;
      p.m.position.addScaledVector(p.v, dt);
      p.m.scale.setScalar(Math.max(0.01, p.life * 1.4));
      if (p.life <= 0) {
        scene.remove(p.m);
        (p.m.material as THREE.Material).dispose();
        parts.splice(i, 1);
      }
    }

    arm.visible = hold === 0;
    item.visible = hold !== 0;
    pose(arm, BASE.arm, bob, wd, swingP, swinging);
    pose(item, BASE.item, bob, wd, swingP, swinging);

    // Compute ground shadow height (terrain + rigid blocks + water) and sun occlusion shade
    let groundY = -OY;
    const maxScanY = Math.min(H - OY - 1, Math.floor(pos.y + 0.35));
    const fx = Math.floor(pos.x);
    const fz = Math.floor(pos.z);
    for (let sy = maxScanY; sy >= -OY; sy--) {
      if (get(fx, sy, fz)) {
        groundY = sy + 1;
        break;
      }
    }
    for (const B of rigidBlocks) {
      if (
        B.p.y + 0.5 <= pos.y + 0.45 &&
        Math.abs(B.p.x - pos.x) < 0.72 &&
        Math.abs(B.p.z - pos.z) < 0.72
      ) {
        if (B.p.y + 0.5 > groundY) groundY = B.p.y + 0.5;
      }
    }
    const wTopUnder = wSurf(fx, Math.floor(pos.y + 0.25), fz);
    const shadowOnWater = wTopUnder > groundY && wTopUnder <= pos.y + 0.65;
    if (shadowOnWater) groundY = wTopUnder;

    let targetShade = 1;
    for (let s = 1; s <= 10; s++) {
      const dist = s * 0.65;
      const b = get(
        Math.floor(pos.x + SUN.x * dist),
        Math.floor(pos.y + 1.15 + SUN.y * dist),
        Math.floor(pos.z + SUN.z * dist),
      );
      if (b > 0 && b < 7) {
        targetShade = 0.22;
        break;
      }
      if (b === 7) {
        targetShade = Math.min(targetShade, 0.52);
      }
    }
    charShade += (targetShade - charShade) * Math.min(1, dt * 8);
    worldKeyLight.intensity = 1.25 * charShade;
    worldHemiLight.intensity = 0.52 + 0.43 * charShade;

    character.update({
      dt,
      time: now / 1000,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      yaw,
      pitch,
      vx,
      vy,
      vz,
      onGround,
      wet: playerWet,
      sprint: playerSprint,
      swinging,
      swingP,
      hold,
      mining,
      groundY,
      onWater: shadowOnWater,
      shadeFactor: charShade,
    });

    camera.updateMatrixWorld();
    cu.time.value = now / 1000;
    gu.pp.value.copy(pos);
    if (onGround && Math.hypot(vx, vz) > 1 && now / 1000 - tl > 0.1) {
      tl = now / 1000;
      ti = (ti + 1) % 6;
      gu.tr.value[ti].set(pos.x, pos.z, tl);
    }

    if (
      (cameraMode === 'front' || pitch + (camera.fov * Math.PI) / 360 > -0.08) &&
      (QT[ql].cl > 14 || (cloudN++ & 1) === 1)
    ) {
      renderer.setRenderTarget(rt);
      renderer.render(cloudScene, cloudCam);
      renderer.setRenderTarget(null);
    }

    camera.updateMatrixWorld();
    camera.getWorldDirection(fw);
    sv3.copy(SUN).multiplyScalar(50).add(camera.position).project(camera);
    gr.sun.value.set(sv3.x * 0.5 + 0.5, sv3.y * 0.5 + 0.5);
    gr.k.value = Math.max(0, Math.min(1, (fw.dot(SUN) - 0.2) * 2.2));

    if (QT[ql].gr > 0 && gr.k.value > 0.01) {
      renderer.setRenderTarget(scr);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.render(postScene, cloudCam);
    } else {
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.render(scene, camera);
    }

    if (cameraMode === 'first') {
      renderer.clearDepth();
      renderer.render(hs, hc);
    }
    scheduleNext();
  };

  scheduleNext();

  return {
    play,
    openPause,
    saveAndQuitToTitle,
    newWorld,
    updateOptions,
    setAppearance,
    setPreviewElement: (el) => {
      previewEl = el;
    },
    rotatePreview: (deltaYaw) => {
      previewYaw += deltaYaw;
    },
    setPreviewFocus: (focus) => {
      previewFocus = focus;
    },
    setHold,
    cycleHold,
    cycleCameraMode,
    setCameraMode,
    setJoy: (x, y) => {
      joy.x = x;
      joy.y = y;
    },
    setJump: (down) => {
      keys.Space = down;
    },
    setMining: (down) => {
      mining = down;
      if (down) startSwing();
    },
    triggerPlace: place,
    isTouchMode: () => LOW,
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onCanvasPointerDown);
      canvas.removeEventListener('pointermove', onCanvasPointerMove);
      canvas.removeEventListener('pointerup', onCanvasPointerUp);
      canvas.removeEventListener('pointercancel', onCanvasPointerUp);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      for (const G of groups) scene.remove(G.g);
      groups.length = 0;
      for (const B of rigidBlocks) scene.remove(B.mesh);
      rigidBlocks.length = 0;
      for (const p of parts) {
        scene.remove(p.m);
        (p.m.material as THREE.Material).dispose();
      }
      parts.length = 0;

      rt.dispose();
      scr.dispose();
      depthT.dispose();
      faceRT.forEach((f) => f.dispose());
      wgeo.dispose();
      waterMat.dispose();
      gg.dispose();
      tg.dispose();
      gm.dispose();
      tm.dispose();
      quadGeo.dispose();
      cloudMat.dispose();
      postMat.dispose();
      panoMat.dispose();
      outlineGeo.dispose();
      outlineMat.dispose();
      crackGeo.dispose();
      crackMat.dispose();
      scene.remove(character.group);
      character.dispose();
      previewScene.remove(previewChar.group);
      previewChar.dispose();
      for (const t in inst) inst[t].dispose();
      res.dispose();
      renderer.dispose();
    },
  };
}
