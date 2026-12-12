type Listener = (message: string) => void;

const listeners = new Set<Listener>();

export function subscribeToErrors(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function showError(message: string) {
  listeners.forEach(listener => listener(message));
}

export function reportSaveError(item: string, error: unknown) {
  const message = `Studio could not save ${item}. Check your connection and try again.`;
  console.error(message, error);
  showError(message);
}

export function reportImportError(item: string, error: unknown, reason = 'Check the file and try again.') {
  console.error(`Could not import ${item}.`, error);
  showError(`Studio could not import ${item}. ${reason}`);
}
