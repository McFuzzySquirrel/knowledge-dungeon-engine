import { KnowledgeDungeonEngine, dungeonNavigation, village, villageWorld, fishingState, archetypes, statistics, assistance, notes, world } from '../../src/index.ts';
import { acquireSaveLock, openBrowserStorage } from './storage.js';
import { QUEST_GUIDE, nextGuidedStep } from './quest.js';
import { reviewPrompts } from './studyView.js';
import { dungeonRoute, movementStep } from './clickMovement.js';
import { createBackup, readBackup, MAX_BACKUP_BYTES } from './backup.js';

const status = document.querySelector('#game-status');
const actions = document.querySelector('#game-actions');
const content = document.querySelector('#game-content');
const movement = document.querySelector('#movement-controls');
const dialog = document.querySelector('#game-dialog');
const dialogContent = document.querySelector('#dialog-content');
const questGuide = document.querySelector('#quest-guide');
const fishingHud = document.querySelector('#fishing-hud');
const worldHud = document.querySelector('#world-hud');
const minimap = document.querySelector('#minimap');
const locationStatus = document.querySelector('#location-status');
let dialogOpener = null;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, handler, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}
function field(label, value = '', multiline = false) {
  const wrapper = element('label', label);
  const input = document.createElement(multiline ? 'textarea' : 'input');
  input.value = value;
  wrapper.appendChild(input);
  return { wrapper, input };
}
function openDialog(title, description) {
  const active = document.activeElement;
  const region = [actions, content, questGuide, worldHud, fishingHud].find((item) => item.contains(active));
  dialogOpener = { element: active, region, tag: active?.tagName, text: active?.textContent };
  delete dialog.dataset.review;
  const heading = element('h2', title); heading.id = 'dialog-title';
  const detail = element('p', description); detail.id = 'dialog-description';
  dialogContent.replaceChildren(heading, detail);
  dialog.showModal();
}

