import * as THREE from "three";

export type LavanaJyotiskaController = {
  group: THREE.Group;
  update: (
    jambudvipaSunAngle: number,
    lunarLag: number,
    solarVithiFrac: number,
    lunarVithiFrac: number,
    rahuCoverage: number,
    isWaxing: boolean,
    cameraPos: THREE.Vector3,
    trueDiscScale: boolean
  ) => void;
  setVisibility: (
    enabled: boolean,
    suns: boolean,
    moons: boolean,
    rahu: boolean,
    ketu: boolean,
    nakshatras: boolean,
    taras: boolean,
    orbits: boolean
  ) => void;
  dispose: () => void;
};

// Pure Digambar Agama Constants (Tiloyapannatti 7.550-577; Trilokasara 374-376)
// 1.0 BU = 1,000 Pramana Yojanas (Strict True 1:1)
const CARA_HALF_W = (510 + 48 / 61) / 1000 / 2; // 0.255393 BU
const LAVANA_RINGS = [100.0, 200.0] as const;

const TARA_Y = 0.79;
const SUN_Y = 0.8;
const MOON_Y = 0.88;
const NAKSHATRA_Y = 0.884;

const SUN_TRUE_R = (48 / 61) / 1000 / 2;
const MOON_TO_SUN_RATIO = 56 / 48;

// Tiloyapannatti 7.508 exact Gagana-khanda speed ratios
const NAKSHATRA_SPEED_RATIO = 1835 / 1830;
const TARA_SPEED_RATIO = 1840 / 1830;

// 8 Canonical Occupied Lunar Vithis out of 15
const NAKSHATRA_OCCUPIED_VITHIS = [1, 3, 6, 7, 8, 10, 11, 15];

function createSeededRandom(seedInit: number) {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function makeCircleLine(
  radius: number,
  y: number,
  color: number,
  opacity: number
): THREE.Line {
  const pts: THREE.Vector3[] = [];
  const segs = 128;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(radius * Math.cos(a), y, radius * Math.sin(a)));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geo, mat);
}

