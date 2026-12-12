import { review } from '../../src/index.ts';

export function reviewPrompts(snapshot, room) {
  const relatedIds = new Set(snapshot.dungeon.edges.flatMap((edge) => {
    if (edge.fromRoomId === room.roomId) return [edge.toRoomId];
    if (edge.toRoomId === room.roomId) return [edge.fromRoomId];
    return [];
  }));
  return review.generateSelfCheckPrompts({
    roomId: room.roomId,
    roomTopic: room.topic,
    subjectName: snapshot.dungeon.subjectName,
    relatedTopics: [...relatedIds].map((id) => snapshot.rooms[id]?.topic).filter(Boolean),
    noteHeadings: review.extractMarkdownHeadings(room.noteText),
  });
}
