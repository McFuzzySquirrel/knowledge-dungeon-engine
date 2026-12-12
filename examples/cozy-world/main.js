import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { startGame } from './game.js';
import { createFishingScene } from './fishingScene.js';

const container = document.querySelector('#scene-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#dfead4');
const camera = new THREE.OrthographicCamera(-9, 9, 6, -6, 0.1, 100);
camera.position.set(13, 12, 16);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
controls.enableDamping = !reducedMotion.matches;
reducedMotion.addEventListener('change', () => { controls.enableDamping = !reducedMotion.matches; });
controls.enablePan = false;
controls.minPolarAngle = Math.PI / 5;
controls.maxPolarAngle = Math.PI / 2.15;
controls.minZoom = 0.75;
controls.maxZoom = 1.8;
controls.target.set(0, 0.7, 0);

const ambient = new THREE.HemisphereLight('#fff8e4', '#91aa81', 2.1);
scene.add(ambient);
const sunlight = new THREE.DirectionalLight('#fff4d6', 3);
sunlight.position.set(-5, 12, 8);
sunlight.castShadow = true;
sunlight.shadow.mapSize.set(2048, 2048);
Object.assign(sunlight.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.5, far: 40 });
sunlight.shadow.normalBias = 0.03;
scene.add(sunlight);

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 1, ...extra });
const palette = {
  grass: mat('#a6c58e'), earth: mat('#b48a68'), rim: mat('#89ae78'),
  pine: [mat('#5f8c64'), mat('#729c70'), mat('#83aa79')], trunk: mat('#8d674e'),
  cream: mat('#f3e5cb'), wood: mat('#a86e4e'), roof: mat('#b97459'),
  roofLight: mat('#d09270'), dark: mat('#664e40'), window: mat('#f8d98b', { emissive: '#e8a84b', emissiveIntensity: 0.25 }),
  stone: mat('#d8c9a7'), water: mat('#88bdb3', { roughness: 0.35 }), flower: [mat('#f7e9c7'), mat('#eab4a1'), mat('#e9c875')],
};
function mesh(geometry, material, x = 0, y = 0, z = 0, parent = scene) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}
function box(w, h, d, material, x, y, z, parent) {
  return mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z, parent);
}
function sphere(r, material, x, y, z, parent, scale = [1, 1, 1]) {
  const m = mesh(new THREE.SphereGeometry(r, 12, 8), material, x, y, z, parent);
  m.scale.set(...scale);
  return m;
}
function cylinder(rt, rb, h, material, x, y, z, parent, segments = 12) {
  return mesh(new THREE.CylinderGeometry(rt, rb, h, segments), material, x, y, z, parent);
}

// The island is intentionally low-poly, like a small handmade tabletop model.
cylinder(6.7, 6.25, 0.65, palette.earth, 0, -0.55, 0, scene, 48);
cylinder(6.72, 6.7, 0.18, palette.rim, 0, -0.16, 0, scene, 48);
cylinder(6.68, 6.72, 0.12, palette.grass, 0, -0.02, 0, scene, 48);

// Cottage, with its front facing the viewer.
const house = new THREE.Group();
house.position.set(-0.9, 0, -0.9);
scene.add(house);
box(2.9, 2.05, 2.3, palette.cream, 0, 1.07, 0, house);
box(3.05, 0.18, 2.45, palette.stone, 0, 0.13, 0, house);
const roof = mesh(new THREE.ConeGeometry(2.55, 1.45, 4), palette.roof, 0, 2.75, 0, house);
roof.rotation.y = Math.PI / 4;
roof.scale.z = 0.82;
box(0.42, 0.9, 0.42, palette.cream, -0.82, 3.08, -0.35, house);
box(0.52, 0.14, 0.52, palette.roofLight, -0.82, 3.55, -0.35, house);
box(0.7, 1.35, 0.09, palette.wood, 0, 0.79, 1.2, house);
box(0.84, 0.12, 0.15, palette.dark, 0, 1.5, 1.23, house);
sphere(0.045, palette.window, 0.23, 0.8, 1.27, house);
for (const x of [-0.95, 0.95]) {
  box(0.58, 0.64, 0.08, palette.wood, x, 1.23, 1.19, house);
  box(0.44, 0.5, 0.09, palette.window, x, 1.23, 1.24, house);
  box(0.045, 0.5, 0.1, palette.wood, x, 1.23, 1.3, house);
  box(0.44, 0.045, 0.1, palette.wood, x, 1.23, 1.3, house);
  box(0.67, 0.12, 0.25, palette.wood, x, 0.85, 1.27, house);
  for (let i = 0; i < 3; i++) sphere(0.09, palette.flower[i], x - 0.2 + i * 0.2, 0.96, 1.3, house);
}
box(0.08, 0.65, 0.64, palette.wood, 1.48, 1.25, -0.25, house);
box(0.09, 0.49, 0.48, palette.window, 1.53, 1.25, -0.25, house);
box(0.1, 0.49, 0.045, palette.wood, 1.58, 1.25, -0.25, house);

