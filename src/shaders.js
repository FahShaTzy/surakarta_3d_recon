// Custom GLSL shaders & procedural textures for Surakarta 3D OSM Recon
// Matches stormy night amber aerial skyline & rain-slicked neon street canyon aesthetic

import * as THREE from 'three';

// Shared default atmosphere constants
export const FOG_COLOR = new THREE.Color(0x160e0b);
export const FOG_DENSITY = 0.00058;

// -----------------------------------------------------------------------------
// 1. Stormy Night Amber-Cloud Sky Dome
// -----------------------------------------------------------------------------
export function createSkyDome() {
  const geo = new THREE.SphereGeometry(6800, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: FOG_COLOR.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.05 + vec2(11.3, 4.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);

        // Deep stormy night zenith fading to bruised rust/copper city haze
        vec3 zenith = vec3(0.014, 0.018, 0.032);
        vec3 midSky = vec3(0.085, 0.048, 0.034);
        vec3 horizon = vec3(0.32, 0.155, 0.072);

        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
        col = mix(col, zenith, smoothstep(0.18, 0.72, h));

        // Planar storm cloud projection above horizon
        if (d.y > -0.02) {
          float proj = max(d.y, 0.055);
          vec2 uv = d.xz / (proj + 0.18) * 1.45;
          uv += vec2(uTime * 0.016, uTime * 0.008);

          float c1 = fbm(uv);
          float c2 = fbm(uv * 2.1 - vec2(uTime * 0.022, 0.0));
          float cloud = smoothstep(0.28, 0.82, c1 * 0.68 + c2 * 0.36);

          // Warm amber underside bounce from city sodium/neon lights
          vec3 cloudDark = vec3(0.035, 0.024, 0.026);
          vec3 cloudLit = vec3(0.46, 0.22, 0.095);
          float bandMask = exp(-pow((h - 0.11) / 0.19, 2.0));
          vec3 cloudCol = mix(cloudDark, cloudLit, cloud * (0.28 + 0.78 * bandMask));

          // Soft break glow streaks near low horizon
          float breakGlow = smoothstep(0.45, 0.92, 1.0 - c1) * exp(-h * 5.2);
          cloudCol += vec3(0.55, 0.26, 0.10) * breakGlow * 0.45;

          float cloudAlpha = smoothstep(0.0, 0.12, d.y) * (0.45 + 0.48 * cloud);
          col = mix(col, cloudCol, cloudAlpha);
        }

        // Subtle horizon seam fog match
        float fogBlend = exp(-abs(d.y) * 14.0);
        col = mix(col, mix(uFogColor, vec3(0.25, 0.12, 0.06), 0.55), fogBlend * 0.62);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// 2. Cyberpunk / Realistic OSM Building Shader
//    Dense sparkling windows on towers, glowing neon storefronts at street level
// -----------------------------------------------------------------------------
export function createBuildingMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
      uCamAlt: { value: 95.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aRoof;
      attribute float aSeed;
      attribute float aHeight;
      attribute float aDistrict;

      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying float vRoof;
      varying float vSeed;
      varying float vHeight;
      varying float vDistrict;
      varying float vFogDepth;

      void main() {
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vRoof = aRoof;
        vSeed = aSeed;
        vHeight = aHeight;
        vDistrict = aDistrict;

        vec4 mvPos = viewMatrix * wp;
        vFogDepth = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uCamAlt;

      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying float vRoof;
      varying float vSeed;
      varying float vHeight;
      varying float vDistrict;
      varying float vFogDepth;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      vec3 neonPalette(float t) {
        float k = fract(t);
        if (k < 0.22) return vec3(1.00, 0.56, 0.16); // warm amber
        if (k < 0.42) return vec3(0.18, 0.88, 1.00); // electric cyan
        if (k < 0.60) return vec3(1.00, 0.22, 0.56); // hot magenta
        if (k < 0.78) return vec3(1.00, 0.80, 0.36); // gold shopfront
        return vec3(0.84, 0.90, 1.00);               // cool white
      }

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vNormal);
        float fresnel = pow(1.0 - max(dot(N, viewDir), 0.0), 3.0);

        // Stormy sky bounce lighting
        vec3 skyTint = vec3(0.28, 0.15, 0.10);
        vec3 coolBounce = vec3(0.06, 0.09, 0.15);

        vec3 col = vec3(0.03, 0.036, 0.052);

        if (vRoof > 0.5) {
          // Wet dark concrete roof with subtle HVAC grid & warm specular bounce
          vec2 roofGrid = fract(vWorldPos.xz * 0.14);
          float seam = smoothstep(0.04, 0.09, roofGrid.x) * smoothstep(0.04, 0.09, roofGrid.y);
          float cellHash = hash21(floor(vWorldPos.xz * 0.12) + vSeed * 17.0);
          col = mix(vec3(0.025, 0.028, 0.04), vec3(0.058, 0.052, 0.064), seam * (0.4 + 0.6 * cellHash));

          // Subtle orange city-sky sheen on wet roof tops
          col += skyTint * fresnel * 0.42;

          // Rooftop aviation beacon dots on tall towers
          if (vHeight > 30.0) {
            float blink = 0.5 + 0.5 * sin(uTime * 2.8 + vSeed * 25.0);
            float distEdge = length(fract(vWorldPos.xz * 0.06) - 0.5);
            if (cellHash > 0.96 && distEdge < 0.16) {
              col += vec3(1.6, 0.25, 0.12) * blink;
            }
          }

          // Distant low-rise residential kampung glowing window scatter on urban carpet
          if (vDistrict < 0.5 && vFogDepth > 180.0) {
            float carpet = hash21(floor(vWorldPos.xz * 0.18));
            if (carpet > 0.87) {
              col += vec3(0.95, 0.62, 0.28) * 0.42 * smoothstep(180.0, 620.0, vFogDepth);
            }
          }
        } else {
          // Wall facade: vUv.x = meters horizontally, vUv.y = meters vertically
          float wy = vWorldPos.y;
          float isTower = step(19.0, vHeight);

          // Concrete facade base shaded subtly by facade orientation (moody slate-blue night)
          float sunSide = 0.5 + 0.5 * dot(N.xz, normalize(vec2(0.7, -0.4)));
          col = mix(vec3(0.018, 0.022, 0.036), vec3(0.042, 0.038, 0.048), sunSide);
          col += mix(coolBounce, skyTint, 0.45) * fresnel * 0.42;

          // Ground floor glowing storefronts along commercial & CBD corridors
          if (wy < 4.6 && vDistrict >= 0.5) {
            float bayId = floor(vUv.x / 4.8);
            vec2 bayUv = vec2(fract(vUv.x / 4.8), clamp(wy / 4.6, 0.0, 1.0));
            float bayH = hash21(vec2(bayId + vSeed * 31.0, floor(vSeed * 13.0)));

            // Warm interior shop glass with dark structural mullions (never blown-out white!)
            float glassMask = smoothstep(0.07, 0.11, bayUv.x) * smoothstep(0.93, 0.89, bayUv.x)
                            * smoothstep(0.08, 0.14, bayUv.y) * smoothstep(0.66, 0.60, bayUv.y);
            float mullion = smoothstep(0.03, 0.06, abs(fract(bayUv.x * 3.0) - 0.5));
            vec3 glassCol = mix(vec3(0.78, 0.48, 0.18), vec3(0.36, 0.56, 0.78), step(0.78, bayH));
            float interior = 0.48 + 0.52 * smoothstep(0.0, 0.85, 1.0 - bayUv.y);
            float shelf = 0.65 + 0.35 * sin(bayUv.y * 22.0 + bayH * 10.0);
            col = mix(col, glassCol * interior * shelf * (0.65 + 0.38 * bayH), glassMask * (0.25 + 0.75 * mullion));

            // Controlled neon fascia banner strip above storefront windows (Image 2 signature!)
            float fasciaMask = smoothstep(0.04, 0.08, bayUv.x) * smoothstep(0.96, 0.92, bayUv.x)
                             * smoothstep(0.72, 0.76, bayUv.y) * smoothstep(0.92, 0.88, bayUv.y);
            vec3 signCol = neonPalette(bayH * 3.1 + vSeed * 5.7);
            float stripe = 0.62 + 0.38 * step(0.28, fract(bayUv.x * 8.0 + bayH * 4.0));
            float flicker = 0.95 + 0.05 * sin(uTime * 11.0 + bayH * 60.0);
            float signOn = step(0.18, bayH);
            col = mix(col, signCol * 0.92 * stripe * flicker, fasciaMask * signOn);

            // Subtle dark overhang edge line
            float trim = smoothstep(0.67, 0.70, bayUv.y) * smoothstep(0.73, 0.70, bayUv.y);
            col += signCol * trim * 0.28 * signOn;
          } else {
            // Fine high-density procedural window matrix (realistic skyscraper scale!)
            float winW = mix(2.5, 1.9, isTower);
            float winH = mix(3.1, 2.4, isTower);
            vec2 cell = floor(vec2(vUv.x / winW, wy / winH));
            vec2 f = fract(vec2(vUv.x / winW, wy / winH));

            float padX = mix(0.26, 0.20, isTower);
            float padY = mix(0.28, 0.24, isTower);
            float inWin = smoothstep(padX, padX + 0.06, f.x) * smoothstep(1.0 - padX, 1.0 - padX - 0.06, f.x)
                        * smoothstep(padY, padY + 0.06, f.y) * smoothstep(1.0 - padY, 1.0 - padY - 0.06, f.y);

            float wh = hash21(cell + vSeed * 43.7);
            float floorBand = hash21(vec2(cell.y, vSeed * 19.3));

            // Realistic sparse/clustered illumination so facades feel deep & cinematic (Image 1!)
            float litThresh = mix(0.66, 0.44, isTower);
            if (vDistrict > 0.5 && isTower < 0.5) litThresh = 0.54;
            float isLit = step(litThresh, wh * 0.72 + floorBand * 0.36);

            // Muted realistic night tungsten + cool office slate-white
            vec3 warmWin = vec3(0.86, 0.56, 0.25);
            vec3 coolWin = vec3(0.46, 0.58, 0.76);
            vec3 iceWin  = vec3(0.32, 0.62, 0.82);
            vec3 wCol = mix(warmWin, coolWin, smoothstep(0.36, 0.82, hash21(cell * 1.7 + vSeed * 11.0)));
            if (isTower > 0.5 && wh > 0.90) wCol = iceWin;

            // Internal blinds / office depth gradient
            float interior = 0.45 + 0.55 * (1.0 - f.y) * hash21(cell * 2.3 + 5.1);

            float aerialSpark = smoothstep(90.0, 480.0, vFogDepth) * isTower;
            float winBright = mix(0.38, 0.82, wh) * interior;
            col = mix(col, wCol * winBright * (1.0 + 0.18 * aerialSpark), inWin * isLit);

            // Dark wet glass sheen on unlit windows
            float darkGlass = inWin * (1.0 - isLit);
            col += (vec3(0.055, 0.075, 0.115) + skyTint * 0.38) * darkGlass * (0.35 + 0.65 * fresnel);

            // Crisp dark floor slab lines
            float slab = 1.0 - smoothstep(0.0, 0.10, abs(f.y - 0.04));
            col *= mix(1.0, 0.58, slab * 0.68);

            // Occasional subtle mid-height signage accents on commercial buildings
            if (vDistrict > 0.5 && wy > 5.0 && wy < 12.0 && wh > 0.94) {
              vec3 accent = neonPalette(wh * 7.3 + vSeed * 2.1);
              col = mix(col, accent * 0.78, inWin * 0.75);
            }

            // Very subtle rooftop beacon edge only on a small fraction of tallest skyscrapers
            if (isTower > 0.5 && vHeight > 46.0 && vSeed > 0.78 && wy > vHeight - 1.2 && wy < vHeight - 0.3) {
              col += vec3(0.95, 0.36, 0.12) * 0.45;
            }
          }
        }

        // Exponential distance fog matching stormy night horizon
        float fogAmt = 1.0 - exp(-pow(vFogDepth * uFogDensity, 2.0));
        vec3 fogTint = mix(uFogColor, vec3(0.28, 0.145, 0.075), 0.34);
        col = mix(col, fogTint, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 3. Wet Reflective Asphalt Road Shader (with neon puddle streaks & rain ripples)
// -----------------------------------------------------------------------------
export function createRoadMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
      uCamAlt: { value: 95.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aRoadClass;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vRoadClass;
      varying float vFogDepth;

      void main() {
        vUv = uv;
        vRoadClass = aRoadClass;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vFogDepth = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uCamAlt;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vRoadClass;
      varying float vFogDepth;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 19.19);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float across = vUv.x; // 0..1 across width
        float along = vUv.y;  // meters along road

        // Wet dark asphalt base
        float grain = noise(vWorldPos.xz * 1.4);
        float puddle = smoothstep(0.32, 0.72, noise(vWorldPos.xz * 0.16 + vec2(3.1, 7.4)));
        vec3 col = mix(vec3(0.022, 0.024, 0.032), vec3(0.042, 0.040, 0.048), grain * 0.55);

        // Subtle orange sky reflection on puddles
        float viewGrazing = 1.0 - abs(normalize(cameraPosition - vWorldPos).y);
        col += vec3(0.24, 0.12, 0.065) * puddle * pow(viewGrazing, 2.2) * 0.75;

        // Dashed center line & curb lines on primary/secondary/tertiary roads
        float distCenter = abs(across - 0.5);
        if (vRoadClass >= 1.5) {
          float dash = step(0.45, fract(along / 9.0));
          float centerLine = (1.0 - smoothstep(0.015, 0.028, distCenter)) * dash;
          col = mix(col, vec3(0.68, 0.56, 0.34), centerLine * 0.65);

          float edgeLine = smoothstep(0.43, 0.45, distCenter) * (1.0 - smoothstep(0.46, 0.48, distCenter));
          col = mix(col, vec3(0.48, 0.48, 0.52), edgeLine * 0.45);
        }

        // Warm sodium glow along shoulders of major roads (visible beautifully from aerial view!)
        if (vRoadClass >= 1.0) {
          float shoulderGlow = smoothstep(0.18, 0.50, distCenter);
          float poolAlong = 0.5 + 0.5 * sin(along * 0.24);
          col += vec3(0.55, 0.28, 0.10) * shoulderGlow * (0.28 + 0.55 * poolAlong) * (0.25 + 0.5 * vRoadClass / 3.0);
        }

        // Street-level wet neon streaked reflections (Image 2 signature!)
        float streetFactor = 1.0 - smoothstep(10.0, 58.0, uCamAlt);
        if (streetFactor > 0.01) {
          // Multi-band neon reflection smeared longitudinally along wet road
          float bandA = noise(vec2(across * 6.0, along * 0.045));
          float bandB = noise(vec2(across * 12.0 + 4.2, along * 0.095));
          float streak = (0.35 + 0.65 * puddle) * smoothstep(0.08, 0.46, distCenter);

          vec3 reflWarm = vec3(1.15, 0.62, 0.20) * smoothstep(0.42, 0.78, bandA);
          vec3 reflCyan = vec3(0.18, 0.85, 1.10) * smoothstep(0.56, 0.86, bandB);
          vec3 reflPink = vec3(1.05, 0.22, 0.58) * smoothstep(0.64, 0.90, noise(vec2(across * 9.0, along * 0.07 + 9.0)));

          col += (reflWarm * 0.62 + reflCyan * 0.35 + reflPink * 0.32) * streak * streetFactor * (0.45 + 0.85 * pow(viewGrazing, 1.8));

          // Micro rain-drop shimmer rings at street level
          float ripple = sin(length(fract(vWorldPos.xz * 0.85) - 0.5) * 42.0 - uTime * 9.5 + hash21(floor(vWorldPos.xz * 0.85)) * 6.28);
          col += vec3(0.35, 0.32, 0.38) * max(ripple, 0.0) * puddle * streetFactor * 0.08 * smoothstep(65.0, 8.0, vFogDepth);
        }

        // Exponential fog
        float fogAmt = 1.0 - exp(-pow(vFogDepth * uFogDensity, 2.0));
        vec3 fogTint = mix(uFogColor, vec3(0.28, 0.145, 0.075), 0.34);
        col = mix(col, fogTint, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

// -----------------------------------------------------------------------------
// 4. GPU-Animated Traffic Light Trails along real OSM roads
// -----------------------------------------------------------------------------
export function createTrafficTrailMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aDir;
      attribute float aSegLen;

      varying vec2 vUv;
      varying float vDir;
      varying float vPhase;
      varying float vSpeed;
      varying float vSegLen;
      varying float vFogDepth;

      void main() {
        vUv = uv;
        vDir = aDir;
        vPhase = aPhase;
        vSpeed = aSpeed;
        vSegLen = aSegLen;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vFogDepth = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vDir;
      varying float vPhase;
      varying float vSpeed;
      varying float vSegLen;
      varying float vFogDepth;

      void main() {
        float along = vUv.y;
        float dirSign = vDir > 0.5 ? 1.0 : -1.0;

        float spacing = 52.0;
        float p = fract((along * dirSign - uTime * vSpeed) / spacing + vPhase);
        float s1 = smoothstep(0.0, 0.34, p) * smoothstep(0.41, 0.35, p);

        float p2 = fract(p + 0.47);
        float s2 = smoothstep(0.0, 0.25, p2) * smoothstep(0.31, 0.26, p2) * 0.72;

        float across = max(0.0, 1.0 - abs(vUv.x - 0.5) * 2.0);
        float widthMask = pow(across, 1.45);
        float endFade = smoothstep(0.0, 4.0, along) * smoothstep(vSegLen, max(vSegLen - 4.0, 0.0), along);

        vec3 redTail = vec3(1.8, 0.20, 0.09);
        vec3 amberHead = vec3(1.65, 1.12, 0.58);
        vec3 col = mix(redTail, amberHead, step(0.5, vDir));

        float fogFade = exp(-pow(vFogDepth * uFogDensity * 0.85, 2.0));
        float intensity = (s1 + s2) * widthMask * endFade * fogFade * 0.95;
        if (intensity < 0.008) discard;

        gl_FragColor = vec4(col * intensity, intensity);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 5. Water Material (Kali Pepe / Bengawan Solo / Lakes)
// -----------------------------------------------------------------------------
export function createWaterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vFogDepth = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec2 p = vWorldPos.xz;
        float wave = sin(p.x * 0.42 + uTime * 1.4) * cos(p.y * 0.35 - uTime * 1.1) * 0.5
                   + sin((p.x + p.y) * 0.9 + uTime * 2.1) * 0.25;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(viewDir.y, 0.0), 3.0);
        vec3 col = vec3(0.015, 0.025, 0.042);
        col += vec3(0.45, 0.22, 0.09) * (0.25 + 0.75 * fresnel) * (0.65 + 0.35 * wave);
        col += vec3(0.08, 0.26, 0.32) * max(wave, 0.0) * 0.45;

        float fogAmt = 1.0 - exp(-pow(vFogDepth * uFogDensity, 2.0));
        vec3 fogTint = mix(uFogColor, vec3(0.28, 0.145, 0.075), 0.34);
        col = mix(col, fogTint, clamp(fogAmt, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 6. Park / Plaza Ground Material (Alun-Alun, Sriwedari, Manahan, Mangkunegaran)
// -----------------------------------------------------------------------------
export function createParkMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vFogDepth = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        float g = fract(sin(dot(floor(vWorldPos.xz * 0.22), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 col = mix(vec3(0.016, 0.032, 0.024), vec3(0.026, 0.048, 0.036), g);
        float fogAmt = 1.0 - exp(-pow(vFogDepth * uFogDensity, 2.0));
        vec3 fogTint = mix(uFogColor, vec3(0.28, 0.145, 0.075), 0.34);
        col = mix(col, fogTint, clamp(fogAmt, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 7. Procedural Vertical Neon Sign Atlas (Solo/Batik/Kopi/Pasar/Hotel/Arcade)
// -----------------------------------------------------------------------------
export function createNeonSignMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#07090e';
  ctx.fillRect(0, 0, 512, 512);

  const signs = [
    { bg: '#ff1f71', border: '#ff90ba', fg: '#ffffff', text: ['S', 'O', 'L', 'O'] },
    { bg: '#00b4d8', border: '#90f1ff', fg: '#ffffff', text: ['K', 'O', 'P', 'I'] },
    { bg: '#ff7b00', border: '#ffd166', fg: '#fff8e7', text: ['B', 'A', 'T', 'I', 'K'] },
    { bg: '#d90429', border: '#ff758f', fg: '#ffe5ec', text: ['S', 'A', 'T', 'E'] },
    { bg: '#3a0ca3', border: '#b5179e', fg: '#f72585', text: ['H', 'O', 'T', 'E', 'L'] },
    { bg: '#ffb703', border: '#fff3b0', fg: '#1d1200', text: ['M', 'A', 'R', 'T'] },
    { bg: '#0077b6', border: '#48cae4', fg: '#caf0f8', text: ['A', 'R', 'C', 'A'] },
    { bg: '#e85d04', border: '#ffba08', fg: '#ffffff', text: ['G', 'E', 'D', 'E'] },
  ];

  const cols = 4;
  const rows = 2;
  const cw = canvas.width / cols;
  const ch = canvas.height / rows;

  signs.forEach((s, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = col * cw;
    const y = row * ch;

    ctx.fillStyle = s.bg;
    ctx.fillRect(x + 8, y + 8, cw - 16, ch - 16);

    ctx.strokeStyle = s.border;
    ctx.lineWidth = 6;
    ctx.strokeRect(x + 12, y + 12, cw - 24, ch - 24);

    ctx.fillStyle = s.fg;
    ctx.font = 'bold 34px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const stepY = (ch - 54) / s.text.length;
    s.text.forEach((chStr, ci) => {
      ctx.fillText(chStr, x + cw / 2, y + 32 + stepY * (ci + 0.5));
    });
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: tex },
      uTime: { value: 0 },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFogDepth;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vFogDepth = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying float vFogDepth;

      void main() {
        // Un-mirror back-facing vertical neon sign text within its 4x2 atlas cell
        vec2 uv = vUv;
        if (!gl_FrontFacing) {
          float cellU = floor(vUv.x * 4.0) * 0.25;
          float localU = fract(vUv.x * 4.0);
          uv.x = cellU + (1.0 - localU) * 0.25;
        }
        vec4 tex = texture2D(uMap, uv);
        float flicker = 0.94 + 0.06 * sin(uTime * 8.0 + floor(vUv.x * 4.0) * 13.0);
        vec3 col = tex.rgb * 1.04 * flicker;
        float fogAmt = 1.0 - exp(-pow(vFogDepth * uFogDensity, 2.0));
        vec3 fogTint = mix(uFogColor, vec3(0.28, 0.145, 0.075), 0.34);
        col = mix(col, fogTint, clamp(fogAmt, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 8. Hanging Lanterns & Streetlight Glow Material
// -----------------------------------------------------------------------------
export function createLanternMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      varying vec3 vColor;
      varying float vFogDepth;
      void main() {
        vColor = aColor;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vFogDepth = length(mvPos.xyz);
        gl_PointSize = clamp(aSize * (420.0 / max(-mvPos.z, 2.0)), 2.5, 42.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFogDensity;
      varying vec3 vColor;
      varying float vFogDepth;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c) * 2.0;
        if (d > 1.0) discard;
        float core = exp(-d * d * 5.2);
        float halo = exp(-d * d * 1.8) * 0.45;
        float fogFade = exp(-pow(vFogDepth * uFogDensity * 0.85, 2.0));
        float a = (core + halo) * fogFade;
        gl_FragColor = vec4(vColor * (1.25 * core + 0.65 * halo) * fogFade, a);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 9. Search Area Holographic Beacon Shader
// -----------------------------------------------------------------------------
export function createBeaconMaterial(colorHex = 0xff5a26) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uIntensity: { value: 0.65 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        float vFade = (1.0 - vUv.y) * (1.0 - vUv.y);
        float pulse = 0.72 + 0.28 * sin(uTime * 3.8 - vUv.y * 16.0);
        float scan = smoothstep(0.92, 1.0, sin(vUv.y * 38.0 - uTime * 5.5)) * 0.55;
        float a = (0.14 + scan * 0.22) * vFade * pulse * uIntensity;
        gl_FragColor = vec4(uColor * (1.3 * a), a);
      }
    `,
  });
}

// -----------------------------------------------------------------------------
// 10. Visor Post-Processing Shader (Radial Motion Blur + Chromatic + Vignette)
// -----------------------------------------------------------------------------
export const VisorPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uMotionBlur: { value: 0.0 },
    uChromatic: { value: 0.0012 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uMotionBlur;
    uniform float uChromatic;
    varying vec2 vUv;

    float rand(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 center = vec2(0.5, 0.48);
      vec2 dir = vUv - center;
      float dist = length(dir);

      vec3 col = vec3(0.0);
      if (uMotionBlur > 0.005) {
        // 10-tap radial zoom blur keeping center sharp & edges streaking dramatically
        float strength = uMotionBlur * 0.085 * (0.28 + 0.95 * dist);
        const int SAMPLES = 10;
        for (int i = 0; i < SAMPLES; i++) {
          float fi = float(i) / float(SAMPLES - 1);
          vec2 sampleUv = vUv - dir * (fi * strength);
          col += texture2D(tDiffuse, clamp(sampleUv, 0.0, 1.0)).rgb;
        }
        col /= float(SAMPLES);
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Subtle peripheral RGB chromatic aberration
      float ca = uChromatic * (0.5 + 1.8 * dist * dist);
      float r = texture2D(tDiffuse, clamp(vUv + dir * ca, 0.0, 1.0)).r;
      float b = texture2D(tDiffuse, clamp(vUv - dir * ca, 0.0, 1.0)).b;
      col.r = mix(col.r, r, 0.35);
      col.b = mix(col.b, b, 0.35);

      // Gentle cinematic vignette
      float vig = smoothstep(0.95, 0.30, dist);
      col *= mix(0.68, 1.0, vig);

      // Micro film grain
      float grain = (rand(vUv * 400.0 + fract(uTime * 13.7)) - 0.5) * 0.024;
      col += grain;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};
