import * as THREE from "three";
import { KURU_GAJADANTA_CY, KURU_GAJADANTA_R, MOON_Y, SUN_Y, VITHI_INNER_R } from "./constants";
import type { LunarKinematics, SolarKinematics } from "./types";

export type LightingController = {
  applyWorldShader: (mat: THREE.Material) => void;
  update: (
    kin: SolarKinematics,
    lunarKin: LunarKinematics,
    sunsActive: boolean,
    moon1Mul: number,
    moon2Mul: number,
    fullBright: boolean,
    sunEclipseMul?: number,
    cameraPos?: THREE.Vector3,
    hazeColor?: THREE.Color,
    hazeDensity?: number
  ) => void;
  dispose: () => void;
};

export function createLightingSystem(scene: THREE.Scene): LightingController {
  // Static neutral relief lights only (preserves 3D mountain/Meru shading; NO fake elevated Sun PointLights)
  const hemiLight = new THREE.HemisphereLight(0xe4eeff, 0x24344d, 0.96);
  const keyDirLight = new THREE.DirectionalLight(0xfff9f0, 1.42);
  keyDirLight.position.set(70, 130, 85);
  const subFillLight = new THREE.DirectionalLight(0x9ecaff, 0.86);
  subFillLight.position.set(180, -150, 200);
  scene.add(hemiLight, keyDirLight, subFillLight);

  const uniforms = {
    uSun1Pos: { value: new THREE.Vector3(0, SUN_Y, VITHI_INNER_R) },
    uSun2Pos: { value: new THREE.Vector3(0, SUN_Y, -VITHI_INNER_R) },
    uSun1Dir: { value: new THREE.Vector2(0, 1) },
    uSun2Dir: { value: new THREE.Vector2(0, -1) },
    uMoon1Pos: { value: new THREE.Vector3(VITHI_INNER_R, MOON_Y, 0) },
    uMoon2Pos: { value: new THREE.Vector3(-VITHI_INNER_R, MOON_Y, 0) },
    uMoon1Dir: { value: new THREE.Vector2(1, 0) },
    uMoon2Dir: { value: new THREE.Vector2(-1, 0) },
    uHalfDayRad: { value: THREE.MathUtils.degToRad(54) },
    uAtapaRadius: { value: 45.4 },
    uSunActive: { value: 1.0 },
    uMoon1Mul: { value: 1.0 },
    uMoon2Mul: { value: 1.0 },
    uFullBright: { value: 0.0 },
    uHazeCamPos: { value: new THREE.Vector3() },
    uHazeColor: { value: new THREE.Color(0x020510) },
    uHazeDensity: { value: 0.0 },
  };

  const applyWorldShader = (mat: THREE.Material) => {
    mat.customProgramCacheKey = () => "jambudvipa_stage5_solar_lunar_haze_v12";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSun1Pos = uniforms.uSun1Pos;
      shader.uniforms.uSun2Pos = uniforms.uSun2Pos;
      shader.uniforms.uSun1Dir = uniforms.uSun1Dir;
      shader.uniforms.uSun2Dir = uniforms.uSun2Dir;
      shader.uniforms.uMoon1Pos = uniforms.uMoon1Pos;
      shader.uniforms.uMoon2Pos = uniforms.uMoon2Pos;
      shader.uniforms.uMoon1Dir = uniforms.uMoon1Dir;
      shader.uniforms.uMoon2Dir = uniforms.uMoon2Dir;
      shader.uniforms.uHalfDayRad = uniforms.uHalfDayRad;
      shader.uniforms.uAtapaRadius = uniforms.uAtapaRadius;
      shader.uniforms.uSunActive = uniforms.uSunActive;
      shader.uniforms.uMoon1Mul = uniforms.uMoon1Mul;
      shader.uniforms.uMoon2Mul = uniforms.uMoon2Mul;
      shader.uniforms.uFullBright = uniforms.uFullBright;
      shader.uniforms.uHazeCamPos = uniforms.uHazeCamPos;
      shader.uniforms.uHazeColor = uniforms.uHazeColor;
      shader.uniforms.uHazeDensity = uniforms.uHazeDensity;

      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vJambuWorldPos;"
        )
        .replace(
          "#include <worldpos_vertex>",
          `#include <worldpos_vertex>
          vec4 jWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            jWp = instanceMatrix * jWp;
          #endif
          vJambuWorldPos = (modelMatrix * jWp).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vJambuWorldPos;
          uniform vec3 uSun1Pos;
          uniform vec3 uSun2Pos;
          uniform vec2 uSun1Dir;
          uniform vec2 uSun2Dir;
          uniform vec3 uMoon1Pos;
          uniform vec3 uMoon2Pos;
          uniform vec2 uMoon1Dir;
          uniform vec2 uMoon2Dir;
          uniform float uHalfDayRad;
          uniform float uAtapaRadius;
          uniform float uSunActive;
          uniform float uMoon1Mul;
          uniform float uMoon2Mul;
          uniform float uFullBright;
          uniform vec3 uHazeCamPos;
          uniform vec3 uHazeColor;
          uniform float uHazeDensity;`
        )
        .replace(
          "#include <tonemapping_fragment>",
          `
          float rXZ = length(vJambuWorldPos.xz);
          float ax = abs(vJambuWorldPos.x);
          float az = abs(vJambuWorldPos.z);

          // 1. Canonical Muhurta-exact angular Atapa sector (LOCKED from Stage 1 v10):
          //    Vithi #1 (18M day): +-54 deg | Vithi #92 (15M): +-45 deg | Vithi #184 (12M): +-36 deg
          vec2 pDir = vJambuWorldPos.xz / max(rXZ, 0.001);
          float ang1 = acos(clamp(dot(pDir, uSun1Dir), -1.0, 1.0));
          float ang2 = acos(clamp(dot(pDir, uSun2Dir), -1.0, 1.0));
          float minAng = min(ang1, ang2);

          float rFade = max(rXZ, 10.0);
          float angSoftIn = max(0.22, 4.0 / rFade);   // ~12.6 deg golden hour before sunset
          float angSoftOut = max(0.11, 2.0 / rFade);  // ~6.3 deg (~50 min) twilight after sunset
          float twiSigma = max(0.10, 1.8 / rFade);

          float rawDay = 1.0 - smoothstep(uHalfDayRad - angSoftIn, uHalfDayRad + angSoftOut, minAng);
          float sunLand = pow(rawDay, 1.45) * uSunActive;
          float twilight = exp(-pow((minAng - (uHalfDayRad - 0.05)) / twiSigma, 2.0)) * uSunActive;

          // Soft radial falloff on Lavana Samudra (no harsh cyan smudges or wedge edge)
          float dS1 = length(vJambuWorldPos - uSun1Pos);
          float dS2 = length(vJambuWorldPos - uSun2Pos);
          float seaReach = uAtapaRadius * 0.90;
          float s1Sea = 1.0 - smoothstep(0.0, seaReach, dS1);
          float s2Sea = 1.0 - smoothstep(0.0, seaReach, dS2);
          float sunOcean = pow(clamp(max(s1Sea, s2Sea), 0.0, 1.0), 2.1) * 0.44 * uSunActive;

          // 2. Stage 2 & 4: Soft cool sitala moonlight from Moon 1 & Moon 2 (modulated by Dina/Parva-Rahu)
          float angM1 = acos(clamp(dot(pDir, uMoon1Dir), -1.0, 1.0));
          float angM2 = acos(clamp(dot(pDir, uMoon2Dir), -1.0, 1.0));
          float mSoftIn = max(0.30, 5.2 / rFade);
          float mSoftOut = max(0.24, 4.0 / rFade);
          float mHalfRad = 0.7854; // +-45 deg (90 deg soft swath per Moon)
          float m1Land = pow(1.0 - smoothstep(mHalfRad - mSoftIn, mHalfRad + mSoftOut, angM1), 1.35) * uMoon1Mul;
          float m2Land = pow(1.0 - smoothstep(mHalfRad - mSoftIn, mHalfRad + mSoftOut, angM2), 1.35) * uMoon2Mul;
          float moonLand = clamp(max(m1Land, m2Land), 0.0, 1.0) * (1.0 - sunLand);

          float dM1 = length(vJambuWorldPos - uMoon1Pos);
          float dM2 = length(vJambuWorldPos - uMoon2Pos);
          float m1Sea = pow(1.0 - smoothstep(0.0, 34.0, dM1), 2.2) * uMoon1Mul;
          float m2Sea = pow(1.0 - smoothstep(0.0, 34.0, dM2), 2.2) * uMoon2Mul;
          float moonOcean = clamp(max(m1Sea, m2Sea), 0.0, 1.0) * 0.16;

          // 3. Strict Self-Illumination (190-part boundaries, 0.526316 BU/part — LOCKED from Stage 1 v10):
          //    - ONLY the 6 Eternal Bhogabhumis (1.68) & Sudarsana Meru (1.52) are self-illuminated.
          //    - Everything else depends purely on the Suns & Moons.
          float onJambu = 1.0 - smoothstep(49.94, 50.06, rXZ);
          float isSubterranean = 1.0 - smoothstep(-0.60, -0.15, vJambuWorldPos.y);
          float isOcean = smoothstep(49.98, 50.28, rXZ) * (1.0 - isSubterranean);
          float inMahavideha = onJambu * (1.0 - smoothstep(16.81, 16.87, az));

          float isBhogaValleyNS = onJambu * clamp(
            smoothstep(46.29, 46.35, az) * (1.0 - smoothstep(48.39, 48.45, az)) +
            smoothstep(33.65, 33.71, az) * (1.0 - smoothstep(42.07, 42.13, az)),
            0.0, 1.0
          );

          float distGajaArc = length(vec2(ax, ${KURU_GAJADANTA_CY.toFixed(2)} - az));
          float isKuruValley =
            inMahavideha *
            smoothstep(4.96, 5.04, rXZ) *
            (1.0 - smoothstep(${(KURU_GAJADANTA_R - 0.28).toFixed(2)}, ${(KURU_GAJADANTA_R - 0.22).toFixed(2)}, distGajaArc));

          float isBhoga = clamp(isBhogaValleyNS + isKuruValley, 0.0, 1.0) * (1.0 - isSubterranean);
          float isMeru = (1.0 - smoothstep(4.98, 5.12, rXZ)) * (1.0 - isSubterranean);

          float selfLight = 0.0;
          selfLight = max(selfLight, isMeru * 1.52);
          selfLight = max(selfLight, isBhoga * 1.68);
          selfLight = max(selfLight, isSubterranean * 0.84);
          selfLight *= (1.0 - isOcean);

          // 4. "Torch against daylight" blending (noon 1.32, moonlit night ~0.41, untouched Bhogabhumis & Meru)
          float nightFloor = mix(0.15, 0.16, isOcean);
          float landIncoming = sunLand * 1.17 + twilight * 0.05 + moonLand * 0.26;
          float oceanIncoming = sunOcean + moonOcean;
          float incomingSky = mix(landIncoming, oceanIncoming, isOcean);
          float skyLight = clamp(nightFloor + incomingSky, 0.0, 1.32);
          float totalLight = max(selfLight, skyLight);

          float selfDominance = smoothstep(skyLight - 0.01, skyLight + 0.02, selfLight);
          vec3 darkNightTint = vec3(0.54, 0.70, 1.00);
          vec3 moonlitTint = vec3(0.78, 0.88, 1.00);
          float moonTintBlend = clamp(mix(moonLand, moonOcean * 4.0, isOcean), 0.0, 1.0);
          vec3 nightTint = mix(darkNightTint, moonlitTint, moonTintBlend);

          float tintBlend = clamp(mix(sunLand, sunOcean * 2.0, isOcean), 0.0, 1.0);
          vec3 skyTint = mix(nightTint, vec3(1.06, 1.03, 0.96), tintBlend);
          skyTint += vec3(0.42, 0.15, -0.08) * twilight * (1.0 - isOcean);
          vec3 selfTint = mix(vec3(1.01, 1.00, 0.98), vec3(1.02, 1.04, 0.97), isBhoga);
          vec3 finalTint = mix(skyTint, selfTint, selfDominance);

          vec3 dayNightColor = gl_FragColor.rgb * totalLight * finalTint;
          gl_FragColor.rgb = mix(dayNightColor, gl_FragColor.rgb * 1.32, uFullBright);

          // 5. Stage 5.3.1: Linear-space aerial perspective haze (Real Sky POV only; 0 in orbital/space).
          //    Applied right before ACESFilmic so distant Lavana Samudra's 16 BU swell melts seamlessly
          //    into skyDomeSystem's exact horizon color with zero tone-mapping mismatch.
          if (uHazeDensity > 0.00001) {
            float camDistH = length(vJambuWorldPos - uHazeCamPos);
            float localDens = uHazeDensity * mix(1.0, 2.35, isOcean);
            float hazeAmt = 1.0 - exp(-pow(camDistH * localDens, 1.35));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, clamp(hazeAmt, 0.0, 1.0));
          }
          #include <tonemapping_fragment>`
        );
    };
    mat.needsUpdate = true;
  };

  const update = (
    kin: SolarKinematics,
    lunarKin: LunarKinematics,
    sunsActive: boolean,
    moon1Mul: number,
    moon2Mul: number,
    fullBright: boolean,
    sunEclipseMul = 1.0,
    cameraPos?: THREE.Vector3,
    hazeColor?: THREE.Color,
    hazeDensity = 0.0
  ) => {
    uniforms.uSun1Pos.value.copy(kin.sun1Pos);
    uniforms.uSun2Pos.value.copy(kin.sun2Pos);
    uniforms.uSun1Dir.value.set(Math.cos(kin.sun1Angle), Math.sin(kin.sun1Angle));
    uniforms.uSun2Dir.value.set(Math.cos(kin.sun2Angle), Math.sin(kin.sun2Angle));

    uniforms.uMoon1Pos.value.copy(lunarKin.moon1Pos);
    uniforms.uMoon2Pos.value.copy(lunarKin.moon2Pos);
    uniforms.uMoon1Dir.value.set(Math.cos(lunarKin.moon1Angle), Math.sin(lunarKin.moon1Angle));
    uniforms.uMoon2Dir.value.set(Math.cos(lunarKin.moon2Angle), Math.sin(lunarKin.moon2Angle));

    uniforms.uHalfDayRad.value = 2.0 * Math.asin(Math.min(1.0, kin.atapaR / 100.0));
    uniforms.uAtapaRadius.value = kin.atapaR;
    // Stage 4: During Ketu's total solar eclipse, dim daylight wedge to eerie twilight (~8%)
    uniforms.uSunActive.value = sunsActive
      ? THREE.MathUtils.lerp(0.08, 1.0, THREE.MathUtils.clamp(sunEclipseMul, 0, 1))
      : 0.0;
    uniforms.uMoon1Mul.value = moon1Mul;
    uniforms.uMoon2Mul.value = moon2Mul;

    if (cameraPos) uniforms.uHazeCamPos.value.copy(cameraPos);
    if (hazeColor) uniforms.uHazeColor.value.copy(hazeColor);
    uniforms.uHazeDensity.value = fullBright ? 0.0 : hazeDensity;

    const targetFullBright = fullBright ? 1.0 : 0.0;
    uniforms.uFullBright.value += (targetFullBright - uniforms.uFullBright.value) * 0.14;
  };

  const dispose = () => {
    scene.remove(hemiLight, keyDirLight, subFillLight);
  };

  return { applyWorldShader, update, dispose };
}