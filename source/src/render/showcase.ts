import * as THREE from 'three';
import { anchorInRoot, loadNormalizedModel } from './asset-loader';
import { createThruster } from './vfx';

export async function createShowcase(scene: THREE.Scene): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = 'asset_showcase';
  const entries = [
    { file: 'aegis', size: 3, at: [-3, 0.8, 8], yaw: -0.25, flame: true },
    { file: 'razor', size: 2.8, at: [3, 0.7, 9], yaw: 0.2, flame: true },
    { file: 'manta', size: 3.4, at: [9, 0.8, 7], yaw: -0.4, flame: false },
    { file: 'pod', size: 2.6, at: [13, 0.7, 2], yaw: 0.3, flame: false },
    { file: 'dreadnought', size: 7, at: [-3, 1, -4], yaw: -0.15, flame: true },
    { file: 'hive_lord', size: 7.5, at: [10, 1, -4], yaw: 0.15, flame: false },
    { file: 'leviathan', size: 20, at: [-2, 1.2, -16], yaw: 0, flame: false },
  ] as const;
  const loaded = await Promise.all(entries.map(async (entry) => ({ entry, model: await loadNormalizedModel(`assets/models/${entry.file}.glb`, entry.size) })));
  for (const { entry, model } of loaded) {
    model.root.position.set(entry.at[0], entry.at[1], entry.at[2]);
    model.root.rotation.y = entry.yaw;
    if (entry.flame) {
      const flame = createThruster(entry.file === 'aegis' ? 0x37d6ff : 0xff6a32, entry.file === 'dreadnought' ? 2.6 : 1.8, entry.file === 'dreadnought' ? 0.45 : 0.25);
      flame.position.copy(anchorInRoot(model.root, 'anchor_tail', new THREE.Vector3(0, 0, model.size.z * 0.35)));
      model.root.add(flame);
    }
    group.add(model.root);
  }
  scene.add(group);
  return group;
}
