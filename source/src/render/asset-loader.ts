import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { ASSET_SOURCES } from 'virtual:aegis-assets';

export type AssetPath = `assets/${string}`;

export function hasAsset(path: AssetPath): boolean {
  return path in ASSET_SOURCES;
}

export async function readAsset(path: AssetPath): Promise<ArrayBuffer> {
  const source = ASSET_SOURCES[path];
  if (!source) throw new Error(`Missing local asset: ${path}`);
  if (!source.startsWith('data:')) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Unable to load ${path}: ${response.status}`);
    return await response.arrayBuffer();
  }
  const base64 = source.slice(source.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export interface NormalizedModel {
  root: THREE.Group;
  size: THREE.Vector3;
  scale: number;
}

export async function loadNormalizedModel(path: AssetPath, targetMaxExtent: number, yawOffsetRad = 0): Promise<NormalizedModel> {
  const data = await readAsset(path);
  const gltf = await new GLTFLoader().parseAsync(data, '');
  const root = new THREE.Group();
  root.name = `normalized_${path}`;
  const inner = gltf.scene;
  inner.rotation.y = yawOffsetRad;
  inner.updateMatrixWorld(true);
  const initialBox = new THREE.Box3().setFromObject(inner);
  const initialSize = initialBox.getSize(new THREE.Vector3());
  const center = initialBox.getCenter(new THREE.Vector3());
  const scale = targetMaxExtent / Math.max(initialSize.x, initialSize.y, initialSize.z, 1e-4);
  inner.scale.setScalar(scale);
  inner.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  root.add(inner);
  root.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  inner.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      material.envMapIntensity = 0.9;
      // Only genuinely emissive parts (reactors, canopies, phase cores) get HDR boost.
      // Shell armour must stay dark, otherwise capital ships blow out to white under bloom.
      if (!material.userData.aegisEmissiveTuned) {
        material.userData.aegisEmissiveTuned = true;
        const peak = Math.max(material.emissive.r, material.emissive.g, material.emissive.b);
        // glTF exports sometimes bake a flat grey emissive onto plain armour; that washes
        // the whole fleet out under bloom. Only saturated, bright emissives are real glow.
        const saturated = (Math.max(material.emissive.r, material.emissive.g, material.emissive.b) -
          Math.min(material.emissive.r, material.emissive.g, material.emissive.b)) > 0.28;
        if (peak > 0.5 && saturated) {
          material.emissiveIntensity = THREE.MathUtils.clamp(1.1 + peak * 1.2, 1.3, 2.6);
        } else {
          material.emissive.setRGB(0, 0, 0);
          material.emissiveIntensity = 0;
        }
      }
    }
  });
  return { root, size, scale };
}

export async function loadEnvironment(renderer: THREE.WebGLRenderer, path: AssetPath): Promise<THREE.Texture> {
  const data = await readAsset(path);
  const hdr = new HDRLoader().parse(data);
  const texture = new THREE.DataTexture(hdr.data, hdr.width, hdr.height, THREE.RGBAFormat, hdr.type);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = true;
  texture.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromEquirectangular(texture);
  texture.dispose();
  pmrem.dispose();
  return target.texture;
}

export function anchorInRoot(model: THREE.Group, name: string, fallback: THREE.Vector3): THREE.Vector3 {
  model.updateMatrixWorld(true);
  const anchor = model.getObjectByName(name);
  if (!anchor) return fallback.clone();
  const world = anchor.getWorldPosition(new THREE.Vector3());
  return model.worldToLocal(world);
}
