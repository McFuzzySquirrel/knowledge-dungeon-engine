import { world } from '../../src/index.ts';

export function dungeonRoute(map, visibleRoomIds, start, target) {
  const mask = world.buildActiveWalkability(map, new Set(visibleRoomIds));
  const size = map.tileSize;
  const tile = (point) => ({ x: Math.floor(point.x / size), y: Math.floor(point.y / size) });
  const from = tile(start), to = tile(target);
  const key = (point) => `${point.x},${point.y}`;
  const center = (point) => ({ x: (point.x + 0.5) * size, y: (point.y + 0.5) * size });
  if (!world.canPlayerOccupy(mask, size, target.x, target.y)) return null;
  const queue = [from], previous = new Map([[key(from), null]]);
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current.x === to.x && current.y === to.y) {
      const path = [];
      let next = current;
      while (next) { path.push(center(next)); next = previous.get(key(next)); }
      path.reverse();
      path.push(target);
      return path;
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const neighbor = { x: current.x + dx, y: current.y + dy };
      if (previous.has(key(neighbor))) continue;
      const point = center(neighbor);
      if (!world.canPlayerOccupy(mask, size, point.x, point.y)) continue;
      previous.set(key(neighbor), current);
      queue.push(neighbor);
    }
  }
  return null;
}

export function movementStep(position, target, speed, delta) {
  const x = target.x - position.x, y = target.y - position.y;
  const distance = Math.hypot(x, y);
  if (distance < 1) return null;
  return { direction: { x, y }, delta: Math.min(delta, distance / speed * 1000) };
}
