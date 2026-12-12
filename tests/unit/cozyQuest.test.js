import { describe, expect, it } from 'vitest';
import { nextGuidedStep, QUEST_GUIDE } from '../../examples/cozy-world/quest.js';
import { QUEST_STEPS } from '../../src/session';

describe('guided journey', () => {
  it('covers the engine quest steps and advances only on the matching event', () => {
    expect(Object.keys(QUEST_GUIDE)).toEqual([...QUEST_STEPS]);
    const events = ['begin', 'keeper', 'subject', 'training', 'archetype', 'dungeon', 'encounter', 'cleared', 'reviewed'];
    let step = 'intro';
    for (const [index, event] of events.entries()) {
      expect(nextGuidedStep(step, 'unrelated')).toBe(step);
      step = nextGuidedStep(step, event);
      expect(step).toBe(QUEST_STEPS[index + 1]);
    }
    expect(nextGuidedStep(step, 'begin')).toBe('complete');
  });
});