function tree(x, z, size = 1, variant = 0) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(size); scene.add(g);
  cylinder(0.18, 0.24, 1.05, palette.trunk, 0, 0.52, 0, g, 7);
  for (let i = 0; i < 3; i++) {
    cylinder(0, 1.05 - i * 0.18, 1.65, palette.pine[(variant + i) % 3], 0, 1.28 + i * 0.55, 0, g, 7);
  }
}
[[ -4.7,-2.5,1.05],[-3.4,-4.3,1.25],[-1.3,-4.8,0.9],[1,-4.8,1.2],[3.3,-4,1.05],[5,-2.2,0.95],[5.3,0.2,0.8],[-5.4,0,0.85],[-4.8,2.4,0.8],[4.8,3,0.9]].forEach(([x,z,s],i)=>tree(x,z,s,i));

// A winding stepping-stone path leads from the cottage to the edge of the clearing.
for (let i = 0; i < 8; i++) {
  const x = -0.9 + Math.sin(i * 0.65) * 0.48 + i * 0.15;
  const z = 0.65 + i * 0.61;
  const stone = cylinder(0.32 + (i % 3) * 0.04, 0.34, 0.07, palette.stone, x, 0.08, z, scene, 7);
  stone.scale.z = 0.7; stone.rotation.y = i;
}

// Pond and lily pads.
const pond = cylinder(1.48, 1.48, 0.07, palette.water, 2.8, 0.08, 1.2, scene, 32);
pond.scale.z = 0.7;
for (const [x,z,r] of [[2.3,1,0.18],[3.2,1.4,0.23],[3.4,0.9,0.14]]) {
  cylinder(r, r, 0.025, palette.pine[1], x, 0.13, z, scene, 12);
}
for (let i = 0; i < 13; i++) {
  const a = i / 13 * Math.PI * 2;
  sphere(0.22, palette.stone, 2.8 + Math.cos(a) * 1.5, 0.12, 1.2 + Math.sin(a) * 1.04, scene, [1, 0.5, 0.8]);
}

// Fence, flowers, shrubs and tiny mushrooms fill the clearing.
for (let i = 0; i < 4; i++) {
  box(0.12, 0.7, 0.12, palette.wood, -3.5 + i * 0.6, 0.36, 2.7);
}
box(1.95, 0.1, 0.1, palette.wood, -2.6, 0.55, 2.7);
box(1.95, 0.1, 0.1, palette.wood, -2.6, 0.3, 2.7);
const shrubs = [[-3.1,-1.2],[-4,1.1],[1.5,-3.3],[4,-2.8],[-2.8,3.7],[4.4,2.8],[0,4.6]];
shrubs.forEach(([x,z],i) => {
  sphere(0.4, palette.pine[i % 3], x, 0.3, z, scene, [1, 0.8, 0.8]);
  sphere(0.27, palette.pine[(i + 1) % 3], x + 0.35, 0.23, z, scene, [1, 0.8, 0.9]);
});
const flowerSpots = [[-3.7,-0.5],[-3.2,1.8],[-4,3.4],[-1.7,3.8],[0.8,3.6],[1.7,2.8],[4.3,-1.4],[2.5,-3.1],[-1.8,-3.5],[3.8,3.4],[-5,1.4],[0.6,-2.9]];
flowerSpots.forEach(([x,z],i) => {
  for (let j = 0; j < 3; j++) {
    const fx = x + (j - 1) * 0.2, fz = z + (j % 2) * 0.16;
    cylinder(0.025, 0.025, 0.25, palette.pine[0], fx, 0.18, fz);
    sphere(0.09, palette.flower[(i + j) % 3], fx, 0.33, fz);
  }
});
for (const [x,z] of [[-3.8,2],[-3.55,2.15],[4.1,-2],[4.25,-2.1]]) {
  cylinder(0.06, 0.08, 0.22, palette.cream, x, 0.16, z);
  sphere(0.17, palette.roof, x, 0.29, z, scene, [1, 0.5, 1]);
}

