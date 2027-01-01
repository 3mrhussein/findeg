import { defineConfig } from 'drizzle-kit';
import env from '@findeg/env/database';

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema/identity/*.ts',
    './src/schema/catalog/*.ts',
    './src/schema/orders/*.ts',
    './src/schema/pricing/*.ts',
    './src/schema/payments/*.ts',
    './src/schema/inventory/*.ts',
    './src/schema/partners/*.ts',
    './src/schema/school-lists/*.ts',
    './src/schema/platform/*.ts',
    './src/schema/*.ts',
  ],
  schemaFilter: [
    'public',
    'identity',
    'catalog',
    'orders',
    'pricing',
    'payments',
    'inventory',
    'partners',
    'school_lists',
    'platform',
  ],
  out: './migrations',
  dbCredentials: {
    url: env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
