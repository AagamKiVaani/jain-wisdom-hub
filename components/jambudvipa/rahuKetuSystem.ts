import * as THREE from "three";
import { RAHU_KETU_LIST, RAHU_KETU_THICKNESS_RATIO } from "./constants";
import { computeRahuKetuPlacement } from "./simulationClock";
import type { SkyColorSampler } from "./skyDomeSystem";
import type {
  LunarKinematics,
  MoonPair,
  RahuKetuKind,
  RahuKetuPlacement,
  SolarKinematics,
} from "./types";

export type RahuKetuSystemController = {
  group: THREE.Group;
  update: (
    kin: SolarKinematics,
    lunarKin: LunarKinematics,
    unwrappedTithi: number,
    parvaRahuLeadRad: number,
    ketuLeadRad: number,
    cameraPos: THREE.Vector3,
    showRahuKetu: boolean,
    showMoons: boolean,
    showSuns: boolean,
    trueDiscScale: boolean,
    groundRealSky?: boolean,
    skyCamoMode?: boolean
  ) => void;
  dispose: () => void;
};

// Arista-manimaya / Anjana-syama (deep kohl-black gem) shader — Harivamsapurana 6.17
// Used permanently for BOTH Visible (uCamoMix = 0) and Hidden (uCamoMix = 1) modes with zero
// material swaps, preserving the exact same opaque FrontSide draw call and renderOrder = 4.
function createAristaShellMaterial(rimColor: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: rimColor.clone() },
      uCamoColor: { value: new THREE.Color(0x020510) },
      uCamoMix: { value: 0.0 },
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
      uniform vec3 uRimColor;
      uniform vec3 uCamoColor;
      uniform float uCamoMix;
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec3 p = normalize(vLocalPos);
        float grain =
          0.5 +
          0.25 * sin(p.x * 7.5 + p.z * 5.2) * cos(p.y * 8.4 - p.x * 3.1) +
          0.18 * sin((p.x - p.z) * 14.0 + p.y * 11.0);

        float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
        float rim = pow(max(1.0 - ndotv, 1e-4), 2.5);
        float crownFade = smoothstep(-0.95, 0.0, p.y);

        vec3 anjanaDeep = vec3(0.010, 0.012, 0.020);
        vec3 aristaSheen = mix(vec3(0.026, 0.030, 0.046), uRimColor * 0.11, 0.25);

        vec3 col = mix(anjanaDeep, aristaSheen, clamp(grain * 0.50 + crownFade * 0.22, 0.0, 1.0));
        col = mix(col, uRimColor * 0.16 + vec3(0.032, 0.036, 0.050), rim * 0.62);
        col = mix(col, uCamoColor, uCamoMix);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

type RkEntry = {
  rk: RahuKetuKind;
  pair: MoonPair;
  holder: THREE.Group;
  dome: THREE.Mesh;
  deck: THREE.Mesh;
  rim: THREE.Mesh;
  inlay: THREE.Mesh;
  shellMat: THREE.ShaderMaterial;
};