// A friendly little visitor.
const visitor = new THREE.Group();
visitor.position.set(0.7, 0, 2.6); scene.add(visitor);
sphere(0.23, palette.wood, 0, 0.34, 0, visitor, [1, 1.2, 0.8]);
sphere(0.18, palette.cream, 0, 0.66, 0, visitor);
sphere(0.23, palette.roof, 0, 0.8, 0, visitor, [1.1, 0.4, 1.1]);

const clouds = [];
for (const [x,y,z,s] of [[-5,4,-3,0.8],[4,4.5,-4,0.65],[5,3.4,3,0.5]]) {
  const cloud = new THREE.Group(); cloud.position.set(x,y,z); cloud.scale.setScalar(s); scene.add(cloud);
  const cloudMat = mat('#f8f8e9');
  sphere(0.55,cloudMat,0,0,0,cloud,[1.4,0.55,0.7]);
  sphere(0.4,cloudMat,-0.42,0.1,0,cloud,[1,0.8,0.7]);
  sphere(0.45,cloudMat,0.3,0.15,0,cloud,[1,0.8,0.7]);
  clouds.push({ cloud, x });
}

const villageScene = new THREE.Group();
for (const child of [...scene.children]) {
  if (child !== ambient && child !== sunlight) villageScene.add(child);
}
scene.add(villageScene);
let dungeonScene = null;
let dungeonPlayer = null;
let villageGameScene = null;
let villagePlayer = null;
let lastPlayerMove = 0;
let fishingScene = null;
const villageNpcMeshes = new Map();
let gameTick = () => {};
let groundClick = () => {};
let sceneKind = 'village';
let currentTileSize = 48;
const dungeonFloor = mat('#c8c0a3');
const dungeonPath = mat('#aaa78e');
const dungeonCleared = mat('#b3c99e');
const dungeonWall = mat('#9e947c');
const dungeonWood = mat('#86654e');
const dungeonGold = mat('#efcc83', { emissive: '#d58c40', emissiveIntensity: 0.35 });

function dungeonBox(w, h, d, material, x, y, z, parent) {
  const object = box(w, h, d, material, x, y, z, parent);
  object.userData.ownedGeometry = true;
  return object;
}

function roomLabel(text, x, z, parent) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 96;
  const context = canvas.getContext('2d');
  context.fillStyle = '#36543b'; context.font = 'bold 32px sans-serif';
  context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText(text, 256, 48, 480);
  const texture = new THREE.CanvasTexture(canvas);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
  label.position.set(x, 2.25, z);
  label.scale.set(4.2, 0.8, 1);
  label.userData.ownedTexture = texture;
  parent.add(label);
  return label;
}

function clearDungeon() {
  if (!dungeonScene) return;
  scene.remove(dungeonScene);
  dungeonScene.traverse((object) => {
    if (object.isMesh && object.userData.ownedGeometry) object.geometry.dispose();
    if (object.userData.ownedTexture) {
      object.userData.ownedTexture.dispose();
      object.material.dispose();
    }
  });
  dungeonScene = null;
}

function clearVillageGame() {
  if (!villageGameScene) return;
  scene.remove(villageGameScene);
  villageGameScene.traverse((object) => {
    if (object.isMesh && object.userData.ownedGeometry) object.geometry.dispose();
    if (object.userData.ownedTexture) {
      object.userData.ownedTexture.dispose();
      object.material.dispose();
    }
  });
  villageGameScene = null;
  villageNpcMeshes.clear();
}

function villagePoint(position, tileSize) {
  return { x: position.x / tileSize * 0.32 - 5.76, z: position.y / tileSize * 0.32 - 4.8 };
}
function clearFishing() {
  if (!fishingScene) return;
  scene.remove(fishingScene.group);
  fishingScene.dispose();
  fishingScene = null;
}

function focusAt(x, z) {
  const delta = new THREE.Vector3(x - controls.target.x, 0.7 - controls.target.y, z - controls.target.z);
  camera.position.add(delta);
  controls.target.add(delta);
}

