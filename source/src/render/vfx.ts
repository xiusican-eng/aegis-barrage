import * as THREE from 'three';

export function createHdrGlowMaterial(hex: number, multiplier = 2.2, opacity = 0.92): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(hex).multiplyScalar(multiplier),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
}

export function createThrusterGeometry(radius = 0.24, length = 1.8): THREE.ConeGeometry {
  const geometry = new THREE.ConeGeometry(radius, length, 12, 1, true);
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0, length * 0.5);
  return geometry;
}

/** Elongated octahedron used for plasma bolts; apexes point along ±Z. */
export function createBoltGeometry(radius = 0.14, length = 1.2): THREE.OctahedronGeometry {
  const geometry = new THREE.OctahedronGeometry(1, 1);
  geometry.scale(radius, radius * 0.8, length * 0.5);
  return geometry;
}

export function createCrystalGeometry(): THREE.OctahedronGeometry {
  const geometry = new THREE.OctahedronGeometry(0.34, 0);
  geometry.scale(0.6, 1.25, 1.5);
  return geometry;
}

export function createThruster(color: number, length: number, radius: number): THREE.Group {
  const group = new THREE.Group();
  const outer = new THREE.Mesh(createThrusterGeometry(radius, length), createHdrGlowMaterial(color, 1.75, 0.4));
  const core = new THREE.Mesh(createThrusterGeometry(radius * 0.4, length * 0.62), createHdrGlowMaterial(0xe8ffff, 1.5, 0.7));
  core.position.z = -0.02;
  group.add(outer, core);
  group.userData.outer = outer;
  return group;
}

export function createMissileMesh(): THREE.Group {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.4, 4, 8), createHdrGlowMaterial(0x7dff5a, 1.5, 0.75));
  body.rotation.x = Math.PI / 2;
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.24, 4), createHdrGlowMaterial(0xd8ffb0, 1.7, 0.7));
  fin.rotation.x = -Math.PI / 2;
  fin.position.z = -0.3;
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), createHdrGlowMaterial(0x7dff5a, 0.85, 0.3));
  glow.position.z = 0.24;
  group.add(body, fin, glow);
  group.userData.body = body;
  return group;
}

/** Instanced additive batch with per-instance colour (vein colour for variants). */
export class InstancedBulletBatch {
  readonly mesh: THREE.InstancedMesh;
  private matrix = new THREE.Matrix4();
  private quaternion = new THREE.Quaternion();
  private scale = new THREE.Vector3(1, 1, 1);
  private position = new THREE.Vector3();
  private forward = new THREE.Vector3(0, 0, 1);
  private color = new THREE.Color();
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, scene: THREE.Scene, withColor = false) {
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    if (withColor) {
      this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    scene.add(this.mesh);
  }

  setTransform(index: number, x: number, y: number, z: number, dx: number, dz: number, scaleMul = 1): void {
    const length = Math.hypot(dx, dz);
    if (length > 1e-5) this.forward.set(dx / length, 0, dz / length);
    else this.forward.set(0, 0, 1);
    this.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.forward);
    this.position.set(x, y, z);
    this.scale.set(scaleMul, scaleMul, scaleMul);
    this.matrix.compose(this.position, this.quaternion, this.scale);
    this.mesh.setMatrixAt(index, this.matrix);
  }

  setColor(index: number, hex: number, multiplier = 1): void {
    if (!this.mesh.instanceColor) return;
    this.color.setHex(hex).multiplyScalar(multiplier);
    this.mesh.instanceColor.setXYZ(index, this.color.r, this.color.g, this.color.b);
  }

  finish(count: number): void {
    this.mesh.count = Math.min(count, this.mesh.instanceMatrix.count);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(bullets: { x: number; z: number; vx: number; vz: number }[]): void {
    const count = Math.min(bullets.length, this.mesh.instanceMatrix.count);
    for (let i = 0; i < count; i += 1) {
      const bullet = bullets[i];
      this.setTransform(i, bullet.x, 0.62, bullet.z, bullet.vx, bullet.vz);
    }
    this.finish(count);
  }
}

interface Particle {
  alive: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number;
  age: number; life: number; color: THREE.Color; size: number; drag: number; gravity: number;
}

export class ParticleField {
  readonly points: THREE.Points;
  private particles: Particle[] = [];
  private positions: Float32Array;
  private colors: Float32Array;
  private sizes: Float32Array;
  private cursor = 0;
  private readonly capacity: number;

