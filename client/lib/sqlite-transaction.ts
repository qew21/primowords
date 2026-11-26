import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Run an atomic SQLite transaction on every Expo platform.
 *
 * Expo SQLite's Web implementation supports `withTransactionAsync` but rejects
 * `withExclusiveTransactionAsync`. Web callers must serialize their operations
 * on the same database connection because the Web transaction helper itself is
 * not exclusive.
 */
export async function withPlatformTransactionAsync(
  database: SQLiteDatabase,
  operation: (transaction: SQLiteDatabase) => Promise<void>,
): Promise<void> {
  if (Platform.OS === 'web') {
    await database.withTransactionAsync(() => operation(database));
    return;
  }

  await database.withExclusiveTransactionAsync((transaction) => operation(transaction));
}