const gameScene = {
  showDungeon(map, snapshot) {
    sceneKind = 'dungeon'; currentTileSize = map.tileSize;
    clearDungeon();
    clearVillageGame();
    clearFishing();
    villageScene.visible = false;
    dungeonScene = new THREE.Group();
    scene.add(dungeonScene);
    const visible = new Set(snapshot.visibleRoomIds);
    for (const room of map.rooms) {
      if (!visible.has(room.roomId)) continue;
      dungeonBox(room.width, 0.2, room.height,
        room.status === 'ArtifactCollected' ? dungeonCleared : dungeonFloor,
        room.gridX + room.width / 2, -0.1, room.gridY + room.height / 2, dungeonScene);
      for (const [dx, dz] of [[0.35, 0.35], [room.width - 0.35, 0.35], [0.35, room.height - 0.35], [room.width - 0.35, room.height - 0.35]]) {
        const x = room.gridX + dx, z = room.gridY + dz;
        dungeonBox(0.35, 1.1, 0.35, dungeonWall, x, 0.55, z, dungeonScene);
        dungeonBox(0.45, 0.12, 0.45, dungeonWood, x, 1.16, z, dungeonScene);
        dungeonBox(0.16, 0.26, 0.16, dungeonGold, x, 1.35, z, dungeonScene);
      }
      dungeonBox(1.2, 0.7, 0.3, dungeonWood, room.gridX + room.width / 2, 0.35, room.gridY + 0.35, dungeonScene);
      for (let i = 0; i < 4; i++) {
        dungeonBox(0.16, 0.38, 0.18, palette.flower[i % 3],
          room.gridX + room.width / 2 - 0.42 + i * 0.27, 0.78, room.gridY + 0.35, dungeonScene);
      }
      roomLabel(room.topic, room.gridX + room.width / 2, room.gridY + 0.3, dungeonScene);
    }
    for (const corridor of map.corridors) {
      if (!visible.has(corridor.fromRoomId) || !visible.has(corridor.toRoomId)) continue;
      for (const point of corridor.pathTiles) {
        dungeonBox(1, 0.16, 1, dungeonPath, point.x + 0.5, -0.08, point.y + 0.5, dungeonScene);
      }
    }
    dungeonPlayer = visitor.clone();
    dungeonScene.add(dungeonPlayer);
    this.movePlayer(snapshot.position, map.tileSize);
    focusAt(snapshot.position.x / map.tileSize, snapshot.position.y / map.tileSize);
    document.querySelector('.scene-top').textContent = '✦  KNOWLEDGE DUNGEON';
  },
  movePlayer(position, tileSize) {
    if (!dungeonPlayer) return;
    const x = position.x / tileSize, z = position.y / tileSize;
    if (Math.hypot(x - dungeonPlayer.position.x, z - dungeonPlayer.position.z) > 0.001) lastPlayerMove = performance.now();
    dungeonPlayer.position.set(x, 0, z);
    if (!reducedMotion.matches) focusAt(x, z);
  },
  showVillage(structures, npcs, position, tileSize) {
    sceneKind = 'village'; currentTileSize = tileSize;
    clearDungeon();
    clearVillageGame();
    clearFishing();
    villageScene.visible = false;
    villageGameScene = new THREE.Group();
    scene.add(villageGameScene);
    dungeonBox(11.9, 0.55, 10.1, palette.earth, 0, -0.37, 0, villageGameScene);
    dungeonBox(11.75, 0.2, 9.95, palette.grass, 0, 0, 0, villageGameScene);
    for (const structure of structures) {
      const x = (structure.gridX + structure.width / 2) * 0.32 - 5.76;
      const z = (structure.gridY + structure.height / 2) * 0.32 - 4.8;
      const type = structure.type;
      if (type === 'tree') {
        dungeonBox(0.13, 0.5, 0.13, palette.trunk, x, 0.35, z, villageGameScene);
        const crown = mesh(new THREE.ConeGeometry(0.38, 1.15, 7), palette.pine[1], x, 1.03, z, villageGameScene);
        crown.userData.ownedGeometry = true;
      } else if (['library', 'keeper-tower', 'guild-hall', 'training-gate', 'workshop', 'trophy-hall'].includes(type)) {
        const width = Math.max(0.8, structure.width * 0.32), depth = Math.max(0.8, structure.height * 0.32);
        dungeonBox(width, 0.85, depth, palette.cream, x, 0.53, z, villageGameScene);
        const roof = mesh(new THREE.ConeGeometry(Math.max(width, depth) * 0.85, 0.55, 4), palette.roof, x, 1.24, z, villageGameScene);
        roof.rotation.y = Math.PI / 4; roof.userData.ownedGeometry = true;
        dungeonBox(0.25, 0.38, 0.04, palette.wood, x, 0.35, z + depth / 2 + 0.02, villageGameScene);
        if (type === 'training-gate') roomLabel('Training Grounds', x, z, villageGameScene).scale.set(2.6, 0.5, 1);
      } else if (type === 'portal-icon') {
        const ring = mesh(new THREE.TorusGeometry(0.4, 0.1, 8, 24), palette.roofLight, x, 0.65, z, villageGameScene);
        ring.userData.ownedGeometry = true;
        roomLabel(structure.label, x, z, villageGameScene).scale.set(2.2, 0.42, 1);
      } else if (type === 'fishing-pond' || type === 'pond' || type === 'fountain') {
        dungeonBox(Math.max(0.45, structure.width * 0.32), 0.1, Math.max(0.45, structure.height * 0.32),
          palette.water, x, 0.16, z, villageGameScene);
      } else if (type === 'bush' || type === 'flower') {
        const shrub = sphere(0.2, type === 'bush' ? palette.pine[2] : palette.flower[1], x, 0.28, z, villageGameScene);
        shrub.userData.ownedGeometry = true;
      }
    }
    for (const { npc, position: npcPosition } of npcs) {
      const point = villagePoint(npcPosition, tileSize);
      const figure = visitor.clone(); figure.position.set(point.x, 0.1, point.z);
      figure.scale.setScalar(0.6); villageGameScene.add(figure);
      const label = npc.id === 'keeper' ? roomLabel('Keeper', point.x, point.z, villageGameScene) : null;
      if (label) label.scale.set(1.7, 0.33, 1);
      villageNpcMeshes.set(npc.id, { figure, label });
    }
    villagePlayer = visitor.clone();
    villagePlayer.scale.setScalar(0.7);
    villageGameScene.add(villagePlayer);
    this.moveVillagePlayer(position, tileSize);
    const playerPoint = villagePoint(position, tileSize);
    focusAt(playerPoint.x, playerPoint.z);
    document.querySelector('.scene-top').textContent = '✦  THE VILLAGE';
  },
  moveVillagePlayer(position, tileSize) {
    if (!villagePlayer) return;
    const point = villagePoint(position, tileSize);
    if (Math.hypot(point.x - villagePlayer.position.x, point.z - villagePlayer.position.z) > 0.001) lastPlayerMove = performance.now();
    villagePlayer.position.set(point.x, 0.1, point.z);
    if (!reducedMotion.matches) focusAt(point.x, point.z);
  },
  moveVillageNpc(id, position, tileSize) {
    const item = villageNpcMeshes.get(id);
    if (!item) return;
    const point = villagePoint(position, tileSize);
    item.figure.position.set(point.x, 0.1, point.z);
    if (item.label) item.label.position.set(point.x, 2.25, point.z);
  },
  showFishing(state) {
    sceneKind = 'fishing';
    clearDungeon(); clearVillageGame(); clearFishing();
    villageScene.visible = false;
    fishingScene = createFishingScene(visitor);
    scene.add(fishingScene.group);
    focusAt(0, 0);
    fishingScene.update(state, performance.now());
    document.querySelector('.scene-top').textContent = '✦  FISHER’S REST';
  },
  updateFishing(state, time) { fishingScene?.update(state, time); },
  onTick(callback) { gameTick = callback; },
  onGroundClick(callback) { groundClick = callback; },
};

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let pointerStart = null;
const activePointers = new Set();
renderer.domElement.addEventListener('pointerdown', (event) => {
  activePointers.add(event.pointerId);
  if (activePointers.size > 1) pointerStart = null;
  else if (event.isPrimary && event.button === 0) pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
});
renderer.domElement.addEventListener('pointercancel', (event) => { activePointers.delete(event.pointerId); pointerStart = null; });
renderer.domElement.addEventListener('pointerup', (event) => {
  activePointers.delete(event.pointerId);
  const start = pointerStart;
  pointerStart = null;
  if (!start || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 || sceneKind === 'fishing') return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
  raycaster.setFromCamera(pointer, camera);
  const hit = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(ground, hit)) return;
  groundClick(sceneKind === 'village'
    ? { x: (hit.x + 5.76) / 0.32 * currentTileSize, y: (hit.z + 4.8) / 0.32 * currentTileSize }
    : { x: hit.x * currentTileSize, y: hit.z * currentTileSize });
});

