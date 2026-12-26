// Main entry point for Surakarta 3D OpenStreetMap Tactical Drone & Street Recon Game

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { SURAKARTA_SECTORS } from './geo.js';
import {
  FOG_COLOR,
  FOG_DENSITY,
  createSkyDome,
  createBuildingMaterial,
  createRoadMaterial,
  createTrafficTrailMaterial,
  createWaterMaterial,
  createParkMaterial,
  createNeonSignMaterial,
  createLanternMaterial,
  createBeaconMaterial,
  VisorPostShader,
} from './shaders.js';
import { OSMTileManager } from './osmTileManager.js';
import { RainSystem } from './rainSystem.js';
import { FlightController } from './controller.js';
import { TacticalHUD } from './hud.js';
import { AudioEngine } from './audio.js';

// -----------------------------------------------------------------------------
// Renderer, Scene, Camera, Post-Processing
// -----------------------------------------------------------------------------
const container = document.getElementById('canvas-container');
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.98;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = FOG_COLOR.clone();
scene.fog = new THREE.FogExp2(FOG_COLOR.getHex(), FOG_DENSITY);

const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.5, 9000);

const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.34,  // crisp glowing neon & traffic streaks without blowing out facades
  0.44,  // radius
  0.72   // threshold
);
composer.addPass(bloomPass);

const visorPass = new ShaderPass(VisorPostShader);
composer.addPass(visorPass);

// -----------------------------------------------------------------------------
// Environment: Stormy Sky Dome + Dark City Ground Plane
// -----------------------------------------------------------------------------
const skyDome = createSkyDome();
scene.add(skyDome);

const groundGeo = new THREE.PlaneGeometry(16000, 16000);
groundGeo.rotateX(-Math.PI / 2);
const groundMat = new THREE.MeshBasicMaterial({ color: 0x09080c });
const groundMesh = new THREE.Mesh(groundGeo, groundMat);
groundMesh.position.y = -0.05;
scene.add(groundMesh);

// -----------------------------------------------------------------------------
// Shared Shader Materials for Streamed OSM Tiles
// -----------------------------------------------------------------------------
const materials = {
  building: createBuildingMaterial(),
  road: createRoadMaterial(),
  traffic: createTrafficTrailMaterial(),
  water: createWaterMaterial(),
  park: createParkMaterial(),
  neonSign: createNeonSignMaterial(),
  lantern: createLanternMaterial(),
};

// -----------------------------------------------------------------------------
// 5 Search Area Holographic Beacons
// -----------------------------------------------------------------------------
const sectorStates = SURAKARTA_SECTORS.map(() => ({
  status: 'WAIT', // 'WAIT' | 'SCAN' | 'DONE'
  progress: 0,
}));

