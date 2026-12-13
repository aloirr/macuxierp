import { describe, expect, it } from 'vitest';
import { configDefaults } from 'vitest/config';
import nextConfig from '../../next.config';
import vitestConfig from '../../vitest.config';

describe('3A-03: configuração do Vitest e Next standalone', () => {
  it('vitest.config exclui **/.next/** preservando configDefaults.exclude e restringe include a src/**', () => {
    const exclude = vitestConfig.test?.exclude ?? [];
    for (const padrao of configDefaults.exclude) {
      expect(exclude).toContain(padrao);
    }
    expect(exclude).toContain('**/.next/**');
    expect(vitestConfig.test?.include).toEqual(['src/**/*.test.{ts,tsx}']);
  });

  it('next.config define pageExtensions padrão e exclui arquivos de teste do standalone tracing', () => {
    expect(nextConfig.pageExtensions).toEqual(['tsx', 'ts', 'jsx', 'js']);
    const excludes = nextConfig.outputFileTracingExcludes?.['**'] ?? [];
    expect(excludes).toContain('**/*.test.*');
    expect(excludes).toContain('**/*.spec.*');
  });
});
