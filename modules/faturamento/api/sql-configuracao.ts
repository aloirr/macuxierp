/**
 * Adaptador PostgreSQL da bandeira por filial "faturamento real com NF-e simulada": `faturamento.configuracao_filial`
 * (0026; filial_id, faturamento_real_nfe_simulada, alterado_por obrigatório). Sem linha = false. O histórico é gravado só pelo gatilho do banco; o app não escreve nele.
 * `definir` é um `INSERT ... ON CONFLICT (tenant_id, filial_id) DO UPDATE` (atômico, sem 23505 em gravações simultâneas).
 * Os parâmetros por seção (T-0152, ADR 0026) ficam em `faturamento.parametro` (0100): chave `<seção>.<campo>`, valor jsonb, uma linha viva por (tenant, chave).
 */
import type { ConfiguracaoFaturamento } from './portas';

export const configuracaoFaturamentoSql: ConfiguracaoFaturamento = {
  async faturamentoRealComNfeSimulada(tx, filial_id) {
    const [l] = await tx.consultar<{ ligada: boolean }>(
      'SELECT faturamento_real_nfe_simulada AS ligada FROM faturamento.configuracao_filial WHERE filial_id = $1 AND deleted_at IS NULL',
      [filial_id],
    );
    return l?.ligada ?? false;
  },

  async lerBandeiraSegura(tx, filial_id, avisar) {
    // SAVEPOINT: o erro do Postgres (tabela inexistente) aborta a transação; o rollback ao savepoint a mantém viva.
    await tx.consultar('SAVEPOINT bandeira_filial');
    try {
      const ligada = await configuracaoFaturamentoSql.faturamentoRealComNfeSimulada(tx, filial_id);
      await tx.consultar('RELEASE SAVEPOINT bandeira_filial');
      return ligada;
    } catch (e) {
      await tx.consultar('ROLLBACK TO SAVEPOINT bandeira_filial');
      await tx.consultar('RELEASE SAVEPOINT bandeira_filial');
      avisar(`falha ao ler a bandeira (${(e as { code?: string } | null)?.code ?? 'erro'})`);
      return false;
    }
  },

  async listarBandeiras(tx) {
    return tx.consultar<{ filial_id: string; nfe_simulada: boolean }>(
      'SELECT filial_id, faturamento_real_nfe_simulada AS nfe_simulada FROM faturamento.configuracao_filial WHERE deleted_at IS NULL ORDER BY filial_id',
    );
  },

  async lerParametros(tx, secao) {
    const linhas = await tx.consultar<{ campo: string; valor: unknown }>(
      "SELECT substr(chave, length($1::text) + 2) AS campo, valor FROM faturamento.parametro WHERE split_part(chave, '.', 1) = $1::text AND deleted_at IS NULL ORDER BY chave",
      [secao],
    );
    return Object.fromEntries(linhas.map((l) => [l.campo, l.valor]));
  },

  async gravarParametros(tx, secao, campos) {
    for (const [campo, valor] of Object.entries(campos)) {
      await tx.consultar(
        `INSERT INTO faturamento.parametro (tenant_id, chave, valor) VALUES (plataforma.tenant_atual(), $1, $2::jsonb)
         ON CONFLICT (tenant_id, chave) WHERE deleted_at IS NULL DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()`,
        [`${secao}.${campo}`, JSON.stringify(valor)],
      );
    }
  },

  async lerParametrosDaEmissaoSegura(tx, avisar) {
    // SAVEPOINT, como na bandeira: o erro do Postgres (tabela ausente, 0100 ainda não aplicada) aborta a transação; o rollback ao savepoint a mantém viva.
    await tx.consultar('SAVEPOINT parametros_emissao');
    try {
      const linhas = await tx.consultar<{ chave: string; valor: unknown }>(
        "SELECT chave, valor FROM faturamento.parametro WHERE chave IN ('faturamento-e-nfe.natureza_operacao', 'fiscal.cst_pis_cofins_simples') AND deleted_at IS NULL",
      );
      await tx.consultar('RELEASE SAVEPOINT parametros_emissao');
      const gravados = new Map(linhas.map((l) => [l.chave, l.valor]));
      return {
        ...(gravados.has('faturamento-e-nfe.natureza_operacao') ? { natureza_operacao: gravados.get('faturamento-e-nfe.natureza_operacao') } : {}),
        ...(gravados.has('fiscal.cst_pis_cofins_simples') ? { cst_pis_cofins_simples: gravados.get('fiscal.cst_pis_cofins_simples') } : {}),
      };
    } catch (e) {
      await tx.consultar('ROLLBACK TO SAVEPOINT parametros_emissao');
      await tx.consultar('RELEASE SAVEPOINT parametros_emissao');
      avisar(`falha ao ler os parâmetros (${(e as { code?: string } | null)?.code ?? 'erro'})`);
      return {};
    }
  },

  async definir(tx, filial_id, ligada, usuario_id) {
    // Só as colunas que o GRANT da 0026 libera (restrição configuracao_filial_uq).
    await tx.consultar(
      `INSERT INTO faturamento.configuracao_filial (tenant_id, filial_id, faturamento_real_nfe_simulada, alterado_por)
       VALUES (plataforma.tenant_atual(), $1, $2, $3)
       ON CONFLICT (tenant_id, filial_id) DO UPDATE SET faturamento_real_nfe_simulada = EXCLUDED.faturamento_real_nfe_simulada, alterado_por = EXCLUDED.alterado_por`,
      [filial_id, ligada, usuario_id],
    );
  },
};
