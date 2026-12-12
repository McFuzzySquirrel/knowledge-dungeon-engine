import * as THREE from 'three';
import { fishingHorizonY, fishingShoreY } from '../../src/core/fishing/fishingStateMachine.ts';

export function createFishingScene(visitor) {
  const group = new THREE.Group();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const materials = [
    new THREE.MeshStandardMaterial({ color: '#b5cf93', roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: '#92c5bb', roughness: 0.45 }),
    new THREE.MeshStandardMaterial({ color: '#ac7657', roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: '#e9d8b2', roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: '#f4e3bf', roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: '#c87c5f', roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: '#65946d', roughness: 1 }),
  ];
  const [grass, water, wood, stone, cream, coral, leaves] = materials;
  const owned = [];
  function add(geometry, material, x, y, z, parent = group) {
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x, y, z);
    item.castShadow = true; item.receiveShadow = true;
    parent.add(item); owned.push(geometry);
    return item;
  }
  function box(w, h, d, material, x, y, z, parent) {
    return add(new THREE.BoxGeometry(w, h, d), material, x, y, z, parent);
  }
  function sphere(radius, material, x, y, z, parent) {
    return add(new THREE.SphereGeometry(radius, 12, 8), material, x, y, z, parent);
  }
  box(11, 0.55, 9, stone, 0, -0.38, 0);
  box(10.9, 0.18, 8.9, grass, 0, -0.02, 0);
  const pond = add(new THREE.CylinderGeometry(3.65, 3.65, 0.12, 48), water, 0, 0.1, -0.45);
  pond.scale.z = 0.78;
  for (let i = 0; i < 18; i++) {
    const a = i * Math.PI * 2 / 18;
    const rock = sphere(0.25, stone, Math.cos(a) * 3.7, 0.16, -0.45 + Math.sin(a) * 2.9);
    rock.scale.set(1.2, 0.5, 0.8);
  }
  for (let i = 0; i < 6; i++) box(1.4, 0.12, 0.36, wood, 0, 0.25, 1.65 + i * 0.35);
  for (const [x, z] of [[-4.1, -2.9], [4, -2.7], [-4.3, 1.4], [4.1, 2.3]]) {
    box(0.18, 0.9, 0.18, wood, x, 0.5, z);
    add(new THREE.ConeGeometry(0.65, 1.7, 7), leaves, x, 1.45, z);
  }
  for (const [x, z] of [[-2.2, 0], [1.9, -1.7], [2.4, 0.3]]) {
    const pad = add(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 12), leaves, x, 0.19, z);
    pad.scale.z = 0.8;
    sphere(0.1, cream, x, 0.25, z);
  }
  const player = visitor.clone(); player.position.set(0, 0.32, 3.55); group.add(player);
  const rod = box(0.06, 2.2, 0.06, wood, 0.35, 1.25, 2.9);
  rod.rotation.x = -0.6;
  const bobber = new THREE.Group();
  sphere(0.14, cream, 0, 0, 0, bobber);
  sphere(0.1, coral, 0, 0.12, 0, bobber);
  group.add(bobber);
  const fish = new THREE.Group();
  const body = sphere(0.3, coral, 0, 0, 0, fish); body.scale.set(1.5, 0.7, 0.7);
  const tail = add(new THREE.ConeGeometry(0.22, 0.35, 3), coral, -0.5, 0, 0, fish);
  tail.rotation.z = Math.PI / 2;
  sphere(0.04, wood, 0.3, 0.07, 0.15, fish);
  group.add(fish);
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const lineMaterial = new THREE.LineBasicMaterial({ color: '#625943' });
  const line = new THREE.Line(lineGeometry, lineMaterial); group.add(line);
  const rippleGeometry = new THREE.RingGeometry(0.24, 0.29, 32);
  const rippleMaterial = new THREE.MeshBasicMaterial({ color: '#e9f4dc', transparent: true, opacity: 0.65, side: THREE.DoubleSide });
  const ripple = new THREE.Mesh(rippleGeometry, rippleMaterial);
  ripple.rotation.x = -Math.PI / 2; group.add(ripple);

  function point(position, viewport) {
    const horizon = fishingHorizonY(viewport), shore = fishingShoreY(viewport);
    const x = THREE.MathUtils.clamp((position.x / viewport.width - 0.5) * 6, -3, 3);
    const z = THREE.MathUtils.clamp(-2.6 + (position.y - horizon) / (shore - horizon) * 4.2, -2.6, 1.6);
    return { x, z };
  }
  function update(state, time) {
    const animationTime = reducedMotion.matches ? 0 : time;
    const bob = point(state.bobber, state.viewport);
    bobber.visible = state.bobber.visible;
    bobber.position.set(bob.x, state.phase === 'casting' ? 0.65 : 0.27 + Math.sin(animationTime * 0.004) * 0.04, bob.z);
    const fishPoint = point(state.fish, state.viewport);
    fish.visible = state.fish.visible;
    fish.position.set(fishPoint.x, 0.25, fishPoint.z);
    fish.rotation.y = Math.atan2(bob.z - fishPoint.z, bob.x - fishPoint.x) * -1;
    line.visible = bobber.visible;
    if (line.visible) {
      const positions = lineGeometry.attributes.position;
      positions.setXYZ(0, 0.35, 2.1, 2.3);
      positions.setXYZ(1, bobber.position.x, bobber.position.y, bobber.position.z);
      positions.needsUpdate = true;
    }
    ripple.visible = ['waiting', 'biting', 'reeling'].includes(state.phase);
    ripple.position.set(bob.x, 0.19, bob.z);
    ripple.scale.setScalar(1 + (animationTime % 1400) / 1400);
  }
  return {
    group, update,
    dispose() {
      for (const geometry of owned) geometry.dispose();
      lineGeometry.dispose(); lineMaterial.dispose();
      rippleGeometry.dispose(); rippleMaterial.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
