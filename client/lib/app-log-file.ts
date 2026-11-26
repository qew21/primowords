export function appendPersistentAppLog(line: string) {
  void line;
}

export async function exportPersistentAppLogs(): Promise<string | null> {
  throw new Error('Log export is only available in the Android app.');
}
