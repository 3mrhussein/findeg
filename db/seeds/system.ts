import { products } from '../src/schema/catalog';
import { users } from '../src/schema/identity';
import { auditLog, searchLogs } from '../src/schema/platform';
import type { Db } from '../src/connection';
import { prepareSeedData, ensureParents } from './helpers';

import auditLogData from './data/audit_log.json';
import searchLogsData from './data/search_logs.json';

export async function seedSystem(db: Db) {
  console.log('🌱 Seeding System Domain...');

  // Level 1: Audit Logs (Depends on Identity Users)
  if (auditLogData.length > 0) {
    console.log('  - Seeding Audit Logs...');
    if (auditLogData.some((l) => l.adminUserId)) {
      await ensureParents(db, [{ table: users, name: '"identity"."users"' }]);
    }
    await db.insert(auditLog).values(prepareSeedData(auditLog, auditLogData));
  }

  // Level 2: Search Logs (Depends on Identity Users and Catalog Products)
  if (searchLogsData.length > 0) {
    console.log('  - Seeding Search Logs...');
    await ensureParents(db, [
      { table: users, name: '"identity"."users"' },
      { table: products, name: '"catalog"."products"' },
    ]);
    await db.insert(searchLogs).values(prepareSeedData(searchLogs, searchLogsData));
  }
}
