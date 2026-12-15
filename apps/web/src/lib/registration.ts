import { useEffect, useState } from 'react';
import { api } from './api';

/** Whether a new company can register on this installation. Undefined until the answer is there. */
export function useRegistrationOpen(): boolean | undefined {
  const [open, setOpen] = useState<boolean>();
  useEffect(() => {
    api<{ open: boolean }>('/auth/registration')
      .then((r) => setOpen(r.open))
      // The API still refuses when it is closed.
      .catch(() => setOpen(true));
  }, []);
  return open;
}