export function createRahuKetuSystem(
  scene: THREE.Scene,
  sampleSkyColor?: SkyColorSampler
): RahuKetuSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Rahu_Ketu_System";
  scene.add(group);

  // Full ardha-golakara hemisphere (radius = 1.0, height = 1.0 -> exact 1:2 thickness-to-diameter,
  // matching Sun, Moon, Nakshatras & Grahas). High tessellation (128x64) keeps occultation arcs smooth.
  const domeGeo = new THREE.SphereGeometry(
    1.0,
    128,
    64,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5
  );
  if (RAHU_KETU_THICKNESS_RATIO !== 1.0) {
    domeGeo.scale(1.0, RAHU_KETU_THICKNESS_RATIO, 1.0);
  }

  const deckGeo = new THREE.CircleGeometry(1.0, 128);
  deckGeo.rotateX(-Math.PI * 0.5);

  const rimGeo = new THREE.TorusGeometry(0.992, 0.014, 12, 128);
  rimGeo.rotateX(Math.PI * 0.5);

  const inlayGeo = new THREE.RingGeometry(0.48, 0.53, 96);
  inlayGeo.rotateX(-Math.PI * 0.5);

  const shellMats: THREE.ShaderMaterial[] = [];
  const deckMats: THREE.MeshStandardMaterial[] = [];
  const rimMats: THREE.MeshStandardMaterial[] = [];
  const inlayMats: THREE.MeshStandardMaterial[] = [];
  const entries: RkEntry[] = [];

  for (const def of RAHU_KETU_LIST) {
    const shellRimColor =
      def.rk === "parvaRahu"
        ? new THREE.Color(def.rimHex).lerp(new THREE.Color(0x334155), 0.65)
        : new THREE.Color(def.rimHex).lerp(new THREE.Color(0x273042), 0.35);

    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x0a0d16,
      emissive: shellRimColor,
      emissiveIntensity: 0.02,
      roughness: 0.5,
      metalness: 0.42,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x1a2030,
      emissive: shellRimColor,
      emissiveIntensity: 0.06,
      roughness: 0.38,
      metalness: 0.58,
    });
    const inlayMat = new THREE.MeshStandardMaterial({
      color: 0x151a28,
      emissive: shellRimColor,
      emissiveIntensity: 0.04,
      roughness: 0.42,
      metalness: 0.48,
    });
    deckMats.push(deckMat);
    rimMats.push(rimMat);
    inlayMats.push(inlayMat);

    for (const pair of [0, 1] as MoonPair[]) {
      // Dedicated shellMat per bowl so each twin holds its own uCamoColor / uCamoMix uniform
      const shellMat = createAristaShellMaterial(shellRimColor);
      shellMats.push(shellMat);

      const holder = new THREE.Group();

      const dome = new THREE.Mesh(domeGeo, shellMat);
      dome.renderOrder = 4;

      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.y = 0.001;
      deck.renderOrder = 4;

      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.position.y = 0.003;
      rim.renderOrder = 4;

      const inlay = new THREE.Mesh(inlayGeo, inlayMat);
      inlay.position.y = 0.002;
      inlay.renderOrder = 4;

      holder.add(dome, deck, rim, inlay);
      group.add(holder);
      entries.push({
        rk: def.rk,
        pair,
        holder,
        dome,
        deck,
        rim,
        inlay,
        shellMat,
      });
    }
  }

  const tmpViewDir = new THREE.Vector3();
  const tmp: RahuKetuPlacement = {
    x: 0,
    topY: 0,
    centerY: 0,
    z: 0,
    scale: 0,
    hostAngle: 0,
    cover: 0,
  };

  const update = (
    kin: SolarKinematics,
    lunarKin: LunarKinematics,
    unwrappedTithi: number,
    parvaRahuLeadRad: number,
    ketuLeadRad: number,
    cameraPos: THREE.Vector3,
    showRahuKetu: boolean,
    showMoons: boolean,
    _showSuns: boolean,
    trueDiscScale: boolean,
    groundRealSky = false,
    skyCamoMode = false
  ) => {
    group.visible = showRahuKetu;
    if (!showRahuKetu) return;

    const useCamo = Boolean(skyCamoMode);

    for (const entry of entries) {
      // Parva-Rahu & Ketu orbit independently and stay visible even if Suns/Moons are toggled off;
      // Dina-Rahu follows Candra's toggle since it directly governs lunar phase visibility.
      const visible = entry.rk === "dinaRahu" ? showMoons : true;
      entry.holder.visible = visible;
      if (!visible) continue;

      computeRahuKetuPlacement(
        entry.rk,
        entry.pair,
        kin,
        lunarKin,
        unwrappedTithi,
        parvaRahuLeadRad,
        ketuLeadRad,
        cameraPos.x,
        cameraPos.y,
        cameraPos.z,
        trueDiscScale,
        tmp,
        groundRealSky
      );

      entry.holder.position.set(tmp.x, tmp.topY, tmp.z);
      entry.holder.scale.setScalar(tmp.scale);

      const entryCamo = useCamo && cameraPos.y < tmp.topY;
      entry.deck.visible = !entryCamo;
      entry.rim.visible = !entryCamo;
      entry.inlay.visible = !entryCamo;
      entry.shellMat.uniforms.uCamoMix.value = entryCamo ? 1.0 : 0.0;

      if (entryCamo && sampleSkyColor) {
        tmpViewDir.set(
          tmp.x - cameraPos.x,
          tmp.centerY - cameraPos.y,
          tmp.z - cameraPos.z
        );
        sampleSkyColor(tmpViewDir, entry.shellMat.uniforms.uCamoColor.value);
      }
    }
  };

  const dispose = () => {
    domeGeo.dispose();
    deckGeo.dispose();
    rimGeo.dispose();
    inlayGeo.dispose();
    for (const m of shellMats) m.dispose();
    for (const m of deckMats) m.dispose();
    for (const m of rimMats) m.dispose();
    for (const m of inlayMats) m.dispose();
    scene.remove(group);
  };

  return { group, update, dispose };
}