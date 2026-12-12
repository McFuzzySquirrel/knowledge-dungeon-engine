import { QUEST_STEPS, subjects } from '../../src/index.ts';

const FORMAT = 'knowledge-dungeon-cozy-backup';
export const MAX_BACKUP_BYTES = 100 * 1024 * 1024;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const stringOrNull = (value) => value === null || typeof value === 'string';

function validate(state, settings) {
  if (!record(state) || state.version !== 1 || !record(state.subjects) || !record(state.progression)
    || !record(state.attachmentBytes) || !record(state.session) || !Array.isArray(state.studySessions)
    || !Array.isArray(state.achievements) || !state.achievements.every((value) => typeof value === 'string')
    || !stringOrNull(state.activeSubjectId) || !stringOrNull(state.activeStudySessionId)) {
    throw new Error('Invalid or unsupported game save.');
  }
  const session = state.session;
  if (!QUEST_STEPS.includes(session.questStep) || !['creator', 'scribe', 'archaeologist'].includes(session.phase)
    || !['village', 'dungeon', 'fishing'].includes(session.world)
    || ![null, 'scholar', 'cartographer', 'archivist'].includes(session.playerClass)
    || (state.activeSubjectId !== null && !Object.hasOwn(state.subjects, state.activeSubjectId))) {
    throw new Error('Invalid game session.');
  }
  for (const [id, snapshot] of Object.entries(state.subjects)) {
    const progress = state.progression[id];
    if (!subjects.validateSubjectSnapshot(snapshot).ok || snapshot.dungeon.dungeonId !== id
      || !Array.isArray(snapshot.dungeon.edges) || !Object.hasOwn(snapshot.rooms, snapshot.dungeon.rootRoomId)
      || !record(progress) || progress.subjectId !== id
      || !['badges', 'inventory', 'equippedItems', 'collectedNotes', 'fishCollection'].every((key) => Array.isArray(progress[key]))
      || !record(progress.extraFields) || !Number.isFinite(progress.xpTotal)) {
      throw new Error('Invalid subject or progression in backup.');
    }
    for (const room of Object.values(snapshot.rooms)) {
      if (typeof room.topic !== 'string' || typeof room.noteText !== 'string'
        || !Array.isArray(room.attachments) || typeof room.validationState.finalPass !== 'boolean') {
        throw new Error('Invalid room in backup.');
      }
      for (const attachment of room.attachments) {
        if (attachment.sourceType === 'local' && !(state.attachmentBytes[attachment.attachmentId] instanceof Uint8Array)) {
          throw new Error('A local attachment is missing from the backup.');
        }
      }
    }
  }
  for (const bytes of Object.values(state.attachmentBytes)) {
    if (!(bytes instanceof Uint8Array)) throw new Error('Invalid attachment data.');
  }
  for (const item of state.studySessions) {
    if (!record(item) || typeof item.sessionId !== 'string' || typeof item.subjectId !== 'string'
      || typeof item.subjectName !== 'string' || typeof item.startedAt !== 'string'
      || !stringOrNull(item.endedAt) || !Array.isArray(item.roomsVisited)
      || !['notesSubmitted', 'reviewsCompleted', 'xpEarned'].every((key) => Number.isFinite(item[key]))) {
      throw new Error('Invalid study session in backup.');
    }
  }
  if (state.activeStudySessionId !== null && !state.studySessions.some((item) => item.sessionId === state.activeStudySessionId)) {
    throw new Error('The active study session is missing.');
  }
  if (!record(settings) || !['off', 'gentle', 'standard'].includes(settings.mode)
    || !['repeatedDraft', 'fishingRecallMiss'].every((key) => Number.isSafeInteger(settings[key]) && settings[key] >= 0)) {
    throw new Error('Invalid suggestion settings in backup.');
  }
}

function encodeBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
function decodeBytes(encoded) {
  if (typeof encoded !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error('Invalid attachment encoding.');
  }
  const binary = atob(encoded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
async function checksum(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createBackup(state, settings) {
  validate(state, settings);
  const attachmentBytes = Object.fromEntries(Object.entries(state.attachmentBytes).map(([id, bytes]) => [id, encodeBytes(bytes)]));
  const payload = JSON.stringify({ state: { ...state, attachmentBytes }, settings });
  const result = JSON.stringify({ format: FORMAT, version: 1, checksum: await checksum(payload), payload });
  if (new TextEncoder().encode(result).byteLength > MAX_BACKUP_BYTES) throw new Error('Your save exceeds the 100 MB backup limit.');
  return result;
}

export async function readBackup(text) {
  let envelope;
  try { envelope = JSON.parse(text); } catch { throw new Error('The selected file is not valid JSON.'); }
  if (!record(envelope) || envelope.format !== FORMAT || envelope.version !== 1
    || typeof envelope.payload !== 'string' || typeof envelope.checksum !== 'string') {
    throw new Error('This is not a supported Little Haven backup.');
  }
  if (await checksum(envelope.payload) !== envelope.checksum) throw new Error('The backup checksum does not match; the file may be damaged.');
  let data;
  try { data = JSON.parse(envelope.payload); } catch { throw new Error('The backup contents are not valid JSON.'); }
  if (!record(data) || !record(data.state) || !record(data.state.attachmentBytes)) throw new Error('Invalid backup contents.');
  data.state.attachmentBytes = Object.fromEntries(Object.entries(data.state.attachmentBytes).map(([id, value]) => [id, decodeBytes(value)]));
  validate(data.state, data.settings);
  return data;
}
