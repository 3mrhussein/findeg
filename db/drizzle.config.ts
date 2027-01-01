import { defineConfig } from 'drizzle-kit';
import env from '@findeg/env/database';

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema/identity/*.ts',
    './src/schema/catalog/*.ts',
    './src/schema/orders/*.ts',
    './src/schema/pricing/*.ts',
    './src/schema/inventory/*.ts',
    './src/schema/school-engine/*.ts',
    './src/schema/system/*.ts',
    './src/schema/*.ts',
  ],
  schemaFilter: [
    'public',
    'identity',
    'catalog',
    'orders',
    'pricing',
    'inventory',
    'school_engine',
    'system',
  ],
  out: './migrations',
  dbCredentials: {
    url: env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
