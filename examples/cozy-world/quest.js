export const QUEST_GUIDE = {
  intro: ['A new adventure', 'Begin the guided journey, or explore freely at your own pace.'],
  'meet-keeper': ['Meet the Keeper', 'Find the Keeper of Knowledge in the village and talk to them.'],
  'create-subject': ['Create a subject', 'Create a subject and its first topic using the Create subject button.'],
  'visit-training': ['Visit the Training Grounds', 'Walk to the Training Grounds and visit the gate, or use Start tutorial.'],
  'pick-archetype': ['Choose an archetype', 'Choose Scholar, Cartographer, or Archivist using the Archetype button.'],
  'enter-dungeon': ['Enter a dungeon', 'Enter one of your subject portals.'],
  'clear-room': ['Explore a room', 'Open the note editor in a dungeon room to begin its encounter.'],
  'write-note': ['Write a note', 'Write and confirm a note with Summary, Key Points, and Recall Question sections.'],
  'review-artifact': ['Review an artifact', 'Clear every room in the subject, then complete a review of a cleared room.'],
  complete: ['Journey complete', 'You have learned the basics. Keep exploring, reviewing, and fishing.'],
};

const transitions = {
  intro: { begin: 'meet-keeper' },
  'meet-keeper': { keeper: 'create-subject' },
  'create-subject': { subject: 'visit-training' },
  'visit-training': { training: 'pick-archetype' },
  'pick-archetype': { archetype: 'enter-dungeon' },
  'enter-dungeon': { dungeon: 'clear-room' },
  'clear-room': { encounter: 'write-note' },
  'write-note': { cleared: 'review-artifact' },
  'review-artifact': { reviewed: 'complete' },
};

export function nextGuidedStep(step, event) {
  return transitions[step]?.[event] ?? step;
}
