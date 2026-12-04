#!/usr/bin/env node
/**
 * Gerador e verificador determinístico da especificação OpenAPI 3.1.0 da API REST Central
 * (`packages/platform-sdk/openapi/v1.openapi.json`, ADR 0027 §8, RF-INF-10).
 *
 * Uso:
 *   pnpm openapi:gerar                                                             # regenera o artefato versionado
 *   pnpm openapi:verificar                                                         # falha com exit 1 se houver divergência (trava de drift no CI)
 *   node --experimental-transform-types scripts/gerar-openapi.mjs [--verificar]    # execução direta via Node
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destino = join(raiz, 'packages', 'platform-sdk', 'openapi', 'v1.openapi.json');
const verificar = process.argv.includes('--verificar');

// Resolve imports relativos sem extensão dentro de packages/platform-sdk/src para o strip-types nativo do Node 24.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      const base = dirname(fileURLToPath(context.parentURL));
      const candidatoTs = resolve(base, `${specifier}.ts`);
      if (existsSync(candidatoTs)) {
        return { url: pathToFileURL(candidatoTs).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { gerarOpenApiV1, serializarOpenApiV1, etagOpenApiV1 } = await import(
  pathToFileURL(join(raiz, 'packages', 'platform-sdk', 'src', 'openapi-v1.ts')).href
);

const esperado = serializarOpenApiV1(gerarOpenApiV1());
const etag = etagOpenApiV1(esperado);

if (verificar) {
  if (!existsSync(destino)) {
    console.error(`ERRO: artefato ausente em ${destino}. Rode "pnpm openapi:gerar".`);
    process.exit(1);
  }
  const atual = readFileSync(destino, 'utf8');
  if (atual !== esperado) {
    console.error('ERRO: packages/platform-sdk/openapi/v1.openapi.json está desatualizado (drift). Rode "pnpm openapi:gerar".');
    process.exit(1);
  }
  console.log(`OK: v1.openapi.json sincronizado (${esperado.length} bytes, ETag ${etag}).`);
  process.exit(0);
}

mkdirSync(dirname(destino), { recursive: true });
writeFileSync(destino, esperado, 'utf8');
console.log(`Gerado: packages/platform-sdk/openapi/v1.openapi.json (${esperado.length} bytes, ETag ${etag}).`);
