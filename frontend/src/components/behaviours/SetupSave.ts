import { useCallback, useEffect, useRef, useState } from 'react';
import { reasonOf } from '../../services/behaviour-setup';
import { reportSaveError } from '../../services/common/error-notification.service';

/** Runs one save at a time, and keeps the reason when it fails. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const running = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  /** Gives true when the save worked. */
  const run = useCallback(async (save: () => Promise<void>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await save();
      return true;
    } catch (saveError) {
      if (mounted.current) setError(reasonOf(saveError));
      else reportSaveError('the behaviours', saveError);
      return false;
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  return { busy, error, run, clearError: useCallback(() => setError(null), []) };
}