  constructor(capacity = 900) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    for (let i = 0; i < capacity; i += 1) {
      this.particles.push({ alive: false, x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, color: new THREE.Color(), size: 0.24, drag: 0.97, gravity: 4 });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    const material = new THREE.ShaderMaterial({
      uniforms: { uPixelScale: { value: 720 } },
      vertexShader: `
        attribute float aSize; attribute vec3 color; varying vec3 vColor;
        uniform float uPixelScale;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * uPixelScale / max(8.0, -mv.z), 1.0, 26.0);
          vColor = color;
        }`,
      fragmentShader: `
        varying vec3 vColor;
        void main(){
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p);
          float core = 1.0 - smoothstep(0.0, 0.5, d);
          if(core < 0.02) discard;
          gl_FragColor = vec4(vColor * (0.4 + core), core * 0.9);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.userData.material = material;
  }

  setPixelScale(height: number): void {
    (this.points.userData.material as THREE.ShaderMaterial).uniforms.uPixelScale.value = height;
  }

  burst(x: number, z: number, color: number, count = 30, force = 8, options: { y?: number; size?: number; life?: number; spread?: number; gravity?: number } = {}): void {
    const y = options.y ?? 0.7;
    const baseSize = options.size ?? 0.22;
    const baseLife = options.life ?? 0.5;
    const spread = options.spread ?? 1;
    const gravity = options.gravity ?? 4;
    for (let i = 0; i < count; i += 1) {
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % this.capacity;
      const angle = i * 2.399963 + Math.sin(i * 9.17) * 0.3;
      const speed = force * (0.35 + ((i * 37) % 100) / 150) * spread;
      p.alive = true;
      p.x = x; p.y = y; p.z = z;
      p.vx = Math.cos(angle) * speed;
      p.vz = Math.sin(angle) * speed;
      p.vy = (0.6 + (i % 5) * 0.45) * spread;
      p.age = 0;
      p.life = baseLife * (0.65 + (i % 7) * 0.11);
      p.size = baseSize * (0.7 + ((i * 13) % 10) / 14);
      p.drag = 0.965;
      p.gravity = gravity;
      p.color.setHex(i % 5 === 0 ? 0xffffff : color).multiplyScalar(1.55);
    }
  }

  /** Continuous emitter used for engine trails; call per fixed step or per frame. */
  trail(x: number, y: number, z: number, vx: number, vz: number, color: number, count = 1, size = 0.16, life = 0.34): void {
    for (let i = 0; i < count; i += 1) {
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % this.capacity;
      p.alive = true;
      p.x = x + (Math.sin(i * 71.3 + this.cursor) * 0.12);
      p.y = y + Math.sin(i * 31.7) * 0.08;
      p.z = z;
      p.vx = vx * 0.12 + Math.sin(i * 13.1) * 0.5;
      p.vz = vz * 0.12 + 0.8;
      p.vy = 0.3;
      p.age = 0;
      p.life = life * (0.7 + Math.sin(i * 7.7) * 0.3);
      p.size = size;
      p.drag = 0.94;
      p.gravity = 0;
      p.color.setHex(color).multiplyScalar(1.35);
    }
  }

  reset(): void {
    for (const particle of this.particles) particle.alive = false;
    this.cursor = 0;
    this.update(0);
  }

  update(dt: number): void {
    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      const offset = i * 3;
      if (p.alive) {
        p.age += dt;
        if (p.age >= p.life) p.alive = false;
      }
      if (!p.alive) {
        this.positions[offset + 1] = -1000;
        this.sizes[i] = 0;
        continue;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const damping = Math.pow(p.drag, dt * 60);
      p.vx *= damping; p.vz *= damping; p.vy = p.vy * damping - p.gravity * dt;
      const fade = Math.max(0, 1 - p.age / p.life);
      this.positions[offset] = p.x;
      this.positions[offset + 1] = p.y;
      this.positions[offset + 2] = p.z;
      this.colors[offset] = p.color.r * fade;
      this.colors[offset + 1] = p.color.g * fade;
      this.colors[offset + 2] = p.color.b * fade;
      this.sizes[i] = p.size * (0.5 + fade * 0.8);
    }
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Additive ribbon built from a rolling point list (used by homing missiles). */
export class TrailRibbon {
  readonly mesh: THREE.Mesh;
  private readonly capacity: number;
  private readonly positions: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  constructor(capacity: number, color: number, scene: THREE.Scene, width = 0.12) {
    this.capacity = capacity;
    const vertexCount = capacity * 2;
    this.positions = new Float32Array(vertexCount * 3);
    this.alphas = new Float32Array(vertexCount);
    const indices: number[] = [];
    for (let i = 0; i < capacity - 1; i += 1) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setIndex(indices);
    const material = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color).multiplyScalar(1.8) }, uWidth: { value: width } },
      vertexShader: `
        attribute float aAlpha; varying float vAlpha;
        void main(){ vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 uColor; varying float vAlpha;
        void main(){ gl_FragColor = vec4(uColor * vAlpha, vAlpha * 0.85); }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  /** points[0] is newest (head). */
  update(points: { x: number; z: number }[], active: boolean): void {
    const count = Math.min(points.length, this.capacity);
    const width = 0.13;
    for (let i = 0; i < this.capacity; i += 1) {
      const offset = i * 6;
      if (!active || i >= count) {
        this.positions[offset] = 0; this.positions[offset + 1] = -1000; this.positions[offset + 2] = 0;
        this.positions[offset + 3] = 0; this.positions[offset + 4] = -1000; this.positions[offset + 5] = 0;
        this.alphas[i * 2] = 0; this.alphas[i * 2 + 1] = 0;
        continue;
      }
      const point = points[i];
      const next = points[Math.min(count - 1, i + 1)];
      const prev = points[Math.max(0, i - 1)];
      let dx = next.x - prev.x;
      let dz = next.z - prev.z;
      const length = Math.hypot(dx, dz) || 1;
      dx /= length; dz /= length;
      const nx = -dz, nz = dx;
      const taper = 1 - i / Math.max(1, count - 1);
      const half = width * (0.35 + taper * 0.9);
      this.positions[offset] = point.x + nx * half;
      this.positions[offset + 1] = 0.66;
      this.positions[offset + 2] = point.z + nz * half;
      this.positions[offset + 3] = point.x - nx * half;
      this.positions[offset + 4] = 0.66;
      this.positions[offset + 5] = point.z - nz * half;
      const alpha = taper * 0.9;
      this.alphas[i * 2] = alpha;
      this.alphas[i * 2 + 1] = alpha;
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
  }
}