export function createLavanaJyotiska(
  parent: THREE.Object3D,
  starDotTex: THREE.Texture,
  starGlintTex: THREE.Texture,
  sunHaloTex: THREE.Texture,
  moonHaloTex: THREE.Texture
): LavanaJyotiskaController {
  const group = new THREE.Group();
  group.name = "Lavana_Samudra_Jyotiska";
  parent.add(group);

  const orbitsGroup = new THREE.Group();
  const sunsGroup = new THREE.Group();
  const moonsGroup = new THREE.Group();
  const rahuGroup = new THREE.Group();
  const ketuGroup = new THREE.Group();
  group.add(orbitsGroup, sunsGroup, moonsGroup, rahuGroup, ketuGroup);

  // 1. Clean 1px Hairline Orbit Guides ONLY (no filled brown strip!)
  const orbitDisposables: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
  const solarRings: THREE.Line[] = [];
  const lunarRings: THREE.Line[] = [];

  for (const rCenter of LAVANA_RINGS) {
    const sRing = makeCircleLine(rCenter, SUN_Y, 0xffcf64, 0.3);
    const lRing = makeCircleLine(rCenter, MOON_Y, 0x7cc0ff, 0.22);
    orbitsGroup.add(sRing, lRing);
    solarRings.push(sRing);
    lunarRings.push(lRing);
    orbitDisposables.push(
      { geo: sRing.geometry, mat: sRing.material as THREE.Material },
      { geo: lRing.geometry, mat: lRing.material as THREE.Material }
    );
  }

  // 2. Shared Unit-Radius Hemispherical Ardha-Golakara Vimana Geometries (Zero Extra Lights)
  const unitDomeGeo = new THREE.SphereGeometry(
    1.0,
    20,
    12,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5
  );
  const unitCapGeo = new THREE.CircleGeometry(0.995, 20);
  const unitRimGeo = new THREE.TorusGeometry(1.0, 0.045, 8, 24);

  const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff4c2 });
  const sunRimMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c });
  const sunHaloMat = new THREE.SpriteMaterial({
    map: sunHaloTex,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const moonMat = new THREE.MeshBasicMaterial({ color: 0xeaf6ff });
  const moonRimMat = new THREE.MeshBasicMaterial({ color: 0x9bd0ff });
  const moonHaloMat = new THREE.SpriteMaterial({
    map: moonHaloTex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const darkVimanaMat = new THREE.MeshBasicMaterial({ color: 0x03050a });
  const rahuRimMat = new THREE.MeshBasicMaterial({ color: 0x2d3c63 });
  const ketuRimMat = new THREE.MeshBasicMaterial({ color: 0x52344f });

  const makeUnitVimana = (
    bodyMat: THREE.Material,
    rimMat: THREE.Material,
    haloMat?: THREE.SpriteMaterial,
    haloScale = 4.6
  ) => {
    const holder = new THREE.Group();
    const dome = new THREE.Mesh(unitDomeGeo, bodyMat);
    dome.scale.y = 0.5;
    const cap = new THREE.Mesh(unitCapGeo, bodyMat);
    cap.rotation.x = -Math.PI * 0.5;
    const rim = new THREE.Mesh(unitRimGeo, rimMat);
    rim.rotation.x = Math.PI * 0.5;
    holder.add(dome, cap, rim);
    if (haloMat) {
      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(haloScale, haloScale, 1);
      holder.add(halo);
    }
    return holder;
  };

  // 3. Canonical 4 Suns + 4 Ketus & 4 Moons + 4 Rahus (2 pairs @ r=100 BU, 2 pairs @ r=200 BU)
  type PairEntity = {
    ringCenter: number;
    phase: number;
    sun: THREE.Group;
    ketu: THREE.Group;
    moon: THREE.Group;
    rahu: THREE.Group;
  };

  const pairs: PairEntity[] = [];
  for (let rIdx = 0; rIdx < LAVANA_RINGS.length; rIdx++) {
    const ringCenter = LAVANA_RINGS[rIdx];
    const ringPhaseOffset = rIdx * (Math.PI * 0.5);
    for (let k = 0; k < 2; k++) {
      const phase = ringPhaseOffset + k * Math.PI;
      const sun = makeUnitVimana(sunMat, sunRimMat, sunHaloMat, 5.2);
      const ketu = makeUnitVimana(darkVimanaMat, ketuRimMat);
      const moon = makeUnitVimana(moonMat, moonRimMat, moonHaloMat, 3.8);
      const rahu = makeUnitVimana(darkVimanaMat, rahuRimMat);

      sunsGroup.add(sun);
      ketuGroup.add(ketu);
      moonsGroup.add(moon);
      rahuGroup.add(rahu);

      pairs.push({ ringCenter, phase, sun, ketu, moon, rahu });
    }
  }

  // 4. Canonical 112 Nakshatras across the 8 occupied Lunar Vithis
  const nakPos = new Float32Array(112 * 3);
  let nCursor = 0;
  for (const rCenter of LAVANA_RINGS) {
    for (let i = 0; i < 56; i++) {
      const a = (i / 56) * Math.PI * 2;
      const vithiNum =
        NAKSHATRA_OCCUPIED_VITHIS[i % NAKSHATRA_OCCUPIED_VITHIS.length];
      const vFrac = (vithiNum - 1) / 14;
      const rad = rCenter - CARA_HALF_W + vFrac * (CARA_HALF_W * 2);
      nakPos[nCursor * 3] = rad * Math.cos(a);
      nakPos[nCursor * 3 + 1] = NAKSHATRA_Y;
      nakPos[nCursor * 3 + 2] = rad * Math.sin(a);
      nCursor++;
    }
  }
  const nakGeo = new THREE.BufferGeometry();
  nakGeo.setAttribute("position", new THREE.BufferAttribute(nakPos, 3));
  const nakMat = new THREE.PointsMaterial({
    color: 0xd9ecff,
    map: starGlintTex,
    size: 1.35,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.82,
    alphaTest: 0.01,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const nakPoints = new THREE.Points(nakGeo, nakMat);
  group.add(nakPoints);

  // 5. 139 Fixed Dhruva-Taras + 850 Orbiting Lavana Taragana (790 Y)
  const rand = createSeededRandom(4207);

  const dhruvaCount = 139;
  const dhruvaPos = new Float32Array(dhruvaCount * 3);
  for (let i = 0; i < dhruvaCount; i++) {
    const a = (i / dhruvaCount) * Math.PI * 2 + rand() * 0.04;
    const r = Math.sqrt(52 * 52 + rand() * (248 * 248 - 52 * 52));
    dhruvaPos[i * 3] = r * Math.cos(a);
    dhruvaPos[i * 3 + 1] = TARA_Y;
    dhruvaPos[i * 3 + 2] = r * Math.sin(a);
  }
  const dhruvaGeo = new THREE.BufferGeometry();
  dhruvaGeo.setAttribute("position", new THREE.BufferAttribute(dhruvaPos, 3));
  const dhruvaMat = new THREE.PointsMaterial({
    color: 0xfff2cc,
    map: starGlintTex,
    size: 0.85,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
    alphaTest: 0.01,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const dhruvaPoints = new THREE.Points(dhruvaGeo, dhruvaMat);
  group.add(dhruvaPoints);

  const taraCount = 850;
  const taraPos = new Float32Array(taraCount * 3);
  for (let i = 0; i < taraCount; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(52 * 52 + rand() * (248 * 248 - 52 * 52));
    taraPos[i * 3] = r * Math.cos(a);
    taraPos[i * 3 + 1] = TARA_Y;
    taraPos[i * 3 + 2] = r * Math.sin(a);
  }
  const taraGeo = new THREE.BufferGeometry();
  taraGeo.setAttribute("position", new THREE.BufferAttribute(taraPos, 3));
  const taraMat = new THREE.PointsMaterial({
    color: 0xdcecff,
    map: starDotTex,
    size: 0.65,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.74,
    alphaTest: 0.01,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const taraPoints = new THREE.Points(taraGeo, taraMat);
  group.add(taraPoints);

  const tmpPos = new THREE.Vector3();

  const update = (
    jambudvipaSunAngle: number,
    lunarLag: number,
    solarVithiFrac: number,
    lunarVithiFrac: number,
    rahuCoverage: number,
    isWaxing: boolean,
    cameraPos: THREE.Vector3,
    trueDiscScale: boolean
  ) => {
    const baseA = jambudvipaSunAngle;
    const solarOffset = (solarVithiFrac - 0.5) * (CARA_HALF_W * 2);
    const lunarOffset = (lunarVithiFrac - 0.5) * (CARA_HALF_W * 2);
    const rahuShiftDir = isWaxing ? -1 : 1;

    for (const p of pairs) {
      // Sun + Ketu (independent per-luminary distance scaling -> never vanishes!)
      const sAng = baseA + p.phase;
      const sR = p.ringCenter + solarOffset;
      const sx = sR * Math.cos(sAng);
      const sz = sR * Math.sin(sAng);
      tmpPos.set(sx, SUN_Y, sz);
      const sScale = trueDiscScale
        ? SUN_TRUE_R
        : THREE.MathUtils.clamp(cameraPos.distanceTo(tmpPos) * 0.0034, 0.02, 0.55);

      const sTx = -Math.sin(sAng);
      const sTz = Math.cos(sAng);
      const ketuDrop = Math.max(0.0004, sScale * 0.42);

      p.sun.position.copy(tmpPos);
      p.sun.scale.setScalar(sScale);

      p.ketu.position.set(
        sx + sTx * (2.25 * sScale),
        SUN_Y - ketuDrop,
        sz + sTz * (2.25 * sScale)
      );
      p.ketu.scale.setScalar(sScale * 1.01);

      // Moon + Rahu (strict 7:6 Moon > Sun proportion)
      const mAng = sAng - lunarLag;
      const mR = p.ringCenter + lunarOffset;
      const mx = mR * Math.cos(mAng);
      const mz = mR * Math.sin(mAng);
      tmpPos.set(mx, MOON_Y, mz);
      const mScale = trueDiscScale
        ? SUN_TRUE_R * MOON_TO_SUN_RATIO
        : THREE.MathUtils.clamp(cameraPos.distanceTo(tmpPos) * 0.0034, 0.02, 0.55) *
          MOON_TO_SUN_RATIO;

      const mTx = -Math.sin(mAng);
      const mTz = Math.cos(mAng);
      const rahuDrop = Math.max(0.0004, mScale * 0.42);
      const rahuTangOffset = rahuShiftDir * (1 - rahuCoverage) * 2.08 * mScale;

      p.moon.position.copy(tmpPos);
      p.moon.scale.setScalar(mScale);

      p.rahu.position.set(
        mx + mTx * rahuTangOffset,
        MOON_Y - rahuDrop,
        mz + mTz * rahuTangOffset
      );
      p.rahu.scale.setScalar(mScale * 1.01);
    }

    // Exact Tiloyapannatti 7.508 speed ratios (clockwise = -Y)
    nakPoints.rotation.y = -baseA * NAKSHATRA_SPEED_RATIO;
    taraPoints.rotation.y = -baseA * TARA_SPEED_RATIO;
  };

  const setVisibility = (
    enabled: boolean,
    sunsOn: boolean,
    moonsOn: boolean,
    rahuOn: boolean,
    ketuOn: boolean,
    nakshatrasOn: boolean,
    tarasOn: boolean,
    orbitsOn: boolean
  ) => {
    group.visible = enabled;
    sunsGroup.visible = sunsOn;
    moonsGroup.visible = moonsOn;
    rahuGroup.visible = rahuOn && moonsOn;
    ketuGroup.visible = ketuOn && sunsOn;
    nakPoints.visible = nakshatrasOn;
    taraPoints.visible = tarasOn;
    dhruvaPoints.visible = tarasOn;
    orbitsGroup.visible = orbitsOn;
    for (const r of solarRings) r.visible = sunsOn;
    for (const r of lunarRings) r.visible = moonsOn;
  };

  const dispose = () => {
    unitDomeGeo.dispose();
    unitCapGeo.dispose();
    unitRimGeo.dispose();
    sunMat.dispose();
    sunRimMat.dispose();
    sunHaloMat.dispose();
    moonMat.dispose();
    moonRimMat.dispose();
    moonHaloMat.dispose();
    darkVimanaMat.dispose();
    rahuRimMat.dispose();
    ketuRimMat.dispose();
    nakGeo.dispose();
    nakMat.dispose();
    dhruvaGeo.dispose();
    dhruvaMat.dispose();
    taraGeo.dispose();
    taraMat.dispose();
    for (const d of orbitDisposables) {
      d.geo.dispose();
      d.mat.dispose();
    }
    parent.remove(group);
  };

  return { group, update, setVisibility, dispose };
}