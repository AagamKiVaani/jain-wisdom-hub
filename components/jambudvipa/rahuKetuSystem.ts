import * as THREE from "three";
import { RAHU_KETU_LIST, RAHU_KETU_THICKNESS_RATIO } from "./constants";
import { computeRahuKetuPlacement } from "./simulationClock";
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
    trueDiscScale: boolean
  ) => void;
  dispose: () => void;
};

// Arista-manimaya / Anjana-syama (deep kohl-black gem) shader — Harivamsapurana 6.17
// Opaque dark core cleanly occults Candra/Surya while subtle mineral banding and a muted rim
// keep the full 3D ardha-golakara hemisphere legible against dark space without looking neon.
function createAristaShellMaterial(rimColor: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: rimColor.clone() },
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
        float rim = pow(1.0 - ndotv, 2.5);
        float crownFade = smoothstep(-0.95, 0.0, p.y);

        vec3 anjanaDeep = vec3(0.010, 0.012, 0.020);
        vec3 aristaSheen = mix(vec3(0.026, 0.030, 0.046), uRimColor * 0.11, 0.25);

        vec3 col = mix(anjanaDeep, aristaSheen, clamp(grain * 0.50 + crownFade * 0.22, 0.0, 1.0));
        col = mix(col, uRimColor * 0.16 + vec3(0.032, 0.036, 0.050), rim * 0.62);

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
};

export function createRahuKetuSystem(scene: THREE.Scene): RahuKetuSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Rahu_Ketu_System";
  scene.add(group);

  // Full ardha-golakara hemisphere (radius = 1.0, height = 1.0 -> exact 1:2 thickness-to-diameter,
  // matching Sun, Moon, Nakshatras & Grahas). Individual THREE.Groups keep full 64-bit CPU precision.
  const domeGeo = new THREE.SphereGeometry(
    1.0,
    48,
    28,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5
  );
  if (RAHU_KETU_THICKNESS_RATIO !== 1.0) {
    domeGeo.scale(1.0, RAHU_KETU_THICKNESS_RATIO, 1.0);
  }

  const deckGeo = new THREE.CircleGeometry(1.0, 48);
  deckGeo.rotateX(-Math.PI * 0.5);

  // Subtle dark rim & inner terrace inlay (low-profile, no glowing saucer ring or pole)
  const rimGeo = new THREE.TorusGeometry(0.992, 0.014, 10, 48);
  rimGeo.rotateX(Math.PI * 0.5);

  const inlayGeo = new THREE.RingGeometry(0.48, 0.53, 40);
  inlayGeo.rotateX(-Math.PI * 0.5);

  const shellMats: THREE.ShaderMaterial[] = [];
  const deckMats: THREE.MeshStandardMaterial[] = [];
  const rimMats: THREE.MeshStandardMaterial[] = [];
  const inlayMats: THREE.MeshStandardMaterial[] = [];
  const entries: RkEntry[] = [];

  for (const def of RAHU_KETU_LIST) {
    // Tone down Parva-Rahu's purple tint into a subtle dark obsidian-violet matching Dina-Rahu & Ketu
    const shellRimColor =
      def.rk === "parvaRahu"
        ? new THREE.Color(def.rimHex).lerp(new THREE.Color(0x334155), 0.65)
        : new THREE.Color(def.rimHex).lerp(new THREE.Color(0x273042), 0.35);

    const shellMat = createAristaShellMaterial(shellRimColor);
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
    shellMats.push(shellMat);
    deckMats.push(deckMat);
    rimMats.push(rimMat);
    inlayMats.push(inlayMat);

    for (const pair of [0, 1] as MoonPair[]) {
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
      entries.push({ rk: def.rk, pair, holder });
    }
  }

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
    showSuns: boolean,
    trueDiscScale: boolean
  ) => {
    group.visible = showRahuKetu;
    if (!showRahuKetu) return;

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
        tmp
      );

      entry.holder.position.set(tmp.x, tmp.topY, tmp.z);
      entry.holder.scale.setScalar(tmp.scale);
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