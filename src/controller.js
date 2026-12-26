// Dual-mode Drone / Street-Level Controller + Sector Fly-To + Autopilot Tour
// Supports Pointer Lock mouselook AND click-drag mouselook seamlessly.

import * as THREE from 'three';
import { SURAKARTA_SECTORS, headingFromDir } from './geo.js';

const DEG2RAD = Math.PI / 180;

export class FlightController {
  constructor(camera, domElement, tileManager, onModeChange = null) {
    this.camera = camera;
    this.dom = domElement;
    this.tileManager = tileManager;
    this.onModeChange = onModeChange;

    this.mode = 'drone'; // 'drone' | 'street'
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();

    this.yaw = 0;   // radians, 0 = looking -Z (North), -PI/2 = looking +X (East)
    this.pitch = 0; // radians
    this.roll = 0;

    this.speedMultiplier = 1.0;
    this.baseFov = 64;
    this.currentFov = 64;
    this.boosting = false;
    this.speedKmh = 0;
    this.motionBlur = 0;

    this.keys = new Set();
    this.dragging = false;
    this.lastMouseX = 0;
    this.lastMouseY = 0;

    // Fly-to interpolation state
    this.flyTo = null;

    // Tour state
    this.tourActive = false;
    this.tourIdx = 0;
    this.tourHold = 0;

    // Reusable vectors
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._desiredVel = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');

    // Start overlooking Slamet Riyadi (Image 1 aerial hero framing!)
    const start = SURAKARTA_SECTORS[0].entryWorld;
    this.teleport(start.x, start.y, start.z, start.heading, start.pitch, 'drone');

    this.bindEvents();
  }

  teleport(x, y, z, headingDeg = 90, pitchDeg = -10, mode = 'drone') {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    // heading 0 = North (-Z -> yaw 0), heading 90 = East (+X -> yaw -PI/2)
    this.yaw = -headingDeg * DEG2RAD;
    this.pitch = pitchDeg * DEG2RAD;
    this.roll = 0;
    this.setMode(mode, true);
    this.applyCamera();
  }

  setMode(newMode, silent = false) {
    if (this.mode === newMode) return;
    this.mode = newMode;
    if (newMode === 'street') {
      // Smoothly clamp pitch slightly level for street-level canyon feel
      this.pitch = Math.max(-0.08, Math.min(0.22, this.pitch));
    }
    if (!silent && this.onModeChange) this.onModeChange(newMode);
  }

  toggleMode() {
    this.flyTo = null;
    this.tourActive = false;
    const next = this.mode === 'drone' ? 'street' : 'drone';
    if (next === 'drone' && this.position.y < 14) {
      // Gently lift upward when leaving street mode
      this.flyTo = {
        startPos: this.position.clone(),
        endPos: new THREE.Vector3(this.position.x, 65, this.position.z),
        startYaw: this.yaw,
        endYaw: this.yaw,
        startPitch: this.pitch,
        endPitch: -12 * DEG2RAD,
        t: 0,
        dur: 1.2,
        targetMode: 'drone',
      };
    } else if (next === 'street') {
      this.flyTo = {
        startPos: this.position.clone(),
        endPos: new THREE.Vector3(this.position.x, 2.6, this.position.z),
        startYaw: this.yaw,
        endYaw: this.yaw,
        startPitch: this.pitch,
        endPitch: 0.015,
        t: 0,
        dur: 1.2,
        targetMode: 'street',
      };
    } else {
      this.setMode(next);
    }
    return next;
  }

  flyToSector(index, preferStreet = false) {
    const sector = SURAKARTA_SECTORS[index];
    if (!sector) return;

    const target = preferStreet || sector.mode === 'street' ? sector.streetWorld : sector.entryWorld;
    const targetMode = target.y <= 5.0 ? 'street' : 'drone';
    const endYaw = -target.heading * DEG2RAD;
    const endPitch = target.pitch * DEG2RAD;

    // Shortest angle interpolation
    let deltaYaw = endYaw - this.yaw;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;

    const dist = Math.hypot(target.x - this.position.x, target.z - this.position.z);
    const dur = Math.max(1.4, Math.min(3.4, dist / 260 + 0.9));

    this.flyTo = {
      startPos: this.position.clone(),
      endPos: new THREE.Vector3(target.x, target.y, target.z),
      startYaw: this.yaw,
      endYaw: this.yaw + deltaYaw,
      startPitch: this.pitch,
      endPitch,
      arcHeight: Math.min(180, Math.max(0, dist * 0.14)),
      t: 0,
      dur,
      targetMode,
      sectorIndex: index,
    };
  }

