import * as THREE from "three";
import {
  MOON_TO_SUN_RATIO,
  MOON_TRUE_R,
  MOON_VITHI_COUNT,
  MOON_Y,
  SUN_Y,
} from "./constants";
import { computeSunAutoScale, lunarVithiToRadius } from "./simulationClock";
import type { LunarKinematics } from "./types";

export type LunarSystemController = {
  group: THREE.Group;
  update: (
    kin: LunarKinematics,
    cameraPos: THREE.Vector3,
    dt: number,
    showMoons: boolean,
    showOrbits: boolean,
    trueDiscScale: boolean,
    visMul?: number,
    groundRealSky?: boolean,
    dayFactor?: number,
    rahuVisible?: boolean
  ) => void;
  dispose: () => void;
};

// Cool silver-blue sitala lunar halo
function createLunarCoronaTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 2, c, c, c);
  grad.addColorStop(0.0, "rgba(244, 250, 255, 0.92)");
  grad.addColorStop(0.18, "rgba(196, 224, 255, 0.68)");
  grad.addColorStop(0.42, "rgba(116, 174, 250, 0.30)");
  grad.addColorStop(0.70, "rgba(68, 124, 220, 0.10)");
  grad.addColorStop(1.0, "rgba(40, 82, 180, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Crisp silver-white core flare for high-altitude & top-down orbital readability
function createLunarBeaconTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 1, c, c, c);
  grad.addColorStop(0.0, "rgba(252, 254, 255, 1.0)");
  grad.addColorStop(0.28, "rgba(218, 238, 255, 0.94)");
  grad.addColorStop(0.56, "rgba(132, 188, 255, 0.50)");
  grad.addColorStop(1.0, "rgba(70, 128, 228, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Cool radiant silver-pearl lower hemisphere (sitala ardha-golakara shell).
// Dedicated transparent material for ground Real Sky POV keeps the Moon in the transparent pass
// (after opaque Rahu/sky-camo meshes) so daytime washout and occultation work cleanly without
// mutating .transparent at runtime.
function createLunarShellMaterial(isRealSky: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: isRealSky,
    depthWrite: !isRealSky,
    depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uAlpha: { value: isRealSky ? 0.996 : 1.0 },
      uDayWash: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uAlpha;
      uniform float uDayWash;
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float finalAlpha = uAlpha < 0.004 ? 0.0 : uAlpha;

        vec3 p = normalize(vLocalPos);
        // Subtle crystalline pearl shimmer + calm surface texture across the convex underside
        float maria =
          0.5 +
          0.22 * sin(p.x * 5.2 + p.z * 2.8) * cos(p.z * 4.6 - p.x * 1.9) +
          0.14 * sin((p.x + p.y) * 10.5 - p.z * 8.2);
        float shimmer = 0.035 * sin(p.x * 12.0 + uTime * 0.45) * cos(p.z * 12.0 - uTime * 0.35);

        float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
        float rim = pow(max(1.0 - ndotv, 1e-4), 1.75);

        float bottomGlow = smoothstep(0.0, -0.85, p.y);
        vec3 coolSlate = vec3(0.52, 0.68, 0.90);
        vec3 silverBlue = vec3(0.80, 0.90, 1.00);
        vec3 pearlWhite = vec3(0.96, 0.99, 1.00);

        vec3 col = mix(coolSlate, silverBlue, clamp(maria * 0.72 + 0.28 + shimmer, 0.0, 1.0));
        col = mix(col, pearlWhite, clamp(bottomGlow * 0.50 + ndotv * 0.42, 0.0, 1.0));
        col = mix(col, vec3(0.46, 0.68, 0.98), rim * 0.62);
        col *= 1.0 + 0.12 * ndotv;

        // Lift darker maria slightly in daylight so the Moon never renders darker than the blue sky
        col = mix(col, max(col, vec3(0.95, 0.98, 1.02)), uDayWash * 0.65);

        gl_FragColor = vec4(col, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function makeCircleLine(
  radius: number,
  y: number,
  color: number,
  opacity: number,
  segs = 4096
): THREE.Line {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(radius * Math.cos(a), y, radius * Math.sin(a)));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geo, mat);
}

export function createLunarSystem(scene: THREE.Scene): LunarSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Lunar_System";
  scene.add(group);

  // 1. Hairline Orbit Guides: All 15 canonical Lunar Vithis (faint) + highlighted active Vithi @ 880 Y
  const orbitsGroup = new THREE.Group();
  group.add(orbitsGroup);

  const staticLines: THREE.Line[] = [];
  for (let v = 1; v <= MOON_VITHI_COUNT; v++) {
    const r = lunarVithiToRadius(v);
    const isEdge = v === 1 || v === MOON_VITHI_COUNT;
    const line = makeCircleLine(r, MOON_Y, 0x6fb8ff, isEdge ? 0.18 : 0.08);
    orbitsGroup.add(line);
    staticLines.push(line);
  }

  const activeVithiRing = makeCircleLine(1.0, MOON_Y, 0xb8e0ff, 0.48);
  orbitsGroup.add(activeVithiRing);

  // 2. True Ardha-Golakara Hemisphere (radius = 1.0, height = 1.0 -> EXACT 1:2 thickness-to-diameter)
  // High radial tessellation (128x64) keeps the lunar limb smooth under tight telescope zoom.
  const domeGeo = new THREE.SphereGeometry(
    1.0,
    128,
    64,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5
  );
  const deckGeo = new THREE.CircleGeometry(0.992, 128);
  const rimRingGeo = new THREE.TorusGeometry(0.985, 0.028, 12, 128);
  const innerInlayGeo = new THREE.RingGeometry(0.46, 0.52, 64);

  // Stylized Silver-Crystal Upper-Deck Vimana Crown (Prakara, 4 Gopuras, 4 Dhvajas, Central Prasada/Jinamandira)
  const prakaraGeo = new THREE.CylinderGeometry(0.91, 0.93, 0.085, 96, 1, true);
  const prakaraCapGeo = new THREE.TorusGeometry(0.91, 0.018, 8, 96);
  const gopuraGeo = new THREE.BoxGeometry(0.16, 0.18, 0.10);
  const gopuraRoofGeo = new THREE.ConeGeometry(0.105, 0.10, 4);
  const dhvajaPoleGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.28, 6);
  const dhvajaTipGeo = new THREE.ConeGeometry(0.032, 0.07, 4);

  const plinthGeo = new THREE.CylinderGeometry(0.36, 0.42, 0.09, 8);
  const tier1Geo = new THREE.CylinderGeometry(0.25, 0.30, 0.13, 8);
  const shikharaGeo = new THREE.ConeGeometry(0.21, 0.30, 8);
  const kalashaGeo = new THREE.SphereGeometry(0.042, 10, 10);

  const opaqueShellMat = createLunarShellMaterial(false);
  const realSkyShellMat = createLunarShellMaterial(true);

  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xc2d8f0,
    emissive: 0x3b6394,
    emissiveIntensity: 0.48,
    roughness: 0.32,
    metalness: 0.48,
  });
  const silverTrimMat = new THREE.MeshStandardMaterial({
    color: 0xdceeff,
    emissive: 0x5d8ec7,
    emissiveIntensity: 0.54,
    roughness: 0.24,
    metalness: 0.68,
    side: THREE.DoubleSide,
  });
  const crystalPalaceMat = new THREE.MeshStandardMaterial({
    color: 0xf4faff,
    emissive: 0x8ec0f5,
    emissiveIntensity: 0.58,
    roughness: 0.20,
    metalness: 0.35,
  });

  const coronaTex = createLunarCoronaTexture();
  const beaconTex = createLunarBeaconTexture();

  const buildMoonVimana = () => {
    const holder = new THREE.Group();

    const dome = new THREE.Mesh(domeGeo, opaqueShellMat);
    dome.renderOrder = 2;
    holder.add(dome);

    // Upper-deck palace crown (hidden from ground observers in Real Sky POV)
    const crownGroup = new THREE.Group();
    holder.add(crownGroup);

    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.rotation.x = -Math.PI * 0.5;
    deck.position.y = 0.002;
    crownGroup.add(deck);

    const rimRing = new THREE.Mesh(rimRingGeo, silverTrimMat);
    rimRing.rotation.x = Math.PI * 0.5;
    rimRing.position.y = 0.006;
    crownGroup.add(rimRing);

    const inlay = new THREE.Mesh(innerInlayGeo, crystalPalaceMat);
    inlay.rotation.x = -Math.PI * 0.5;
    inlay.position.y = 0.005;
    crownGroup.add(inlay);

    const prakara = new THREE.Mesh(prakaraGeo, silverTrimMat);
    prakara.position.y = 0.045;
    const prakaraCap = new THREE.Mesh(prakaraCapGeo, crystalPalaceMat);
    prakaraCap.rotation.x = Math.PI * 0.5;
    prakaraCap.position.y = 0.09;
    crownGroup.add(prakara, prakaraCap);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const gx = Math.cos(a) * 0.90;
      const gz = Math.sin(a) * 0.90;

      const gopura = new THREE.Mesh(gopuraGeo, crystalPalaceMat);
      gopura.position.set(gx, 0.09, gz);
      gopura.rotation.y = -a + Math.PI * 0.5;
      const roof = new THREE.Mesh(gopuraRoofGeo, silverTrimMat);
      roof.position.set(gx, 0.23, gz);
      roof.rotation.y = -a + Math.PI * 0.25;
      crownGroup.add(gopura, roof);

      const da = a + Math.PI * 0.25;
      const dx = Math.cos(da) * 0.68;
      const dz = Math.sin(da) * 0.68;
      const pole = new THREE.Mesh(dhvajaPoleGeo, silverTrimMat);
      pole.position.set(dx, 0.14, dz);
      const tip = new THREE.Mesh(dhvajaTipGeo, crystalPalaceMat);
      tip.position.set(dx, 0.30, dz);
      crownGroup.add(pole, tip);
    }

    const plinth = new THREE.Mesh(plinthGeo, silverTrimMat);
    plinth.position.y = 0.045;
    const tier1 = new THREE.Mesh(tier1Geo, crystalPalaceMat);
    tier1.position.y = 0.155;
    const shikhara = new THREE.Mesh(shikharaGeo, silverTrimMat);
    shikhara.position.y = 0.37;
    const kalasha = new THREE.Mesh(kalashaGeo, crystalPalaceMat);
    kalasha.position.y = 0.54;
    crownGroup.add(plinth, tier1, shikhara, kalasha);

    // Per-Moon soft cool outer corona (depthTest true so Meru & Rahu naturally occlude it)
    const coronaMat = new THREE.SpriteMaterial({
      map: coronaTex,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const corona = new THREE.Sprite(coronaMat);
    corona.position.set(0, -0.35, 0);
    corona.scale.set(4.2, 4.2, 1);
    corona.renderOrder = 3;
    holder.add(corona);

    // Per-Moon orbital core flare (fades in only when far away in Observatory/Orbital views)
    const beaconMat = new THREE.SpriteMaterial({
      map: beaconTex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const beacon = new THREE.Sprite(beaconMat);
    beacon.position.set(0, 0.66, 0);
    beacon.renderOrder = 3;
    beacon.visible = false;
    holder.add(beacon);

    return { holder, dome, crownGroup, corona, coronaMat, beacon, beaconMat };
  };

  const moonsGroup = new THREE.Group();
  group.add(moonsGroup);

  const moon1 = buildMoonVimana();
  const moon2 = buildMoonVimana();
  moonsGroup.add(moon1.holder, moon2.holder);

  let elapsed = 0;

  const update = (
    kin: LunarKinematics,
    cameraPos: THREE.Vector3,
    dt: number,
    showMoons: boolean,
    showOrbits: boolean,
    trueDiscScale: boolean,
    visMul = 1.0,
    groundRealSky = false,
    dayFactor = 0.0,
    rahuVisible = false
  ) => {
    elapsed += dt;

    moonsGroup.visible = showMoons;
    orbitsGroup.visible = showMoons && showOrbits;

    const vis = THREE.MathUtils.clamp(visMul, 0, 1);
    const closeGlowMul = 0.06 + 0.94 * vis;
    const farGlowMul = 0.14 + 0.86 * vis;

    // Wash the Moon into the bright sunlit sky in Real Sky + Rāhu Hidden mode.
    // When Rāhu: Visible is on for inspection, keep the Moon legible (including the 1/16 Amāvasyā sliver).
    const applyDayWash = groundRealSky && dayFactor > 0.005 && cameraPos.y < MOON_Y;
    const dayMoonVis = THREE.MathUtils.smoothstep(vis, 0.08, 0.45);
    const moonAlpha = applyDayWash
      ? rahuVisible
        ? THREE.MathUtils.lerp(1.0, 0.88, dayFactor)
        : THREE.MathUtils.lerp(1.0, dayMoonVis * 0.58, dayFactor)
      : 1.0;

    opaqueShellMat.uniforms.uTime.value = elapsed;
    realSkyShellMat.uniforms.uTime.value = elapsed;
    realSkyShellMat.uniforms.uDayWash.value = applyDayWash
      ? rahuVisible
        ? dayFactor * 0.25
        : dayFactor
      : 0.0;
    realSkyShellMat.uniforms.uAlpha.value = Math.min(moonAlpha, 0.996);

    // Scale active Vithi ring in XZ while locking Y at exact 0.880 BU (880 Y)
    activeVithiRing.scale.set(kin.lunarR, 1.0, kin.lunarR);

    const updateOne = (moon: typeof moon1, pos: THREE.Vector3, angle: number) => {
      const dist = cameraPos.distanceTo(pos);
      // Preserve exact 56:48 (7:6) Moon > Sun proportion in both Auto Visible & True 1:1 modes
      const sunAutoScale = computeSunAutoScale(dist, groundRealSky);
      const scale = trueDiscScale ? MOON_TRUE_R : sunAutoScale * MOON_TO_SUN_RATIO;

      const sunSpireTop = SUN_Y + sunAutoScale * 0.59;
      const baseY = trueDiscScale
        ? pos.y
        : Math.max(pos.y, sunSpireTop + 0.04 + sunAutoScale * 0.12);
      const deckY = baseY + scale;

      moon.holder.visible = true;
      moon.holder.position.set(pos.x, deckY, pos.z);
      // Orbit-locked facing: leading side forward along clockwise pradaksina path
      moon.holder.rotation.y = -angle;
      moon.holder.scale.setScalar(scale);

      const belowInRealSky = groundRealSky && cameraPos.y < deckY;
      moon.crownGroup.visible = !belowInRealSky;

      const targetMat = belowInRealSky ? realSkyShellMat : opaqueShellMat;
      if (moon.dome.material !== targetMat) {
        moon.dome.material = targetMat;
      }

      if (belowInRealSky) {
        // Pure 3D underside: hide top beacon and fade subtle halo out in bright daylight
        moon.beacon.visible = false;
        const haloDayFade = applyDayWash ? Math.max(0, 1.0 - dayFactor * 1.15) : 1.0;
        const haloOpacity = 0.36 * vis * haloDayFade;
        moon.corona.visible = haloOpacity > 0.003;
        moon.corona.position.y = -0.35;
        moon.corona.scale.set(3.0, 3.0, 1);
        moon.coronaMat.opacity = haloOpacity;
        return;
      }
      moon.corona.visible = true;

      if (trueDiscScale) {
        moon.corona.position.y = -0.35;
        moon.corona.scale.set(2.8, 2.8, 1);
        moon.coronaMat.opacity = 0.52 * closeGlowMul;
        moon.beacon.visible = false;
        return;
      }

      const closeRatio = THREE.MathUtils.smoothstep(dist / scale, 6.0, 50.0);
      const farRatio = THREE.MathUtils.smoothstep(dist, 24.0, 175.0);

      moon.corona.position.y = THREE.MathUtils.lerp(-0.35, 0.30, farRatio);

      const nearWorldCorona = THREE.MathUtils.lerp(2.2, 4.0, closeRatio) * scale;
      const farWorldCorona = THREE.MathUtils.clamp(dist * 0.042, 2.8, 12.2);
      const localCorona = THREE.MathUtils.lerp(nearWorldCorona, farWorldCorona, farRatio) / scale;
      moon.corona.scale.set(localCorona, localCorona, 1);
      moon.coronaMat.opacity = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(0.22, 0.68, closeRatio) * closeGlowMul,
        0.86 * farGlowMul,
        farRatio
      );

      if (farRatio > 0.01) {
        const worldBeacon = THREE.MathUtils.clamp(dist * 0.0155, 0.85, 4.6) * farRatio;
        const localBeacon = worldBeacon / scale;
        moon.beacon.visible = true;
        moon.beacon.scale.set(localBeacon, localBeacon, 1);
        moon.beaconMat.opacity = farRatio * 0.88 * farGlowMul;
      } else {
        moon.beacon.visible = false;
      }
    };

    updateOne(moon1, kin.moon1Pos, kin.moon1Angle);
    updateOne(moon2, kin.moon2Pos, kin.moon2Angle);
  };

  const dispose = () => {
    domeGeo.dispose();
    deckGeo.dispose();
    rimRingGeo.dispose();
    innerInlayGeo.dispose();
    prakaraGeo.dispose();
    prakaraCapGeo.dispose();
    gopuraGeo.dispose();
    gopuraRoofGeo.dispose();
    dhvajaPoleGeo.dispose();
    dhvajaTipGeo.dispose();
    plinthGeo.dispose();
    tier1Geo.dispose();
    shikharaGeo.dispose();
    kalashaGeo.dispose();
    opaqueShellMat.dispose();
    realSkyShellMat.dispose();
    deckMat.dispose();
    silverTrimMat.dispose();
    crystalPalaceMat.dispose();
    moon1.coronaMat.dispose();
    moon2.coronaMat.dispose();
    moon1.beaconMat.dispose();
    moon2.beaconMat.dispose();
    coronaTex.dispose();
    beaconTex.dispose();
    for (const line of staticLines) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    activeVithiRing.geometry.dispose();
    (activeVithiRing.material as THREE.Material).dispose();
    scene.remove(group);
  };

  return { group, update, dispose };
}