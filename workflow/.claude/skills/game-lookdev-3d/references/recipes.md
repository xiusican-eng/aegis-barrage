# Verified 3D LookDev & Dynamics Recipes (Three.js + TypeScript)

以下配方均针对真实 3D Web 游戏开发中的高频翻车点设计，可直接按需复用并适配具体题材。

## 1. 标准右手俯视镜头（65° 俯角，零 X 轴镜像）

```ts
// 约定：屏幕右 = +X，屏幕上/前 = -Z，垂直向上 = +Y
// 无需修改 camera.up（保持默认 0, 1, 0），sim 与 render 坐标系完全一致！
export function positionPitchedCamera(
  camera: THREE.PerspectiveCamera,
  focusX: number,
  focusZ: number,
  distance: number,
  pitchDeg = 65
): void {
  const rad = (pitchDeg * Math.PI) / 180;
  camera.position.set(
    focusX,
    Math.sin(rad) * distance,
    focusZ + Math.cos(rad) * distance
  );
  camera.lookAt(focusX, 0, focusZ);
}
```

## 2. 持续前进卷动 + 反向弱视差星空（固定相机空战范本）

```glsl
// 顶点着色器：星点随 uTime 持续沿 +Z（屏幕向下）推进，玩家横移产生反向弱视差
attribute float aSize;
attribute vec3 aColor;
uniform float uTime;
uniform float uScrollSpeed;   // 如远层 6.0、中层 16.0、近尘 34.0 (m/s)
uniform vec2 uParallax;       // 必须传入 (-playerX * k, -playerZ * k)，且 |k| <= 0.2
uniform vec2 uSpan;           // (spanX, spanZ) 平铺尺寸
uniform float uPixelScale;
varying vec3 vColor;

void main() {
  vec3 p = position;
  p.x = mod(p.x + uParallax.x + uSpan.x * 0.5, uSpan.x) - uSpan.x * 0.5;
  p.z = mod(p.z + uTime * uScrollSpeed + uParallax.y + uSpan.y * 0.5, uSpan.y) - uSpan.y * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uPixelScale / max(1.0, -mv.z), 1.5, 18.0);
  vColor = aColor;
}
```

## 3. HDR 尾焰、纺锤子弹与非方块菱形晶体

```ts
// ① 尾焰圆锥：基座在喷口 z=0，尖端向后延伸至 +Z（飞船机头朝 -Z 时绝对不会插进机身！）
export function createThrusterConeGeometry(radius = 0.24, length = 1.8): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, length, 10, 1, true);
  // ConeGeometry 默认尖端在 +Y、底面在 -Y；绕 X 旋转 +90° 后尖端指向 +Z（尾部方向）
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, length * 0.5);
  return geo;
}

// ② 发光细长纺锤子弹（绝不用裸 BoxGeometry）
export function createBoltGeometry(radius = 0.14, length = 1.2): THREE.BufferGeometry {
  const geo = new THREE.OctahedronGeometry(1, 1);
  geo.scale(radius, radius * 0.8, length * 0.5);
  return geo;
}

// ③ 细长菱形能量晶体（65° 俯视清晰呈宝石菱形，绝不是正方形）
export function createCrystalGeometry(): THREE.BufferGeometry {
  const geo = new THREE.OctahedronGeometry(0.45, 0);
  geo.scale(0.65, 1.15, 1.35);
  return geo;
}

// HDR 发光材质（直接跨过 Bloom 0.42 阈值，真正发光）
export function createHdrGlowMaterial(hex: number, multiplier = 2.2): THREE.MeshBasicMaterial {
  const c = new THREE.Color(hex).multiplyScalar(multiplier);
  return new THREE.MeshBasicMaterial({
    color: c,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
}
```

## 4. 两点绑定激光束（绝不悬空断节）

```ts
/** 将光束 mesh 精确架设在世界坐标 origin -> target 之间 */
export function orientBeamBetween(
  beamMesh: THREE.Object3D,
  origin: THREE.Vector3,
  target: THREE.Vector3,
  thickness: number
): void {
  const dir = target.clone().sub(origin);
  const len = Math.max(0.01, dir.length());
  beamMesh.position.copy(origin).addScaledVector(dir, 0.5);
  beamMesh.lookAt(target);
  beamMesh.scale.set(thickness, thickness, len); // 要求基础几何沿 Z 轴长度为 1
}
```

## 5. 世界坐标绑定血条（杜绝血条与炮台错位）

```ts
/** 直接从 3D 渲染节点读取真实世界位置投影到屏幕像素，禁止手动镜像/硬编码坐标 */
export function projectObjectToScreen(
  obj: THREE.Object3D,
  camera: THREE.Camera,
  viewportW: number,
  viewportH: number,
  yOffset = 1.2
): { x: number; y: number; visible: boolean } {
  const v = new THREE.Vector3();
  obj.getWorldPosition(v);
  v.y += yOffset;
  v.project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * viewportW,
    y: (-v.y * 0.5 + 0.5) * viewportH,
    visible: v.z >= -1 && v.z <= 1,
  };
}
```

## 6. 二阶弹簧阻尼跟随 + 压坡滚转（让伴随僚机/友军充满生命力）

```ts
export interface SpringFollower {
  x: number;
  z: number;
  vx: number;
  vz: number;
  bankRad: number;
}

export function stepSpringFollower(
  unit: SpringFollower,
  targetX: number,
  targetZ: number,
  dt: number,
  stiffness = 42,
  damping = 10,
  swayPhase = 0
): void {
  const tx = targetX + Math.sin(swayPhase * 2.1) * 0.35;
  const tz = targetZ + Math.cos(swayPhase * 1.6) * 0.25;
  const ax = (tx - unit.x) * stiffness - unit.vx * damping;
  const az = (tz - unit.z) * stiffness - unit.vz * damping;
  unit.vx += ax * dt;
  unit.vz += az * dt;
  unit.x += unit.vx * dt;
  unit.z += unit.vz * dt;
  const desiredBank = Math.max(-0.35, Math.min(0.35, -unit.vx * 0.025));
  unit.bankRad += (desiredBank - unit.bankRad) * Math.min(1, dt * 10);
}
```

## 7. GLB 资产加载与归一化（自动居中、缩放、统一前向 `-Z`）

```ts
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export async function loadNormalizedGlb(
  url: string,
  targetMaxExtent: number,
  yawFixRad = 0,
  emissiveAccentHex?: number
): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  const root = new THREE.Group();
  const inner = gltf.scene;
  inner.rotation.y = yawFixRad;
  inner.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(inner);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
  const scale = targetMaxExtent / maxDim;
  inner.scale.setScalar(scale);
  inner.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

  inner.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
      obj.material.envMapIntensity = 1.4;
      if (emissiveAccentHex !== undefined) {
        obj.material.emissive.setHex(emissiveAccentHex);
        obj.material.emissiveIntensity = 0.18;
      }
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  root.add(inner);
  return root;
}
```
