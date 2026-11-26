export type StudyActivityPayload = {
  eventId: string;
  activityType: 'quest_detail';
  contextId: number;
  durationSecs: number;
  occurredAt: number;
  dateKey: string;
};

export function createStudyActivityEventId(now = Date.now(), random = Math.random()) {
  return `activity-${now.toString(36)}-${random.toString(36).slice(2, 12)}`;
}
