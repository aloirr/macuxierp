/**
 * Testes DB da migração 0129 (Frente B — Cadastros):
 * - Tabela oficial de bairros IBGE (`cadastros.bairro`) com carga oficial, RLS/somente leitura e busca por município;
 * - IBGE completo (`codigo_uf`, `codigo_municipio`) em `cadastros.cliente_endereco` com backfill, trigger de sincronização
 *   e índice único `(tenant_id, cliente_id, tipo) WHERE deleted_at IS NULL` para os 3 tipos ('principal', 'cobranca', 'entrega');
 * - Caixa Master diretamente em `cadastros.produto` (`caixa_master_unidade`, `caixa_master_quantidade`, `caixa_master_ean`),
 *   constraints de coerência e migração automática a partir de `cadastros.produto_unidade`;
 * - Coluna `unidade` NOT NULL em `cadastros.tabela_preco_item` (backfill + trigger) e nova chave única
 *   `(tenant_id, tabela_preco_id, filial_id, produto_id, unidade)` permitindo 2 registros distintos (UN e CX) para o mesmo produto;
 * - Remoção dos escopos `enderecos:*` e evento `cadastros.cliente_endereco.alterado@v1` da matriz fechada REST;
 * - Reexecução idempotente da 0129.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { rodarScript } from '../src/psql.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0129 = fileURLToPath(
  new URL('../migrations/0129_cadastros_ibge_caixa_master_preco_unidade.sql', import.meta.url),
);
const A = novoTenant('frente-b-0129-a');
const B = novoTenant('frente-b-0129-b');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Frente B IBGE, Caixa Master e Preço por Unidade (0129)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao);
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixturePlataforma(B));
  });

  afterAll(() => banco?.remover());

  it('carrega bairros oficiais do IBGE com leitura por todo tenant e bloqueio de escrita pela aplicação', () => {
    const manaus = consultar<{ codigo: string; nome: string; uf_codigo: string }>(
      banco.conexao,
      `SELECT codigo, nome, uf_codigo FROM cadastros.bairro WHERE municipio_codigo = '1302603' ORDER BY codigo LIMIT 3`,
      { papel: 'macuxierp_app', tenant: A.id },
    );
    expect(manaus.length).toBe(3);
    expect(manaus[0]).toMatchObject({ codigo: '1302603001', nome: 'Centro', uf_codigo: '13' });

    // Município sem malha de bairros no IBGE retorna lista vazia (front libera digitação livre)
    const semMalha = consultar<{ codigo: string }>(
      banco.conexao,
      `SELECT codigo FROM cadastros.bairro WHERE municipio_codigo = '1300029'`,
      { papel: 'macuxierp_app', tenant: A.id },
    );
    expect(semMalha).toEqual([]);

    // Aplicação não grava na tabela oficial
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.bairro (codigo, nome, municipio_codigo, uf_codigo, vigencia_inicio, versao_id)
       VALUES ('1302603999', 'Fake', '1302603', '13', '2026-12-05', gen_random_uuid());`,
      '42501',
      /permission denied/i,
      { papel: 'macuxierp_app', tenant: A.id },
    );
  });

  it('sincroniza codigo_uf/codigo_municipio em cliente_endereco e garante 1 ativo por tipo (principal, cobranca, entrega)', () => {
    const filialId = randomUUID();
    const clienteId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao)
       VALUES ('${filialId}', '${A.id}', '11222333000181', 'Filial Matriz', '3', 'Av. Eduardo Ribeiro', '100', 'Centro', '1302603', 'AM', '69010001', true);
       INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id)
       VALUES ('${clienteId}', '${A.id}', 'PJ', '22333444000105', '9', 'Cliente Teste IBGE', '${filialId}');`,
    );

    // Inserção informando apenas municipio_ibge deriva codigo_municipio e codigo_uf automaticamente
    executar(
      banco.conexao,
      `INSERT INTO cadastros.cliente_endereco (tenant_id, cliente_id, tipo, logradouro, numero, bairro, municipio_ibge, uf, cep)
       VALUES ('${A.id}', '${clienteId}', 'principal', 'Rua Principal', '10', 'Centro', '1302603', 'AM', '69010001');
       INSERT INTO cadastros.cliente_endereco (tenant_id, cliente_id, tipo, logradouro, numero, bairro, codigo_uf, codigo_municipio, municipio_ibge, uf, cep)
       VALUES ('${A.id}', '${clienteId}', 'cobranca', 'Rua Cobranca', '20', 'Adrianópolis', '13', '1302603', '1302603', 'AM', '69057000');
       INSERT INTO cadastros.cliente_endereco (tenant_id, cliente_id, tipo, logradouro, numero, bairro, codigo_municipio, uf, cep)
       VALUES ('${A.id}', '${clienteId}', 'entrega', 'Rua Entrega', '30', 'Distrito Industrial', '1302603', 'AM', '69075000');`,
      { papel: 'macuxierp_app', tenant: A.id },
    );

    const ends = consultar<{ tipo: string; codigo_uf: string; codigo_municipio: string; municipio_ibge: string }>(
      banco.conexao,
      `SELECT tipo, codigo_uf, codigo_municipio, municipio_ibge
         FROM cadastros.cliente_endereco
        WHERE cliente_id = '${clienteId}' AND deleted_at IS NULL
        ORDER BY tipo`,
      { papel: 'macuxierp_app', tenant: A.id },
    );
    expect(ends).toEqual([
      { tipo: 'cobranca', codigo_uf: '13', codigo_municipio: '1302603', municipio_ibge: '1302603' },
      { tipo: 'entrega', codigo_uf: '13', codigo_municipio: '1302603', municipio_ibge: '1302603' },
      { tipo: 'principal', codigo_uf: '13', codigo_municipio: '1302603', municipio_ibge: '1302603' },
    ]);

    // Segundo endereço ativo do mesmo tipo ('cobranca') é recusado pelo índice único
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.cliente_endereco (tenant_id, cliente_id, tipo, logradouro, numero, bairro, municipio_ibge, uf, cep)
       VALUES ('${A.id}', '${clienteId}', 'cobranca', 'Rua Duplicada', '99', 'Centro', '1302603', 'AM', '69010001');`,
      '23505',
      /cliente_endereco_tipo_ativo_uq/,
      { papel: 'macuxierp_app', tenant: A.id },
    );
  });

  it('persiste Caixa Master no produto, valida coerência e permite 2 preços (unidade base + Caixa Master) no mesmo produto', () => {
    const filialId = randomUUID();
    const tabelaId = randomUUID();
    const prodId = randomUUID();

    executar(
      banco.conexao,
      `INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao)
       VALUES ('${filialId}', '${B.id}', '33444555000190', 'Filial B', '3', 'Av. Brasil', '50', 'Compensa', '1302603', 'AM', '69036110', true);
       INSERT INTO cadastros.tabela_preco (id, tenant_id, nome, vigencia_inicio, padrao)
       VALUES ('${tabelaId}', '${B.id}', 'Tabela Padrão', '2026-01-01', true);
       INSERT INTO cadastros.produto (
         id, tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao,
         caixa_master_unidade, caixa_master_quantidade, caixa_master_ean
       ) VALUES (
         '${prodId}', '${B.id}', 'FIL-001', 'Filtro de Óleo', '84212300', 'UN', 'UN', 'GERAL',
         'CX', 120000, '17891234567890'
       );`,
    );

    // Recusa Caixa Master incoerente (unidade sem quantidade)
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto (
         tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao, caixa_master_unidade
       ) VALUES ('${B.id}', 'FIL-ERR', 'Invalido', '84212300', 'UN', 'UN', 'GERAL', 'CX');`,
      '23514',
      /produto_caixa_master_coerencia_ck/,
      { papel: 'macuxierp_app', tenant: B.id },
    );

    // Insere preço para unidade base (omitindo unidade -> trigger preenche 'UN') e preço próprio para Caixa Master ('CX')
    executar(
      banco.conexao,
      `INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, preco_centavos)
       VALUES ('${B.id}', '${tabelaId}', '${filialId}', '${prodId}', 2500);
       INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, unidade, preco_centavos)
       VALUES ('${B.id}', '${tabelaId}', '${filialId}', '${prodId}', 'cx', 28000);`,
      { papel: 'macuxierp_app', tenant: B.id },
    );

    const itens = consultar<{ unidade: string; preco_centavos: string }>(
      banco.conexao,
      `SELECT unidade, preco_centavos::text
         FROM cadastros.tabela_preco_item
        WHERE tabela_preco_id = '${tabelaId}' AND produto_id = '${prodId}'
        ORDER BY unidade`,
      { papel: 'macuxierp_app', tenant: B.id },
    );
    expect(itens).toEqual([
      { unidade: 'CX', preco_centavos: '28000' },
      { unidade: 'UN', preco_centavos: '2500' },
    ]);

    // Duplicata na mesma unidade ('CX') é recusada pela nova chave única
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, unidade, preco_centavos)
       VALUES ('${B.id}', '${tabelaId}', '${filialId}', '${prodId}', 'CX', 29000);`,
      '23505',
      /tabela_preco_item_unidade_uq/,
      { papel: 'macuxierp_app', tenant: B.id },
    );

    // Reexecução idempotente da 0129
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0129, 'utf8'), { transacao: true });
  });

  it('migra dados legados (produto_unidade -> caixa_master_*, tabela_preco_item.unidade, endereco.codigo_uf e limpa escopos enderecos:*) no upgrade', () => {
    const bUp = criarBancoDeTeste();
    const antes129 = pastaComMigracoesAntesDe('0129_');
    try {
      migrar(bUp.conexao, { pasta: antes129.pasta, oficiais: false });
      const tU = novoTenant('upgrade-0129');
      const filialId = randomUUID();
      const cliId = randomUUID();
      const prodId = randomUUID();
      const tabId = randomUUID();

      executar(
        bUp.conexao,
        `${fixturePlataforma(tU)}
         INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao)
         VALUES ('${filialId}', '${tU.id}', '44555666000112', 'Filial Legada', '3', 'Rua A', '1', 'Centro', '3550308', 'SP', '01001000', true);
         INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id)
         VALUES ('${cliId}', '${tU.id}', 'PJ', '55666777000120', '9', 'Cliente Legado', '${filialId}');
         INSERT INTO cadastros.cliente_endereco (tenant_id, cliente_id, tipo, logradouro, numero, bairro, municipio_ibge, uf, cep)
         VALUES ('${tU.id}', '${cliId}', 'principal', 'Av. Paulista', '1000', 'Bela Vista', '3550308', 'SP', '01310100');
         INSERT INTO cadastros.produto (id, tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao)
         VALUES ('${prodId}', '${tU.id}', 'P-LEG', 'Produto Legado', '84212300', 'PC', 'PC', 'GERAL');
         INSERT INTO cadastros.produto_unidade (tenant_id, produto_id, unidade, fator, ean)
         VALUES ('${tU.id}', '${prodId}', 'CX', 240000, '7890000000019');
         INSERT INTO cadastros.tabela_preco (id, tenant_id, nome, vigencia_inicio, padrao)
         VALUES ('${tabId}', '${tU.id}', 'Padrao Legada', '2026-01-01', true);
         INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, preco_centavos)
         VALUES ('${tU.id}', '${tabId}', '${filialId}', '${prodId}', 1500);
         INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
         VALUES ('${tU.id}', 'leg-end-01', 'Integracao Legada', decode('${'11'.repeat(32)}', 'hex'), 'leg_0001', ARRAY['clientes:ler', 'enderecos:ler', 'enderecos:escrever']::text[]);`,
      );

      migrar(bUp.conexao, { oficiais: false });

      const [end] = consultar<{ codigo_uf: string; codigo_municipio: string }>(
        bUp.conexao,
        `SELECT codigo_uf, codigo_municipio FROM cadastros.cliente_endereco WHERE cliente_id = '${cliId}'`,
      );
      expect(end).toEqual({ codigo_uf: '35', codigo_municipio: '3550308' });

      const [prod] = consultar<{ caixa_master_unidade: string; caixa_master_quantidade: string; caixa_master_ean: string }>(
        bUp.conexao,
        `SELECT caixa_master_unidade, caixa_master_quantidade::text, caixa_master_ean FROM cadastros.produto WHERE id = '${prodId}'`,
      );
      expect(prod).toEqual({ caixa_master_unidade: 'CX', caixa_master_quantidade: '240000', caixa_master_ean: '7890000000019' });

      const [preco] = consultar<{ unidade: string }>(
        bUp.conexao,
        `SELECT unidade FROM cadastros.tabela_preco_item WHERE produto_id = '${prodId}'`,
      );
      expect(preco).toEqual({ unidade: 'PC' });

      const [cred] = consultar<{ escopos: string[] }>(
        bUp.conexao,
        `SELECT escopos FROM plataforma.api_credencial WHERE conector_id = 'leg-end-01'`,
      );
      expect(cred?.escopos).toEqual(['clientes:ler']);

      // Escopo enderecos:ler passa a ser recusado após 0129
      const [val] = consultar<{ ok: boolean }>(
        bUp.conexao,
        `SELECT plataforma.api_escopos_validos(ARRAY['enderecos:ler']::text[]) AS ok`,
      );
      expect(val?.ok).toBe(false);
    } finally {
      bUp.remover();
      antes129.remover();
    }
  });
});
