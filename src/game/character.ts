import * as THREE from 'three';
import { hexToRgb, type ArmPaletteFns } from './textures';
import { DEFAULT_APPEARANCE, type CharacterAppearance, type HoldSlot } from './types';

export interface PlayerCharacter {
  group: THREE.Group;
  applyAppearance: (appearance: CharacterAppearance) => void;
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
    isPreview?: boolean;
  }) => void;
  setVisible: (visible: boolean) => void;
  setHold: (hold: HoldSlot, blockMaterials: Record<number, THREE.MeshBasicMaterial[]>) => void;
  dispose: () => void;
}

export function createPlayerCharacter(
  armFns: ArmPaletteFns,
  blockMaterials: Record<number, THREE.MeshBasicMaterial[]>,
  initialAppearance: CharacterAppearance = DEFAULT_APPEARANCE,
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

  const { sh, tex } = armFns;

  let curSkinRgb: [number, number, number] = hexToRgb(initialAppearance.skinTone);
  let curCoatRgb: [number, number, number] = hexToRgb(initialAppearance.outfitColor);
  let curHairRgb: [number, number, number] = hexToRgb(initialAppearance.hairColor);
  let curAppearance: CharacterAppearance = { ...initialAppearance };

  const scaleRgb = (c: [number, number, number], k: number): [number, number, number] => [
    Math.min(255, Math.max(0, (c[0] * k) | 0)),
    Math.min(255, Math.max(0, (c[1] * k) | 0)),
    Math.min(255, Math.max(0, (c[2] * k) | 0)),
  ];

  // Texture generators synchronized with textures.ts arm
  const skinPixel = () => sh(curSkinRgb, 0.09);
  const skinShadowPixel = () => sh(scaleRgb(curSkinRgb, 0.84), 0.09);
  const lidPixel = () => sh(scaleRgb(curSkinRgb, 0.92), 0.08);
  const hairPixel = (x: number, y: number) => {
    const k = (x + y * 2) % 5 === 0 ? 0.86 : 1;
    return sh(scaleRgb(curHairRgb, k), 0.2);
  };
  const hairDarkPixel = () => sh(scaleRgb(curHairRgb, 0.74), 0.18);

  const coatArmPixel = (u: number, l: number) => {
    if (l <= 1) return sh(scaleRgb(curCoatRgb, 0.48), 0.12);
    if (l === 2) {
      if (curAppearance.outfitStyle === 'armor') {
        return sh(u % 2 ? [196, 204, 214] : [126, 134, 146], 0.08);
      }
      if (curAppearance.outfitStyle === 'hoodie') {
        return sh(scaleRgb(curCoatRgb, 0.72), 0.1);
      }
      return sh(u % 2 ? [186, 194, 204] : scaleRgb(curCoatRgb, 0.74), 0.06);
    }
    if (u === 8 || (l === 7 && u < 6) || (l === 11 && u > 9)) {
      return sh(scaleRgb(curCoatRgb, 0.68), 0.1);
    }
    return sh(curCoatRgb, 0.16);
  };
  const coatBodyPixel = (x: number, y: number) => coatArmPixel(x, Math.min(15, y + 3));
  const coatTrimPixel = () => sh(scaleRgb(curCoatRgb, 0.56), 0.14);
  const gloveCuffPixel = (_u: number, l: number) =>
    sh(
      l < 3 || l > 12
        ? [46, 28, 18]
        : l === 7 || l === 8
          ? [176, 128, 78]
          : [84, 52, 32],
      0.16,
    );
  const glovePixel = (u: number, l: number) => {
    if ((u === 2 || u === 13) && l % 3 !== 2) return sh(scaleRgb(curSkinRgb, 1.12), 0.06);
    if (l >= 2 && l <= 6 && u >= 4 && u <= 11) {
      return sh(l === 2 || l === 6 ? [64, 38, 22] : [108, 68, 40], 0.14);
    }
    if (u === 0 || u === 15 || l === 0) return sh([92, 56, 32], 0.14);
    return sh([136, 88, 50], 0.2);
  };

  interface DynamicTexEntry {
    tex: THREE.CanvasTexture;
    fn: (x: number, y: number) => string;
  }
  const skinTexEntries: DynamicTexEntry[] = [];
  const hairTexEntries: DynamicTexEntry[] = [];
  const coatTexEntries: DynamicTexEntry[] = [];

  const redrawTex = (t: THREE.CanvasTexture, fn: (x: number, y: number) => string) => {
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

  const makeDynamicPixelMat = (
    fn: (x: number, y: number) => string,
    bucket?: DynamicTexEntry[],
  ) => {
    const t = trackTex(tex(fn));
    if (bucket) bucket.push({ tex: t, fn });
    return trackMat(new THREE.MeshLambertMaterial({ map: t }));
  };

  const makeStaticPixelMat = (fn: (x: number, y: number) => string) =>
    trackMat(new THREE.MeshLambertMaterial({ map: trackTex(tex(fn)) }));

  const makeSolidMat = (color: number, extra?: THREE.MeshLambertMaterialParameters) =>
    trackMat(new THREE.MeshLambertMaterial({ color, ...extra }));

  const limbFaceFns = (fn: (x: number, y: number) => string) => [
    (x: number, y: number) => fn(y, 15 - x),
    (x: number, y: number) => fn(y, x),
    (x: number, y: number) => fn(x, y),
    (x: number, y: number) => fn(x, 15 - y),
    (x: number, y: number) => fn(x, 7),
    (x: number, y: number) => fn(x, 7),
  ];

  const makeArmLimb = (
    w: number,
    d: number,
    fn: (x: number, y: number) => string,
    bucket?: DynamicTexEntry[],
  ) => {
    const fns = limbFaceFns(fn);
    const mats = fns.map((f) => makeDynamicPixelMat(f, bucket));
    const geo = trackGeo(new THREE.BoxGeometry(w, w, d));
    return new THREE.Mesh(geo, mats);
  };

  const buildExactArm = () => {
    const armHolder = new THREE.Group();
    const inner = new THREE.Group();
    const s = 0.62;
    const sleeve = makeArmLimb(0.37 * s, 0.56 * s, coatArmPixel, coatTexEntries);
    sleeve.position.z = -0.28 * s;
    const wrist = makeArmLimb(0.335 * s, 0.12 * s, skinPixel, skinTexEntries);
    wrist.position.z = -0.6 * s;
    const gl = makeArmLimb(0.365 * s, 0.47 * s, glovePixel, skinTexEntries);
    gl.position.z = -0.89 * s;
    const cuff = makeArmLimb(0.39 * s, 0.1 * s, gloveCuffPixel);
    cuff.position.z = -0.69 * s;
    inner.add(sleeve, wrist, gl, cuff);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.04;
    armHolder.add(inner);
    return armHolder;
  };

  // Dynamic materials
  const skinMat = makeDynamicPixelMat(skinPixel, skinTexEntries);
  const skinShadowMat = makeDynamicPixelMat(skinShadowPixel, skinTexEntries);
  const lidMat = makeDynamicPixelMat(lidPixel, skinTexEntries);
  const hairMat = makeDynamicPixelMat(hairPixel, hairTexEntries);
  const hairDarkMat = makeDynamicPixelMat(hairDarkPixel, hairTexEntries);
  const coatMat = makeDynamicPixelMat(coatBodyPixel, coatTexEntries);
  const coatTrimMat = makeDynamicPixelMat(coatTrimPixel, coatTexEntries);

  // Static accent materials
  const coatWhiteTrimMat = makeStaticPixelMat(() => sh([196, 204, 214], 0.08));
  const shirtMat = makeStaticPixelMat(() => sh([214, 202, 182], 0.1));
  const beltMat = makeStaticPixelMat(() => sh([78, 48, 28], 0.16));
  const buckleMat = makeStaticPixelMat(() => sh([212, 168, 72], 0.14));
  const packMat = makeStaticPixelMat(() => sh([118, 78, 46], 0.18));
  const packDarkMat = makeStaticPixelMat(() => sh([86, 54, 30], 0.15));
  const bedrollMat = makeStaticPixelMat((x) =>
    x === 3 || x === 12 ? sh([78, 48, 28], 0.12) : sh([108, 126, 76], 0.16),
  );
  const pantsMat = makeStaticPixelMat((x, y) =>
    x === 0 || x === 15 || y % 5 === 4 ? sh([34, 40, 54], 0.12) : sh([46, 54, 72], 0.16),
  );
  const bootMat = makeStaticPixelMat(() => sh([108, 68, 40], 0.18));
  const bootCuffMat = makeStaticPixelMat(() => sh([136, 88, 50], 0.15));
  const soleMat = makeStaticPixelMat(() => sh([42, 26, 16], 0.12));
  const steelMat = makeStaticPixelMat(() => sh([175, 184, 198], 0.14));
  const scarfMat = makeStaticPixelMat((x) =>
    x % 4 === 0 ? sh([196, 72, 62], 0.12) : sh([218, 102, 74], 0.14),
  );
  const hatMat = makeStaticPixelMat(() => sh([132, 90, 54], 0.16));
  const hatBandMat = makeStaticPixelMat(() => sh([54, 34, 22], 0.12));
  const goldMat = makeStaticPixelMat(() => sh([234, 188, 58], 0.12));
  const gemMat = makeSolidMat(0x40e0ff, { emissive: 0x105566 });
  const glassesFrameMat = makeSolidMat(0x1f2430);
  const glassesLensMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xaad8ff,
      transparent: true,
      opacity: 0.42,
    }),
  );

  const scleraMat = makeSolidMat(0xf4f6fb);
  const irisMat = makeSolidMat(0x2d94ad);
  const pupilMat = makeSolidMat(0x10151d);
  const glintMat = makeSolidMat(0xffffff);
  const lashMat = makeSolidMat(0x1b1518);
  const mouthMat = makeSolidMat(0x8e5240);
  const blushMat = makeSolidMat(0xe88a84);

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // ---------------- TORSO ----------------
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.68, 0);
  body.add(torsoPivot);

  const torsoCore = new THREE.Group();
  torsoPivot.add(torsoCore);

  const torsoMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.45, 0.64, 0.25)),
    coatMat,
  );
  torsoMesh.position.y = 0.32;
  torsoCore.add(torsoMesh);

  // Coat Style Group (Classic coat collar, buttons, tails)
  const coatStyleGroup = new THREE.Group();
  torsoCore.add(coatStyleGroup);

  const shirtV = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.15, 0.17, 0.02)),
    shirtMat,
  );
  shirtV.position.set(0, 0.54, -0.125);
  coatStyleGroup.add(shirtV);

  const seam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.032, 0.44, 0.022)),
    coatTrimMat,
  );
  seam.position.set(0, 0.24, -0.126);
  coatStyleGroup.add(seam);

  for (let b = 0; b < 3; b++) {
    const btn = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.028, 0.028, 0.026)),
      buckleMat,
    );
    btn.position.set(0.028, 0.4 - b * 0.11, -0.132);
    coatStyleGroup.add(btn);
  }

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
  coatStyleGroup.add(collarBack, collarL, collarR, collarTrimBack);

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
    coatStyleGroup.add(strap, strapPin);
  }

  // Hoodie Style Group (Folded 3D hood + front pocket + strings)
  const hoodieStyleGroup = new THREE.Group();
  torsoCore.add(hoodieStyleGroup);
  const hoodBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.42, 0.17, 0.12)),
    coatTrimMat,
  );
  hoodBack.position.set(0, 0.59, 0.145);
  hoodBack.rotation.x = 0.22;
  const hoodPocket = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.3, 0.16, 0.035)),
    coatTrimMat,
  );
  hoodPocket.position.set(0, 0.14, -0.132);
  for (const sx of [-0.045, 0.045]) {
    const draw = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.022, 0.15, 0.024)),
      coatWhiteTrimMat,
    );
    draw.position.set(sx, 0.53, -0.134);
    hoodieStyleGroup.add(draw);
  }
  hoodieStyleGroup.add(hoodBack, hoodPocket);

  // Tunic Style Group (Chest emblem + flared tunic skirt)
  const tunicStyleGroup = new THREE.Group();
  torsoCore.add(tunicStyleGroup);
  const chestCrest = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.11, 0.12, 0.025)),
    buckleMat,
  );
  chestCrest.position.set(0, 0.45, -0.132);
  const tunicSkirtF = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.47, 0.2, 0.035)),
    coatMat,
  );
  tunicSkirtF.position.set(0, -0.02, -0.125);
  tunicSkirtF.rotation.x = -0.12;
  tunicStyleGroup.add(chestCrest, tunicSkirtF);

  // Armor Style Group (3D chestplate + pauldrons)
  const armorStyleGroup = new THREE.Group();
  torsoCore.add(armorStyleGroup);
  const chestPlate = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.475, 0.36, 0.285)),
    steelMat,
  );
  chestPlate.position.set(0, 0.44, 0);
  const plateGem = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.075, 0.075, 0.03)),
    goldMat,
  );
  plateGem.position.set(0, 0.48, -0.148);
  armorStyleGroup.add(chestPlate, plateGem);

  // Shared 3D Belt & Golden Buckle + Coat Tail Flaps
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
  torsoCore.add(belt, buckleOuter, buckleInner);

  const hemFlapsGroup = new THREE.Group();
  torsoCore.add(hemFlapsGroup);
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
  hemFlapsGroup.add(coatTailBack, coatTailL, coatTailR);

  // 3D Scarf Accessory (around neck + trailing tail)
  const scarfGroup = new THREE.Group();
  torsoPivot.add(scarfGroup);
  const scarfRing = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.32, 0.09, 0.27)),
    scarfMat,
  );
  scarfRing.position.set(0, 0.64, 0);
  const scarfTailFront = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.09, 0.23, 0.035)),
    scarfMat,
  );
  scarfTailFront.position.set(0.07, 0.52, -0.145);
  scarfTailFront.rotation.z = -0.12;
  const scarfTailBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.1, 0.26, 0.035)),
    scarfMat,
  );
  scarfTailBack.position.set(-0.07, 0.51, 0.145);
  scarfTailBack.rotation.x = 0.14;
  scarfGroup.add(scarfRing, scarfTailFront, scarfTailBack);

  // 3D Explorer Backpack Accessory + Diagonal Strap
  const backpackGroup = new THREE.Group();
  torsoPivot.add(backpackGroup);

  const chestStrap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.055, 0.6, 0.27)),
    beltMat,
  );
  chestStrap.position.set(0, 0.36, 0);
  chestStrap.rotation.z = 0.62;
  backpackGroup.add(chestStrap);

  const backpack = new THREE.Group();
  backpack.position.set(0, 0.35, 0.19);
  backpackGroup.add(backpack);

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

  // 3D Cheek Blush
  const blushGroup = new THREE.Group();
  headPivot.add(blushGroup);
  for (const sx of [-1, 1]) {
    const blush = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.075, 0.036, 0.015)),
      blushMat,
    );
    blush.position.set(sx * 0.145, 0.155, -0.233);
    blushGroup.add(blush);
  }

  // 3D Mouth Variants
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, 0.092, -0.233);
  headPivot.add(mouthGroup);

  const mouthBar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.125, 0.028, 0.02)),
    mouthMat,
  );
  const mouthCornerL = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.026, 0.024, 0.022)),
    mouthMat,
  );
  const mouthCornerR = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.026, 0.024, 0.022)),
    mouthMat,
  );
  mouthGroup.add(mouthBar, mouthCornerL, mouthCornerR);

  // 3D Blinking Eyes + Eyebrows + Eyelashes
  interface EyeRig {
    irisGroup: THREE.Group;
    irisMesh: THREE.Mesh;
    pupilMesh: THREE.Mesh;
    glint2Mesh: THREE.Mesh;
    upperLidPivot: THREE.Group;
    lowerLidPivot: THREE.Group;
    brow: THREE.Mesh;
    lash: THREE.Mesh;
    side: number;
  }
  const eyeRigs: EyeRig[] = [];

  for (const sx of [-1, 1]) {
    const ex = sx * 0.105;
    const ey = 0.245;
    const ez = -0.232;

    const socketRim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.112, 0.096, 0.016)),
      skinShadowMat,
    );
    socketRim.position.set(ex, ey, ez);
    headPivot.add(socketRim);

    const sclera = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.096, 0.08, 0.022)),
      scleraMat,
    );
    sclera.position.set(ex, ey, ez - 0.004);
    headPivot.add(sclera);

    const irisGroup = new THREE.Group();
    irisGroup.position.set(ex, ey, ez - 0.009);
    headPivot.add(irisGroup);

    const irisMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.056, 0.062, 0.02)),
      irisMat,
    );
    const pupilMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.03, 0.036, 0.024)),
      pupilMat,
    );
    const glint1 = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.015, 0.015, 0.027)),
      glintMat,
    );
    glint1.position.set(-0.012, 0.014, 0);
    const glint2Mesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.01, 0.01, 0.027)),
      glintMat,
    );
    glint2Mesh.position.set(0.012, -0.012, 0);
    irisGroup.add(irisMesh, pupilMesh, glint1, glint2Mesh);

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

    // 3D Outer corner eyelash
    const lash = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.035, 0.018, 0.025)),
      lashMat,
    );
    lash.position.set(ex + sx * 0.054, ey + 0.036, ez - 0.016);
    lash.rotation.z = sx * 0.3;
    headPivot.add(lash);

    // 3D Eyebrow
    const brow = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.115, 0.03, 0.032)),
      hairDarkMat,
    );
    brow.position.set(ex, ey + 0.068, ez - 0.014);
    headPivot.add(brow);

    eyeRigs.push({
      irisGroup,
      irisMesh,
      pupilMesh,
      glint2Mesh,
      upperLidPivot,
      lowerLidPivot,
      brow,
      lash,
      side: sx,
    });
  }

  // 3D Glasses Accessory
  const glassesGroup = new THREE.Group();
  glassesGroup.position.set(0, 0.245, -0.26);
  headPivot.add(glassesGroup);
  const glBridge = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.065, 0.022, 0.02)),
    glassesFrameMat,
  );
  glassesGroup.add(glBridge);
  for (const sx of [-1, 1]) {
    const lx = sx * 0.108;
    const topRim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.145, 0.02, 0.024)),
      glassesFrameMat,
    );
    topRim.position.set(lx, 0.055, 0);
    const botRim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.145, 0.02, 0.024)),
      glassesFrameMat,
    );
    botRim.position.set(lx, -0.055, 0);
    const outRim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.02, 0.11, 0.024)),
      glassesFrameMat,
    );
    outRim.position.set(lx + sx * 0.064, 0, 0);
    const inRim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.02, 0.11, 0.024)),
      glassesFrameMat,
    );
    inRim.position.set(lx - sx * 0.064, 0, 0);
    const lens = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.115, 0.092, 0.012)),
      glassesLensMat,
    );
    lens.position.set(lx, 0, 0.004);
    const armTemple = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.02, 0.022, 0.27)),
      glassesFrameMat,
    );
    armTemple.position.set(sx * 0.236, 0.01, 0.13);
    glassesGroup.add(topRim, botRim, outRim, inRim, lens, armTemple);
  }

  // ---------------- 3D SCULPTED HAIRSTYLES ----------------
  const hairBaseGroup = new THREE.Group();
  headPivot.add(hairBaseGroup);

  const hairTop = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.515, 0.095, 0.515)),
    hairMat,
  );
  hairTop.position.set(0, 0.465, 0.005);
  hairBaseGroup.add(hairTop);

  const hairBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.51, 0.41, 0.075)),
    hairMat,
  );
  hairBack.position.set(0, 0.275, 0.228);
  hairBaseGroup.add(hairBack);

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
    hairBaseGroup.add(sideUpper, sideBack, sideburn);
  }

  // Shared 3D Bangs
  const bangsGroup = new THREE.Group();
  hairBaseGroup.add(bangsGroup);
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
    bangsGroup.add(strand);
  }

  // Dynamic Hair Style Extras
  // 1. Adventure tuft
  const tuftPivot = new THREE.Group();
  tuftPivot.position.set(0, 0.505, -0.04);
  hairBaseGroup.add(tuftPivot);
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

  // 2. Long flowing hair locks
  const longHairGroup = new THREE.Group();
  hairBaseGroup.add(longHairGroup);
  const longBackCurtain = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.49, 0.36, 0.085)),
    hairMat,
  );
  longBackCurtain.position.set(0, -0.05, 0.235);
  longBackCurtain.rotation.x = 0.08;
  longHairGroup.add(longBackCurtain);
  for (const sx of [-1, 1]) {
    const frontLock = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.078, 0.3, 0.095)),
      hairDarkMat,
    );
    frontLock.position.set(sx * 0.225, 0.04, -0.13);
    const backSideLock = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.082, 0.34, 0.15)),
      hairMat,
    );
    backSideLock.position.set(sx * 0.215, -0.02, 0.14);
    longHairGroup.add(frontLock, backSideLock);
  }

  // 3. Ponytail (with dynamic bounce pivot!)
  const ponytailPivot = new THREE.Group();
  ponytailPivot.position.set(0, 0.31, 0.255);
  hairBaseGroup.add(ponytailPivot);
  const hairTie = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.14, 0.06, 0.07)),
    scarfMat,
  );
  const ponyTailUpper = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.145, 0.24, 0.115)),
    hairMat,
  );
  ponyTailUpper.position.set(0, -0.12, 0.045);
  ponyTailUpper.rotation.x = 0.26;
  const ponyTailTip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.105, 0.18, 0.09)),
    hairDarkMat,
  );
  ponyTailTip.position.set(0, -0.29, 0.085);
  ponyTailTip.rotation.x = 0.14;
  ponytailPivot.add(hairTie, ponyTailUpper, ponyTailTip);

  // 4. Spiky hair
  const spikyHairGroup = new THREE.Group();
  hairBaseGroup.add(spikyHairGroup);
  const spikes = [
    { x: -0.14, y: 0.54, z: -0.12, rx: -0.45, rz: 0.25, h: 0.15 },
    { x: 0.0, y: 0.56, z: -0.14, rx: -0.52, rz: 0.0, h: 0.17 },
    { x: 0.14, y: 0.54, z: -0.11, rx: -0.42, rz: -0.25, h: 0.15 },
    { x: -0.11, y: 0.55, z: 0.05, rx: -0.18, rz: 0.3, h: 0.16 },
    { x: 0.11, y: 0.55, z: 0.05, rx: -0.18, rz: -0.3, h: 0.16 },
    { x: 0.0, y: 0.53, z: 0.18, rx: 0.35, rz: 0.0, h: 0.14 },
  ];
  for (const sp of spikes) {
    const spike = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.09, sp.h, 0.09)),
      hairMat,
    );
    spike.position.set(sp.x, sp.y, sp.z);
    spike.rotation.set(sp.rx, 0, sp.rz);
    spikyHairGroup.add(spike);
  }

  // 5. Bob / Chanel curved ends
  const bobHairGroup = new THREE.Group();
  hairBaseGroup.add(bobHairGroup);
  for (const sx of [-1, 1]) {
    const cheekBob = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.075, 0.26, 0.28)),
      hairMat,
    );
    cheekBob.position.set(sx * 0.236, 0.12, -0.02);
    cheekBob.rotation.z = -sx * 0.08;
    bobHairGroup.add(cheekBob);
  }
  const bobBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.51, 0.14, 0.085)),
    hairDarkMat,
  );
  bobBack.position.set(0, 0.04, 0.22);
  bobHairGroup.add(bobBack);

  // ---------------- HEADGEAR ACCESSORIES (HAT & CROWN) ----------------
  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 0.48, 0);
  headPivot.add(hatGroup);
  const hatCrown = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.53, 0.16, 0.53)),
    hatMat,
  );
  hatCrown.position.y = 0.07;
  const hatBand = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.545, 0.05, 0.545)),
    hatBandMat,
  );
  hatBand.position.y = 0.015;
  const hatBrim = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.56, 0.032, 0.22)),
    hatMat,
  );
  hatBrim.position.set(0, -0.005, -0.31);
  hatBrim.rotation.x = 0.08;
  hatGroup.add(hatCrown, hatBand, hatBrim);

  const crownGroup = new THREE.Group();
  crownGroup.position.set(0, 0.51, 0);
  headPivot.add(crownGroup);
  const crownBase = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.42, 0.065, 0.42)),
    goldMat,
  );
  crownGroup.add(crownBase);
  for (const [px, pz] of [
    [-0.17, -0.17],
    [0, -0.18],
    [0.17, -0.17],
    [-0.17, 0.17],
    [0.17, 0.17],
    [-0.18, 0],
    [0.18, 0],
    [0, 0.18],
  ]) {
    const prong = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.065, 0.095, 0.065)),
      goldMat,
    );
    prong.position.set(px, 0.07, pz);
    crownGroup.add(prong);
  }
  const crownGem = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.065, 0.065, 0.03)),
    gemMat,
  );
  crownGem.position.set(0, 0.01, -0.215);
  crownGroup.add(crownGem);

  // ---------------- MATCHING ARMS + PAULDRONS ----------------
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.34, 0.58, 0);
  torsoPivot.add(leftArmPivot);
  const leftArmModel = buildExactArm();
  leftArmPivot.add(leftArmModel);
  const leftPauldron = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.28, 0.14, 0.27)),
    steelMat,
  );
  leftPauldron.position.set(-0.01, -0.02, 0);
  leftArmPivot.add(leftPauldron);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.34, 0.58, 0);
  torsoPivot.add(rightArmPivot);
  const rightArmModel = buildExactArm();
  rightArmPivot.add(rightArmModel);
  const rightPauldron = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.28, 0.14, 0.27)),
    steelMat,
  );
  rightPauldron.position.set(0.01, -0.02, 0);
  rightArmPivot.add(rightPauldron);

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

  // ---------------- APPLY APPEARANCE ----------------
  const applyAppearance = (next: CharacterAppearance) => {
    curAppearance = { ...next };
    curSkinRgb = hexToRgb(next.skinTone);
    curCoatRgb = hexToRgb(next.outfitColor);
    curHairRgb = hexToRgb(next.hairColor);

    for (const e of skinTexEntries) redrawTex(e.tex, e.fn);
    for (const e of hairTexEntries) redrawTex(e.tex, e.fn);
    for (const e of coatTexEntries) redrawTex(e.tex, e.fn);

    // Gender silhouette
    const isGirl = next.gender === 'girl';
    torsoCore.scale.set(isGirl ? 0.88 : 1, 1, isGirl ? 0.92 : 1);
    const armX = isGirl ? 0.305 : 0.34;
    leftArmPivot.position.x = -armX;
    rightArmPivot.position.x = armX;
    const armW = isGirl ? 0.86 : 1;
    leftArmModel.scale.set(armW, 1, armW);
    rightArmModel.scale.set(armW, 1, armW);
    leftLegPivot.position.x = isGirl ? -0.102 : -0.115;
    rightLegPivot.position.x = isGirl ? 0.102 : 0.115;

    // Outfit style visibility
    coatStyleGroup.visible = next.outfitStyle === 'coat';
    hoodieStyleGroup.visible = next.outfitStyle === 'hoodie';
    tunicStyleGroup.visible = next.outfitStyle === 'tunic';
    armorStyleGroup.visible = next.outfitStyle === 'armor';
    leftPauldron.visible = next.outfitStyle === 'armor';
    rightPauldron.visible = next.outfitStyle === 'armor';
    hemFlapsGroup.visible = next.outfitStyle === 'coat' || next.outfitStyle === 'tunic';

    // Hair styles
    tuftPivot.visible = next.hairStyle === 'adventure';
    longHairGroup.visible = next.hairStyle === 'long';
    ponytailPivot.visible = next.hairStyle === 'ponytail';
    spikyHairGroup.visible = next.hairStyle === 'spiky';
    bobHairGroup.visible = next.hairStyle === 'bob';
    bangsGroup.visible = next.hairStyle !== 'spiky';

    // Accessories
    backpackGroup.visible = next.backpack;
    glassesGroup.visible = next.glasses;
    scarfGroup.visible = next.scarf;
    hatGroup.visible = next.headgear === 'hat';
    crownGroup.visible = next.headgear === 'crown';
    tuftPivot.visible = next.hairStyle === 'adventure' && next.headgear === 'none';
    spikyHairGroup.visible = next.hairStyle === 'spiky' && next.headgear === 'none';

    // Eyes
    irisMat.color.set(next.eyeColor);
    for (const eye of eyeRigs) {
      const showLash = isGirl || next.eyeStyle === 'cute';
      eye.lash.visible = showLash;
      eye.lash.scale.setScalar(next.eyeStyle === 'cute' ? 1.25 : 1);
      eye.glint2Mesh.visible = next.eyeStyle === 'bright' || next.eyeStyle === 'cute';
      const irisScale =
        next.eyeStyle === 'bright' || next.eyeStyle === 'cute'
          ? 1.16
          : next.eyeStyle === 'determined'
            ? 0.9
            : 1;
      eye.irisMesh.scale.set(irisScale, irisScale, 1);
      eye.pupilMesh.scale.set(irisScale, irisScale, 1);
    }

    // Face: blush & mouth
    blushGroup.visible = next.blush;
    if (next.mouthStyle === 'neutral') {
      mouthBar.scale.set(1, 1, 1);
      mouthCornerL.visible = false;
      mouthCornerR.visible = false;
    } else if (next.mouthStyle === 'smile') {
      mouthBar.scale.set(0.9, 0.85, 1);
      mouthCornerL.visible = true;
      mouthCornerR.visible = true;
      mouthCornerL.position.set(-0.06, 0.015, 0);
      mouthCornerR.position.set(0.06, 0.015, 0);
    } else if (next.mouthStyle === 'happy') {
      mouthBar.scale.set(1.05, 1.85, 1);
      mouthCornerL.visible = true;
      mouthCornerR.visible = true;
      mouthCornerL.position.set(-0.07, 0.02, 0);
      mouthCornerR.position.set(0.07, 0.02, 0);
    } else {
      // cool smirk
      mouthBar.scale.set(0.85, 0.9, 1);
      mouthCornerL.visible = false;
      mouthCornerR.visible = true;
      mouthCornerR.position.set(0.055, 0.016, 0);
    }
  };

  applyAppearance(initialAppearance);

  // Animation state
  let walkPhase = 0;
  let blinkTimer = 1.6;
  let blinkProgress = 0;
  let isBlinking = false;
  let doubleBlinkQueued = false;
  let smoothPitch = 0;

  return {
    group: root,
    applyAppearance,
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
      isPreview,
    }) => {
      root.position.set(x, y, z);
      root.rotation.y = yaw;

      const horizSpeed = Math.hypot(vx, vz);
      const speedNorm = Math.min(1, horizSpeed / 5.6);

      if (horizSpeed > 0.15) {
        walkPhase += dt * (wet ? 6.5 : 5.5 + horizSpeed * 1.45);
      }

      const stride = Math.sin(walkPhase) * speedNorm;
      const bounce = Math.abs(Math.cos(walkPhase)) * speedNorm;
      const idleBreath = Math.sin(time * 2.1) * 0.012;

      body.position.y = wet
        ? Math.sin(time * 3.2) * 0.04
        : onGround
          ? bounce * 0.045 + idleBreath
          : 0;

      const targetLean = wet
        ? -0.35 - speedNorm * 0.25
        : sprint && speedNorm > 0.4
          ? -0.18
          : -speedNorm * 0.06;
      torsoPivot.rotation.x += (targetLean - torsoPivot.rotation.x) * Math.min(1, dt * 10);

      smoothPitch += (pitch - smoothPitch) * Math.min(1, dt * 14);
      headPivot.rotation.x =
        Math.max(-0.75, Math.min(0.75, smoothPitch * 0.85)) - torsoPivot.rotation.x * 0.5;
      headPivot.rotation.y = Math.sin(time * 0.7) * (isPreview ? 0.07 : 0.03) * (1 - speedNorm);

      // Hair bounce
      tuftPivot.rotation.x =
        Math.max(-0.35, Math.min(0.35, -vy * 0.035)) +
        Math.sin(time * 3.4) * 0.04 +
        speedNorm * 0.12;
      tuftPivot.rotation.z = Math.cos(time * 2.7) * 0.03;

      ponytailPivot.rotation.x =
        Math.max(-0.15, Math.min(0.55, -vy * 0.04)) +
        speedNorm * 0.25 +
        Math.sin(walkPhase * 2) * 0.09 * speedNorm +
        Math.sin(time * 2.2) * 0.03;
      ponytailPivot.rotation.z = Math.cos(walkPhase) * 0.08 * speedNorm;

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

      // Arms animation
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
            blinkTimer = 2.0 + Math.random() * 3.2;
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

        const baseDetTilt = curAppearance.eyeStyle === 'determined' ? eye.side * 0.18 : 0;
        const browTilt = mining
          ? eye.side * 0.18
          : sprint
            ? eye.side * 0.08
            : baseDetTilt;
        const browLift =
          !onGround && vy > 1.5
            ? 0.018
            : mining
              ? -0.01
              : curAppearance.eyeStyle === 'cute'
                ? 0.008
                : 0;
        eye.brow.rotation.z = browTilt;
        eye.brow.position.y = 0.313 + browLift;
      }

      mouthGroup.scale.y = !onGround && vy > 2 ? 1.55 : mining ? 1.3 : 1;

      // Ground shadow
      const heightAbove = Math.max(0, y - groundY);
      const heightFade = Math.max(0, 1 - heightAbove / 6.5);
      shadowGroup.visible = heightFade > 0.02;
      if (shadowGroup.visible) {
        shadowGroup.position.set(0, groundY - y + 0.022, 0);
        shadowGroup.rotation.y = isPreview ? 0 : -yaw;
        feetShadowGroup.rotation.y = isPreview ? 0 : yaw;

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
