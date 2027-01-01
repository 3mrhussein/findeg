import { defineConfig } from 'vitest/config';
import { integrationTest } from '../configs/vitest/integration';

export default defineConfig({
  test: integrationTest,
});
