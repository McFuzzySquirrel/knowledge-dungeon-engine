import { describe, expect, it } from 'vitest';
import { dungeonRoute, movementStep } from '../../examples/cozy-world/clickMovement.js';

describe('click movement', () => {
  const map = {
    tileSize: 48, walkable: { width: 4, height: 3, offsetX: 0, offsetY: 0 },
    rooms: [
      { roomId: 'a', gridX: 0, gridY: 0, width: 1, height: 2 },
      { roomId: 'b', gridX: 3, gridY: 0, width: 1, height: 2 },
    ],
    corridors: [{ fromRoomId: 'a', toRoomId: 'b', fromDoor: { x: 0, y: 1 }, toDoor: { x: 3, y: 1 },
      pathTiles: [{ x: 1, y: 1 }, { x: 2, y: 1 }] }],
  };
  it('routes around blocked tiles via the visible corridor', () => {
    const path = dungeonRoute(map, ['a', 'b'], { x: 24, y: 24 }, { x: 168, y: 24 });
    expect(path).toContainEqual({ x: 72, y: 72 });
    expect(path.at(-1)).toEqual({ x: 168, y: 24 });
  });
  it('refuses blocked and hidden destinations', () => {
    expect(dungeonRoute(map, ['a'], { x: 24, y: 24 }, { x: 168, y: 24 })).toBeNull();
    expect(dungeonRoute(map, ['a', 'b'], { x: 24, y: 24 }, { x: 72, y: 24 })).toBeNull();
  });
  it('stops without overshooting a waypoint', () => {
    expect(movementStep({ x: 0, y: 0 }, { x: 8, y: 0 }, 160, 100).delta).toBe(50);
    expect(movementStep({ x: 0, y: 0 }, { x: 0, y: 0 }, 160, 100)).toBeNull();
  });
});
