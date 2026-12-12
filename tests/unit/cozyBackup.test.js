import { describe, expect, it } from 'vitest';
import { KnowledgeDungeonEngine, MemoryEngineStorage } from '../../src/index';
import { createBackup, readBackup } from '../../examples/cozy-world/backup.js';

const settings = { mode: 'gentle', repeatedDraft: 3, fishingRecallMiss: 2 };

async function exampleState() {
  const engine = await KnowledgeDungeonEngine.open({
    storage: new MemoryEngineStorage(), nowIso: () => '2025-01-01T00:00:00.000Z',
    newRoomId: () => 'room',
  });
  await engine.startTutorial();
  const state = engine.snapshot();
  state.attachmentBytes.image = new Uint8Array([0, 1, 254, 255]);
  return state;
}

describe('Little Haven backup', () => {
  it('round-trips engine state, binary attachments and settings', async () => {
    const state = await exampleState();
    expect(await readBackup(await createBackup(state, settings))).toEqual({ state, settings });
  });
  it('restores a real image attachment with its room metadata', async () => {
    const storage = new MemoryEngineStorage();
    const engine = await KnowledgeDungeonEngine.open({
      storage, nowIso: () => '2025-01-01T00:00:00.000Z',
      newRoomId: () => 'room', newAttachmentId: () => 'image',
    });
    await engine.startTutorial();
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const added = await engine.dispatchEncounter({
      type: 'encounter/attachment-add',
      payload: { roomId: 'tut-note', file: new File([bytes], 'image.png', { type: 'image/png' }) },
    });
    expect(added.ok).toBe(true);
    const backup = await createBackup(engine.snapshot(), settings);
    const restored = await readBackup(backup);
    expect(restored.state.subjects['tutorial-first-walkthrough'].rooms['tut-note'].attachments[0])
      .toMatchObject({ attachmentId: 'image', fileName: 'image.png', mimeType: 'image/png' });
    expect(restored.state.attachmentBytes.image).toEqual(bytes);
  });
  it('rejects damaged and unsupported backups', async () => {
    const envelope = JSON.parse(await createBackup(await exampleState(), settings));
    envelope.payload += ' ';
    await expect(readBackup(JSON.stringify(envelope))).rejects.toThrow('checksum');
    await expect(readBackup('{"version":2}')).rejects.toThrow('not a supported');
    await expect(readBackup('{')).rejects.toThrow('valid JSON');
  });
  it('rejects missing local image bytes before export', async () => {
    const state = await exampleState();
    state.subjects['tutorial-first-walkthrough'].rooms['tut-note'].attachments.push({
      attachmentId: 'missing', sourceType: 'local', fileName: 'a.png', mimeType: 'image/png', addedAt: '2025-01-01',
    });
    await expect(createBackup(state, settings)).rejects.toThrow('missing');
  });
});