const beaconObjects = SURAKARTA_SECTORS.map((sec) => {
  const g = new THREE.Group();
  g.position.set(sec.worldX, 0, sec.worldZ);

  const colMat = createBeaconMaterial(0xff5a26);
  const colGeo = new THREE.CylinderGeometry(18, 28, 320, 24, 1, true);
  colGeo.translate(0, 160, 0);
  const beam = new THREE.Mesh(colGeo, colMat);
  g.add(beam);

  const ringGeo = new THREE.RingGeometry(sec.radius * 0.16, sec.radius * 0.21, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff5a26,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.6;
  g.add(ring);

  scene.add(g);
  return { group: g, colMat, ring, ringMat };
});

// -----------------------------------------------------------------------------
// Core Subsystems
// -----------------------------------------------------------------------------
const tileManager = new OSMTileManager(scene, materials);
const rainSystem = new RainSystem(scene, 4200);
const audio = new AudioEngine();

let targetSectorIdx = 0;
let allDoneAnnounced = false;
let lastStreetCheck = 0;
let currentStreetName = 'JL. SLAMET RIYADI';
let lastScanTick = 0;

const hud = new TacticalHUD({
  onSelectSector: (idx) => {
    targetSectorIdx = idx;
    const sec = SURAKARTA_SECTORS[idx];
    hud.setMessage(`Menuju sektor ${sec.name} // ${sec.subtitle}...`, sec.channel);
    controller.flyToSector(idx, sec.mode === 'street');
  },
  onToggleMode: () => {
    const next = controller.toggleMode();
    hud.setMessage(
      next === 'street'
        ? 'Mode Street-Level aktif // Gunakan WASD + Shift untuk melesat!'
        : 'Mode Drone Taktis aktif // Space naik, C turun, Shift boost.',
      SURAKARTA_SECTORS[targetSectorIdx].channel
    );
  },
  onToggleTour: () => {
    const on = controller.toggleTour();
    hud.setMessage(
      on
        ? 'Autopilot Tur Surakarta aktif // Tekan WASD untuk ambil alih.'
        : 'Autopilot dihentikan // Kendali manual aktif.',
      SURAKARTA_SECTORS[controller.tourIdx].channel
    );
  },
  onToggleAudio: () => audio.toggle(),
});

tileManager.onTileStats = (count, anyFallback) => {
  hud.setTileCount(count, anyFallback);
};

const controller = new FlightController(camera, renderer.domElement, tileManager, (newMode) => {
  if (newMode === 'street') {
    hud.setMessage('Street-Level aktif // Refleksi aspal & koridor neon online.', '02');
  }
});

// -----------------------------------------------------------------------------
// Hotkeys
// -----------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

  if (e.code === 'KeyV') {
    const next = controller.toggleMode();
    hud.setMessage(
      next === 'street'
        ? 'Mode Street-Level aktif // ALT 002.6 M.'
        : 'Mode Drone Taktis aktif.',
      SURAKARTA_SECTORS[targetSectorIdx].channel
    );
  } else if (e.code === 'Tab') {
    e.preventDefault();
    const on = controller.toggleTour();
    hud.setMessage(
      on ? 'Autopilot Tur Surakarta aktif // Tekan WASD untuk kontrol manual.' : 'Autopilot berhenti.',
      SURAKARTA_SECTORS[controller.tourIdx].channel
    );
  } else if (e.code === 'KeyN') {
    hud.toggleMinimap();
  } else if (e.code === 'KeyM') {
    const on = audio.toggle();
    if (hud.elAudioBtn) {
      hud.elAudioBtn.classList.toggle('active', on);
      hud.elAudioBtn.textContent = on ? '[M] SFX ON' : '[M] AUDIO';
    }
  } else if (e.code === 'KeyH') {
    hud.togglePureHud();
  } else if (e.code === 'Slash' || e.code === 'F1') {
    e.preventDefault();
    hud.toggleHelp();
  } else if (e.code === 'Escape') {
    hud.toggleHelp(false);
  } else if (e.code.startsWith('Digit')) {
    const num = parseInt(e.code.slice(5), 10);
    if (num >= 1 && num <= SURAKARTA_SECTORS.length) {
      const idx = num - 1;
      targetSectorIdx = idx;
      const sec = SURAKARTA_SECTORS[idx];
      hud.setMessage(`Menuju sektor ${sec.name} // ${sec.subtitle}...`, sec.channel);
      controller.flyToSector(idx, sec.mode === 'street');
    }
  }
});

// -----------------------------------------------------------------------------
// Resize Handler
// -----------------------------------------------------------------------------
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.resolution.set(w, h);
});

// -----------------------------------------------------------------------------
// Init Tile Streamer & Loader Dismissal
// -----------------------------------------------------------------------------
const loaderEl = document.getElementById('loader');
let loaderHidden = false;
const hideLoader = () => {
  if (loaderHidden) return;
  loaderHidden = true;
  loaderEl.classList.add('hidden');
  hud.setMessage('Surakarta live OSM aktif // Drag mouse + WASD, tekan 2 ke Ngarsopuro.', '01');
};

// Safety timeout ensures splash always opens even on slow connections
setTimeout(hideLoader, 5500);

tileManager.init().then(() => {
  tileManager.update(controller.position.x, controller.position.z);
});

