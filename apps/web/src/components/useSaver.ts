import { ApiFailure, messageOf } from '../api.ts';
import { useNotify } from './ui.tsx';

export type Saver = (work: Promise<unknown>, done: string) => Promise<boolean>;
/** Saves, shows the result on the page and says so. After a conflict it shows the newer value, so it can be judged before trying again. */
export function useSaver(reload: () => Promise<void>): Saver {
  const notify = useNotify();
  return async (work, done) => {
    try { await work; await reload(); notify({ message: done }); return true; } catch (e) {
      const newer = e instanceof ApiFailure && e.status === 409;
      if (newer) await reload();
      notify({ message: newer ? 'Someone else changed this first, so yours was not saved. Their value is shown now.' : messageOf(e), bad: true });
      return false;
    }
  };
}