export async function startGame(scene) {
  const recovery = document.querySelector('#save-recovery');
  const recoveryButton = document.querySelector('#recovery-restore');
  recoveryButton.addEventListener('click', async () => {
    let recoverStorage, unlock;
    recoveryButton.disabled = true;
    try {
      const file = document.querySelector('#recovery-file').files[0];
      if (!file) throw new Error('Choose a backup file first.');
      if (file.size > MAX_BACKUP_BYTES) throw new Error('The backup exceeds the 100 MB limit.');
      const backup = await readBackup(await file.text());
      if (!window.confirm('Replace all current game progress and suggestion settings with this backup? This cannot be undone.')) return;
      unlock = await acquireSaveLock();
      recoverStorage = await openBrowserStorage();
      await recoverStorage.restore(backup.state, backup.settings);
      await recoverStorage.close(); recoverStorage = null;
      unlock(); unlock = null;
      window.location.reload();
    } catch (error) {
      status.textContent = `Unable to restore the backup: ${error.message}`;
      status.classList.add('game-status-error');
    } finally {
      if (recoverStorage) await recoverStorage.close();
      unlock?.();
      recoveryButton.disabled = false;
    }
  });
  let releaseLock;
  let storage;
  try {
    releaseLock = await acquireSaveLock();
    storage = await openBrowserStorage();
  } catch (error) {
    releaseLock?.();
    status.textContent = `Unable to open the game: ${error.message}`;
    status.classList.add('game-status-error');
    recovery.hidden = false;
    return;
  }
  window.addEventListener('pagehide', () => { void storage.close().then(releaseLock); }, { once: true });
  window.addEventListener('pageshow', (event) => { if (event.persisted) window.location.reload(); });

  let engine;
  let assistanceSettings;
  try {
    assistanceSettings = await storage.loadAssistance() ?? { mode: 'off', repeatedDraft: 0, fishingRecallMiss: 0 };
    if (!['off', 'gentle', 'standard'].includes(assistanceSettings.mode)
      || !Number.isSafeInteger(assistanceSettings.repeatedDraft) || assistanceSettings.repeatedDraft < 0
      || !Number.isSafeInteger(assistanceSettings.fishingRecallMiss) || assistanceSettings.fishingRecallMiss < 0) {
      throw new Error('The saved suggestion settings are invalid.');
    }
    engine = await KnowledgeDungeonEngine.open({
      storage,
      nowIso: () => new Date().toISOString(),
      newRoomId: () => crypto.randomUUID(),
      onListenerError: () => report('The game could not update its display. Reload to continue.', true),
    });
    if (engine.snapshot().activeStudySessionId) await engine.endStudySession(true);
    const saved = engine.snapshot();
    if (saved.session.world === 'dungeon' && saved.activeSubjectId) {
      await engine.activateSubject(saved.activeSubjectId);
    } else if (saved.session.world === 'fishing') {
      await engine.returnToVillage();
    }
  } catch (error) {
    await storage.close(); releaseLock();
    status.textContent = `Unable to load your save: ${error.message}`;
    status.classList.add('game-status-error');
    recovery.hidden = false;
    return;
  }

  let state = engine.snapshot();
  let navigation = null;
  let lastRoom = null;
  let floor = null;
  let busy = false;
  let fishing = null;
  let pendingJourney = null;
  let assistanceSaveError = null;
  let route = [];
  let restoring = false;
  const pendingVisits = new Set();
  const held = new Set();
  const tileSize = village.VILLAGE_MAP.tileSize;
  let villagePosition = {
    x: (village.VILLAGE_MAP.playerStart.x + 0.5) * tileSize,
    y: (village.VILLAGE_MAP.playerStart.y + 0.5) * tileSize,
  };
  const villagers = village.VILLAGE_MAP.npcs.map((npc) => {
    const wanderer = villageWorld.createVillageWanderer(npc);
    return { npc, wanderer, position: wanderer.position };
  });
  let nearbyKey = '';
  function report(message, error = false) {
    status.textContent = message;
    status.classList.toggle('game-status-error', error);
  }
  function subject() { return state.activeSubjectId ? state.subjects[state.activeSubjectId] : null; }
  function currentRoom() {
    const id = navigation?.snapshot().currentRoomId;
    return id ? subject()?.rooms[id] : null;
  }
  function checked(result) {
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  }
  async function advanceJourney(event) {
    const next = nextGuidedStep(state.session.questStep, event);
    if (next === state.session.questStep) return;
    try {
      await engine.setQuestStep(next);
      pendingJourney = null;
      render();
    } catch (error) {
      pendingJourney = { event, message: error.message };
      render();
    }
  }
  async function saveAssistance() {
    try {
      await storage.saveAssistance(assistanceSettings);
      assistanceSaveError = null;
    } catch (error) {
      assistanceSaveError = error.message;
    }
    render();
  }
  async function preserveJourney(action) {
    const previous = state.session.questStep;
    const playerClass = state.session.playerClass;
    const result = await action();
    if (playerClass && state.session.playerClass !== playerClass) await engine.selectArchetype(playerClass);
    if (state.session.questStep !== previous) await engine.setQuestStep(previous);
    return result;
  }
  async function perform(action) {
    if (restoring) return;
    if (busy) { report('Please wait for the current action to finish.'); return; }
    busy = true;
    try { await action(); }
    catch (error) {
      report(`Action failed: ${error.message}`, true);
      if (fishing) {
        let message = fishingHud.querySelector('.error');
        if (!message) { message = element('p', undefined, 'error'); message.setAttribute('role', 'alert'); fishingHud.append(message); }
        message.textContent = error.message;
      }
      if (dialog.open) {
        let message = dialogContent.querySelector('.error');
        if (!message) { message = element('p', undefined, 'error'); message.setAttribute('role', 'alert'); dialogContent.append(message); }
        message.textContent = error.message;
      }
    }
    finally { busy = false; }
  }
  function visit(roomId) {
    if (!roomId) return;
    const pending = engine.recordRoomVisit(roomId).catch((error) => { report(`Room visit not saved: ${error.message}`, true); });
    pendingVisits.add(pending);
    pending.finally(() => pendingVisits.delete(pending));
  }
  function backupDialog() {
    openDialog('Save and restore', 'Download a private backup of this browser’s game, including local attachments and suggestion settings. Restoring replaces the current save.');
    const pickerLabel = element('label', 'Choose a Little Haven backup');
    const picker = document.createElement('input'); picker.type = 'file'; picker.accept = '.json,application/json';
    pickerLabel.append(picker);
    const controls = element('div', undefined, 'game-buttons');
    controls.append(button('Download backup', () => perform(async () => {
      if (pendingJourney || assistanceSaveError) throw new Error('Retry the unsaved journey or suggestion changes before downloading.');
      await Promise.all([...pendingVisits]);
      const backup = await createBackup(engine.snapshot(), assistanceSettings);
      const url = URL.createObjectURL(new Blob([backup], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'little-haven-backup.json';
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      report('Backup downloaded. Keep it somewhere private.');
    }), 'primary'), button('Restore backup', () => perform(async () => {
      const file = picker.files[0];
      if (!file) throw new Error('Choose a backup file first.');
      if (file.size > MAX_BACKUP_BYTES) throw new Error('The backup exceeds the 100 MB limit.');
      const backup = await readBackup(await file.text());
      if (!window.confirm('Replace all current game progress and suggestion settings with this backup? This cannot be undone. Download a backup first if you want to keep the current save.')) return;
      await Promise.all([...pendingVisits]);
      await storage.restore(backup.state, backup.settings);
      restoring = true;
      dialog.close();
      report('Backup restored. Reloading your game.');
      await storage.close();
      releaseLock();
      window.location.reload();
    })), button('Close', () => dialog.close()));
    dialogContent.append(pickerLabel, controls);
  }
  function mountDungeon(preferredRoomId = null) {
    const active = subject();
    if (!active) return;
    route = [];
    navigation = dungeonNavigation.createDungeonNavigation(active.dungeon);
    if (preferredRoomId && active.rooms[preferredRoomId]) navigation.travelToRoom(preferredRoomId);
    const snapshot = navigation.snapshot();
    floor = snapshot.floorId;
    lastRoom = snapshot.currentRoomId;
    scene.showDungeon(navigation.map, snapshot);
    visit(lastRoom);
    render();
  }
  function showVillage() {
    navigation = null;
    route = [];
    held.clear();
    fishingHud.hidden = true;
    fishingHud.replaceChildren();
    scene.showVillage(engine.villageStructures(), villagers, villagePosition, tileSize);
    render();
  }
  function nearby() {
    return villageWorld.nearbyVillageTargets(villagePosition, engine.villageStructures(), villagers);
  }
  function updateNearby() {
    const targets = nearby();
    const key = targets.map((target) => `${target.kind}:${target.id}`).join('|');
    if (key === nearbyKey) return;
    locationStatus.textContent = targets.length ? `Nearby: ${targets.map((target) => target.label).join(', ')}.` : 'No nearby interactions.';
    render();
  }
  function drawMinimap() {
    const ctx = minimap.getContext('2d');
    const width = minimap.width, height = minimap.height;
    ctx.clearRect(0, 0, width, height);
    if (fishing) { minimap.hidden = true; return; }
    minimap.hidden = false;
    if (!navigation) {
      const scaleX = width / (village.VILLAGE_MAP.width * tileSize);
      const scaleY = height / (village.VILLAGE_MAP.height * tileSize);
      for (const structure of engine.villageStructures()) {
        if (!['portal-icon', 'training-gate', 'fishing-pond', 'keeper-tower'].includes(structure.type)) continue;
        ctx.fillStyle = structure.type === 'portal-icon' ? '#b67556' : '#739376';
        ctx.fillRect(structure.gridX * tileSize * scaleX, structure.gridY * tileSize * scaleY,
          Math.max(4, structure.width * tileSize * scaleX), Math.max(4, structure.height * tileSize * scaleY));
      }
      const keeper = villagers.find((item) => item.npc.id === 'keeper');
      if (keeper) { ctx.fillStyle = '#d09b4f'; ctx.fillRect(keeper.position.x * scaleX - 2, keeper.position.y * scaleY - 2, 5, 5); }
      const training = engine.villageStructures().find((item) => item.type === 'training-gate');
      const target = state.session.questStep === 'meet-keeper' ? keeper?.position
        : state.session.questStep === 'visit-training' && training
          ? { x: (training.gridX + training.width / 2) * tileSize, y: (training.gridY + training.height / 2) * tileSize }
          : null;
      if (target) {
        ctx.strokeStyle = '#b96635'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(target.x * scaleX, target.y * scaleY, 7, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = '#243f30';
      ctx.beginPath(); ctx.arc(villagePosition.x * scaleX, villagePosition.y * scaleY, 3.5, 0, Math.PI * 2); ctx.fill();
      return;
    }
    const map = navigation.map, visible = new Set(navigation.snapshot().visibleRoomIds);
    const bounds = map.bounds;
    const scale = Math.min((width - 16) / Math.max(1, bounds.maxX - bounds.minX),
      (height - 16) / Math.max(1, bounds.maxY - bounds.minY));
    const x = (n) => 8 + (n - bounds.minX) * scale, y = (n) => 8 + (n - bounds.minY) * scale;
    ctx.fillStyle = '#b7b69c';
    for (const corridor of map.corridors) {
      if (!visible.has(corridor.fromRoomId) || !visible.has(corridor.toRoomId)) continue;
      for (const point of corridor.pathTiles) ctx.fillRect(x(point.x), y(point.y), Math.max(1, scale), Math.max(1, scale));
    }
    for (const room of map.rooms) {
      if (!visible.has(room.roomId)) continue;
      ctx.fillStyle = room.status === 'ArtifactCollected' ? '#88a980' : '#d0bf9e';
      ctx.fillRect(x(room.gridX), y(room.gridY), room.width * scale, room.height * scale);
    }
    const position = navigation.snapshot().position;
    ctx.fillStyle = '#243f30'; ctx.beginPath();
    ctx.arc(x(position.x / map.tileSize), y(position.y / map.tileSize), 3.5, 0, Math.PI * 2); ctx.fill();
  }
  function interact(target) {
    perform(async () => {
      if (target.kind === 'npc') {
        const npc = villagers.find((item) => item.npc.id === target.id)?.npc;
        if (!npc) throw new Error('That villager is no longer nearby.');
        const lines = npc.id === 'keeper' && state.session.questStep === 'meet-keeper'
          ? ['You found me! Use Create subject to make your first dungeon, then follow the guided journey.']
          : npc.questDialogue?.[state.session.questStep] ?? npc.dialogue;
        if (npc.id === 'keeper') await advanceJourney('keeper');
        openDialog(npc.label, npc.greeting);
        for (const line of lines) dialogContent.append(element('p', line));
        dialogContent.append(button('Close', () => dialog.close()));
        return;
      }
      const step = state.session.questStep;
      const result = await preserveJourney(() => engine.interactVillageStructure(target.id));
      if (result.structure.type === 'training-gate' && step === 'visit-training') {
        await engine.returnToVillage();
        await advanceJourney('training');
        showVillage();
        openDialog('Training Grounds', 'The training dungeon is ready. Choose an archetype, then enter a subject portal to continue your journey.');
        dialogContent.append(button('Close', () => dialog.close()));
        return;
      }
      if (state.session.world === 'dungeon') {
        await advanceJourney('dungeon');
        mountDungeon(); report(`Entered ${result.structure.label}.`);
      } else if (result.structure.type === 'fishing-pond') {
        fishingSubjectDialog(result.structure.id);
      } else {
        openDialog(result.structure.label || 'Village', 'You found a place in the village.');
        dialogContent.append(element('p', 'Explore the village or use the adventure controls to create a subject and enter a dungeon.'),
          button('Close', () => dialog.close()));
      }
    });
  }
  function createSubjectDialog() {
    openDialog('Create a subject', 'Turn something you want to learn into a dungeon. You can add more topics as you explore.');
    const name = field('Subject name');
    const topic = field('First topic');
    name.input.required = true; topic.input.required = true;
    const form = element('form');
    form.append(name.wrapper, topic.wrapper);
    const controls = element('div', undefined, 'game-buttons');
    const submit = element('button', 'Create dungeon', 'primary'); submit.type = 'submit';
    controls.append(submit, button('Cancel', () => dialog.close()));
    form.append(controls); dialogContent.append(form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      perform(async () => {
        submit.disabled = true;
        try {
          if (Object.keys(state.subjects).length >= village.getDungeonPortalSlots().length) {
            throw new Error('All village portal slots are in use.');
          }
          const id = crypto.randomUUID();
          checked(await engine.createSubject({ dungeonId: id, subjectName: name.input.value.trim(),
            rootRoomId: crypto.randomUUID(), rootTopic: topic.input.value.trim(), nowIso: new Date().toISOString() }));
          if (state.session.questStep === 'create-subject') {
            await engine.returnToVillage();
            await advanceJourney('subject');
            dialog.close(); showVillage(); report('Subject created. Visit the Training Grounds next.');
            return;
          }
          const portal = engine.villageStructures().find((item) => item.subjectId === id);
          if (!portal) {
            dialog.close();
            report('Subject saved, but there is no free village portal for it.', true);
            return;
          }
          await preserveJourney(() => engine.interactVillageStructure(portal.id));
          await advanceJourney('dungeon');
          dialog.close(); mountDungeon(); report('Your dungeon is ready. Walk to explore.');
        } finally { submit.disabled = false; }
      });
    });
    name.input.focus();
  }
  function noteDialog(room) {
    openDialog(room.topic, 'Write your own note using the three headings. Confirm it when you are ready to clear this room.');
    const note = field('Your notes', room.noteText || 'Summary\n\nKey Points\n\nRecall Question\n', true);
    const checkLabel = element('label', undefined, 'check');
    const check = document.createElement('input'); check.type = 'checkbox';
    checkLabel.append(check, document.createTextNode('I confirm these are my own notes.'));
    const feedback = element('div', undefined, 'note-feedback');
    feedback.setAttribute('aria-live', 'polite');
    function updateFeedback() {
      const validation = notes.evaluateNoteValidation({
        noteText: note.input.value, manualConfirmed: check.checked, roomTopic: room.topic,
      });
      feedback.replaceChildren(element('p', `${validation.wordCount} words · ${validation.qualityBonus}/10 quality · ${validation.finalPass ? 'Ready to clear' : 'Draft'}`));
      if (validation.missingSections.length) feedback.append(element('p', `Missing sections: ${validation.missingSections.join(', ')}.`));
      if (!validation.manualConfirmed) feedback.append(element('p', 'Confirm your notes before clearing the room.'));
      if (validation.wordCount < notes.NOTE_BADGE_WORD_COUNT) feedback.append(element('p', `${notes.NOTE_BADGE_WORD_COUNT} words earns the writing badge; it is not required to clear.`));
      const rubric = element('details');
      rubric.append(element('summary', 'Quality feedback'));
      for (const criterion of validation.rubric) {
        rubric.append(element('p', `${criterion.criterion.replace(/([A-Z])/g, ' $1')}: ${criterion.score}/2. ${criterion.rationale}`));
      }
      feedback.append(rubric);
    }
    note.input.addEventListener('input', updateFeedback);
    check.addEventListener('change', updateFeedback);
    updateFeedback();
    const form = element('form'); form.append(note.wrapper, checkLabel, feedback);
    const controls = element('div', undefined, 'game-buttons');
    const submit = element('button', 'Save note', 'primary'); submit.type = 'submit';
    controls.append(submit, button('Close', () => dialog.close())); form.append(controls);
    dialogContent.append(form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      perform(async () => {
        submit.disabled = true;
        try {
          const wasDraft = state.subjects[state.activeSubjectId].rooms[room.roomId].state === 'NotesDrafted';
          const result = checked(await engine.submitNote({ roomId: room.roomId, noteText: note.input.value, manualConfirmed: check.checked }));
          dialog.close();
          if (result.kind === 'cleared') {
            await advanceJourney('cleared');
            try {
              checked(await engine.collectArtifact(room.roomId));
              report('Room cleared! Your artifact has been collected.');
            } catch (error) {
              report(`Note saved, but artifact collection failed: ${error.message}`, true);
            }
            const mapRoom = navigation.map.rooms.find((item) => item.roomId === room.roomId);
            if (mapRoom) mapRoom.status = state.subjects[state.activeSubjectId].rooms[room.roomId].state;
            scene.showDungeon(navigation.map, navigation.snapshot());
          } else {
            if (wasDraft) {
              assistanceSettings.repeatedDraft += 1;
              await saveAssistance();
            }
            const missing = result.validation.missingSections;
            const guidance = [
              missing.length ? `Missing sections: ${missing.join(', ')}.` : '',
              !result.validation.manualConfirmed ? 'Confirm your notes to clear the room.' : '',
            ].filter(Boolean).join(' ');
            report(`Draft saved. ${guidance}`);
          }
        } finally { submit.disabled = false; }
      });
    });
    note.input.focus();
  }
  function addTopicDialog(room) {
    openDialog('Add a topic', `Create a connected room under ${room.topic}.`);
    const topic = field('Topics (one per line)', '', true); topic.input.required = true;
    const form = element('form'); form.append(topic.wrapper);
    const controls = element('div', undefined, 'game-buttons');
    const submit = element('button', 'Add room', 'primary'); submit.type = 'submit';
    controls.append(submit, button('Cancel', () => dialog.close())); form.append(controls); dialogContent.append(form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      perform(async () => {
        const topics = topic.input.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
        if (!topics.length) throw new Error('Enter at least one topic.');
        const result = checked(await engine.dispatchGraph({ type: 'graph/children-add', payload: { parentRoomId: room.roomId, topics } }));
        dialog.close(); mountDungeon(room.roomId); report(`${result.createdRoomIds.length} ${result.createdRoomIds.length === 1 ? 'topic' : 'topics'} added to your dungeon.`);
      });
    });
    topic.input.focus();
  }
  function manageTopicDialog(room) {
    openDialog(`Manage ${room.topic}`, 'Edit tags and connections, or remove this room and any descendants that become unreachable.');
    const tags = field('Tags (comma-separated)', (room.tags ?? []).join(', '));
    const targetLabel = element('label', 'Other room');
    const target = document.createElement('select');
    for (const other of subject().dungeon.rooms.filter((item) => item.roomId !== room.roomId)) {
      const option = element('option', other.topic); option.value = other.roomId; target.append(option);
    }
    targetLabel.append(target);
    const relationLabel = element('label', 'Relationship');
    const relation = document.createElement('select');
    for (const name of ['related', 'prerequisite', 'analogy', 'depends_on']) {
      const option = element('option', name.replace('_', ' ')); option.value = name; relation.append(option);
    }
    relationLabel.append(relation);
    const connections = element('div');
    const edges = subject().dungeon.edges.filter((edge) => edge.fromRoomId === room.roomId || edge.toRoomId === room.roomId);
    connections.append(element('h3', 'Connections'));
    if (!edges.length) connections.append(element('p', 'No connections yet.'));
    for (const edge of edges) {
      const from = subject().rooms[edge.fromRoomId]?.topic ?? 'Unknown room';
      const to = subject().rooms[edge.toRoomId]?.topic ?? 'Unknown room';
      connections.append(element('p', `${from} → ${to} (${edge.relationType.replace('_', ' ')})`));
    }
    const controls = element('div', undefined, 'game-buttons');
    const changeGraph = (command, message) => perform(async () => {
      checked(await engine.dispatchGraph(command));
      dialog.close(); mountDungeon(room.roomId); report(message);
    });
    controls.append(button('Save tags', () => changeGraph({
      type: 'graph/tags-set', payload: { roomId: room.roomId, tags: tags.input.value.split(',').map((tag) => tag.trim()).filter(Boolean) },
    }, 'Tags saved.')));
    if (target.options.length) {
      controls.append(button('Link rooms', () => changeGraph({
        type: 'graph/cross-link-add', payload: { fromRoomId: room.roomId, toRoomId: target.value, relationType: relation.value },
      }, 'Rooms linked.')));
      if (room.roomId !== subject().dungeon.rootRoomId) {
        controls.append(button('Move under other room', () => changeGraph({
          type: 'graph/room-reparent', payload: { roomId: room.roomId, newParentRoomId: target.value },
        }, 'Room moved.')));
      }
    }
    if (room.roomId !== subject().dungeon.rootRoomId) {
      controls.append(button('Remove room', () => {
        if (window.confirm('Remove this room and any descendants that become unreachable? This cannot be undone.')) {
          changeGraph({ type: 'graph/room-remove', payload: { roomId: room.roomId } }, 'Room removed.');
        }
      }));
    }
    controls.append(button('Close', () => dialog.close()));
    dialogContent.append(tags.wrapper, connections, targetLabel, relationLabel, controls);
  }
  function archetypeDialog() {
    openDialog('Choose your archetype', 'Choose the study identity you would like to bring on your adventure.');
    for (const item of archetypes.PLAYER_CLASSES) {
      dialogContent.append(element('h3', item.name), element('p', item.description),
        button(state.session.playerClass === item.id ? `${item.name} selected` : `Choose ${item.name}`, () => perform(async () => {
          await engine.selectArchetype(item.id);
          await advanceJourney('archetype');
          dialog.close(); report(`${item.name} selected.`);
        })));
    }
    dialogContent.append(element('div', undefined, 'game-buttons'));
    dialogContent.lastChild.append(button('Close', () => dialog.close()));
  }
  function studyStatistics() {
    const subjects = Object.values(state.subjects).map((snapshot) => {
      const subjectId = snapshot.dungeon.dungeonId;
      const progression = state.progression[subjectId] ?? null;
      return {
        subjectId, subjectName: snapshot.dungeon.subjectName, snapshot, progression,
        events: statistics.readStatisticsEventLedgerFromFields(progression?.extraFields).events,
      };
    });
    return statistics.computeStatisticsSnapshot({ sessions: state.studySessions, subjects, now: new Date() });
  }
  function statisticsDialog() {
    const stats = studyStatistics();
    const totals = stats.totals;
    openDialog('Study journal', 'Your activity stays on this device. Open study sessions are not included in completed study time.');
    dialogContent.append(element('p', `${totals.sessionsCompleted} sessions · ${totals.studyTimeMinutes} minutes · ${totals.uniqueRoomsVisited} rooms visited`),
      element('p', `${totals.notesSubmitted} notes · ${totals.reviewsCompleted} reviews · ${totals.fishKept} fish kept · ${totals.xpEarned} XP`),
      element('p', `${totals.consecutiveStudyDayStreak} day study streak · ${totals.consecutiveReviewDayStreak} day review streak · ${totals.subjectsWithProvenMastery} subjects mastered`));
    for (const row of stats.subjects) {
      dialogContent.append(element('h3', row.subjectName),
        element('p', `${row.mastery.clearedRooms} of ${row.mastery.totalRooms} rooms cleared · ${row.review.reviewDueCount} reviews due · ${row.review.fullReviewPasses} full review passes`));
    }
    const history = element('details');
    history.append(element('summary', 'Recent sessions'));
    if (!stats.recentSessions.length) history.append(element('p', 'No study sessions yet.'));
    for (const session of stats.recentSessions) {
      history.append(element('p', `${session.subjectName} · ${new Date(session.startedAt).toLocaleString()} · ${session.studyMinutes === null ? 'In progress' : `${session.studyMinutes} minutes`} · ${session.roomsVisited} rooms`));
    }
    dialogContent.append(history);
    dialogContent.append(button('Close', () => dialog.close()));
  }
  function guidanceDialog() {
    openDialog('Study suggestions', 'Choose how much guidance to see. Suggestions use your local learning state and do not change it.');
    const label = element('label', 'Guidance');
    const select = document.createElement('select');
    for (const mode of ['off', 'gentle', 'standard']) {
      const option = element('option', mode[0].toUpperCase() + mode.slice(1)); option.value = mode; select.append(option);
    }
    select.value = assistanceSettings.mode;
    label.append(select);
    const output = element('div');
    const names = {
      'creator.missing-branch': 'Consider adding a topic below the root.',
      'creator.cross-link': 'Consider connecting related topics.',
      'scribe.missing-section': 'A note needs a required section.',
      'scribe.related-topic': 'Consider connecting your note to a related topic.',
      'scribe.rubric-hint': 'A note has room for improvement.',
      'archaeologist.due-room': 'A room is due for review.',
      'archaeologist.low-recall': 'Consider revisiting a room with low recall.',
      'fishing.navigation-after-miss': 'Revisit the topic from a missed fishing question.',
      'device.due-today': 'You have reviews due.',
    };
    function update() {
      output.replaceChildren();
      if (assistanceSaveError) {
        const warning = element('p', `Suggestion settings or history were not saved: ${assistanceSaveError}. Retry from the guided journey before reloading.`, 'error');
        warning.setAttribute('role', 'alert');
        output.append(warning);
      }
      const stats = studyStatistics();
      const result = assistance.rankAssistance({
        mode: select.value, signals: assistanceSettings, subjects: assistance.toAssistanceSubjects(Object.values(state.subjects)),
        nowIso: new Date().toISOString(), flagEnabled: true, study: {
          roomsCleared: stats.subjects.reduce((sum, item) => sum + item.roomsClearedAwarded, 0),
          notesSubmitted: stats.totals.notesSubmitted, reviewsCompleted: stats.totals.reviewsCompleted,
          activeDays: stats.totals.activeDays, fishKept: stats.totals.fishKept,
        }, ...(fishing?.lastMissedRoomId ? { fishing: {
          subjectId: fishing.context.subjectId, lastMissedRoomId: fishing.lastMissedRoomId,
          missedThisVisit: fishing.missedThisVisit,
        } } : {}),
      });
      if (!result.suggestions.length) output.append(element('p', select.value === 'off' ? 'Suggestions are off.' : 'No suggestions right now.'));
      for (const suggestion of result.suggestions) {
        const target = state.subjects[suggestion.action.subjectId];
        const room = target?.rooms[suggestion.action.roomId];
        output.append(element('p', `${names[suggestion.kind]}${target ? ` ${target.dungeon.subjectName}` : ''}${room ? ` · ${room.topic}` : ''}`));
        if (suggestion.action.detail) {
          const detail = target?.rooms[suggestion.action.detail]?.topic
            ?? suggestion.action.detail.replace(/([A-Z])/g, ' $1');
          output.append(element('p', `Focus: ${detail}`));
        }
        if (target && room) {
          output.append(button(`Visit ${room.topic}`, () => perform(async () => {
            const portal = engine.villageStructures().find((item) => item.subjectId === target.dungeon.dungeonId);
            if (!portal) throw new Error('This subject has no village portal.');
            if (fishing) {
              await engine.returnToVillage();
              fishing = null;
              showVillage();
            }
            await preserveJourney(() => engine.interactVillageStructure(portal.id));
            await advanceJourney('dungeon');
            dialog.close(); mountDungeon(room.roomId); report(`Arrived at ${room.topic}.`);
          })));
        }
      }
    }
    select.addEventListener('change', () => perform(async () => {
      assistanceSettings.mode = select.value;
      await saveAssistance();
      update();
    }));
    dialogContent.append(label, output, button('Close', () => dialog.close()));
    update();
  }
  async function reviewDialog(room) {
    const saved = checked(await engine.dispatchReview({ type: 'review/session-resume', payload: { roomId: room.roomId } }));
    openDialog(`Review: ${room.topic}`, 'Try to recall your notes before looking at them, then honestly rate your recall from 0 to 5.');
    dialog.dataset.review = 'true';
    if (saved.waitingForRoomId) dialogContent.append(element('p', 'Another room has a saved review. Saving this one will replace it.', 'error'));
    dialogContent.append(element('h3', 'Recall prompts'));
    for (const prompt of reviewPrompts(subject(), room)) dialogContent.append(element('p', prompt.text));
    dialogContent.append(element('p', room.sm2NextReviewDate
      ? `Next scheduled review: ${new Date(room.sm2NextReviewDate).toLocaleDateString()}.`
      : 'This room has not been scheduled yet.'));
    const details = element('details');
    details.append(element('summary', 'Show my notes'), element('p', room.noteText));
    const label = element('label', 'Recall rating');
    const select = document.createElement('select');
    ['0 — Complete blackout', '1 — Incorrect, remembered after seeing', '2 — Incorrect, but familiar',
      '3 — Correct with serious difficulty', '4 — Correct after hesitation', '5 — Perfect recall']
      .forEach((text, index) => { const option = element('option', text); option.value = String(index); select.append(option); });
    if (saved.session?.qualityRating !== null && saved.session?.qualityRating !== undefined) select.value = String(saved.session.qualityRating);
    label.append(select);
    const controls = element('div', undefined, 'game-buttons');
    controls.append(button('Complete review', () => perform(async () => {
      checked(await engine.dispatchReview({ type: 'review/pass-complete', payload: { roomId: room.roomId, qualityRating: Number(select.value) } }));
      await advanceJourney('reviewed');
      const next = subject().rooms[room.roomId].sm2NextReviewDate;
      dialog.close(); report(next ? `Review complete. Next review: ${new Date(next).toLocaleDateString()}.` : 'Review complete.');
    }), 'primary'), button('Save for later', () => perform(async () => {
      checked(await engine.dispatchReview({ type: 'review/session-save', payload: { roomId: room.roomId, qualityRating: Number(select.value) } }));
      dialog.close(); report('Review saved for later.');
    })), button('Discard review', () => perform(async () => {
      checked(await engine.dispatchReview({ type: 'review/session-discard', payload: { roomId: room.roomId } }));
      dialog.close(); report('Review discarded.');
    })));
    dialogContent.append(details, label, controls);
  }
  function mapDialog() {
    openDialog('Dungeon map', 'Teleport to a topic. Teleporting has a two-minute cooldown; you can always walk.');
    const list = element('div', undefined, 'game-list');
    for (const room of subject().dungeon.rooms) {
      list.append(button(room.topic, () => {
        const result = navigation.teleportToRoom(room.roomId, performance.now());
        if (!result.accepted) {
          report(`Teleport available in ${Math.ceil(result.remainingMs / 1000)} seconds.`, true);
          let message = dialogContent.querySelector('.error');
          if (!message) { message = element('p', undefined, 'error'); dialogContent.append(message); }
          message.textContent = `Teleport available in ${Math.ceil(result.remainingMs / 1000)} seconds.`;
          return;
        }
        const next = navigation.snapshot();
        floor = next.floorId; lastRoom = next.currentRoomId;
        scene.showDungeon(navigation.map, next); visit(lastRoom); render();
        dialog.close(); report('Arrived at your selected room.');
      }));
    }
    dialogContent.append(list, button('Close', () => dialog.close()));
  }
  function progressDialog() {
    const progress = state.progression[state.activeSubjectId];
    openDialog('Your progress', `${progress.rank} · ${progress.xpTotal} XP · ${progress.roomsCleared} rooms cleared · ${progress.reviewPasses} review passes`);
    dialogContent.append(element('h3', 'Badges'), element('p', progress.badges.join(', ') || 'No badges yet.'),
      element('h3', 'Achievements'), element('p', state.achievements.join(', ') || 'No achievements yet.'),
      element('h3', 'Artifacts'), element('p', `${progress.collectedNotes.length} collected`),
      element('h3', 'Fish collection'), element('p', progress.fishCollection.map((fish) => fish.name).join(', ') || 'No fish yet.'),
      element('h3', 'Inventory'));
    for (const artifact of progress.collectedNotes) {
      dialogContent.append(button(`Read ${artifact.topic}`, () => {
        dialog.close();
        openDialog(artifact.topic, 'Your collected artifact');
        const text = element('pre', artifact.artifactMarkdown); text.className = 'artifact-text';
        dialogContent.append(text, button('Back to progress', () => { dialog.close(); progressDialog(); }));
      }));
    }
    if (!progress.inventory.length) dialogContent.append(element('p', 'Your inventory is empty.'));
    for (const item of progress.inventory) {
      const row = element('div', undefined, 'game-buttons');
      row.append(element('p', `${item.name} · ${item.rarity}`));
      if (item.equipSlot) {
        row.append(button(item.equipped ? 'Unequip' : 'Equip', () => perform(async () => {
          const changed = item.equipped ? await engine.unequipItem(item.id) : await engine.equipItem(item.id);
          if (!changed) throw new Error('This item could not be changed.');
          dialog.close(); progressDialog(); report('Equipment updated.');
        })));
      }
      dialogContent.append(row);
    }
    dialogContent.append(button('Close', () => dialog.close()));
  }
  function attachmentsDialog(room, refresh = false) {
    const description = 'Add local images up to 5 MB. They stay in this browser; external links are never fetched.';
    if (refresh) {
      const heading = element('h2', 'Room attachments'); heading.id = 'dialog-title';
      const detail = element('p', description); detail.id = 'dialog-description';
      dialogContent.replaceChildren(heading, detail);
    }
    else openDialog('Room attachments', description);
    for (const attachment of room.attachments) {
      const row = element('div', undefined, 'game-buttons');
      const info = element('div');
      info.append(element('p', `${attachment.fileName} · ${attachment.sourceType}`));
      if (attachment.sourceType === 'external') {
        info.append(element('p', attachment.externalUrl));
      } else {
        const bytes = state.attachmentBytes[attachment.attachmentId];
        if (bytes) {
          const url = URL.createObjectURL(new Blob([bytes], { type: attachment.mimeType }));
          const image = element('img');
          image.src = url; image.alt = attachment.altText || attachment.fileName;
          image.className = 'attachment-preview';
          image.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
          image.addEventListener('error', () => URL.revokeObjectURL(url), { once: true });
          dialog.addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
          info.append(image);
        } else info.append(element('p', 'The saved image data is unavailable.', 'error'));
      }
      row.append(info,
        button('Remove', () => perform(async () => {
          checked(await engine.dispatchEncounter({ type: 'encounter/attachment-remove', payload: { roomId: room.roomId, attachmentId: attachment.attachmentId } }));
          attachmentsDialog(subject().rooms[room.roomId], true); report('Attachment removed.');
        })));
      dialogContent.append(row);
    }
    const picker = document.createElement('input'); picker.type = 'file'; picker.accept = 'image/*';
    const external = field('External image URL (recorded only; never loaded)');
    dialogContent.append(picker, external.wrapper, element('div', undefined, 'game-buttons'));
    const controls = dialogContent.lastChild;
    controls.append(button('Add image', () => perform(async () => {
      const file = picker.files[0];
      if (!file || !file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) throw new Error('Choose an image no larger than 5 MB.');
      checked(await engine.dispatchEncounter({ type: 'encounter/attachment-add', payload: { roomId: room.roomId, file } }));
      attachmentsDialog(subject().rooms[room.roomId], true); report('Image attached.');
    }), 'primary'), button('Add external link', () => perform(async () => {
      checked(await engine.dispatchEncounter({ type: 'encounter/attachment-add-external', payload: { roomId: room.roomId, url: external.input.value } }));
      attachmentsDialog(subject().rooms[room.roomId], true); report('External link recorded.');
    })), button('Close', () => dialog.close()));
  }
  function fishingSubjectDialog(pondId) {
    openDialog('Fishing pond', 'Choose a subject with at least one cleared room to bring your learning to the pond.');
    const subjects = Object.values(state.subjects);
    if (!subjects.length) dialogContent.append(element('p', 'Create a subject and clear a room before fishing.'));
    const list = element('div', undefined, 'game-list');
    for (const candidate of subjects) {
      list.append(button(candidate.dungeon.subjectName, () => perform(async () => {
        const cleared = Object.values(candidate.rooms).some((room) => room.validationState.finalPass);
        if (!cleared) throw new Error('Clear a room in this subject before fishing.');
        const begun = checked(await engine.dispatchFishing({ type: 'fishing/session-begin', payload: {
          pondId, subjectId: candidate.dungeon.dungeonId, subjectName: candidate.dungeon.subjectName,
        } }));
        if (!begun.eligible) throw new Error('Clear a room in this subject before fishing.');
        fishing = {
          context: { subjectId: begun.context.subjectId, subjectName: begun.context.subjectName, roomId: begun.context.roomId },
          machine: fishingState.createFishingState({ viewport: { width: 800, height: 600 }, nowMs: performance.now(), eligible: true }),
          rng: fishingState.createFishingSessionRng(new Date().toISOString().slice(0, 10), state.session.playerClass ?? 'scholar'),
          ready: null, failed: false, lastMissedRoomId: null, missedThisVisit: 0, autoHook: false,
        };
        dialog.close();
        held.clear();
        scene.showFishing(fishing.machine);
        renderFishing();
        fishingHud.scrollIntoView({ block: 'nearest' });
        fishingHud.querySelector('button.primary')?.focus({ preventScroll: true });
      })));
    }
    dialogContent.append(list, button('Close', () => dialog.close()));
  }
  function fishingEvent(type) {
    const result = fishingState.reduceFishing(fishing.machine, { type, nowMs: performance.now() }, fishing.rng);
    if (!result.accepted) throw new Error(`Fishing action unavailable: ${result.refusal}.`);
    fishing.machine = result.state;
    scene.updateFishing(fishing.machine, performance.now());
    return result;
  }
  function renderFishing() {
    if (!fishing) return;
    const focused = fishingHud.contains(document.activeElement) ? document.activeElement.textContent : null;
    worldHud.hidden = true;
    drawMinimap();
    const { machine, ready } = fishing;
    const hints = { idle: 'Start charging, then cast.', powering: 'Choose when to cast.', casting: 'Casting…',
      waiting: 'Waiting for a bite…', biting: 'A bite! Set the hook.', reeling: 'Reeling in…',
      caught: 'Your catch is ready.', missed: 'The fish got away.' };
    actions.replaceChildren();
    movement.hidden = true;
    const panel = element('section', undefined, 'fishing-panel');
    panel.setAttribute('aria-label', 'Fishing controls');
    panel.append(element('h3', 'Fisher’s Rest'),
      element('p', `Fishing for ${fishing.context.subjectName} · ${hints[machine.phase]}`));
    if (assistanceSaveError) {
      const warning = element('p', `Suggestion history was not saved: ${assistanceSaveError}. Retry from the guided journey before reloading.`, 'error');
      warning.setAttribute('role', 'alert');
      panel.append(warning);
    }
    fishingHud.hidden = false;
    fishingHud.replaceChildren(panel);
    content.replaceChildren();
    const controls = element('div', undefined, 'game-buttons');
    if (fishing.failed) {
      panel.append(element('p', 'Fishing stopped because an action failed. Return to the village and try again.', 'error'));
    } else if (machine.phase === 'idle') {
      const autoLabel = element('label', undefined, 'check');
      const auto = document.createElement('input'); auto.type = 'checkbox'; auto.checked = fishing.autoHook;
      auto.addEventListener('change', () => { fishing.autoHook = auto.checked; });
      autoLabel.append(auto, document.createTextNode(' Auto-hook bites (no reaction timer)'));
      panel.append(autoLabel);
      controls.append(button('Start charging', () => { fishingEvent('begin-power'); renderFishing(); }, 'primary'));
      controls.append(button('Suggestions', guidanceDialog));
    } else if (machine.phase === 'powering') {
      panel.append(element('p', `Cast power: ${Math.round(machine.power * 100)}%`, 'fish-power'));
      controls.append(button('Cast line', () => { fishingEvent('release'); renderFishing(); }, 'primary'));
    } else if (machine.phase === 'biting') {
      controls.append(button('Set the hook!', setHook, 'primary'));
    } else if (machine.phase === 'missed') {
      controls.append(button('Try again', () => { fishingEvent('reset'); fishing.ready = null; renderFishing(); }, 'primary'));
    } else if (machine.phase === 'caught' && ready) {
      panel.append(element('p', `You caught ${ready.catalogEntry.name}!`));
      if (ready.recall) {
        panel.append(element('p', ready.recall.prompt.text));
        const answer = field('Your answer', '', true); panel.append(answer.wrapper);
        const notes = element('details');
        notes.append(element('summary', 'Show my notes'), element('p', state.subjects[fishing.context.subjectId].rooms[ready.recall.roomId].noteText));
        panel.append(notes);
        for (const [label, kind] of [['I recalled it', 'answered-correct'], ['I could not recall', 'answered-incorrect']]) {
          controls.append(button(label, () => finishCatch({ kind, roomId: ready.recall.roomId })));
        }
      } else {
        controls.append(button('Keep without recall', () => finishCatch({ kind: 'kept-without-recall' })));
      }
      controls.append(button('Release fish', () => finishCatch(null)));
    }
    controls.append(button('Return to village', () => perform(async () => {
      await engine.returnToVillage(); fishing = null; showVillage(); report('Back in the village.');
    })));
    panel.append(controls);
    if (focused !== null) {
      const next = [...fishingHud.querySelectorAll('button')].find((item) => item.textContent === focused)
        ?? fishingHud.querySelector('button.primary, button');
      next?.focus({ preventScroll: true });
    }
  }
  function setHook() {
    perform(async () => {
        fishingEvent('hook');
        renderFishing();
        try {
          const result = checked(await engine.dispatchFishing({ type: 'fishing/bite-resolve', payload: {
            subject: fishing.context, castNumber: fishing.machine.castNumber,
            resolution: 'hooked', catalogId: fishing.machine.candidate.id,
          } }));
          fishing.ready = result.catch;
        } catch (error) {
          fishing.failed = true;
          renderFishing();
          throw error;
        }
        renderFishing();
    });
  }
  function finishCatch(recall) {
    perform(async () => {
      const { context, machine } = fishing;
      const payload = { subject: context, castNumber: machine.castNumber, catalogId: machine.candidate.id };
      if (recall) checked(await engine.dispatchFishing({ type: 'fishing/catch-keep', payload: { ...payload, recall } }));
      else checked(await engine.dispatchFishing({ type: 'fishing/catch-release', payload }));
      if (recall?.kind === 'answered-incorrect') {
        fishing.lastMissedRoomId = recall.roomId;
        fishing.missedThisVisit += 1;
        assistanceSettings.fishingRecallMiss += 1;
        await saveAssistance();
      }
      fishingEvent('reset'); fishing.ready = null; renderFishing();
      report(recall?.kind === 'answered-correct' || recall?.kind === 'kept-without-recall'
        ? 'Fish kept.' : 'The fish returned to the water.');
    });
  }
  function tickFishing() {
    if (!fishing || fishing.failed) return;
    if (fishing.autoHook && fishing.machine.phase === 'biting' && !busy) { setHook(); return; }
    const old = fishing.machine.phase;
    const result = fishingState.reduceFishing(fishing.machine, { type: 'tick', nowMs: performance.now() }, fishing.rng);
    fishing.machine = result.state;
    scene.updateFishing(fishing.machine, performance.now());
    if (old === 'powering' && fishing.machine.phase === 'powering') {
      const label = fishingHud.querySelector('.fish-power');
      if (label) label.textContent = `Cast power: ${Math.round(fishing.machine.power * 100)}%`;
    }
    if (old === fishing.machine.phase) return;
    document.querySelector('#fishing-status').textContent = ({
      idle: 'Ready to cast.', powering: 'Charging.', casting: 'Casting.', waiting: 'Waiting for a bite.',
      biting: 'A bite! Set the hook.', reeling: 'Reeling in.', caught: 'Your catch is ready.', missed: 'The fish got away.',
    })[fishing.machine.phase];
    if (fishing.machine.phase === 'waiting') {
      const session = fishing, machine = fishing.machine, context = fishing.context;
      engine.dispatchFishing({ type: 'fishing/cast-complete', payload: {
        subject: context, castNumber: machine.castNumber, catalogId: machine.candidate.id, fishDirection: machine.fishDirection,
      } }).then(checked).catch((error) => { if (fishing === session) { fishing.failed = true; report(`Fishing failed: ${error.message}`, true); renderFishing(); } });
    } else if (fishing.machine.phase === 'missed') {
      const session = fishing, machine = fishing.machine, context = fishing.context;
      engine.dispatchFishing({ type: 'fishing/bite-resolve', payload: {
        subject: context, castNumber: machine.castNumber, resolution: 'missed',
      } }).then(checked).catch((error) => { if (fishing === session) { fishing.failed = true; report(`Fishing failed: ${error.message}`, true); renderFishing(); } });
    }
    renderFishing();
  }
  function render() {
    const focused = document.activeElement;
    const regions = [actions, content, questGuide, worldHud];
    const region = regions.find((item) => item.contains(focused));
    const identity = region && focused.matches('button, select') ? {
      text: focused.textContent, tag: focused.tagName,
      index: [...region.querySelectorAll(focused.tagName)].filter((item) => item.textContent === focused.textContent).indexOf(focused),
    } : null;
    renderContent();
    if (identity && !dialog.open) {
      const candidates = [...region.querySelectorAll(identity.tag)].filter((item) => item.textContent === identity.text);
      candidates[identity.index]?.focus({ preventScroll: true });
    }
  }
  function renderContent() {
    actions.replaceChildren(); content.replaceChildren();
    const [questTitle, questDescription] = QUEST_GUIDE[state.session.questStep];
    questGuide.replaceChildren(element('div', '✦  GUIDED JOURNEY', 'section-kicker'),
      element('h3', questTitle), element('p', questDescription));
    if (pendingJourney) {
      const warning = element('p', `Journey progress was not saved: ${pendingJourney.message}. Retry before reloading; any completed action remains saved.`, 'error');
      warning.setAttribute('role', 'alert');
      questGuide.append(warning, button('Retry journey save', () => perform(() => advanceJourney(pendingJourney.event))));
    }
    if (assistanceSaveError) {
      const warning = element('p', `Suggestion settings or history were not saved: ${assistanceSaveError}. Your gameplay action is unaffected. Retry before reloading.`, 'error');
      warning.setAttribute('role', 'alert');
      questGuide.append(warning, button('Retry suggestion save', () => perform(saveAssistance)));
    }
    if (state.session.questStep === 'intro') {
      questGuide.append(button('Begin journey', () => perform(() => advanceJourney('begin')), 'primary'));
    }
    if (state.session.questStep === 'create-subject' && Object.keys(state.subjects).length) {
      questGuide.append(button('Use an existing subject', () => perform(() => advanceJourney('subject'))));
    }
    if (fishing) { renderFishing(); return; }
    worldHud.hidden = false;
    worldHud.replaceChildren(element('p', `✦ ${questTitle}`));
    if (route.length) worldHud.append(button('Stop walking', () => { route = []; render(); report('Stopped walking.'); }));
    if (['meet-keeper', 'visit-training'].includes(state.session.questStep) && !navigation) {
      worldHud.append(element('p', 'Your destination is circled on the map.'));
    }
    drawMinimap();
    const active = subject();
    const playing = state.session.world === 'dungeon' && active && navigation;
    movement.hidden = false;
    if (!playing) {
      const pond = engine.villageStructures().find((item) => item.type === 'fishing-pond');
      actions.append(button('Start tutorial', () => perform(async () => {
        await preserveJourney(() => engine.startTutorial());
        if (state.session.questStep === 'visit-training') {
          await engine.returnToVillage();
          await advanceJourney('training');
          showVillage(); report('Training dungeon prepared. Choose an archetype next.');
          return;
        }
        await advanceJourney('dungeon');
        mountDungeon(); report('Welcome! Walk through the dungeon and open a room to write a note.');
      }), 'primary'), button('Create subject', createSubjectDialog), button('Archetype', archetypeDialog),
      button('Journal', statisticsDialog), button('Suggestions', guidanceDialog), button('Save and restore', backupDialog));
      if (pond) actions.append(button('Go fishing', () => fishingSubjectDialog(pond.id)));
      const list = element('div', undefined, 'game-list');
      const portals = engine.villageStructures().filter((item) => item.type === 'portal-icon');
      for (const portal of portals) {
        list.append(button(`Enter ${portal.label}`, () => perform(async () => {
          await preserveJourney(() => engine.interactVillageStructure(portal.id));
          await advanceJourney('dungeon');
          mountDungeon(); report('Walk through your dungeon to explore its rooms.');
        })));
      }
      content.append(list);
      const targets = nearby();
      nearbyKey = targets.map((target) => `${target.kind}:${target.id}`).join('|');
      const panel = element('div', undefined, 'game-room');
      const text = element('div');
      text.append(element('h3', 'The village'), element('p', 'Walk with WASD or the arrow keys. Nearby places and people appear here.'));
      panel.append(text);
      if (targets.length) {
        const buttons = element('div', undefined, 'game-buttons');
        const sceneButtons = element('div', undefined, 'game-buttons');
        for (const target of targets) {
          const label = `${target.kind === 'npc' ? 'Talk to' : 'Visit'} ${target.label}`;
          buttons.append(button(label, () => interact(target)));
          sceneButtons.append(button(label, () => interact(target)));
        }
        worldHud.append(sceneButtons);
        panel.append(buttons);
      }
      content.append(panel);
      return;
    }
    actions.append(button('Map', mapDialog), button('Progress', progressDialog), button('Save and restore', backupDialog), button('Return to village', () => perform(async () => {
      await engine.returnToVillage(); showVillage(); report('Back in the clearing. Your progress is saved on this browser.');
    })));
    const phaseLabel = element('label', 'Study phase', 'phase-selector');
    const phase = document.createElement('select');
    for (const [value, label] of [['creator', 'Creator · map topics'], ['scribe', 'Scribe · write notes'], ['archaeologist', 'Archaeologist · review']]) {
      const option = element('option', label); option.value = value; option.selected = state.session.phase === value; phase.append(option);
    }
    phase.addEventListener('change', () => perform(async () => {
      try {
        await engine.setPhase(phase.value);
        report(`Study phase changed to ${state.session.phase}.`);
      } finally { phase.value = state.session.phase; }
    }));
    phaseLabel.append(phase); actions.append(phaseLabel);
    const room = currentRoom();
    const panel = element('div', undefined, 'game-room');
    const text = element('div');
    const progress = state.progression[state.activeSubjectId];
    text.append(element('h3', room?.topic ?? 'Dungeon corridor'),
      element('p', `${active.dungeon.subjectName} · ${progress.rank} · ${progress.xpTotal} XP${room ? ` · ${room.validationState.finalPass ? 'Cleared' : 'Not yet cleared'}` : ''}`));
    panel.append(text);
    if (room) {
      const buttons = element('div', undefined, 'game-buttons');
      buttons.append(button(room.validationState.finalPass ? 'Edit note' : 'Write note', () => perform(async () => {
        await advanceJourney('encounter');
        noteDialog(room);
      }), 'primary'),
        button('Add topic', () => addTopicDialog(room)), button('Manage topic', () => manageTopicDialog(room)),
        button('Attachments', () => attachmentsDialog(room)));
      if (room.validationState.finalPass) buttons.append(button('Review', () => perform(() => reviewDialog(room))));
      const sceneButtons = element('div', undefined, 'game-buttons');
      sceneButtons.append(button(room.validationState.finalPass ? 'Edit note' : 'Write note', () => perform(async () => {
        await advanceJourney('encounter'); noteDialog(room);
      })));
      if (room.validationState.finalPass) sceneButtons.append(button('Review', () => perform(() => reviewDialog(room))));
      worldHud.append(element('p', room.topic), sceneButtons);
      const snapshot = navigation.snapshot();
      if (snapshot.portalUpRoomId === room.roomId || snapshot.portalDownRoomIds.includes(room.roomId)) {
        buttons.append(button('Change floor', () => {
          navigation.changeFloor(room.roomId);
          const next = navigation.snapshot(); floor = next.floorId; lastRoom = next.currentRoomId;
          scene.showDungeon(navigation.map, next); visit(lastRoom); render();
        }));
      }
      panel.append(buttons);
    }
    content.append(panel);
  }
  engine.subscribe((next) => { state = next; render(); });
  function walkTo(point) {
    if (dialog.open || busy || fishing) return;
    held.clear();
    if (navigation) {
      const snapshot = navigation.snapshot();
      const path = dungeonRoute(navigation.map, snapshot.visibleRoomIds, snapshot.position, point);
      if (!path) { route = []; render(); report('That place cannot be reached on this floor.', true); return; }
      route = path;
    } else {
      if (point.x < 0 || point.y < 0 || point.x > village.VILLAGE_MAP.width * tileSize || point.y > village.VILLAGE_MAP.height * tileSize) {
        route = []; render(); report('Choose a place inside the village.', true); return;
      }
      route = [point];
    }
    report('Walking to your destination.');
    render();
  }
  scene.onGroundClick(walkTo);
  const keyMap = { arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right' };
  window.addEventListener('keydown', (event) => {
    const key = keyMap[event.key.toLowerCase()];
    if (dialog.open || fishing || event.ctrlKey || event.metaKey || event.altKey
      || /INPUT|TEXTAREA|SELECT|BUTTON|A/.test(document.activeElement?.tagName)
      || document.activeElement?.isContentEditable) return;
    if (event.key.toLowerCase() === 'e' && !navigation) {
      const target = nearby()[0]; if (target) { event.preventDefault(); interact(target); }
      return;
    }
    if (!key) return;
    event.preventDefault(); if (route.length) { route = []; render(); } held.add(key);
  });
  window.addEventListener('keyup', (event) => { const key = keyMap[event.key.toLowerCase()]; if (key) held.delete(key); });
  window.addEventListener('blur', () => held.clear());
  for (const control of movement.querySelectorAll('[data-move]')) {
    control.addEventListener('pointerdown', (event) => {
      event.preventDefault(); if (route.length) { route = []; render(); } control.setPointerCapture(event.pointerId); held.add(control.dataset.move);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      control.addEventListener(name, () => held.delete(control.dataset.move));
    }
    control.addEventListener('click', (event) => {
      if (event.detail !== 0 || fishing || dialog.open || busy) return;
      const current = navigation ? navigation.snapshot().position : villagePosition;
      const direction = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[control.dataset.move];
      const stepSize = navigation ? navigation.map.tileSize : tileSize;
      walkTo({ x: current.x + direction[0] * stepSize, y: current.y + direction[1] * stepSize });
    });
  }
  dialog.addEventListener('close', () => {
    held.clear();
    if (dialog.open || restoring || !dialogOpener) return;
    const { element: original, region, tag, text } = dialogOpener;
    const replacement = region && [...region.querySelectorAll(tag)].find((item) => item.textContent === text);
    (original?.isConnected ? original : replacement ?? actions.querySelector('button'))?.focus({ preventScroll: true });
    dialogOpener = null;
  });
  dialog.addEventListener('cancel', (event) => {
    if (dialog.dataset.review) {
      event.preventDefault();
      let message = dialogContent.querySelector('.error');
      if (!message) { message = element('p', undefined, 'error'); dialogContent.append(message); }
      message.setAttribute('role', 'alert');
      message.textContent = 'Save or discard this review before leaving.';
    }
  });
  scene.onTick((delta) => {
    if (restoring) return;
    if (fishing) { tickFishing(); return; }
    if (!navigation && !dialog.open) {
      for (const villager of villagers) {
        villager.wanderer = villageWorld.stepVillageNpc(villager.wanderer, villager.npc, delta, Math.random);
        villager.position = villager.wanderer.position;
        scene.moveVillageNpc(villager.npc.id, villager.position, tileSize);
      }
      updateNearby();
    }
    if (dialog.open || busy || (!held.size && !route.length)) return;
    let direction = { x: Number(held.has('right')) - Number(held.has('left')),
      y: Number(held.has('down')) - Number(held.has('up')) };
    let elapsed = delta;
    if (!held.size && route.length) {
      const position = navigation ? navigation.snapshot().position : villagePosition;
      let step = movementStep(position, route[0], navigation ? world.DUNGEON_PLAYER_SPEED : village.PLAYER_SPEED, delta);
      while (!step && route.length) {
        route.shift();
        if (route.length) step = movementStep(position, route[0], navigation ? world.DUNGEON_PLAYER_SPEED : village.PLAYER_SPEED, delta);
      }
      if (!step) { render(); report('Arrived at your destination.'); return; }
      direction = step.direction; elapsed = step.delta;
    }
    if (!navigation) {
      villagePosition = villageWorld.stepVillagePlayer(villagePosition, direction, elapsed);
      scene.moveVillagePlayer(villagePosition, tileSize);
      drawMinimap();
      updateNearby();
      return;
    }
    const before = navigation.snapshot().position;
    const next = navigation.move(direction, elapsed);
    if (route.length && elapsed > 0 && Math.hypot(next.position.x - before.x, next.position.y - before.y) < 0.01) {
      route = []; render(); report('The way is blocked. Choose another destination.', true);
    }
    drawMinimap();
    if (next.floorId !== floor) { floor = next.floorId; scene.showDungeon(navigation.map, next); }
    else scene.movePlayer(next.position, navigation.map.tileSize);
    if (next.currentRoomId !== lastRoom) {
      lastRoom = next.currentRoomId; visit(lastRoom); render();
      locationStatus.textContent = currentRoom() ? `Entered ${currentRoom().topic}.` : 'Dungeon corridor.';
    }
  });
  if (state.session.world === 'dungeon' && subject()) mountDungeon();
  else showVillage();
  report('Your progress is saved locally in this browser.');
}
