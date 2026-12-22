import * as THREE from 'three';

const noiseGlsl = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p) {
  float value = 0.0, amp = 0.5;
  for (int i = 0; i < 5; i++) { value += amp * noise(p); p = p * 2.03 + vec2(17.2, 9.1); amp *= 0.5; }
  return value;
}`;

export class SpaceBackground {
  readonly group = new THREE.Group();
  private nebulaMaterial: THREE.ShaderMaterial;
  private starMaterials: THREE.ShaderMaterial[] = [];

  constructor() {
    this.nebulaMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPlayerX: { value: 0 } },
      vertexShader: `varying vec3 vWorld; void main(){ vec4 world = modelMatrix * vec4(position,1.0); vWorld = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }`,
      fragmentShader: `
        varying vec3 vWorld; uniform float uTime; uniform float uPlayerX; ${noiseGlsl}
        void main(){
          // PRD §2: the far nebula drifts +Z (screen down) at 2 m/s with reversed
          // horizontal parallax (k = 0.02), matching the mid/near star layers.
          // Sampling z - uTime*2.0 makes the fixed noise features move toward +Z.
          vec2 p = vec2(vWorld.x + uPlayerX * 0.02, vWorld.z - uTime * 2.0) * 0.026;
          float cloud = fbm(p + fbm(p * 1.7 + 4.0));
          // Narrow band keeps the nebula as thin wisps rather than a lit ceiling.
          float wisps = smoothstep(0.55, 0.88, cloud);
          float warm = smoothstep(0.66, 0.92, fbm(p * 0.63 + 19.0));
          vec3 base = vec3(0.006, 0.012, 0.032);
          vec3 teal = vec3(0.010, 0.058, 0.075) * wisps;
          vec3 amber = vec3(0.075, 0.026, 0.008) * warm * wisps;
          float dust = pow(noise(p * 95.0), 26.0) * 0.05;
          // Vignette towards the top edge so the HUD stays legible.
          float edge = smoothstep(0.0, 1.0, 1.0 - abs(vWorld.x) / 120.0);
          gl_FragColor = vec4((base + teal + amber + dust) * (0.55 + edge * 0.45), 1.0);
        }`,
      depthWrite: false,
    });
    const nebula = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), this.nebulaMaterial);
    nebula.rotation.x = -Math.PI / 2;
    nebula.position.set(0, -5, -10);
    this.group.add(nebula);
    this.group.add(this.createStars(360, 16, 0.06, -3.4, 0.1, false));
    this.group.add(this.createStars(120, 34, 0.12, -1.8, 0.16, true));
  }

  private createStars(count: number, speed: number, parallax: number, y: number, size: number, streak: boolean): THREE.Points {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (hash(i + 1) - 0.5) * 180;
      positions[i * 3 + 1] = y + hash(i + 9) * 0.4;
      positions[i * 3 + 2] = (hash(i + 27) - 0.5) * 180 - 8;
      const warm = hash(i + 63) > 0.88;
      colors[i * 3] = warm ? 0.72 : 0.26;
      colors[i * 3 + 1] = warm ? 0.42 : 0.5;
      colors[i * 3 + 2] = warm ? 0.2 : 0.7;
      sizes[i] = size * (0.55 + hash(i + 91));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPlayerX: { value: 0 }, uSpeed: { value: speed }, uParallax: { value: parallax }, uPixelScale: { value: 720 }, uStreak: { value: streak ? 1 : 0 } },
      vertexShader: `
        attribute vec3 aColor; attribute float aSize; varying vec3 vColor;
        uniform float uTime, uPlayerX, uSpeed, uParallax, uPixelScale;
        void main(){
          vec3 p = position;
          p.x = mod(p.x - uPlayerX * uParallax + 90.0, 180.0) - 90.0;
          p.z = mod(p.z + uTime * uSpeed + 90.0, 180.0) - 98.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * uPixelScale / max(12.0, -mv.z), 0.8, 6.0);
          vColor = aColor;
        }`,
      fragmentShader: `
        varying vec3 vColor; uniform float uStreak;
        void main(){
          vec2 p = gl_PointCoord - 0.5;
          float roundDot = 1.0 - smoothstep(0.08, 0.5, length(p));
          // Vertical dash = motion along +Z (screen down), never a plus-sign.
          float dash = (1.0 - smoothstep(0.05, 0.16, abs(p.x))) * (1.0 - smoothstep(0.18, 0.5, abs(p.y)));
          float alpha = mix(roundDot, dash, uStreak);
          if(alpha < 0.02) discard;
          gl_FragColor = vec4(vColor * (0.6 + alpha * 0.6), alpha * 0.42);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.starMaterials.push(material);
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    return points;
  }

  update(time: number, playerX: number, viewportHeight: number): void {
    this.nebulaMaterial.uniforms.uTime.value = time;
    this.nebulaMaterial.uniforms.uPlayerX.value = playerX;
    for (const material of this.starMaterials) {
      material.uniforms.uTime.value = time;
      material.uniforms.uPlayerX.value = playerX;
      material.uniforms.uPixelScale.value = viewportHeight;
    }
  }
}
