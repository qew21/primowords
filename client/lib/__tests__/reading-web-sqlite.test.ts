import { openAppDatabaseAsync } from '../web-sqlite';
import { openDatabaseAsync, deleteDatabaseAsync } from 'expo-sqlite';

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(async () => ({ closeAsync: jest.fn() })),
  deleteDatabaseAsync: jest.fn(),
}));

test('a post-migration browser opens the book library using multi-tab storage', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{ getItem:()=> 'complete' }});
  try {
    await openAppDatabaseAsync('reading-library-v1.db');
    expect(openDatabaseAsync).toHaveBeenCalledWith('reading-library-v1.db',{enableMultiTabSupport:true});
    expect(deleteDatabaseAsync).not.toHaveBeenCalled();
    await expect(openAppDatabaseAsync('invalid-db')).rejects.toThrow('尚未加入');
  } finally {
    if (original) Object.defineProperty(globalThis,'localStorage',original);
    else Reflect.deleteProperty(globalThis,'localStorage');
  }
});
