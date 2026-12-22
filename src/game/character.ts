import * as THREE from 'three';
import type { ArmPaletteFns } from './textures';
import type { HoldSlot } from './types';

export interface PlayerCharacter {
  group: THREE.Group;
  update: (state: {
    dt: number;
    time: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    vx: number;
    vy: number;
    vz: number;
    onGround: boolean;
    wet: boolean;
    sprint: boolean;
    swinging: boolean;
    swingP: number;
    hold: HoldSlot;
    mining: boolean;
    groundY: number;
    onWater: boolean;
    shadeFactor: number;
  }) => void;
  setVisible: (visible: boolean) => void;
  setHold: (hold: HoldSlot, blockMaterials: Record<number, THREE.MeshBasicMaterial[]>) => void;
  dispose: () => void;
}

export function createPlayerCharacter(
  armFns: ArmPaletteFns,
  blockMaterials: Record<number, THREE.MeshBasicMaterial[]>,
): PlayerCharacter {
  const disposables: { dispose: () => void }[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposables.push(t);
    return t;
  };

  const { sh, tex, coat, skin, gloveCuff, glove } = armFns;

  // Helper to create crisp pixelated Lambert materials
  const makePixelMat = (
    fn: (x: number, y: number) => string,
    opts?: { size?: number },
  ) => {
    const s = opts?.size ?? 16;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d')!;
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        g.fillStyle = fn(x, y);
        g.fillRect(x, y, 1, 1);
      }
    }
    const t = trackTex(new THREE.CanvasTexture(c));
    t.magFilter = t.minFilter = THREE.NearestFilter;
    return trackMat(new THREE.MeshLambertMaterial({ map: t }));
  };

  const makeSolidMat = (color: number) =>
    trackMat(new THREE.MeshLambertMaterial({ color }));

  // Exact same arm builder as textures.ts so 1st-person and 3rd-person arms are identical
  const makeArmLimb = (
    w: number,
    d: number,
    fn: (x: number, y: number) => string,
  ) => {
    const m = (p: (x: number, y: number) => string) => {
      const t = trackTex(tex(p));
      return trackMat(new THREE.MeshLambertMaterial({ map: t }));
    };
    const geo = trackGeo(new THREE.BoxGeometry(w, w, d));
    return new THREE.Mesh(geo, [
      m((x, y) => fn(y, 15 - x)),
      m((x, y) => fn(y, x)),
      m((x, y) => fn(x, y)),
      m((x, y) => fn(x, 15 - y)),
      m((x, y) => fn(x, 7)),
      m((x, y) => fn(x, 7)),
    ]);
  };

  const buildExactArm = () => {
    const armHolder = new THREE.Group();
    const inner = new THREE.Group();
    // Same exact 4 segments as textures.ts arm, scaled to 1.80-tall humanoid proportions
    const s = 0.62;
    const sleeve = makeArmLimb(0.37 * s, 0.56 * s, coat);
    sleeve.position.z = -0.28 * s;
    const wrist = makeArmLimb(0.335 * s, 0.12 * s, skin);
    wrist.position.z = -0.6 * s;
    const gl = makeArmLimb(0.365 * s, 0.47 * s, glove);
    gl.position.z = -0.89 * s;
    const cuff = makeArmLimb(0.39 * s, 0.1 * s, gloveCuff);
    cuff.position.z = -0.69 * s;
    inner.add(sleeve, wrist, gl, cuff);
    // Rotate -Z forward arm straight down along -Y from the shoulder pivot
    inner.rotation.x = -Math.PI / 2;
    // Slight outward shoulder offset so arm hangs cleanly outside torso
    inner.position.y = 0.04;
    armHolder.add(inner);
    return armHolder;
  };

  // Shared character palette materials
  const skinMat = makePixelMat(() => sh([196, 142, 106], 0.09));
  const skinShadowMat = makePixelMat(() => sh([168, 114, 82], 0.09));
  const lidMat = makePixelMat(() => sh([184, 130, 96], 0.08));
  const hairMat = makePixelMat((x, y) => {
    const streak = (x + y * 2) % 5 === 0 ? -0.08 : 0;
    return sh([74 - streak * 80, 44, 26], 0.22);
  });
  const hairDarkMat = makePixelMat(() => sh([54, 31, 18], 0.18));
  const coatMat = makePixelMat((x, y) => coat(x, Math.min(15, y + 3)));
  const coatTrimMat = makePixelMat(() => sh([24, 54, 78], 0.14));
  const coatWhiteTrimMat = makePixelMat(() => sh([196, 204, 214], 0.08));
  const shirtMat = makePixelMat(() => sh([214, 202, 182], 0.1));
  const beltMat = makePixelMat(() => sh([78, 48, 28], 0.16));
  const buckleMat = makePixelMat(() => sh([212, 168, 72], 0.14));
  const packMat = makePixelMat(() => sh([118, 78, 46], 0.18));
  const packDarkMat = makePixelMat(() => sh([86, 54, 30], 0.15));
  const bedrollMat = makePixelMat((x) =>
    x === 3 || x === 12 ? sh([78, 48, 28], 0.12) : sh([108, 126, 76], 0.16),
  );
  const pantsMat = makePixelMat((x, y) =>
    x === 0 || x === 15 || y % 5 === 4
      ? sh([34, 40, 54], 0.12)
      : sh([46, 54, 72], 0.16),
  );
  const bootMat = makePixelMat(() => sh([108, 68, 40], 0.18));
  const bootCuffMat = makePixelMat(() => sh([136, 88, 50], 0.15));
  const soleMat = makePixelMat(() => sh([42, 26, 16], 0.12));

  const scleraMat = makeSolidMat(0xf4f6fb);
  const irisMat = makeSolidMat(0x2d94ad);
  const pupilMat = makeSolidMat(0x10151d);
  const glintMat = makeSolidMat(0xffffff);
  const mouthMat = makeSolidMat(0x8e5240);

  const root = new THREE.Group();

  // ---------------- BODY ROOT (pelvis/hips bounce) ----------------
  const body = new THREE.Group();
  root.add(body);

  // ---------------- TORSO ----------------
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.68, 0);
  body.add(torsoPivot);

  const torsoMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.45, 0.64, 0.25)),
    coatMat,
  );
  torsoMesh.position.y = 0.32;
  torsoPivot.add(torsoMesh);

  // Inner shirt V-collar front chest
  const shirtV = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.15, 0.17, 0.02)),
    shirtMat,
  );
  shirtV.position.set(0, 0.54, -0.125);
  torsoPivot.add(shirtV);

  // Coat center seam & buttons (3D relief)
  const seam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.032, 0.44, 0.022)),
    coatTrimMat,
  );
  seam.position.set(0, 0.24, -0.126);
  torsoPivot.add(seam);

  for (let b = 0; b < 3; b++) {
    const btn = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.028, 0.028, 0.026)),
      buckleMat,
    );
    btn.position.set(0.028, 0.4 - b * 0.11, -0.132);
    torsoPivot.add(btn);
  }

  // 3D Raised Coat Collar around neck
  const collarBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.38, 0.08, 0.045)),
    coatTrimMat,
  );
  collarBack.position.set(0, 0.645, 0.105);
  const collarL = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.045, 0.08, 0.23)),
    coatTrimMat,
  );
  collarL.position.set(-0.185, 0.64, 0.005);
  const collarR = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.045, 0.08, 0.23)),
    coatTrimMat,
  );
  collarR.position.set(0.185, 0.64, 0.005);
  const collarTrimBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.39, 0.022, 0.052)),
    coatWhiteTrimMat,
  );
  collarTrimBack.position.set(0, 0.682, 0.105);
  torsoPivot.add(collarBack, collarL, collarR, collarTrimBack);

  // 3D Shoulder Straps
  for (const sx of [-1, 1]) {
    const strap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.13, 0.028, 0.24)),
      beltMat,
    );
    strap.position.set(sx * 0.16, 0.645, 0);
    const strapPin = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.032, 0.034, 0.032)),
      buckleMat,
    );
    strapPin.position.set(sx * 0.14, 0.65, -0.08);
    torsoPivot.add(strap, strapPin);
  }

  // 3D Belt & Golden Buckle
  const belt = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.475, 0.072, 0.272)),
    beltMat,
  );
  belt.position.set(0, 0.14, 0);
  const buckleOuter = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.105, 0.092, 0.03)),
    buckleMat,
  );
  buckleOuter.position.set(0, 0.14, -0.14);
  const buckleInner = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.052, 0.044, 0.034)),
    beltMat,
  );
  buckleInner.position.set(0, 0.14, -0.141);
  torsoPivot.add(belt, buckleOuter, buckleInner);

  // Diagonal 3D Chest Strap (for explorer satchel/pack)
  const chestStrap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.055, 0.6, 0.27)),
    beltMat,
  );
  chestStrap.position.set(0, 0.36, 0);
  chestStrap.rotation.z = 0.62;
  torsoPivot.add(chestStrap);

  // 3D Flared Coat Hem Flaps
  const coatTailBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.46, 0.16, 0.03)),
    coatMat,
  );
  coatTailBack.position.set(0, 0.02, 0.13);
  coatTailBack.rotation.x = 0.09;
  const coatTailL = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.03, 0.15, 0.25)),
    coatMat,
  );
  coatTailL.position.set(-0.23, 0.02, 0);
  coatTailL.rotation.z = -0.07;
  const coatTailR = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.03, 0.15, 0.25)),
    coatMat,
  );
  coatTailR.position.set(0.23, 0.02, 0);
  coatTailR.rotation.z = 0.07;
  torsoPivot.add(coatTailBack, coatTailL, coatTailR);

  // 3D Adventurer Backpack on the back (+Z)
  const backpack = new THREE.Group();
  backpack.position.set(0, 0.35, 0.19);
  torsoPivot.add(backpack);

  const packBody = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.34, 0.38, 0.15)),
    packMat,
  );
  const packFlap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.355, 0.12, 0.165)),
    packDarkMat,
  );
  packFlap.position.set(0, 0.135, 0.005);
  const packPocket = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.24, 0.15, 0.055)),
    packDarkMat,
  );
  packPocket.position.set(0, -0.06, 0.085);
  const bedroll = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.38, 0.095, 0.095)),
    bedrollMat,
  );
  bedroll.position.set(0, 0.235, 0);
  backpack.add(packBody, packFlap, packPocket, bedroll);

  for (const bx of [-0.09, 0.09]) {
    const clasp = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.04, 0.065, 0.025)),
      buckleMat,
    );
    clasp.position.set(bx, 0.075, 0.092);
    backpack.add(clasp);
  }

  // ---------------- NECK & 3D HEAD ----------------
  const neck = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.18, 0.08, 0.18)),
    skinShadowMat,
  );
  neck.position.set(0, 0.65, 0);
  torsoPivot.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.66, 0);
  torsoPivot.add(headPivot);

  const headBase = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.46, 0.46, 0.46)),
    skinMat,
  );
  headBase.position.y = 0.24;
  headPivot.add(headBase);

  // 3D Ears
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.048, 0.115, 0.085)),
      skinMat,
    );
    ear.position.set(sx * 0.245, 0.225, 0.01);
    const earInner = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.052, 0.065, 0.045)),
      skinShadowMat,
    );
    earInner.position.set(sx * 0.246, 0.22, 0.015);
    headPivot.add(ear, earInner);
  }

  // 3D Nose
  const nose = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.074, 0.074, 0.048)),
    skinShadowMat,
  );
  nose.position.set(0, 0.175, -0.245);
  headPivot.add(nose);

  // 3D Mouth (animates slightly when jumping/mining)
  const mouth = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.13, 0.03, 0.02)),
    mouthMat,
  );
  mouth.position.set(0, 0.092, -0.233);
  headPivot.add(mouth);

  // 3D Blinking Eyes + Eyebrows
  interface EyeRig {
    irisGroup: THREE.Group;
    upperLidPivot: THREE.Group;
    lowerLidPivot: THREE.Group;
    brow: THREE.Mesh;
    side: number;
  }
  const eyeRigs: EyeRig[] = [];

  for (const sx of [-1, 1]) {
    const ex = sx * 0.105;
    const ey = 0.245;
    const ez = -0.232;

    // Subtle recessed socket frame
    const socketRim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.112, 0.096, 0.016)),
      skinShadowMat,
    );
    socketRim.position.set(ex, ey, ez);
    headPivot.add(socketRim);

    // 3D Sclera
    const sclera = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.096, 0.08, 0.022)),
      scleraMat,
    );
    sclera.position.set(ex, ey, ez - 0.004);
    headPivot.add(sclera);

    // 3D Iris + Pupil + Specular Catchlight
    const irisGroup = new THREE.Group();
    irisGroup.position.set(ex, ey, ez - 0.009);
    headPivot.add(irisGroup);

    const iris = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.056, 0.062, 0.02)),
      irisMat,
    );
    const pupil = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.03, 0.036, 0.024)),
      pupilMat,
    );
    const glint = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.015, 0.015, 0.027)),
      glintMat,
    );
    glint.position.set(-0.012, 0.014, 0);
    irisGroup.add(iris, pupil, glint);

    // 3D Upper Eyelid (pivots/scales downward from top edge of eye)
    const upperLidPivot = new THREE.Group();
    upperLidPivot.position.set(ex, ey + 0.045, ez - 0.018);
    headPivot.add(upperLidPivot);

    const upperLid = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.106, 0.075, 0.028)),
      lidMat,
    );
    upperLid.position.y = -0.0375;
    upperLidPivot.add(upperLid);
    upperLidPivot.scale.y = 0.14;

    // 3D Lower Eyelid (rises slightly from bottom edge on blink)
    const lowerLidPivot = new THREE.Group();
    lowerLidPivot.position.set(ex, ey - 0.043, ez - 0.018);
    headPivot.add(lowerLidPivot);

    const lowerLid = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.106, 0.035, 0.028)),
      lidMat,
    );
    lowerLid.position.y = 0.0175;
    lowerLidPivot.add(lowerLid);
    lowerLidPivot.scale.y = 0.05;

    // 3D Eyebrow
    const brow = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.115, 0.03, 0.032)),
      hairDarkMat,
    );
    brow.position.set(ex, ey + 0.068, ez - 0.014);
    headPivot.add(brow);

    eyeRigs.push({
      irisGroup,
      upperLidPivot,
      lowerLidPivot,
      brow,
      side: sx,
    });
  }

  // 3D Sculpted Layered Hair
  const hairGroup = new THREE.Group();
  headPivot.add(hairGroup);

  // Main crown cap
  const hairTop = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.515, 0.095, 0.515)),
    hairMat,
  );
  hairTop.position.set(0, 0.465, 0.005);
  hairGroup.add(hairTop);

  // Back hair shell + stepped nape strands
  const hairBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.51, 0.41, 0.075)),
    hairMat,
  );
  hairBack.position.set(0, 0.275, 0.228);
  hairGroup.add(hairBack);

  const napeOffsets = [
    [-0.17, 0.05, 0.09],
    [-0.06, 0.03, 0.11],
    [0.06, 0.04, 0.1],
    [0.17, 0.055, 0.085],
  ];
  for (const [nx, ny, nh] of napeOffsets) {
    const lock = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.115, nh, 0.065)),
      hairDarkMat,
    );
    lock.position.set(nx, ny, 0.232);
    hairGroup.add(lock);
  }

  // Side hair walls + sideburns in front of ears
  for (const sx of [-1, 1]) {
    const sideUpper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.068, 0.22, 0.44)),
      hairMat,
    );
    sideUpper.position.set(sx * 0.232, 0.37, 0.018);
    const sideBack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.068, 0.21, 0.18)),
      hairMat,
    );
    sideBack.position.set(sx * 0.232, 0.175, 0.145);
    const sideburn = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.062, 0.15, 0.085)),
      hairDarkMat,
    );
    sideburn.position.set(sx * 0.228, 0.22, -0.145);
    hairGroup.add(sideUpper, sideBack, sideburn);
  }

  // 3D Front Bangs (franja assimétrica sobre a testa)
  const bangSpecs = [
    { x: -0.185, y: 0.365, w: 0.11, h: 0.13, d: 0.062, rz: 0.06 },
    { x: -0.09, y: 0.388, w: 0.1, h: 0.095, d: 0.068, rz: -0.04 },
    { x: 0.005, y: 0.372, w: 0.105, h: 0.125, d: 0.072, rz: 0.05 },
    { x: 0.1, y: 0.395, w: 0.095, h: 0.085, d: 0.064, rz: -0.06 },
    { x: 0.185, y: 0.36, w: 0.105, h: 0.135, d: 0.062, rz: -0.07 },
  ];
  for (const b of bangSpecs) {
    const strand = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.w, b.h, b.d)),
      hairMat,
    );
    strand.position.set(b.x, b.y, -0.242);
    strand.rotation.z = b.rz;
    hairGroup.add(strand);
  }

  // 3D Top Cowlick / Hair Tufts (topete que balança com movimento)
  const tuftPivot = new THREE.Group();
  tuftPivot.position.set(0, 0.505, -0.04);
  hairGroup.add(tuftPivot);

  const tuft1 = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.11, 0.09, 0.14)),
    hairMat,
  );
  tuft1.position.set(-0.04, 0.025, -0.03);
  tuft1.rotation.set(-0.28, 0.18, 0.14);

  const tuft2 = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.085, 0.105, 0.11)),
    hairDarkMat,
  );
  tuft2.position.set(0.05, 0.03, 0.03);
  tuft2.rotation.set(-0.22, -0.2, -0.18);

  const tuft3 = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.07, 0.075, 0.11)),
    hairMat,
  );
  tuft3.position.set(0.01, 0.015, -0.11);
  tuft3.rotation.set(-0.36, 0.05, 0.05);

  tuftPivot.add(tuft1, tuft2, tuft3);

  // ---------------- MATCHING ARMS ----------------
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.34, 0.58, 0);
  torsoPivot.add(leftArmPivot);
  leftArmPivot.add(buildExactArm());

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.34, 0.58, 0);
  torsoPivot.add(rightArmPivot);
  rightArmPivot.add(buildExactArm());

  // Held 3D block in right hand
  const heldBlockGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.24, 0.24));
  const heldBlock = new THREE.Mesh(heldBlockGeo, blockMaterials[1]);
  heldBlock.position.set(-0.04, -0.66, -0.13);
  heldBlock.rotation.set(0.35, 0.55, 0.15);
  heldBlock.visible = false;
  rightArmPivot.add(heldBlock);

  // ---------------- LEGS & 3D BOOTS ----------------
  const buildLeg = (sx: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(sx * 0.115, 0.68, 0);
    body.add(legPivot);

    const pants = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.21, 0.44, 0.22)),
      pantsMat,
    );
    pants.position.y = -0.22;
    legPivot.add(pants);

    const boot = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.225, 0.21, 0.235)),
      bootMat,
    );
    boot.position.y = -0.535;
    legPivot.add(boot);

    const bootCuff = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.242, 0.055, 0.252)),
      bootCuffMat,
    );
    bootCuff.position.y = -0.44;
    legPivot.add(bootCuff);

    const sole = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.232, 0.055, 0.275)),
      soleMat,
    );
    sole.position.set(0, -0.652, -0.02);
    legPivot.add(sole);

    return legPivot;
  };

  const leftLegPivot = buildLeg(-1);
  const rightLegPivot = buildLeg(1);

  // ---------------- DYNAMIC SUN-PROJECTED GROUND SHADOW ----------------
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 32;
  const sctx = shadowCanvas.getContext('2d')!;
  const grad = sctx.createRadialGradient(16, 16, 2, 16, 16, 15.5);
  grad.addColorStop(0, 'rgba(6, 10, 18, 0.92)');
  grad.addColorStop(0.55, 'rgba(6, 10, 18, 0.55)');
  grad.addColorStop(1, 'rgba(6, 10, 18, 0)');
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 32, 32);
  const shadowTex = trackTex(new THREE.CanvasTexture(shadowCanvas));

  const makeShadowMat = (opacity: number) =>
    trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );

  const shadowGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
  shadowGeo.rotateX(-Math.PI / 2);

  const shadowGroup = new THREE.Group();
  root.add(shadowGroup);

  // Horizontal direction opposite SUN = (-0.45, 0.6, 0.35) -> (+0.45, -0.35) normalized
  const sunCastLen = Math.hypot(0.45, 0.35);
  const sunCastX = 0.45 / sunCastLen;
  const sunCastZ = -0.35 / sunCastLen;
  const sunCastAngle = Math.atan2(sunCastX, sunCastZ);

  const bodyShadowMat = makeShadowMat(0.52);
  const bodyShadow = new THREE.Mesh(shadowGeo, bodyShadowMat);
  bodyShadow.rotation.y = sunCastAngle;
  shadowGroup.add(bodyShadow);

  const headShadowMat = makeShadowMat(0.36);
  const headShadow = new THREE.Mesh(shadowGeo, headShadowMat);
  shadowGroup.add(headShadow);

  const feetShadowGroup = new THREE.Group();
  shadowGroup.add(feetShadowGroup);
  const footShadowMatL = makeShadowMat(0.38);
  const footShadowMatR = makeShadowMat(0.38);
  const footShadowL = new THREE.Mesh(shadowGeo, footShadowMatL);
  const footShadowR = new THREE.Mesh(shadowGeo, footShadowMatR);
  feetShadowGroup.add(footShadowL, footShadowR);

  // Animation state
  let walkPhase = 0;
  let blinkTimer = 1.6;
  let blinkProgress = 0;
  let isBlinking = false;
  let doubleBlinkQueued = false;
  let smoothPitch = 0;

  return {
    group: root,
    setVisible: (visible) => {
      root.visible = visible;
    },
    setHold: (hold, mats) => {
      if (hold === 0) {
        heldBlock.visible = false;
      } else {
        heldBlock.visible = true;
        heldBlock.material = mats[hold] || mats[1];
      }
    },
    update: ({
      dt,
      time,
      x,
      y,
      z,
      yaw,
      pitch,
      vx,
      vy,
      vz,
      onGround,
      wet,
      sprint,
      swinging,
      swingP,
      hold,
      mining,
      groundY,
      onWater,
      shadeFactor,
    }) => {
      root.position.set(x, y, z);
      root.rotation.y = yaw;

      const horizSpeed = Math.hypot(vx, vz);
      const speedNorm = Math.min(1, horizSpeed / 5.6);

      if (horizSpeed > 0.15) {
        walkPhase += dt * (wet ? 6.5 : 5.5 + horizSpeed * 1.45);
      }

      // Smooth idle & walk cycles
      const stride = Math.sin(walkPhase) * speedNorm;
      const bounce = Math.abs(Math.cos(walkPhase)) * speedNorm;
      const idleBreath = Math.sin(time * 2.1) * 0.012;

      body.position.y = wet
        ? Math.sin(time * 3.2) * 0.04
        : onGround
          ? bounce * 0.045 + idleBreath
          : 0;

      // Forward sprint / swim lean
      const targetLean = wet
        ? -0.35 - speedNorm * 0.25
        : sprint && speedNorm > 0.4
          ? -0.18
          : -speedNorm * 0.06;
      torsoPivot.rotation.x += (targetLean - torsoPivot.rotation.x) * Math.min(1, dt * 10);

      // Head pitch tracking
      smoothPitch += (pitch - smoothPitch) * Math.min(1, dt * 14);
      headPivot.rotation.x = Math.max(-0.75, Math.min(0.75, smoothPitch * 0.85)) - torsoPivot.rotation.x * 0.5;
      headPivot.rotation.y = Math.sin(time * 0.7) * 0.03 * (1 - speedNorm);

      // Hair tuft subtle bounce from vertical velocity & wind
      tuftPivot.rotation.x =
        Math.max(-0.35, Math.min(0.35, -vy * 0.035)) +
        Math.sin(time * 3.4) * 0.04 +
        speedNorm * 0.12;
      tuftPivot.rotation.z = Math.cos(time * 2.7) * 0.03;

      // Legs animation
      if (wet) {
        const kick = Math.sin(time * 7.2) * 0.65;
        leftLegPivot.rotation.x = kick - 0.15;
        rightLegPivot.rotation.x = -kick - 0.15;
      } else if (!onGround) {
        const airPose = Math.max(-0.45, Math.min(0.45, -vy * 0.04));
        leftLegPivot.rotation.x += (0.28 + airPose - leftLegPivot.rotation.x) * Math.min(1, dt * 10);
        rightLegPivot.rotation.x += (-0.28 + airPose - rightLegPivot.rotation.x) * Math.min(1, dt * 10);
      } else {
        const targetLeg = stride * 0.82;
        leftLegPivot.rotation.x += (targetLeg - leftLegPivot.rotation.x) * Math.min(1, dt * 14);
        rightLegPivot.rotation.x += (-targetLeg - rightLegPivot.rotation.x) * Math.min(1, dt * 14);
      }

      // Arms animation (exact matching arms!)
      const armWalk = stride * 0.78;
      const idleSway = Math.sin(time * 1.9) * 0.045;
      if (wet) {
        leftArmPivot.rotation.x = Math.cos(time * 6.5) * 0.7 + 0.35;
        leftArmPivot.rotation.z = -0.22;
      } else if (!onGround) {
        leftArmPivot.rotation.x += (0.35 - leftArmPivot.rotation.x) * Math.min(1, dt * 10);
        leftArmPivot.rotation.z += (-0.26 - leftArmPivot.rotation.z) * Math.min(1, dt * 10);
      } else {
        leftArmPivot.rotation.x += (-armWalk + idleSway - leftArmPivot.rotation.x) * Math.min(1, dt * 14);
        leftArmPivot.rotation.z += (-0.06 - speedNorm * 0.08 - leftArmPivot.rotation.z) * Math.min(1, dt * 12);
      }

      // Right arm: mining/placing swing + held item pose
      if (swinging) {
        const s = Math.sin(swingP * Math.PI);
        rightArmPivot.rotation.x = 0.55 + s * 1.35;
        rightArmPivot.rotation.y = -s * 0.32;
        rightArmPivot.rotation.z = 0.14 - s * 0.25;
      } else if (wet) {
        rightArmPivot.rotation.x = -Math.cos(time * 6.5) * 0.7 + 0.35;
        rightArmPivot.rotation.y = 0;
        rightArmPivot.rotation.z = 0.22;
      } else if (!onGround) {
        rightArmPivot.rotation.x += (0.35 - rightArmPivot.rotation.x) * Math.min(1, dt * 10);
        rightArmPivot.rotation.y *= 0.85;
        rightArmPivot.rotation.z += (0.26 - rightArmPivot.rotation.z) * Math.min(1, dt * 10);
      } else {
        const holdLift = hold !== 0 ? 0.32 : 0;
        rightArmPivot.rotation.x += (armWalk - idleSway + holdLift - rightArmPivot.rotation.x) * Math.min(1, dt * 14);
        rightArmPivot.rotation.y *= 0.85;
        rightArmPivot.rotation.z += (0.06 + speedNorm * 0.08 - rightArmPivot.rotation.z) * Math.min(1, dt * 12);
      }

      // 3D Blinking Eyes + Eyebrow expressions
      blinkTimer -= dt;
      if (!isBlinking && blinkTimer <= 0) {
        isBlinking = true;
        blinkProgress = 0;
        doubleBlinkQueued = Math.random() < 0.22;
      }

      let blinkAmount = 0;
      if (isBlinking) {
        blinkProgress += dt / 0.15;
        if (blinkProgress >= 1) {
          isBlinking = false;
          blinkAmount = 0;
          if (doubleBlinkQueued) {
            doubleBlinkQueued = false;
            blinkTimer = 0.08;
          } else {
            blinkTimer = 2.2 + Math.random() * 3.4;
          }
        } else {
          blinkAmount = Math.sin(blinkProgress * Math.PI);
        }
      }

      const squint = wet ? 0.32 : mining ? 0.18 : 0;
      const lidClose = Math.max(blinkAmount, squint);
      const lookX = Math.sin(time * 0.85) * 0.008;
      const lookY = Math.max(-0.01, Math.min(0.01, smoothPitch * 0.015));

      for (const eye of eyeRigs) {
        eye.upperLidPivot.scale.y = 0.12 + lidClose * 0.96;
        eye.lowerLidPivot.scale.y = 0.05 + lidClose * 0.45;
        eye.irisGroup.position.x = eye.side * 0.105 + lookX;
        eye.irisGroup.position.y = 0.245 + lookY;

        // Expressive eyebrows (furrowed when mining, raised when jumping)
        const browTilt = mining ? eye.side * 0.16 : sprint ? eye.side * 0.08 : 0;
        const browLift = !onGround && vy > 1.5 ? 0.018 : mining ? -0.01 : 0;
        eye.brow.rotation.z = browTilt;
        eye.brow.position.y = 0.313 + browLift;
      }

      // Subtle mouth expression when jumping or mining
      mouth.scale.y = !onGround && vy > 2 ? 1.7 : mining ? 1.35 : 1;

      // Update dynamic sun-projected ground shadow
      const heightAbove = Math.max(0, y - groundY);
      const heightFade = Math.max(0, 1 - heightAbove / 6.5);
      shadowGroup.visible = heightFade > 0.02;
      if (shadowGroup.visible) {
        shadowGroup.position.set(0, groundY - y + 0.022, 0);
        // Counter-rotate root yaw so the cast direction stays aligned with world SUN
        shadowGroup.rotation.y = -yaw;
        feetShadowGroup.rotation.y = yaw;

        const airScale = Math.max(0.45, 1 - heightAbove * 0.09);
        const waterMul = onWater ? 0.45 : 1;
        const shadeMul = 0.45 + 0.55 * shadeFactor;
        const alphaBase = heightFade * waterMul * shadeMul;

        const castOffset = 0.18 + Math.min(1.4, heightAbove * 0.32);
        bodyShadow.position.set(sunCastX * castOffset, 0, sunCastZ * castOffset);
        bodyShadow.scale.set(0.84 * airScale, 1, 1.18 * airScale);
        bodyShadowMat.opacity = 0.52 * alphaBase;

        const headOffset = castOffset + 0.48;
        headShadow.position.set(sunCastX * headOffset, 0.002, sunCastZ * headOffset);
        headShadow.scale.set(0.66 * airScale, 1, 0.66 * airScale);
        headShadowMat.opacity = 0.34 * alphaBase;

        const strideShift = stride * 0.24;
        footShadowL.position.set(-0.12, 0.003, -strideShift);
        footShadowR.position.set(0.12, 0.003, strideShift);
        footShadowL.scale.set(0.32 * airScale, 1, 0.38 * airScale);
        footShadowR.scale.set(0.32 * airScale, 1, 0.38 * airScale);
        footShadowMatL.opacity = 0.38 * alphaBase;
        footShadowMatR.opacity = 0.38 * alphaBase;
      }
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
