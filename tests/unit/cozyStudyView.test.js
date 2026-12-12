import { describe, expect, it } from 'vitest';
import { reviewPrompts } from '../../examples/cozy-world/studyView.js';

describe('cozy review prompts', () => {
  it('uses incoming related topics and note headings without unrelated rooms', () => {
    const room = { roomId: 'roots', topic: 'Roots', noteText: '# Water uptake\nDetails' };
    const snapshot = {
      dungeon: { subjectName: 'Plants', edges: [
        { fromRoomId: 'leaves', toRoomId: 'roots' },
        { fromRoomId: 'other', toRoomId: 'missing' },
      ] },
      rooms: { roots: room, leaves: { topic: 'Leaves' }, other: { topic: 'Other' } },
    };

    const texts = reviewPrompts(snapshot, room).map((prompt) => prompt.text);
    expect(texts.some((text) => text.includes('Roots') && text.includes('Plants'))).toBe(true);
    expect(texts.some((text) => text.includes('Leaves'))).toBe(true);
    expect(texts.some((text) => text.includes('Water uptake'))).toBe(true);
    expect(texts.some((text) => text.includes('Other'))).toBe(false);
  });
});