  toggleTour() {
    this.tourActive = !this.tourActive;
    if (this.tourActive) {
      this.tourHold = 0;
      this.flyToSector(this.tourIdx, false);
    } else {
      this.flyTo = null;
    }
    return this.tourActive;
  }

  getHeadingDeg() {
    const dx = -Math.sin(this.yaw);
    const dz = -Math.cos(this.yaw);
    return headingFromDir(dx, dz);
  }

  interruptAutopilot() {
    if (this.flyTo || this.tourActive) {
      this.flyTo = null;
      this.tourActive = false;
    }
  }

  bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      const code = e.code;
      this.keys.add(code);

      if (
        code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
        code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' ||
        code === 'KeyE' || code === 'KeyQ'
      ) {
        this.interruptAutopilot();
      }
      if (code === 'Space') e.preventDefault();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // Click-drag mouse look (works everywhere without requiring pointer lock)
    this.dom.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        this.dragging = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    window.addEventListener('mouseup', () => {
      this.dragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.dom) {
        this.interruptAutopilot();
        this.yaw -= e.movementX * 0.0024;
        this.pitch = Math.max(-1.42, Math.min(1.25, this.pitch - e.movementY * 0.0024));
      } else if (this.dragging) {
        this.interruptAutopilot();
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        this.yaw -= dx * 0.0036;
        this.pitch = Math.max(-1.42, Math.min(1.25, this.pitch - dy * 0.0036));
      }
    });

    // Double-click canvas toggles optional Pointer Lock for FPS-like flight
    this.dom.addEventListener('dblclick', () => {
      if (document.pointerLockElement !== this.dom && this.dom.requestPointerLock) {
        this.dom.requestPointerLock();
      }
    });

    // Mouse wheel adjusts base cruise speed multiplier
    this.dom.addEventListener('wheel', (e) => {
      const delta = e.deltaY > 0 ? -0.15 : 0.15;
      this.speedMultiplier = Math.max(0.35, Math.min(3.2, this.speedMultiplier + delta));
    }, { passive: true });
  }

  update(dt) {
    const clampedDt = Math.min(dt, 0.05);

    // 1. Handle Fly-To transition
    if (this.flyTo) {
      const ft = this.flyTo;
      ft.t += clampedDt;
      const p = Math.min(1, ft.t / ft.dur);
      // Smooth cubic ease-in-out
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;

      const prevPos = this.position.clone();
      this.position.lerpVectors(ft.startPos, ft.endPos, ease);
      if (ft.arcHeight) {
        this.position.y += Math.sin(p * Math.PI) * ft.arcHeight;
      }

      this.yaw = THREE.MathUtils.lerp(ft.startYaw, ft.endYaw, ease);
      this.pitch = THREE.MathUtils.lerp(ft.startPitch, ft.endPitch, ease);
      this.roll = THREE.MathUtils.lerp(this.roll, 0, clampedDt * 5);

      this.velocity.subVectors(this.position, prevPos).divideScalar(Math.max(clampedDt, 0.001));
      this.speedKmh = this.velocity.length() * 3.6;

      // Dynamic speed blur during swoop transitions
      const targetBlur = Math.min(0.62, this.speedKmh / 950);
      this.motionBlur = THREE.MathUtils.lerp(this.motionBlur, targetBlur, clampedDt * 5.0);
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 64 + Math.min(16, this.speedKmh / 140), clampedDt * 4.0);

      if (p >= 1) {
        const mode = ft.targetMode;
        this.flyTo = null;
        this.setMode(mode);
        if (this.tourActive) {
          this.tourHold = 4.6;
        }
      }
      this.applyCamera();
      return;
    }

    // 2. Tour auto-glide while holding at a sector
    if (this.tourActive) {
      this.tourHold -= clampedDt;
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      const glideSpd = this.mode === 'street' ? 32 : 44; // m/s (~115–158 km/h cinematic glide!)
      this.velocity.set(fwdX * glideSpd, 0, fwdZ * glideSpd);
      this.position.addScaledVector(this.velocity, clampedDt);
      if (this.mode === 'street') {
        const col = this.tileManager.resolveBuildingCollision(this.position.x, this.position.y, this.position.z, 3.2);
        this.position.x = col.x;
        this.position.z = col.z;
        this.position.y = THREE.MathUtils.lerp(this.position.y, 2.6, clampedDt * 5);
      }
      this.speedKmh = glideSpd * 3.6;
      const blurTarget = this.mode === 'street' ? 0.34 : 0.14;
      this.motionBlur = THREE.MathUtils.lerp(this.motionBlur, blurTarget, clampedDt * 3.0);
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, this.mode === 'street' ? 72 : 66, clampedDt * 3.0);

      if (this.tourHold <= 0) {
        this.tourIdx = (this.tourIdx + 1) % SURAKARTA_SECTORS.length;
        this.flyToSector(this.tourIdx, SURAKARTA_SECTORS[this.tourIdx].mode === 'street');
      }
      this.applyCamera();
      return;
    }

    // 3. Manual Player Controls
    const fInput = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0)
                 - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const rInput = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0)
                 - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const uInput = (this.keys.has('Space') || this.keys.has('KeyE') ? 1 : 0)
                 - (this.keys.has('KeyC') || this.keys.has('KeyQ') || this.keys.has('ControlLeft') ? 1 : 0);

    this.boosting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    if (this.mode === 'street') {
      // Street-level hover-interceptor driving feel (Melawai VI!)
      const turnRate = 1.65;
      if (rInput !== 0) {
        this.yaw -= rInput * turnRate * clampedDt;
      }
      const targetSpeed = (this.boosting ? 84 : 44) * this.speedMultiplier; // 84 m/s = ~302 km/h!
      this._desiredVel.set(fwdX * fInput * targetSpeed, 0, fwdZ * fInput * targetSpeed);
      this.velocity.lerp(this._desiredVel, clampedDt * (fInput !== 0 ? 4.2 : 3.2));

      this.position.addScaledVector(this.velocity, clampedDt);
      this.position.y = THREE.MathUtils.lerp(this.position.y, 2.6, clampedDt * 6.0);

      // Gentle wall sliding collision
      const col = this.tileManager.resolveBuildingCollision(this.position.x, this.position.y, this.position.z, 3.0);
      this.position.x = col.x;
      this.position.z = col.z;

      // Subtle lean into turn
      const targetRoll = -rInput * 0.055;
      this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, clampedDt * 6.0);
    } else {
      // Free tactical Drone Flight
      const altFactor = Math.max(0.75, Math.min(2.6, this.position.y / 65));
      const baseSpeed = (this.boosting ? 155 : 58) * this.speedMultiplier * altFactor;
      const vSpeed = (this.boosting ? 75 : 38) * this.speedMultiplier;

      this._forward.set(fwdX, Math.sin(this.pitch) * 0.45, fwdZ).normalize();
      this._right.set(rightX, 0, rightZ);

      this._desiredVel.set(0, 0, 0);
      this._desiredVel.addScaledVector(this._forward, fInput * baseSpeed);
      this._desiredVel.addScaledVector(this._right, rInput * baseSpeed * 0.85);
      this._desiredVel.y += uInput * vSpeed;

      this.velocity.lerp(this._desiredVel, clampedDt * 4.5);
      this.position.addScaledVector(this.velocity, clampedDt);

      // Altitude clamps
      if (this.position.y < 2.5) {
        this.position.y = 2.5;
        if (this.velocity.y < 0) this.velocity.y = 0;
      } else if (this.position.y > 680) {
        this.position.y = 680;
        if (this.velocity.y > 0) this.velocity.y = 0;
      }

      // World bounds keep player within extended Greater Surakarta region (±5km)
      this.position.x = Math.max(-5200, Math.min(5200, this.position.x));
      this.position.z = Math.max(-5200, Math.min(5200, this.position.z));

      // Gentle collision push-out near street level
      if (this.position.y < 38) {
        const col = this.tileManager.resolveBuildingCollision(this.position.x, this.position.y, this.position.z, 2.8);
        this.position.x = col.x;
        this.position.z = col.z;
      }

      const targetRoll = -rInput * 0.11;
      this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, clampedDt * 6.0);
    }

    this.speedKmh = this.velocity.length() * 3.6;

    // Speed-reactive FOV & radial motion blur (Image 2 signature speed streaks!)
    const maxRef = this.mode === 'street' ? 280 : 520;
    const speedRatio = Math.min(1.0, this.speedKmh / maxRef);
    const targetBlur = this.boosting
      ? Math.max(0.32, speedRatio * 0.65)
      : (this.mode === 'street' ? speedRatio * 0.42 : speedRatio * 0.18);
    this.motionBlur = THREE.MathUtils.lerp(this.motionBlur, targetBlur, clampedDt * 4.8);

    const targetFov = this.baseFov + speedRatio * (this.boosting ? 20 : 10);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, clampedDt * 4.5);

    this.applyCamera();
  }

  applyCamera() {
    this.camera.position.copy(this.position);
    this._euler.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.camera.quaternion.setFromEuler(this._euler);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
