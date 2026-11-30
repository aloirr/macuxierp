/**
 * Parâmetros do faturamento por seção (ADR 0026; desenho T-0152, seções 3.1 e 3.2): `GET` e `PUT /v1/faturamento/parametros/<seção>`, montadas pelo
 * `definirParametros` do SDK (ação `faturamento.parametro.gerir`, só administrador; licença do módulo e tenant como em toda rota, RN-CORE-02).
 *
 * - `faturamento-e-nfe`: a bandeira "Faturamento real com NF-e simulada" por filial (a mesma regra e a mesma auditoria da rota da T-0088,
 *   `PUT /filiais/:id/configuracao`, que continua) e a natureza da operação padrão (proposta, "a confirmar").
 * - `fiscal`: o CST do PIS/COFINS do item sem grupo no cálculo (proposto, "a confirmar").
 * Os dois parâmetros novos ficam em `faturamento.parametro` (0100) e a emissão os lê na hora do uso (`emissao.ts`); sem valor gravado vale o de hoje.
 * A regra é do `domain` (`parametros.ts`); aqui só a orquestração, a revalidação e a auditoria.
 */
import { definirParametros, erros, type ContextoRota, type RotaModulo } from '@macuxierp/platform-sdk';
import { ParametrosFaturamentoENfe, ParametrosFiscalFaturamento } from '../contracts';
import { mudancasDaBandeira, validarParametrosFaturamento } from '../domain';
import type { ConfiguracaoFaturamento, ConsultaCadastrosFaturamento } from './portas';
import { erroDeViolacoes } from './util';

export interface DepsParametros {
  configuracao: ConfiguracaoFaturamento;
  cadastros: Pick<ConsultaCadastrosFaturamento, 'filial'>;
}

const SECAO_FATURAMENTO_E_NFE = 'faturamento-e-nfe';
const SECAO_FISCAL = 'fiscal';

export function rotasDeParametros(deps: DepsParametros): RotaModulo[] {
  const { configuracao } = deps;
  const bandeiras = async (c: ContextoRota) => (await configuracao.listarBandeiras(c.tx)).map((b) => ({ filial_id: b.filial_id, nfe_simulada: b.nfe_simulada }));

  return [
    ...definirParametros({
      secao: SECAO_FATURAMENTO_E_NFE,
      esquema: ParametrosFaturamentoENfe,
      acao: 'faturamento.parametro.gerir',
      async ler(c) {
        const filiais = await bandeiras(c);
        // Sem nenhuma filial configurada, `filiais` fica de fora (= padrão, lista vazia): a tela cruza com as filiais do cadastro.
        return { ...(await configuracao.lerParametros(c.tx, SECAO_FATURAMENTO_E_NFE)), ...(filiais.length > 0 ? { filiais } : {}) };
      },
      async validar(c, _novos, mudados) {
        const violacoes = validarParametrosFaturamento({ ...(mudados.natureza_operacao !== undefined ? { natureza_operacao: mudados.natureza_operacao } : {}) });
        if (violacoes.length > 0) throw erroDeViolacoes(violacoes);
        // Mesma conferência da rota da bandeira: a filial existe no tenant (a RLS esconde a de outro). Só as que de fato mudam.
        for (const m of mudancasDaBandeira(await bandeiras(c), mudados.filiais ?? [])) {
          if (!(await deps.cadastros.filial(c.tx, m.filial_id))) throw erros.naoEncontrado('Filial');
        }
      },
      async gravar(c, mudados) {
        if (mudados.natureza_operacao !== undefined) await configuracao.gravarParametros(c.tx, SECAO_FATURAMENTO_E_NFE, { natureza_operacao: mudados.natureza_operacao });
        for (const m of mudancasDaBandeira(await bandeiras(c), mudados.filiais ?? [])) {
          await configuracao.definir(c.tx, m.filial_id, m.depois, c.sessao.usuario_id);
          // A mesma auditoria da rota da T-0088 (a do parâmetro, `faturamento.parametro.alterado`, o SDK grava depois).
          await c.auditar({ acao: 'faturamento.filial.configurar', entidade: 'filial', entidade_id: m.filial_id, antes: { faturamento_real_nfe_simulada: m.antes }, depois: { faturamento_real_nfe_simulada: m.depois } });
        }
      },
    }),
    ...definirParametros({
      secao: SECAO_FISCAL,
      esquema: ParametrosFiscalFaturamento,
      acao: 'faturamento.parametro.gerir',
      ler: (c) => configuracao.lerParametros(c.tx, SECAO_FISCAL),
      async validar(_c, _novos, mudados) {
        const violacoes = validarParametrosFaturamento({ ...(mudados.cst_pis_cofins_simples !== undefined ? { cst_pis_cofins_simples: mudados.cst_pis_cofins_simples } : {}) });
        if (violacoes.length > 0) throw erroDeViolacoes(violacoes);
      },
      async gravar(c, mudados) {
        await configuracao.gravarParametros(c.tx, SECAO_FISCAL, mudados);
      },
    }),
  ];
}
