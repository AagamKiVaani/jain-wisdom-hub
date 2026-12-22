import * as THREE from "three";
import type { SolarKinematics } from "./types";

export type SkyDomeReadout = {
  dayFactor: number; // 0 (night) .. 1 (bright midday inside atapa-ksetra)
  atmoStrength: number; // 0 (cosmic black in space) .. 1 (full ground atmosphere)
  hazeColor: THREE.Color; // Linear-space horizon color (matches sky dome at dir.y = 0 before ACESFilmic)
  hazeDensity: number; // 0 in space/orbital/Full-Bright, > 0 in Real Sky POV
};

export type SkyColorSampler = (dir: THREE.Vector3, out: THREE.Color) => THREE.Color;

export type SkyDomeController = {
  mesh: THREE.Mesh;
  sampleSkyColor: SkyColorSampler;
  update: (
    kin: SolarKinematics,
    cameraPos: THREE.Vector3,
    showSuns: boolean,
    sunVisMul: number,
    moonVisMul: number,
    realSky: boolean,
    fullBright: boolean
  ) => SkyDomeReadout;
  dispose: () => void;
};

const SKY_FRAGMENT_SHADER = `
  varying vec3 vDir;
  uniform vec3 uSun1Dir;
  uniform vec3 uSun2Dir;
  uniform vec2 uSun1Horiz;
  uniform vec2 uSun2Horiz;
  uniform float uDayFactor;
  uniform float uTwilight;
  uniform float uEclipseFactor;
  uniform float uMoonFactor;
  uniform float uSunActive;
  uniform float uAtmoStrength;
  uniform vec3 uHazeColor;

  uniform vec3 uNightZenith;
  uniform vec3 uNightHorizon;
  uniform vec3 uMoonHorizon;
  uniform vec3 uDayZenith;
  uniform vec3 uDayMid;
  uniform vec3 uDayHorizon;
  uniform vec3 uTwiZenith;
  uniform vec3 uTwiMid;
  uniform vec3 uTwiHorizonNeutral;
  uniform vec3 uTwiHorizonWarm;
  uniform vec3 uTwiHorizonRose;
  uniform vec3 uEcZenith;
  uniform vec3 uEcMid;
  uniform vec3 uEcHorizon;
  uniform vec3 uEcHorizonRim;
  uniform vec3 uSpaceBg;

  void main() {
    vec3 dir = normalize(vDir);
    float up = clamp(dir.y, 0.0, 1.0);
    float horizLen = max(length(dir.xz), 0.0001);
    vec2 dirXZ = dir.xz / horizLen;

    // 1. Night base + subtle cool lunar uddyota near horizon on bright nights
    vec3 nHor = mix(uNightHorizon, uMoonHorizon, uMoonFactor * 0.65);
    vec3 nightCol = mix(nHor, uNightZenith, pow(up, 0.42));

    // 2. Smooth daylight Rayleigh gradient (exact uDayHorizon at up = 0 for seamless ocean seam)
    vec3 dayCol = mix(uDayHorizon, uDayMid, smoothstep(0.0, 0.28, up));
    dayCol = mix(dayCol, uDayZenith, smoothstep(0.20, 0.85, up));

    // 3. Multi-stop twilight base (neutral lavender-indigo) + directional warm sunrise/sunset glow
    vec3 twiCol = mix(uTwiHorizonNeutral, uTwiMid, smoothstep(0.0, 0.24, up));
    twiCol = mix(twiCol, uTwiZenith, smoothstep(0.18, 0.78, up));

    float az1 = max(dot(dirXZ, uSun1Horiz), 0.0);
    float az2 = max(dot(dirXZ, uSun2Horiz), 0.0);
    float sunAz = max(az1, az2);
    // Lift warm glow slightly above up = 0 so the exact horizon seam matches uHazeColor 360 deg
    float seamMask = smoothstep(0.0, 0.025, up);
    float warmBand = exp(-up * 6.5) * seamMask;
    float roseBand = exp(-up * 3.4) * seamMask;
    twiCol = mix(twiCol, uTwiHorizonRose, pow(max(sunAz, 1e-4), 1.8) * roseBand * 0.72);
    twiCol = mix(twiCol, uTwiHorizonWarm, pow(max(sunAz, 1e-4), 3.6) * warmBand * 0.88);

    // 4. Total solar eclipse sky (deep sapphire-indigo with whisper of warm amber at low elevation)
    vec3 ecCol = mix(uEcHorizon, uEcMid, smoothstep(0.0, 0.20, up));
    ecCol = mix(ecCol, uEcZenith, smoothstep(0.14, 0.72, up));
    float ecRimBand = exp(-up * 12.0) * seamMask;
    ecCol = mix(ecCol, uEcHorizonRim, ecRimBand * 0.45);

    vec3 skyCol = mix(nightCol, dayCol, uDayFactor);
    skyCol = mix(skyCol, twiCol, clamp(uTwilight * 0.88, 0.0, 0.92));
    skyCol = mix(skyCol, ecCol, clamp(uEclipseFactor * 0.94, 0.0, 0.96));

    // 5. Soft Mie solar scatter halo (low weights keep midday zenith crisp blue under ACESFilmic)
    float s1Vis = smoothstep(-0.04, 0.14, uSun1Dir.y);
    float s2Vis = smoothstep(-0.04, 0.14, uSun2Dir.y);
    float d1 = max(dot(dir, uSun1Dir), 0.0) * s1Vis;
    float d2 = max(dot(dir, uSun2Dir), 0.0) * s2Vis;
    float dMax = max(max(d1, d2), 1e-4);
    float scatterStrength = uSunActive * (1.0 - uEclipseFactor * 0.92) * (0.22 + 0.78 * uDayFactor + 0.45 * uTwilight);
    vec3 scatterTint = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.97, 0.90), uDayFactor);
    skyCol += scatterTint * (pow(dMax, 10.0) * 0.018 + pow(dMax, 72.0) * 0.032) * scatterStrength * seamMask;

    // Lock exact horizon & ground-below hemisphere to uHazeColor for zero seam against distant ocean
    if (dir.y <= 0.0) {
      skyCol = mix(uHazeColor, uHazeColor * 0.65, smoothstep(0.0, 0.30, -dir.y));
    }

    vec3 finalCol = mix(uSpaceBg, skyCol, uAtmoStrength);
    gl_FragColor = vec4(finalCol, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Altitude-gated atmospheric sky dome.
// Uses linear-space horizon haze exported to lightingSystem.ts (instead of Three.js scene.fog)
// so terrain, Lavana Samudra, and sky dome share the exact same ACESFilmic + sRGB pass.
export function createSkyDomeSystem(scene: THREE.Scene): SkyDomeController {
  // Ensure no double/un-tonemapped Three.js fog interferes with linear-space haze
  scene.fog = null;

  const nightZenith = new THREE.Color(0x02050f);
  const nightHorizon = new THREE.Color(0x081326);
  const moonHorizon = new THREE.Color(0x132645);

  const dayZenith = new THREE.Color(0x1b56b8);
  const dayMid = new THREE.Color(0x4c95e6);
  const dayHorizon = new THREE.Color(0xc2dff9);

  // Neutral twilight (360-deg base & opposite-Sun side) + warm glow concentrated toward the rising/setting Sun
  const twiZenith = new THREE.Color(0x111a3a);
  const twiMid = new THREE.Color(0x2c3c6b);
  const twiHorizonNeutral = new THREE.Color(0x525d82);
  const twiHorizonWarm = new THREE.Color(0xf09250);
  const twiHorizonRose = new THREE.Color(0xc96c5b);

  // Eerie deep sapphire-indigo totality with a subtle 360-deg dusty-amber horizon band
  const ecZenith = new THREE.Color(0x040919);
  const ecMid = new THREE.Color(0x0d1b3d);
  const ecHorizon = new THREE.Color(0x3a4660);
  const ecHorizonRim = new THREE.Color(0x7c5c47);

  const spaceBg = new THREE.Color(0x020510);

  const uniforms = {
    uSun1Dir: { value: new THREE.Vector3(0, 1, 0) },
    uSun2Dir: { value: new THREE.Vector3(0, 1, 0) },
    uSun1Horiz: { value: new THREE.Vector2(1, 0) },
    uSun2Horiz: { value: new THREE.Vector2(-1, 0) },
    uDayFactor: { value: 0.0 },
    uTwilight: { value: 0.0 },
    uEclipseFactor: { value: 0.0 },
    uMoonFactor: { value: 0.0 },
    uSunActive: { value: 1.0 },
    uAtmoStrength: { value: 0.0 },
    uHazeColor: { value: new THREE.Color(0x020510) },
    uNightZenith: { value: nightZenith },
    uNightHorizon: { value: nightHorizon },
    uMoonHorizon: { value: moonHorizon },
    uDayZenith: { value: dayZenith },
    uDayMid: { value: dayMid },
    uDayHorizon: { value: dayHorizon },
    uTwiZenith: { value: twiZenith },
    uTwiMid: { value: twiMid },
    uTwiHorizonNeutral: { value: twiHorizonNeutral },
    uTwiHorizonWarm: { value: twiHorizonWarm },
    uTwiHorizonRose: { value: twiHorizonRose },
    uEcZenith: { value: ecZenith },
    uEcMid: { value: ecMid },
    uEcHorizon: { value: ecHorizon },
    uEcHorizonRim: { value: ecHorizonRim },
    uSpaceBg: { value: spaceBg },
  };

  // Radius 500 sits safely inside both POV (far = 600) and orbital (far = 4500) frustums
  const geo = new THREE.SphereGeometry(500, 48, 28);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: SKY_FRAGMENT_SHADER,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "Jambudvipa_Sky_Dome";
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  const tmpDir1 = new THREE.Vector3();
  const tmpDir2 = new THREE.Vector3();
  const tmpNightHor = new THREE.Color();
  const hazeColor = new THREE.Color(0x020510);
  const out: SkyDomeReadout = { dayFactor: 0, atmoStrength: 0, hazeColor, hazeDensity: 0 };

  // Scratch objects for zero-allocation CPU sky color sampling (mirrors SKY_FRAGMENT_SHADER)
  const tmpSampleDir = new THREE.Vector3();
  const tmpNightCol = new THREE.Color();
  const tmpDayCol = new THREE.Color();
  const tmpTwiCol = new THREE.Color();
  const tmpEcCol = new THREE.Color();
  const tmpSkyCol = new THREE.Color();
  const tmpScatterTint = new THREE.Color();
  const tmpScatterWarm = new THREE.Color().setRGB(1.0, 0.72, 0.42);
  const tmpScatterDay = new THREE.Color().setRGB(1.0, 0.97, 0.90);

  let curDayFactor = 0.0;
  let curTwilight = 0.0;
  let curEclipseFactor = 0.0;
  let curMoonFactor = 0.0;
  let curSunActive = 1.0;
  let curAtmoStrength = 0.0;

  // Evaluates the exact linear-space sky dome color along any world-space ray direction.
  // Fed into Rahu/Ketu's existing shellMat as a plain vec3 uniform (no material swap / shared uniforms).
  const sampleSkyColor: SkyColorSampler = (dir, target) => {
    if (curAtmoStrength <= 0.002) {
      return target.copy(spaceBg);
    }

    const len = dir.length();
    if (len > 1e-8) {
      tmpSampleDir.copy(dir).divideScalar(len);
    } else {
      tmpSampleDir.set(0, 1, 0);
    }

    if (tmpSampleDir.y <= 0.0) {
      const t = THREE.MathUtils.smoothstep(-tmpSampleDir.y, 0.0, 0.30);
      tmpSkyCol.copy(hazeColor).multiplyScalar(1.0 - 0.35 * t);
      return target.copy(spaceBg).lerp(tmpSkyCol, curAtmoStrength);
    }

    const up = THREE.MathUtils.clamp(tmpSampleDir.y, 0.0, 1.0);
    const horizLen = Math.max(Math.hypot(tmpSampleDir.x, tmpSampleDir.z), 0.0001);
    const dxz = tmpSampleDir.x / horizLen;
    const dzz = tmpSampleDir.z / horizLen;

    // 1. Night base
    tmpNightCol
      .copy(nightHorizon)
      .lerp(moonHorizon, curMoonFactor * 0.65)
      .lerp(nightZenith, Math.pow(up, 0.42));

    // 2. Daylight Rayleigh gradient
    tmpDayCol
      .copy(dayHorizon)
      .lerp(dayMid, THREE.MathUtils.smoothstep(up, 0.0, 0.28))
      .lerp(dayZenith, THREE.MathUtils.smoothstep(up, 0.20, 0.85));

    // 3. Twilight base + directional warm glow
    tmpTwiCol
      .copy(twiHorizonNeutral)
      .lerp(twiMid, THREE.MathUtils.smoothstep(up, 0.0, 0.24))
      .lerp(twiZenith, THREE.MathUtils.smoothstep(up, 0.18, 0.78));

    const s1h = uniforms.uSun1Horiz.value;
    const s2h = uniforms.uSun2Horiz.value;
    const sunAz = Math.max(
      Math.max(dxz * s1h.x + dzz * s1h.y, 0.0),
      Math.max(dxz * s2h.x + dzz * s2h.y, 0.0)
    );
    const seamMask = THREE.MathUtils.smoothstep(up, 0.0, 0.025);
    const warmBand = Math.exp(-up * 6.5) * seamMask;
    const roseBand = Math.exp(-up * 3.4) * seamMask;
    tmpTwiCol.lerp(twiHorizonRose, Math.pow(sunAz, 1.8) * roseBand * 0.72);
    tmpTwiCol.lerp(twiHorizonWarm, Math.pow(sunAz, 3.6) * warmBand * 0.88);

    // 4. Total solar eclipse sky
    tmpEcCol
      .copy(ecHorizon)
      .lerp(ecMid, THREE.MathUtils.smoothstep(up, 0.0, 0.20))
      .lerp(ecZenith, THREE.MathUtils.smoothstep(up, 0.14, 0.72));
    tmpEcCol.lerp(ecHorizonRim, Math.exp(-up * 12.0) * seamMask * 0.45);

    tmpSkyCol.copy(tmpNightCol).lerp(tmpDayCol, curDayFactor);
    tmpSkyCol.lerp(tmpTwiCol, THREE.MathUtils.clamp(curTwilight * 0.88, 0.0, 0.92));
    tmpSkyCol.lerp(tmpEcCol, THREE.MathUtils.clamp(curEclipseFactor * 0.94, 0.0, 0.96));

    // 5. Soft Mie solar scatter halo (exact mirror of SKY_FRAGMENT_SHADER)
    const s1d = uniforms.uSun1Dir.value;
    const s2d = uniforms.uSun2Dir.value;
    const s1Vis = THREE.MathUtils.smoothstep(s1d.y, -0.04, 0.14);
    const s2Vis = THREE.MathUtils.smoothstep(s2d.y, -0.04, 0.14);
    const d1 = Math.max(tmpSampleDir.dot(s1d), 0.0) * s1Vis;
    const d2 = Math.max(tmpSampleDir.dot(s2d), 0.0) * s2Vis;
    const dMax = Math.max(d1, d2);
    const scatterStrength =
      curSunActive *
      (1.0 - curEclipseFactor * 0.92) *
      (0.22 + 0.78 * curDayFactor + 0.45 * curTwilight);
    const scatterAmt =
      (Math.pow(dMax, 10.0) * 0.018 + Math.pow(dMax, 72.0) * 0.032) * scatterStrength * seamMask;
    if (scatterAmt > 1e-6) {
      tmpScatterTint.copy(tmpScatterWarm).lerp(tmpScatterDay, curDayFactor);
      tmpSkyCol.r += tmpScatterTint.r * scatterAmt;
      tmpSkyCol.g += tmpScatterTint.g * scatterAmt;
      tmpSkyCol.b += tmpScatterTint.b * scatterAmt;
    }

    return target.copy(spaceBg).lerp(tmpSkyCol, curAtmoStrength);
  };

  const update = (
    kin: SolarKinematics,
    cameraPos: THREE.Vector3,
    showSuns: boolean,
    sunVisMul: number,
    moonVisMul: number,
    realSky: boolean,
    fullBright: boolean
  ): SkyDomeReadout => {
    const camR = Math.hypot(cameraPos.x, cameraPos.z);
    const invR = 1.0 / Math.max(camR, 0.001);
    const px = cameraPos.x * invR;
    const pz = cameraPos.z * invR;

    // Exact canonical Muhurta angular Atapa sector (matches lightingSystem.ts)
    const halfDayRad = 2.0 * Math.asin(Math.min(1.0, kin.atapaR / 100.0));
    const s1x = Math.cos(kin.sun1Angle);
    const s1z = Math.sin(kin.sun1Angle);
    const s2x = Math.cos(kin.sun2Angle);
    const s2z = Math.sin(kin.sun2Angle);

    const ang1 = Math.acos(THREE.MathUtils.clamp(px * s1x + pz * s1z, -1, 1));
    const ang2 = Math.acos(THREE.MathUtils.clamp(px * s2x + pz * s2z, -1, 1));
    const minAng = Math.min(ang1, ang2);

    const rFade = Math.max(camR, 10.0);
    const angSoftIn = Math.max(0.22, 4.0 / rFade);
    const angSoftOut = Math.max(0.11, 2.0 / rFade);
    const twiSigma = Math.max(0.11, 2.0 / rFade);

    const rawDay = 1.0 - THREE.MathUtils.smoothstep(minAng, halfDayRad - angSoftIn, halfDayRad + angSoftOut);
    const sunActive = showSuns ? THREE.MathUtils.clamp(sunVisMul, 0, 1) : 0.0;
    const eclipseCover = showSuns ? 1.0 - sunActive : 0.0;
    // Perceptual curve keeps the sky bright blue through ~70% eclipse cover, plunging into
    // deep sapphire between 80% and 100% (equals 1.0 whenever no eclipse is active).
    const perceptualSun = showSuns ? Math.pow(sunActive, 0.30) : 0.0;
    const dayFactor = Math.pow(rawDay, 1.25) * perceptualSun;

    const twilight =
      Math.exp(-Math.pow((minAng - (halfDayRad - 0.04)) / twiSigma, 2.0)) * perceptualSun;

    // Steep sapphire-indigo onset for deep partial & total solar eclipse
    const eclipseDepth = showSuns ? Math.pow(eclipseCover, 4.5) : 0.0;
    const eclipseFactor = rawDay * eclipseDepth;

    const moonFactor = THREE.MathUtils.clamp(moonVisMul, 0, 1) * (1.0 - dayFactor);

    // Strictly fade atmosphere to 0 above the 790-900 Y Jyotisa Patala (and in Full-Bright / Patalas)
    const atmoStrength =
      !realSky || fullBright || cameraPos.y < -0.05
        ? 0.0
        : 1.0 - THREE.MathUtils.smoothstep(cameraPos.y, 0.45, 7.5);

    // Exact match to sky dome's dir.y = 0 horizon color in linear space
    tmpNightHor.copy(nightHorizon).lerp(moonHorizon, moonFactor * 0.65);
    hazeColor.copy(tmpNightHor).lerp(dayHorizon, dayFactor);
    hazeColor.lerp(twiHorizonNeutral, THREE.MathUtils.clamp(twilight * 0.88, 0.0, 0.92));
    hazeColor.lerp(ecHorizon, THREE.MathUtils.clamp(eclipseFactor * 0.94, 0.0, 0.96));

    const baseDensity =
      THREE.MathUtils.lerp(0.011, 0.017, dayFactor) + twilight * 0.004 + eclipseFactor * 0.003;
    const hazeDensity = baseDensity * atmoStrength;

    curDayFactor = dayFactor;
    curTwilight = twilight;
    curEclipseFactor = eclipseFactor;
    curMoonFactor = moonFactor;
    curSunActive = perceptualSun;
    curAtmoStrength = atmoStrength;

    out.dayFactor = dayFactor;
    out.atmoStrength = atmoStrength;
    out.hazeDensity = hazeDensity;

    uniforms.uAtmoStrength.value = atmoStrength;
    mesh.visible = atmoStrength > 0.002;
    if (mesh.visible) {
      mesh.position.copy(cameraPos);
      tmpDir1.subVectors(kin.sun1Pos, cameraPos).normalize();
      tmpDir2.subVectors(kin.sun2Pos, cameraPos).normalize();
      uniforms.uSun1Dir.value.copy(tmpDir1);
      uniforms.uSun2Dir.value.copy(tmpDir2);

      const h1 = Math.max(Math.hypot(tmpDir1.x, tmpDir1.z), 0.0001);
      const h2 = Math.max(Math.hypot(tmpDir2.x, tmpDir2.z), 0.0001);
      uniforms.uSun1Horiz.value.set(tmpDir1.x / h1, tmpDir1.z / h1);
      uniforms.uSun2Horiz.value.set(tmpDir2.x / h2, tmpDir2.z / h2);

      uniforms.uDayFactor.value = dayFactor;
      uniforms.uTwilight.value = twilight;
      uniforms.uEclipseFactor.value = eclipseFactor;
      uniforms.uMoonFactor.value = moonFactor;
      uniforms.uSunActive.value = perceptualSun;
      uniforms.uHazeColor.value.copy(hazeColor);
    }

    return out;
  };

  const dispose = () => {
    geo.dispose();
    mat.dispose();
    scene.remove(mesh);
    scene.fog = null;
  };

  return { mesh, sampleSkyColor, update, dispose };
}