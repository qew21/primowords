import { openMigratedDatabase } from '../lib/web-sqlite';
export { LegacyDatabaseBusyError } from '../lib/web-sqlite';
export const openStoryDatabaseAsync = () => openMigratedDatabase('story-ai-v2.db', 'debug-story-ai-v1.db');
