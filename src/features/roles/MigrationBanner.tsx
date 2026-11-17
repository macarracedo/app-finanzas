import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorMessage, useSession } from '../../session';
import { Alert, Button, ErrorText } from '../../ui';
import { BUILT_IN_ROLES } from '../../lib/permissionCatalog';
import type { Role, UserDoc } from '../../types';
import { migrateToRoles, needsMigration } from './service';

/** Offers to create the built-in roles and to move old profiles to the role model. */
export function MigrationBanner({ users, roles }: { users: UserDoc[]; roles: Role[] }) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  const ids = new Set(roles.map((r) => r.id));
  const missingRoles = BUILT_IN_ROLES.some((r) => !ids.has(r.id));
  const pending = users.filter((u) => needsMigration(u) && perms.canManageUser(u)).length;
  if (done !== null) return <div style={{ marginBottom: 16 }}><Alert tone="success">{t('roles.migrateDone', { count: done })}</Alert></div>;
  if (!missingRoles && pending === 0) return null;

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setDone(await migrateToRoles(t, roles, users, (u) => perms.canManageUser(u)));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <Alert tone="warning" icon="upgrade">
        <strong className="ui">{t('roles.migrateTitle')}</strong>
        <div>{pending > 0 ? t('roles.migrateText', { count: pending }) : t('roles.migrateTextSeed')}</div>
        <div style={{ marginTop: 8 }}>
          <Button variant="filled" small icon="upgrade" disabled={busy} onClick={() => void run()}>
            {t('roles.migrate')}
          </Button>
        </div>
        <ErrorText message={error} />
      </Alert>
    </div>
  );
}
