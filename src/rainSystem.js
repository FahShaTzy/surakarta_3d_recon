// Camera-centered toroidal 3D rain streak system
// Streaks stretch & slant dynamically with velocity for high-speed cyberpunk immersion

import * as THREE from 'three';

export class RainSystem {
  constructor(scene, count = 4200) {
    this.count = count;
    const positions = new Float32Array(count * 6); // 2 verts per streak
    const seeds = new Float32Array(count * 2);     // 1 seed per vert
    const ends = new Float32Array(count * 2);      // 0 = head, 1 = tail

    for (let i = 0; i < count; i++) {
      const rx = (Math.random() - 0.5) * 110;
      const ry = (Math.random() - 0.5) * 65;
      const rz = (Math.random() - 0.5) * 110;
      const seed = Math.random();

      const pIdx = i * 6;
      positions[pIdx] = rx;
      positions[pIdx + 1] = ry;
      positions[pIdx + 2] = rz;
      positions[pIdx + 3] = rx;
      positions[pIdx + 4] = ry;
      positions[pIdx + 5] = rz;

      seeds[i * 2] = seed;
      seeds[i * 2 + 1] = seed;
      ends[i * 2] = 0.0;
      ends[i * 2 + 1] = 1.0;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uVel: { value: new THREE.Vector3() },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aEnd;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec3 uVel;
        varying float vAlpha;

        void main() {
          vec3 box = vec3(110.0, 65.0, 110.0);
          float fallSpeed = 34.0 + aSeed * 18.0;
          vec3 p = position;
          p.y -= uTime * fallSpeed;
          p.x -= uTime * 3.8;

          // Wrap smoothly around camera inside toroidal volume
          vec3 rel = mod(p - uCamPos + box * 0.5, box) - box * 0.5;
          vec3 worldP = uCamPos + rel;

          // Streak vector combining vertical rain fall + player motion smear
          vec3 streakDir = vec3(-0.65, 3.0 + aSeed * 1.8, -0.35) + clamp(uVel * 0.095, vec3(-8.0), vec3(8.0));
          worldP += streakDir * aEnd;

          float dist = length(rel);
          float fade = smoothstep(55.0, 6.0, dist);
          vAlpha = mix(0.42, 0.04, aEnd) * fade * (0.65 + 0.55 * aSeed);

          gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          vec3 rainCol = vec3(0.72, 0.68, 0.64);
          gl_FragColor = vec4(rainCol * vAlpha, vAlpha);
        }
      `,
    });

    this.lines = new THREE.LineSegments(geo, this.material);
    this.lines.frustumCulled = false;
    scene.add(this.lines);
  }

  update(time, camPos, velocity) {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uCamPos.value.copy(camPos);
    this.material.uniforms.uVel.value.copy(velocity);
  }
}
