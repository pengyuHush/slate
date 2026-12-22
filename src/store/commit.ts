import type { Db } from '../domain/types';
import { saveDb } from '../lib/db';

// Serialise the entire read-modify-write, including durable publication, not just the file write.
export function makeCommit(read: () => Db, publish: (db: Db) => void, fail: (message:string) => void) {
  let tail = Promise.resolve();
  return function commit<T>(apply: (draft: Db) => T | Promise<T>, after?: (value:T) => void): Promise<T> {
    const task = tail.then(async () => {
      const before = read();
      const snapshot = JSON.stringify(before);
      const draft: Db = JSON.parse(snapshot);
      const value = await apply(draft);
      if (JSON.stringify(draft) !== snapshot) {
        draft.revision++;
        try {
          await saveDb(draft);
        } catch (error) {
          fail(error instanceof Error ? error.message : '本地写入失败');
          throw error;
        }
        publish(draft);
      }
      after?.(value);
      return value;
    });
    tail = task.then(() => undefined, () => undefined);
    return task;
  };
}
