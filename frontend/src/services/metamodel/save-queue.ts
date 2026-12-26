/** The running or last save of each object, by ID. It never rejects. */
export type PendingSaves = Map<string, Promise<void>>;

/** Runs a save after the earlier saves of the same object. Rejects when the save fails. */
export function queueSave<T>(pendingSaves: PendingSaves, id: string, save: () => Promise<T>): Promise<T> {
  const previous = pendingSaves.get(id);
  const saved = previous ? previous.then(save, save) : save();
  const settled: Promise<void> = saved.then(() => {}, () => {}).then(() => {
    if (pendingSaves.get(id) === settled) pendingSaves.delete(id);
  });
  pendingSaves.set(id, settled);
  return saved;
}

export interface ChangeToSave<T> {
  /** The object in memory now. Not set when it is gone. */
  read: () => T | undefined;
  write: (next: T) => void;
  send: (next: T) => Promise<unknown>;
  /** Makes the changed object and leaves its input as it is. Gives its input back when there is nothing to change. */
  change: (current: T) => T;
}

export interface SavedChange<T> {
  before: T;
  after: T;
}

/**
 * Saves a change, and puts it in memory when the server has it. When the user
 * edits the object during the save, the change is made again on the edited
 * object, so neither of the two is lost.
 */
export async function saveChange<T>({ read, write, send, change }: ChangeToSave<T>): Promise<SavedChange<T>> {
  let before = read();
  if (before === undefined) throw new Error('Studio cannot find what you changed any more. Open the page again.');
  for (;;) {
    // Edits can change the object in place, so its text shows them and its identity does not.
    const text = JSON.stringify(before);
    const after = change(before);
    if (after === before) return { before, after };
    await send(after);
    const now = read();
    if (now === undefined) return { before, after };
    if (JSON.stringify(now) === text) {
      write(after);
      return { before, after };
    }
    before = now;
  }
}
