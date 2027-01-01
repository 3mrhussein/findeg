import { defineConfig } from 'drizzle-kit';
import env from '@findeg/env/database';

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema/platform/*.ts',
    './src/schema/identity/*.ts',
    './src/schema/catalog/*.ts',
    './src/schema/partners/*.ts',
    './src/schema/school-lists/*.ts',
    './src/schema/pricing/*.ts',
    './src/schema/orders/*.ts',
    './src/schema/inventory/*.ts',
    './src/schema/payments/*.ts',
    './src/schema/*.ts',
  ],
  schemaFilter: [
    'public',
    'platform',
    'identity',
    'catalog',
    'partners',
    'school_lists',
    'pricing',
    'orders',
    'inventory',
    'payments',
  ],
  out: './migrations',
  dbCredentials: {
    url: env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
