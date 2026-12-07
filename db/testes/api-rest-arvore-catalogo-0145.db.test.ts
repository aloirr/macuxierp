/**
 * Migração 0145 — Remoção do recurso REST `catalogo` da matriz fechada de escopos/eventos da API REST v1
 * (árvore de catálogo embutida em `/v1/produtos`; tabela `cadastros.catalogo_no` preservada):
 * - limpeza de `catalogo:*` em credencial existente (mista e exclusiva → fallback `produtos:ler`);
 * - limpeza de `cadastros.catalogo_no.alterado@v1` em webhook existente (misto e exclusivo → fallback `cadastros.produto.alterado@v1`);
 * - recusa de novos escopos `catalogo:*` e evento `cadastros.catalogo_no.alterado@v1` pelas constraints;
 * - espelhamento legado (`cadastros.entrada_credencial_inserir_api`) sem `catalogo:*` (24 escopos F2);
 * - preservação da tabela `cadastros.catalogo_no` e reexecução idempotente da 0145.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { rodarScript } from '../src/psql.ts';
import {
  consultar,
  criarBancoDeTeste,
  executar,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  recusaDetalhada,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0145 = fileURLToPath(
  new URL('../migrations/0145_api_rest_embutir_arvore_catalogo.sql', import.meta.url),
);

const HMAC_1 = `decode('${'11'.repeat(32)}', 'hex')`;
const HMAC_2 = `decode('${'22'.repeat(32)}', 'hex')`;
const HMAC_3 = `decode('${'33'.repeat(32)}', 'hex')`;
const HMAC_4 = `decode('${'44'.repeat(32)}', 'hex')`;
const CIF_1 = `decode('${'aa'.repeat(36)}', 'hex')`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — API REST sem recurso catalogo (0145)', () => {
  it('sanitiza credenciais e webhooks legados, recusa novos catalogo:*, preserva catalogo_no e é idempotente', () => {
    const antes145 = pastaComMigracoesAntesDe('0145');
    const banco = criarBancoDeTeste();
    try {
      migrar(banco.conexao, { pasta: antes145.pasta, oficiais: false });
      const t = novoTenant('cat0145');
      const credMista = randomUUID();
      const credSoCat = randomUUID();
      const credSemCat = randomUUID();
      const whMisto = randomUUID();
      const whSoCat = randomUUID();

      executar(
        banco.conexao,
        `${fixturePlataforma(t)}
         INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel)
         VALUES ('${t.id}', 'LIN-0145', 'Linha Preservada 0145', 1);

         INSERT INTO plataforma.api_credencial (
           id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos
         ) VALUES (
           '${credMista}', '${t.id}', 'cat-mista-0145', 'Cred Mista 0145', ${HMAC_1}, 'mxe_1451',
           ARRAY['clientes:ler', 'catalogo:ler', 'catalogo:escrever', 'produtos:ler']::text[]
         );

         INSERT INTO plataforma.api_credencial (
           id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos
         ) VALUES (
           '${credSoCat}', '${t.id}', 'cat-so-0145', 'Cred So Catalogo 0145', ${HMAC_2}, 'mxe_1452',
           ARRAY['catalogo:ler', 'catalogo:lote', 'catalogo:webhook']::text[]
         );

         INSERT INTO plataforma.api_credencial (
           id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos
         ) VALUES (
           '${credSemCat}', '${t.id}', 'cat-sem-0145', 'Cred Sem Catalogo 0145', ${HMAC_3}, 'mxe_1453',
           ARRAY['pedidos:ler', 'notas-fiscais:ler']::text[]
         );

         INSERT INTO plataforma.api_webhook (
           id, tenant_id, credencial_id, url, eventos, segredo_cifrado
         ) VALUES (
           '${whMisto}', '${t.id}', '${credMista}', 'https://api.parceiro.teste/wh-misto-0145',
           ARRAY['cadastros.cliente.alterado@v1', 'cadastros.catalogo_no.alterado@v1']::text[],
           ${CIF_1}
         );

         INSERT INTO plataforma.api_webhook (
           id, tenant_id, credencial_id, url, eventos, segredo_cifrado
         ) VALUES (
           '${whSoCat}', '${t.id}', '${credSoCat}', 'https://api.parceiro.teste/wh-so-cat-0145',
           ARRAY['cadastros.catalogo_no.alterado@v1']::text[],
           ${CIF_1}
         );`,
      );

      const aplicadas = migrar(banco.conexao, { oficiais: false });
      expect(aplicadas.some((n) => n.startsWith('0145_'))).toBe(true);

      // 1. Credenciais sanitizadas (mista, exclusiva com fallback produtos:ler e intocada)
      const creds = consultar<{ id: string; escopos: string[] }>(
        banco.conexao,
        `SELECT id, escopos FROM plataforma.api_credencial
          WHERE id IN ('${credMista}', '${credSoCat}', '${credSemCat}')
          ORDER BY conector_id`,
      );
      expect(creds).toEqual([
        { id: credMista, escopos: ['clientes:ler', 'produtos:ler'] },
        { id: credSemCat, escopos: ['pedidos:ler', 'notas-fiscais:ler'] },
        { id: credSoCat, escopos: ['produtos:ler'] },
      ]);

      // 2. Webhooks sanitizados (misto e exclusivo com fallback cadastros.produto.alterado@v1)
      const whs = consultar<{ id: string; eventos: string[] }>(
        banco.conexao,
        `SELECT id, eventos FROM plataforma.api_webhook
          WHERE id IN ('${whMisto}', '${whSoCat}')
          ORDER BY url`,
      );
      expect(whs).toEqual([
        { id: whMisto, eventos: ['cadastros.cliente.alterado@v1'] },
        { id: whSoCat, eventos: ['cadastros.produto.alterado@v1'] },
      ]);

      // 3. Novos escopos catalogo:* recusados por api_escopos_validos e CHECK api_credencial_escopos_ck
      for (const escopo of ['catalogo:ler', 'catalogo:escrever', 'catalogo:lote', 'catalogo:webhook', 'catalogo:excluir']) {
        const [v] = consultar<{ ok: boolean }>(
          banco.conexao,
          `SELECT plataforma.api_escopos_validos(ARRAY['${escopo}']::text[]) AS ok`,
        );
        expect(v?.ok).toBe(false);

        recusaDetalhada(
          banco.conexao,
          `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
           VALUES ('${t.id}', 'inv-${randomUUID().slice(0, 8)}', 'Inv ${randomUUID().slice(0, 8)}', ${HMAC_4}, 'mxe_1459', ARRAY['${escopo}']::text[]);`,
          '23514',
          /api_credencial_escopos_ck/,
        );
      }

      // 4. Evento cadastros.catalogo_no.alterado@v1 recusado por api_eventos_validos e CHECK api_webhook_eventos_ck
      const [evCat] = consultar<{ ok: boolean }>(
        banco.conexao,
        `SELECT plataforma.api_eventos_validos(ARRAY['cadastros.catalogo_no.alterado@v1']::text[]) AS ok`,
      );
      expect(evCat?.ok).toBe(false);

      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.api_webhook (tenant_id, credencial_id, url, eventos, segredo_cifrado)
         VALUES ('${t.id}', '${credMista}', 'https://api.parceiro.teste/wh-inv-0145', ARRAY['cadastros.catalogo_no.alterado@v1']::text[], ${CIF_1});`,
        '23514',
        /api_webhook_eventos_ck/,
      );

      // 5. Espelhamento legado em cadastros.entrada_credencial grava 24 escopos F2 sem catalogo:*
      const idLegadoNovo = randomUUID();
      executar(
        banco.conexao,
        `INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, nome
         ) VALUES (
           '${idLegadoNovo}', '${t.id}', 'legado-pos-0145', ${HMAC_4}, 'mxe_1454', 'Legado Pos 0145'
         );`,
      );
      const [espelhada] = consultar<{ qtd: number; tem_catalogo: boolean }>(
        banco.conexao,
        `SELECT cardinality(escopos)::int AS qtd,
                EXISTS (SELECT 1 FROM unnest(escopos) AS e WHERE e LIKE 'catalogo:%') AS tem_catalogo
           FROM plataforma.api_credencial WHERE id = '${idLegadoNovo}'`,
      );
      expect(espelhada).toEqual({ qtd: 24, tem_catalogo: false });

      // 6. Tabela cadastros.catalogo_no continua intacta com o registro preservado
      const [no] = consultar<{ codigo: string; nome: string }>(
        banco.conexao,
        `SELECT codigo, nome FROM cadastros.catalogo_no WHERE tenant_id = '${t.id}' AND codigo = 'LIN-0145'`,
      );
      expect(no).toEqual({ codigo: 'LIN-0145', nome: 'Linha Preservada 0145' });

      // 7. Reexecução idempotente da 0145 não lança erro e preserva estado sanitizado
      rodarScript(banco.conexao, readFileSync(MIGRACAO_0145, 'utf8'), { transacao: true });

      const credsApos = consultar<{ id: string; escopos: string[] }>(
        banco.conexao,
        `SELECT id, escopos FROM plataforma.api_credencial
          WHERE id IN ('${credMista}', '${credSoCat}', '${credSemCat}')
          ORDER BY conector_id`,
      );
      expect(credsApos).toEqual(creds);

      const whsApos = consultar<{ id: string; eventos: string[] }>(
        banco.conexao,
        `SELECT id, eventos FROM plataforma.api_webhook
          WHERE id IN ('${whMisto}', '${whSoCat}')
          ORDER BY url`,
      );
      expect(whsApos).toEqual(whs);
    } finally {
      banco.remover();
      antes145.remover();
    }
  });
});
