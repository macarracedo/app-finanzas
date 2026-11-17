import { useMemo } from 'react';
import { useDirectory, useExternalPayers } from '../../data';
import { useSession } from '../../session';
import type { LedgerMovementL2L3 } from '../../types';

export interface PayerInfo {
  name: string;
  photoURL: string;
  kind: 'user' | 'external_person' | 'association_direct';
}

/** Resolves payer / creator names from the public directory and the external payers catalog. */
export function usePeople() {
  const { perms } = useSession();
  const directory = useDirectory();
  const externals = useExternalPayers(perms.canManagePayers || perms.canVerifyPayers);
  return useMemo(() => {
    const extById = new Map(externals.data.map((e) => [e.id, e]));
    const userName = (uid: string) => directory.byId.get(uid)?.displayName ?? '';
    const payer = (m: Pick<LedgerMovementL2L3, 'payerType' | 'payerId'>): PayerInfo | null => {
      if (m.payerType === 'association_direct' || !m.payerId) return null;
      if (m.payerType === 'user') {
        const d = directory.byId.get(m.payerId);
        return { name: d?.displayName ?? '', photoURL: d?.photoURL ?? '', kind: 'user' };
      }
      return { name: extById.get(m.payerId)?.name ?? '', photoURL: '', kind: 'external_person' };
    };
    return { directory, externals, extById, userName, payer };
  }, [directory, externals]);
}
