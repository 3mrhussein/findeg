import { users } from '../src/schema/identity';
import { auditLog } from '../src/schema/platform';
import type { Db } from '../src/connection';
import { prepareSeedData, ensureParents } from './helpers';

import auditLogData from './data/audit_log.json';

export async function seedSystem(db: Db) {
  console.log('🌱 Seeding System Domain...');

  // Level 1: Audit Logs (Immutable actor snapshot scalar — no outgoing FK from platform)
  if (auditLogData.length > 0) {
    console.log('  - Seeding Audit Logs...');
    if (auditLogData.some((l) => l.adminUserId)) {
      await ensureParents(db, [{ table: users, name: '"identity"."users"' }]);
    }
    await db.insert(auditLog).values(prepareSeedData(auditLog, auditLogData));
  }
}