function resize() {
  const width = container.clientWidth, height = container.clientHeight;
  const aspect = width / height;
  const viewHeight = Math.max(12.5, 15.5 / aspect);
  camera.left = -viewHeight * aspect / 2; camera.right = viewHeight * aspect / 2;
  camera.top = viewHeight / 2; camera.bottom = -viewHeight / 2;
  camera.updateProjectionMatrix(); renderer.setSize(width, height);
}
new ResizeObserver(resize).observe(container);
resize();

document.querySelector('#reset-view').addEventListener('click', () => {
  camera.position.copy(controls.target).add(new THREE.Vector3(13, 11.3, 16));
  camera.zoom = 1; camera.updateProjectionMatrix(); controls.update();
});
let evening = false;
let ambientContext = null;
document.querySelector('#ambient-toggle').addEventListener('click', async (event) => {
  const toggle = event.currentTarget;
  toggle.disabled = true;
  try {
    if (ambientContext) {
      await ambientContext.close(); ambientContext = null;
      toggle.textContent = 'Ambient sound off'; toggle.setAttribute('aria-pressed', 'false');
      return;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Ambient sound is not supported in this browser.');
    const context = new AudioContextClass();
    ambientContext = context;
    const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource(); source.buffer = buffer; source.loop = true;
    const filter = context.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 350;
    const gain = context.createGain(); gain.gain.value = 0.045;
    source.connect(filter); filter.connect(gain); gain.connect(context.destination); source.start();
    await context.resume();
    toggle.textContent = 'Ambient sound on'; toggle.setAttribute('aria-pressed', 'true');
  } catch (error) {
    if (ambientContext) { await ambientContext.close(); ambientContext = null; }
    toggle.textContent = 'Ambient sound off'; toggle.setAttribute('aria-pressed', 'false');
    const message = document.querySelector('#game-status');
    message.textContent = `Unable to play ambient sound: ${error.message}`; message.classList.add('game-status-error');
  } finally { toggle.disabled = false; }
});
window.addEventListener('pagehide', () => {
  if (ambientContext) { void ambientContext.close(); ambientContext = null; }
});
document.querySelector('#theme-toggle').addEventListener('click', (event) => {
  evening = !evening;
  scene.background.set(evening ? '#aabbb0' : '#dfead4');
  ambient.intensity = evening ? 1.15 : 2.1;
  sunlight.intensity = evening ? 1.25 : 3;
  sunlight.color.set(evening ? '#ffd0a1' : '#fff4d6');
  palette.window.emissiveIntensity = evening ? 1.1 : 0.25;
  event.currentTarget.textContent = evening ? '☀' : '☾';
  event.currentTarget.setAttribute('aria-label', evening ? 'Switch to daytime' : 'Switch to evening');
  event.currentTarget.title = evening ? 'Switch to daytime' : 'Switch to evening';
  document.querySelector('#weather-label').textContent = evening ? 'A peaceful evening' : 'A lovely day';
});
let lastFrame = 0;
renderer.setAnimationLoop((time) => {
  const delta = lastFrame ? Math.min(time - lastFrame, 100) : 0;
  lastFrame = time;
  gameTick(delta);
  const player = dungeonScene ? dungeonPlayer : villageGameScene ? villagePlayer : null;
  if (player) {
    const base = dungeonScene ? 0 : 0.1;
    player.position.y = base + (!reducedMotion.matches && time - lastPlayerMove < 150 ? Math.abs(Math.sin(time * 0.012)) * 0.07 : 0);
  }
  clouds.forEach(({cloud, x}, i) => { cloud.position.x = reducedMotion.matches ? x : x + Math.sin(time * 0.0003 + i) * 0.18; });
  controls.update();
  renderer.render(scene, camera);
});
startGame(gameScene).catch((error) => {
  const status = document.querySelector('#game-status');
  status.textContent = `Unable to start the game: ${error.message}`;
  status.classList.add('game-status-error');
});
