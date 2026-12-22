import * as THREE from 'three';
import type { CharacterAppearance, OutfitStyle } from './types';

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (Number.isNaN(n)) return [196, 142, 106];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function createRng(seed: number) {
  let s = seed;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ArmPaletteFns {
  sh: (c: number[], v: number) => string;
  tex: (fn: (x: number, y: number) => string) => THREE.CanvasTexture;
  coat: (u: number, l: number) => string;
  skin: (x: number, y: number) => string;
  gloveCuff: (u: number, l: number) => string;
  glove: (u: number, l: number) => string;
}

export interface BlockResources {
  T: Record<number, THREE.MeshBasicMaterial[]>;
  physT: Record<number, THREE.MeshBasicMaterial[]>;
  occData: Uint8Array;
  occT: THREE.DataTexture;
  atlasT: THREE.CanvasTexture;
  crackT: THREE.CanvasTexture[];
  HARD: Record<number, number>;
  PC: Record<number, number>;
  arm: THREE.Group;
  armFns: ArmPaletteFns;
  updateArmAppearance: (appearance: CharacterAppearance) => void;
  itemGeo: THREE.BoxGeometry;
  particleGeo: THREE.BoxGeometry;
  blockGeo: THREE.BoxGeometry;
  dispose: () => void;
}

export function createBlockResources(
  W: number,
  H: number,
  OY: number,
  org: { value: THREE.Vector2 },
  QU: { qS: { value: number }; qE: { value: number } },
  cuTime: { value: number },
): BlockResources {
  const R = createRng(7);
  const texturesToDispose: THREE.Texture[] = [];
  const materialsToDispose: THREE.Material[] = [];
  const geometriesToDispose: THREE.BufferGeometry[] = [];

  const tex = (fn: (x: number, y: number) => string) => {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d')!;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        g.fillStyle = fn(x, y);
        g.fillRect(x, y, 1, 1);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    texturesToDispose.push(t);
    return t;
  };

  const sh = (c: number[], v: number) => {
    const k = 1 + (R() - 0.5) * v;
    return `rgb(${c.map((n) => Math.min(255, (n * k) | 0)).join(',')})`;
  };

  const depth = Array.from({ length: 16 }, () => 2 + ((R() * 2) | 0));
  const tDirt = tex(() => sh([134, 96, 67], 0.3));
  const tGrassTop = tex(() => sh([106, 170, 64], 0.26));
  const tGrassSide = tex((x, y) =>
    y < depth[x] ? sh([106, 170, 64], 0.26) : sh([134, 96, 67], 0.3),
  );
  const tStone = tex(() => sh([125, 125, 125], 0.24));
  const tPlank = tex((_x, y) =>
    y % 4 === 3 ? sh([120, 92, 52], 0.12) : sh([178, 142, 84], 0.14),
  );
  const tBed = tex(() => sh([62, 62, 62], 0.7));

  const mats = (
    top: THREE.Texture,
    side: THREE.Texture,
    bot: THREE.Texture,
    k = [0.6, 0.6, 1, 0.5, 0.8, 0.8],
  ) => {
    const m = (t: THREE.Texture, s: number) => {
      const mat = new THREE.MeshBasicMaterial({
        map: t,
        color: new THREE.Color(s, s, s),
      });
      materialsToDispose.push(mat);
      return mat;
    };
    return [
      m(side, k[0]),
      m(side, k[1]),
      m(top, k[2]),
      m(bot, k[3]),
      m(side, k[4]),
      m(side, k[5]),
    ];
  };

  const T: Record<number, THREE.MeshBasicMaterial[]> = {
    1: mats(tGrassTop, tGrassSide, tDirt),
    2: mats(tDirt, tDirt, tDirt),
    3: mats(tStone, tStone, tStone),
    4: mats(tPlank, tPlank, tPlank),
    5: mats(tBed, tBed, tBed),
    6: mats(tPlank, tPlank, tPlank),
    7: mats(tPlank, tPlank, tPlank),
  };

  // High-res procedural textures
  const vn = (x: number, y: number, f: number) => {
    const g = (i: number, j: number) => {
      const s = Math.sin((i % f) * 127.1 + (j % f) * 311.7 + f) * 43758.5453;
      return s - Math.floor(s);
    };
    const X = (x * f) / 128;
    const Y = (y * f) / 128;
    const i = X | 0;
    const j = Y | 0;
    let u = X - i;
    let v = Y - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    return (
      (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) +
      (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v
    );
  };
  const fb = (x: number, y: number) =>
    vn(x, y, 8) * 0.45 + vn(x, y, 16) * 0.25 + vn(x, y, 64) * 0.3;

  const hd = (fn: (x: number, y: number) => number[]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const d = g.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const p = fn(x, y);
        const i = (y * 128 + x) * 4;
        d.data[i] = p[0];
        d.data[i + 1] = p[1];
        d.data[i + 2] = p[2];
        d.data[i + 3] = 255;
      }
    }
    g.putImageData(d, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    texturesToDispose.push(t);
    return t;
  };

  const mx = (a: number[], b: number[], k: number) =>
    a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, k)));

  const fGrass = (x: number, y: number) =>
    mx(
      [46, 82, 24],
      [132, 168, 66],
      (fb(x, y) - 0.5) * 1.7 + 0.5 + (Math.random() - 0.5) * 0.5,
    );
  const fDirt = (x: number, y: number) =>
    vn(x, y, 21) > 0.76
      ? mx([120, 104, 88], [165, 148, 128], Math.random())
      : mx(
          [70, 47, 30],
          [150, 112, 76],
          (fb(x, y) - 0.5) * 1.5 + 0.5 + (Math.random() - 0.5) * 0.3,
        );

  const gT = hd(fGrass);
  const dT = hd(fDirt);
  const sT = hd((x, y) =>
    y < 18 + vn(x, 0, 16) * 30 ? fGrass(x, y) : fDirt(x, y),
  );
  const stT = hd((x, y) => {
    const c =
      Math.abs(vn(x, y, 8) * 0.7 + vn(x, y, 32) * 0.3 - 0.5) < 0.018
        ? 0.55
        : 1;
    return mx(
      [88, 88, 90],
      [164, 162, 158],
      (fb(y, x) - 0.5) * 1.4 + 0.5 + (Math.random() - 0.5) * 0.25,
    ).map((v) => v * c);
  });
  const pT = hd((x, y) => {
    const k = y % 32 < 2 ? 0.45 : 1;
    return mx(
      [112, 76, 40],
      [196, 154, 98],
      vn(x / 6, y, 64) * 0.7 + vn(x, y, 8) * 0.4 - 0.05,
    ).map((v) => v * k);
  });
  const bT = hd((x, y) =>
    mx([20, 20, 22], [120, 118, 116], (fb(x, y) - 0.5) * 2.4 + 0.4),
  );
  const lT = hd((x, y) =>
    mx([58, 38, 20], [124, 90, 54], vn(x, y / 7, 32) * 1.3 - 0.15),
  );

  const fT = (() => {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    const r = Math.random;
    const wrap = (x: number, y: number, f: () => void) => {
      for (const dx of [-S, 0, S]) {
        for (const dy of [-S, 0, S]) {
          if (
            x + dx < -40 ||
            x + dx > S + 40 ||
            y + dy < -40 ||
            y + dy > S + 40
          ) {
            continue;
          }
          g.save();
          g.translate(x + dx, y + dy);
          f();
          g.restore();
        }
      }
    };
    for (let i = 0; i < 14; i++) {
      const a = r() * 6.28;
      const l = 40 + r() * 50;
      wrap(r() * S, r() * S, () => {
        g.rotate(a);
        g.strokeStyle = '#4a321c';
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(l * 0.5, 8, l, 0);
        g.stroke();
      });
    }
    const leaf = (L: number, a: number, h: number, sa: number, li: number) => {
      const w = L * 0.3;
      g.rotate(a);
      const gr = g.createLinearGradient(0, -w, L * 0.3, w);
      gr.addColorStop(0, `hsl(${h},${sa}%,${li + 9}%)`);
      gr.addColorStop(0.5, `hsl(${h + 4},${sa}%,${li}%)`);
      gr.addColorStop(1, `hsl(${h + 10},${sa}%,${li - 8}%)`);
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(-L / 2, 0);
      g.bezierCurveTo(-L * 0.25, -w, L * 0.2, -w * 0.9, L / 2, 0);
      g.bezierCurveTo(L * 0.2, w * 0.9, -L * 0.25, w, -L / 2, 0);
      g.fill();
      g.strokeStyle = `hsla(${h - 14},60%,${li + 22}%,.75)`;
      g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(-L * 0.55, 0);
      g.lineTo(L * 0.4, 0);
      for (let k = -1; k <= 1; k++) {
        const x = k * L * 0.18;
        g.moveTo(x, 0);
        g.lineTo(x + L * 0.14, -w * 0.55);
        g.moveTo(x, 0);
        g.lineTo(x + L * 0.14, w * 0.55);
      }
      g.stroke();
    };
    for (const [n, li, L] of [
      [120, 13, 34],
      [95, 22, 32],
      [65, 31, 29],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const a = r() * 6.28;
        const len = L * (0.75 + r() * 0.5);
        const h = r() < 0.04 ? 58 : 86 + r() * 30;
        const sa = 45 + r() * 25;
        const l = li + r() * 7;
        wrap(r() * S, r() * S, () => leaf(len, a, h, sa, l));
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    texturesToDispose.push(t);
    return t;
  })();

  const ac = document.createElement('canvas');
  ac.width = 1024;
  ac.height = 256;
  const actx = ac.getContext('2d')!;
  [
    [gT, dT, stT, pT, bT, lT, fT],
    [sT, dT, stT, pT, bT, lT, fT],
  ].forEach((row, j) =>
    row.forEach((t, i) =>
      actx.drawImage(t.image as HTMLCanvasElement, i * 128, j * 128),
    ),
  );
  const atlasT = new THREE.CanvasTexture(ac);
  atlasT.minFilter = THREE.LinearFilter;
  texturesToDispose.push(atlasT);

  // Voxel occupancy & AO shader injection
  const occData = new Uint8Array(W * 8 * W * Math.ceil(H / 8) * 4);
  const occT = new THREE.DataTexture(
    occData,
    W * 8,
    W * Math.ceil(H / 8),
    THREE.RGBAFormat,
  );
  occT.minFilter = occT.magFilter = THREE.NearestFilter;
  occT.generateMipmaps = false;
  texturesToDispose.push(occT);

  const aoGLSL = `uniform sampler2D occ;varying vec3 vP;varying vec3 vN;varying float vI;
uniform vec2 org;uniform sampler2D atlas;
vec4 vx(vec3 c){c.xz-=org;if(c.x<0.||c.x>=${W}.||c.z<0.||c.z>=${W}.||c.y<-3.||c.y>=${H - OY}.)return vec4(0.);float k=c.y+3.,r=floor((k+.5)/8.);return texture2D(occ,vec2(((k-r*8.)*${W}.+c.x+.5)/${W * 8}.,(r*${W}.+c.z+.5)/${W * Math.ceil(H / 8)}.));}
float oc(vec3 c){return vx(c).r;}
float ty(vec3 c){return floor(vx(c).g*255.+.5);}
vec3 mixB(vec3 col,vec3 p,vec3 n){vec3 c=floor(p-n*.5);vec3 t=abs(n.x)>.5?vec3(0,0,1):vec3(1,0,0);vec3 b=abs(n.y)>.5?vec3(0,0,1):vec3(0,1,0);
vec2 f=vec2(dot(fract(p),t),dot(fract(p),b));float me=ty(c);
float g=fract(sin(dot(floor((p-n*.01)*28.),vec3(12.9898,78.233,37.719)))*43758.5453);
for(int i=0;i<4;i++){vec3 d=i==0?-t:i==1?t:i==2?-b:b;float e=i==0?f.x:i==1?1.-f.x:i==2?f.y:1.-f.y;float o=ty(c+d);
if(o>.5&&o<6.5&&me<6.5&&abs(o-me)>.5&&oc(c+d+n)<.5){vec2 q=clamp(vec2(f.x,abs(n.y)>.5?1.-f.y:f.y),.01,.99);
col=mix(col,texture2D(atlas,vec2((o-1.+q.x)/8.,(n.y>.5?.5:0.)+q.y*.5)).rgb,.5*(1.-smoothstep(0.,.42,e+(g-.5)*.34)));}}
return col;}
float cn(float a,float b,float c){return(a>.5&&b>.5)?0.:(3.-a-b-c)/3.;}
float ao(vec3 p,vec3 n){vec3 c=floor(p+n*.5);vec3 t=abs(n.x)>.5?vec3(0,0,1):vec3(1,0,0);vec3 b=abs(n.y)>.5?vec3(0,0,1):vec3(0,1,0);
float s1=oc(c-t),s2=oc(c+t),s3=oc(c-b),s4=oc(c+b);vec2 f=vec2(dot(fract(p),t),dot(fract(p),b));
return mix(mix(cn(s1,s3,oc(c-t-b)),cn(s2,s3,oc(c+t-b)),f.x),mix(cn(s1,s4,oc(c-t+b)),cn(s2,s4,oc(c+t+b)),f.x),f.y);}`;

  const injectBlockShader = (m: THREE.MeshBasicMaterial) => {
    m.onBeforeCompile = (s) => {
      s.uniforms.occ = { value: occT };
      s.uniforms.org = org;
      s.uniforms.atlas = { value: atlasT };
      s.uniforms.qS = QU.qS;
      s.uniforms.qE = QU.qE;
      s.vertexShader =
        'varying vec3 vP;varying vec3 vN;varying float vI;\n' +
        s.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>\nvN=normal;vI=0.;vP=position;\n#ifdef USE_INSTANCING\nvI=1.;vP=(instanceMatrix*vec4(position,1.)).xyz;\n#endif`,
        );
      s.fragmentShader =
        aoGLSL +
        `uniform float qS,qE;
float sun(vec3 p,vec3 l){float s=1.,st=8./qS,la=pow(.89,st*4.),j=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
for(int i=0;i<16;i++){if(float(i)>=qS)break;vec4 v=vx(floor(p+l*(float(i)+j)*st));if(v.r>.5){if(floor(v.g*255.+.5)<6.5)return 0.;s*=la;}}return s;}\n` +
        s.fragmentShader.replace(
          '#include <fog_fragment>',
          `vec3 L=normalize(vec3(-.45,.6,.35));float a=1.,sv=1.;if(vI>.5){float dcam=distance(vP,cameraPosition);if(qE>.5&&dcam<22.)gl_FragColor.rgb=mixB(gl_FragColor.rgb,vP,vN);a=ao(vP,vN);if(qS>.5&&dcam<46.&&dot(vN,L)>0.)sv=sun(vP+vN*.02,L);}\ngl_FragColor.rgb*=mix(vec3(.36,.32,.3),vec3(.56,.65,.8),vN.y*.5+.5)*mix(.35,1.,a)+vec3(1.,.9,.7)*max(dot(vN,L),0.)*.7*sv;\n#include <fog_fragment>`,
        );
    };
  };

  for (const k in T) {
    for (const m of T[k]) {
      injectBlockShader(m);
    }
  }

  const skin3 = (
    k: number,
    side: THREE.Texture,
    top: THREE.Texture,
    bot: THREE.Texture,
  ) => {
    T[k].forEach((m, i) => {
      m.map = i === 2 ? top : i === 3 ? bot : side;
      m.color.set(0xffffff);
    });
  };
  skin3(1, sT, gT, dT);
  skin3(2, dT, dT, dT);
  skin3(3, stT, stT, stT);
  skin3(4, pT, pT, pT);
  skin3(5, bT, bT, bT);
  skin3(6, lT, lT, lT);
  skin3(7, fT, fT, fT);

  // Leaf alpha cutout + wind sway
  for (const m of T[7]) {
    const base = m.onBeforeCompile;
    m.alphaTest = 0.4;
    m.side = THREE.DoubleSide;
    m.customProgramCacheKey = () => 'leaf';
    m.onBeforeCompile = (s, renderer) => {
      base(s, renderer);
      s.uniforms.gt = cuTime;
      s.vertexShader =
        'uniform float gt;\n' +
        s.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
#ifdef USE_INSTANCING
vec4 w=instanceMatrix*vec4(transformed,1.);float gust=.7+.5*sin(gt*.6+w.x*.15);
w.x+=sin(gt*1.9+w.y*2.1+w.z*1.3)*.09*gust;w.z+=cos(gt*1.5+w.x*1.9+w.y)*.09*gust;w.y+=sin(gt*2.6+w.x+w.z*2.)*.04*gust;
mvPosition=modelViewMatrix*w;gl_Position=projectionMatrix*mvPosition;
#endif`,
        );
    };
  }

  // Off-grid rigid body block materials (full 6 faces + rotated world normal shading)
  const makePhysMat = (map: THREE.Texture, isLeaf = false) => {
    const mat = new THREE.MeshBasicMaterial({
      map,
      color: 0xffffff,
      alphaTest: isLeaf ? 0.4 : 0,
      side: isLeaf ? THREE.DoubleSide : THREE.FrontSide,
    });
    mat.customProgramCacheKey = () => (isLeaf ? 'phys_leaf' : 'phys_block');
    mat.onBeforeCompile = (s) => {
      s.vertexShader =
        'varying vec3 vWN;\n' +
        s.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>\nvWN = normalize(mat3(modelMatrix) * normal);`,
        );
      s.fragmentShader =
        'varying vec3 vWN;\n' +
        s.fragmentShader.replace(
          '#include <fog_fragment>',
          `vec3 L = normalize(vec3(-.45,.6,.35));
gl_FragColor.rgb *= mix(vec3(.36,.32,.3), vec3(.56,.65,.8), vWN.y * .5 + .5) * .9 + vec3(1.,.9,.7) * max(dot(vWN, L), 0.) * .72;
#include <fog_fragment>`,
        );
    };
    materialsToDispose.push(mat);
    return mat;
  };
  const physT: Record<number, THREE.MeshBasicMaterial[]> = {
    1: [
      makePhysMat(sT),
      makePhysMat(sT),
      makePhysMat(gT),
      makePhysMat(dT),
      makePhysMat(sT),
      makePhysMat(sT),
    ],
    2: Array.from({ length: 6 }, () => makePhysMat(dT)),
    3: Array.from({ length: 6 }, () => makePhysMat(stT)),
    4: Array.from({ length: 6 }, () => makePhysMat(pT)),
    5: Array.from({ length: 6 }, () => makePhysMat(bT)),
    6: Array.from({ length: 6 }, () => makePhysMat(lT)),
    7: Array.from({ length: 6 }, () => makePhysMat(fT, true)),
  };

  // Crack overlay textures
  const order = [...Array(256).keys()].sort(() => Math.random() - 0.5);
  const crackT: THREE.CanvasTexture[] = [];
  for (let s = 0; s < 10; s++) {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(0,0,0,.72)';
    for (let i = 0; i < s * 9 + 2; i++) {
      g.fillRect(order[i] % 16, (order[i] / 16) | 0, 1, 1);
    }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    texturesToDispose.push(t);
    crackT.push(t);
  }

  // First-person voxel arm
  const arm = new THREE.Group();
  const limb = (w: number, d: number, fn: (x: number, y: number) => string) => {
    const m = (p: (x: number, y: number) => string) => {
      const mat = new THREE.MeshLambertMaterial({ map: tex(p) });
      materialsToDispose.push(mat);
      return mat;
    };
    const lGeo = new THREE.BoxGeometry(w, w, d);
    geometriesToDispose.push(lGeo);
    return new THREE.Mesh(lGeo, [
      m((x, y) => fn(y, 15 - x)),
      m((x, y) => fn(y, x)),
      m((x, y) => fn(x, y)),
      m((x, y) => fn(x, 15 - y)),
      m((x, y) => fn(x, 7)),
      m((x, y) => fn(x, 7)),
    ]);
  };
  let curSkinRgb: [number, number, number] = [196, 142, 106];
  let curCoatRgb: [number, number, number] = [46, 106, 142];
  let curOutfitStyle: OutfitStyle = 'coat';

  const scaleRgb = (c: [number, number, number], k: number): [number, number, number] => [
    Math.min(255, Math.max(0, (c[0] * k) | 0)),
    Math.min(255, Math.max(0, (c[1] * k) | 0)),
    Math.min(255, Math.max(0, (c[2] * k) | 0)),
  ];

  const glove = (u: number, l: number) => {
    if ((u === 2 || u === 13) && l % 3 !== 2) {
      return sh(scaleRgb(curSkinRgb, 1.12), 0.06);
    }
    if (l >= 2 && l <= 6 && u >= 4 && u <= 11)
      return sh(l === 2 || l === 6 ? [64, 38, 22] : [108, 68, 40], 0.14);
    if (u === 0 || u === 15 || l === 0) return sh([92, 56, 32], 0.14);
    return sh([136, 88, 50], 0.2);
  };
  const gloveCuff = (_u: number, l: number) =>
    sh(
      l < 3 || l > 12
        ? [46, 28, 18]
        : l === 7 || l === 8
          ? [176, 128, 78]
          : [84, 52, 32],
      0.16,
    );
  const coat = (u: number, l: number) => {
    if (l <= 1) return sh(scaleRgb(curCoatRgb, 0.48), 0.12);
    if (l === 2) {
      if (curOutfitStyle === 'armor') {
        return sh(u % 2 ? [196, 204, 214] : [126, 134, 146], 0.08);
      }
      if (curOutfitStyle === 'hoodie') {
        return sh(scaleRgb(curCoatRgb, 0.72), 0.1);
      }
      return sh(u % 2 ? [186, 194, 204] : scaleRgb(curCoatRgb, 0.74), 0.06);
    }
    if (u === 8 || (l === 7 && u < 6) || (l === 11 && u > 9))
      return sh(scaleRgb(curCoatRgb, 0.68), 0.1);
    return sh(curCoatRgb, 0.16);
  };
  const skinFn = () => sh(curSkinRgb, 0.1);

  const redrawTex = (t: THREE.Texture, fn: (x: number, y: number) => string) => {
    const c = t.image as HTMLCanvasElement;
    const g = c.getContext('2d')!;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        g.fillStyle = fn(x, y);
        g.fillRect(x, y, 1, 1);
      }
    }
    t.needsUpdate = true;
  };

  const sleeve = limb(0.37, 0.56, coat);
  sleeve.position.z = -0.28;
  const skin = limb(0.335, 0.12, skinFn);
  skin.position.z = -0.6;
  const gl = limb(0.365, 0.47, glove);
  gl.position.z = -0.89;
  const cuff = limb(0.39, 0.1, gloveCuff);
  cuff.position.z = -0.69;
  arm.add(sleeve, skin, gl, cuff);

  const limbFaceFns = (fn: (x: number, y: number) => string) => [
    (x: number, y: number) => fn(y, 15 - x),
    (x: number, y: number) => fn(y, x),
    (x: number, y: number) => fn(x, y),
    (x: number, y: number) => fn(x, 15 - y),
    (x: number, y: number) => fn(x, 7),
    (x: number, y: number) => fn(x, 7),
  ];

  const updateArmAppearance = (appearance: CharacterAppearance) => {
    curSkinRgb = hexToRgb(appearance.skinTone);
    curCoatRgb = hexToRgb(appearance.outfitColor);
    curOutfitStyle = appearance.outfitStyle;
    const armScaleX = appearance.gender === 'girl' ? 0.86 : 1;
    arm.scale.set(armScaleX, armScaleX, 1);

    const sleeveMats = sleeve.material as THREE.MeshLambertMaterial[];
    const skinMats = skin.material as THREE.MeshLambertMaterial[];
    const glMats = gl.material as THREE.MeshLambertMaterial[];

    const coatFns = limbFaceFns(coat);
    const skinFns = limbFaceFns(skinFn);
    const glFns = limbFaceFns(glove);
    for (let i = 0; i < 6; i++) {
      if (sleeveMats[i].map) redrawTex(sleeveMats[i].map!, coatFns[i]);
      if (skinMats[i].map) redrawTex(skinMats[i].map!, skinFns[i]);
      if (glMats[i].map) redrawTex(glMats[i].map!, glFns[i]);
    }
  };

  const blockGeo = new THREE.BoxGeometry(1, 1, 1);
  const itemGeo = new THREE.BoxGeometry(0.56, 0.56, 0.56);
  const particleGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
  geometriesToDispose.push(blockGeo, itemGeo, particleGeo);

  const HARD: Record<number, number> = {
    1: 0.6,
    2: 0.5,
    3: 1.2,
    4: 0.8,
    5: 0,
    6: 1,
    7: 0.25,
  };
  const PC: Record<number, number> = {
    1: 0x6aaa40,
    2: 0x866043,
    3: 0x7d7d7d,
    4: 0xb28e54,
    5: 0x3e3e3e,
    6: 0x6b4a2a,
    7: 0x3f7a28,
    8: 0xbfe4ff,
  };

  return {
    T,
    physT,
    occData,
    occT,
    atlasT,
    crackT,
    HARD,
    PC,
    arm,
    armFns: {
      sh,
      tex,
      coat,
      skin: skinFn,
      gloveCuff,
      glove,
    },
    updateArmAppearance,
    itemGeo,
    particleGeo,
    blockGeo,
    dispose: () => {
      texturesToDispose.forEach((t) => t.dispose());
      materialsToDispose.forEach((m) => m.dispose());
      geometriesToDispose.forEach((g) => g.dispose());
    },
  };
}
