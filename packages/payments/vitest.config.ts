import { defineConfig } from 'vitest/config';
import { nodeTest } from '../../configs/vitest/defaults';

export default defineConfig({ test: { ...nodeTest, passWithNoTests: true } });