// -----------------------------------------------------------------------------
// Main Animation Loop
// -----------------------------------------------------------------------------
const clock = new THREE.Clock();
let elapsed = 0;

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  // Update player / camera controller
  controller.update(dt);

  // Keep sky dome & ground centered on camera
  skyDome.position.copy(controller.position);
  skyDome.material.uniforms.uTime.value = elapsed;
  groundMesh.position.x = controller.position.x;
  groundMesh.position.z = controller.position.z;

  // Stream & build OSM vector tiles around camera
  tileManager.update(controller.position.x, controller.position.z);
  if (tileManager.centerReady && !loaderHidden) {
    hideLoader();
  }

  // Update shared shader uniforms
  const camAlt = controller.position.y;
  materials.building.uniforms.uTime.value = elapsed;
  materials.building.uniforms.uCamAlt.value = camAlt;
  materials.road.uniforms.uTime.value = elapsed;
  materials.road.uniforms.uCamAlt.value = camAlt;
  materials.traffic.uniforms.uTime.value = elapsed;
  materials.water.uniforms.uTime.value = elapsed;
  materials.neonSign.uniforms.uTime.value = elapsed;
  materials.lantern.uniforms.uTime.value = elapsed;

  // Update 3D rain
  rainSystem.update(elapsed, controller.position, controller.velocity);

  // Update post-processing visor shader
  visorPass.uniforms.uTime.value = elapsed;
  visorPass.uniforms.uMotionBlur.value = controller.motionBlur;
  visorPass.uniforms.uChromatic.value = 0.0009 + controller.motionBlur * 0.0042;

  // Update audio
  audio.update(controller.speedKmh, camAlt);

  // Sector scanning mission logic
  let isScanning = false;
  let scanningName = '';
  for (let i = 0; i < SURAKARTA_SECTORS.length; i++) {
    const sec = SURAKARTA_SECTORS[i];
    const st = sectorStates[i];
    const b = beaconObjects[i];
    const dist = Math.hypot(controller.position.x - sec.worldX, controller.position.z - sec.worldZ);

    b.colMat.uniforms.uTime.value = elapsed;
    const inside = dist < sec.radius;

    if (st.status !== 'DONE' && inside) {
      if (st.status !== 'SCAN') {
        st.status = 'SCAN';
        targetSectorIdx = i;
        hud.setMessage(sec.scanMessage, sec.channel);
      }
      st.progress = Math.min(1, st.progress + dt * 0.34);
      isScanning = true;
      scanningName = sec.name;

      if (elapsed - lastScanTick > 0.36) {
        lastScanTick = elapsed;
        audio.playScanTick();
      }

      if (st.progress >= 1) {
        st.status = 'DONE';
        audio.playLockChime();
        hud.setMessage(sec.doneMessage, sec.channel);

        // Point compass diamond to next unscanned sector
        const nextIdx = sectorStates.findIndex((s) => s.status !== 'DONE');
        if (nextIdx >= 0) targetSectorIdx = nextIdx;
        else if (!allDoneAnnounced) {
          allDoneAnnounced = true;
        }
      }
    } else if (st.status === 'SCAN' && !inside) {
      st.status = 'WAIT';
    }

    // Update beacon visual appearance
    if (st.status === 'DONE') {
      b.colMat.uniforms.uColor.value.setHex(0x2ef2c9);
      b.colMat.uniforms.uIntensity.value = 0.25;
      b.ringMat.color.setHex(0x2ef2c9);
      b.ringMat.opacity = 0.28;
      b.ring.scale.setScalar(1.0);
    } else if (st.status === 'SCAN') {
      b.colMat.uniforms.uColor.value.setHex(0xff5a26);
      b.colMat.uniforms.uIntensity.value = 1.05;
      b.ringMat.color.setHex(0xff5a26);
      b.ringMat.opacity = 0.85;
      const pulse = 1.0 + Math.sin(elapsed * 7.0) * 0.16;
      b.ring.scale.setScalar(pulse);
    } else {
      b.colMat.uniforms.uColor.value.setHex(0xff5a26);
      b.colMat.uniforms.uIntensity.value = 0.58;
      b.ringMat.color.setHex(0xff5a26);
      b.ringMat.opacity = 0.42;
      const pulse = 1.0 + Math.sin(elapsed * 2.5 + i) * 0.08;
      b.ring.scale.setScalar(pulse);
    }
  }

  // Throttle OSM street-name lookup (~4 Hz)
  if (elapsed - lastStreetCheck > 0.25) {
    lastStreetCheck = elapsed;
    currentStreetName = tileManager.getNearestStreetName(controller.position.x, controller.position.z);
  }

  // Update HUD
  hud.update(dt, elapsed, {
    locationName: isScanning && controller.mode === 'street' ? scanningName : currentStreetName,
    headingDeg: controller.getHeadingDeg(),
    pos: controller.position,
    mode: controller.mode,
    tourActive: controller.tourActive,
    speedKmh: controller.speedKmh,
    targetSectorIdx,
    sectorStates,
    isScanning,
    minimapRoads: hud.minimapOpen ? tileManager.getMinimapRoads() : null,
  });

  // Render scene with bloom + visor radial motion blur
  composer.render();
}

animate();
