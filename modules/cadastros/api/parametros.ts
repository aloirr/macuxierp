/**
 * Parâmetros do cadastros por seção (ADR 0026; desenho T-0152, seções 3.1 e 3.2): `GET|PUT /v1/cadastros/parametros/<seção>`,
 * ação `cadastros.parametro.gerir` (administrador) e licença do módulo como em toda rota (RN-CORE-02). A API monta as rotas pelo
 * `definirParametros` do SDK; aqui ficam só o `ler` e o `gravar` de cada seção, e as regras vêm do `domain` (RN-CAD-14, D8, RN-FIS-02).
 * - `vendas-e-pedido`: as flags `padrao` da tabela de preço e da filial (a troca é na mesma transação) e, em `cadastros.parametro`,
 *   a condição e o limite do cliente novo (lidos pelo `POST /clientes`).
 * - `faturamento-e-nfe`: colunas da filial (emissora, série, número inicial, regime de PIS/COFINS, estabelecimento industrial).
 * - `cadastros`: obrigatoriedade de campos por cliente e produto (RN-CAD-14, lida pelo POST e pelo PATCH).
 */
import { definirParametros, erros, type ContextoRota, type RotaModulo } from '@macuxierp/platform-sdk';
import {
  ParametrosCadastros, ParametrosFaturamentoENfe, ParametrosVendasEPedido, type Filial, type FilialDados, type ObrigatoriosPorCadastro,
} from '../contracts';
import { validarLinhaFilialFaturamento, validarPadraoDoTenant, type Violacao } from '../domain';
import { eventoFilial, eventoTabelaPreco, publicarPronto } from './eventos';
import { exigirVagaFilialEmissora } from './licenca-filial';
import type { Dependencias, Repositorios } from './portas';
import { exigir } from './util';

const SECAO_VENDAS = 'vendas-e-pedido';
const SECAO_CADASTROS = 'cadastros';
const MENSAGEM_403 = 'Seu perfil não pode alterar os parâmetros do cadastros.';

/** Lê as filiais ativas, todas (a tela é por filial; o tenant tem poucas). */
async function filiaisAtivas(r: Repositorios): Promise<Filial[]> {
  const todas: Filial[] = [];
  for (let cursor: string | undefined; ; ) {
    const p = await r.filiais.listar({ limite: 200, cursor, inativos: false });
    todas.push(...p.itens);
    if (!p.proximo_cursor) return todas;
    cursor = p.proximo_cursor;
  }
}

const linhaDaFilial = (f: Filial) => ({
  filial_id: f.id,
  emissora: f.emissora,
  nfe_serie: f.nfe_serie,
  nfe_numero_inicial: f.nfe_numero_inicial,
  regime_pis_cofins: f.regime_pis_cofins ?? null,
  estabelecimento_industrial: f.industrial_ipi === true,
});

/** Valores gravados em `cadastros.parametro` de um campo; ausente = `undefined` (o padrão do contrato entra no SDK). */
const soGravados = (g: Readonly<Record<string, unknown>>, campos: readonly string[]) =>
  Object.fromEntries(campos.filter((c) => g[c] !== undefined).map((c) => [c, g[c]]));

export function rotasParametros(deps: Dependencias): RotaModulo[] {
  const R = (c: ContextoRota) => deps.repositorios(c.tx);

  const vendas = definirParametros({
    secao: SECAO_VENDAS,
    esquema: ParametrosVendasEPedido,
    acao: 'cadastros.parametro.gerir',
    async ler(c) {
      const r = R(c);
      const [tabela, filial, gravados] = await Promise.all([r.tabelasPreco.padrao(), r.filiais.padrao(), r.parametros.ler(SECAO_VENDAS)]);
      return {
        ...(tabela ? { tabela_preco_padrao_id: tabela.id } : {}),
        ...(filial ? { filial_padrao_id: filial.id } : {}),
        ...soGravados(gravados, ['condicao_cliente_novo', 'limite_credito_cliente_novo']),
      };
    },
    async validar(c, _novos, mudados) {
      const r = R(c);
      const v: Violacao[] = [];
      if (mudados.tabela_preco_padrao_id) v.push(...validarPadraoDoTenant(await r.tabelasPreco.obter(mudados.tabela_preco_padrao_id), 'tabela_preco_padrao_id'));
      if (mudados.filial_padrao_id) v.push(...validarPadraoDoTenant(await r.filiais.obter(mudados.filial_padrao_id), 'filial_padrao_id'));
      if (mudados.condicao_cliente_novo) v.push(...validarPadraoDoTenant(await r.condicoesPagamento.obter(mudados.condicao_cliente_novo), 'condicao_cliente_novo'));
      exigir(v);
    },
    async gravar(c, mudados) {
      const r = R(c);
      // A flag `padrao` troca na mesma transação: desmarca as outras e marca a escolhida (`null` desmarca todas).
      if ('tabela_preco_padrao_id' in mudados) {
        const id = mudados.tabela_preco_padrao_id ?? null;
        const antes = await r.tabelasPreco.padrao();
        await r.tabelasPreco.desmarcarPadrao(id);
        if (id) await r.tabelasPreco.atualizar(id, { padrao: true });
        for (const alvo of new Set([antes?.id, id].filter((x): x is string => typeof x === 'string'))) {
          const t = await r.tabelasPreco.obter(alvo);
          if (t) await publicarPronto(c, eventoTabelaPreco(t));
        }
      }
      if ('filial_padrao_id' in mudados) {
        const id = mudados.filial_padrao_id ?? null;
        const antes = await r.filiais.padrao();
        await r.filiais.desmarcarPadrao(id);
        if (id) await r.filiais.atualizar(id, { padrao: true });
        for (const alvo of new Set([antes?.id, id].filter((x): x is string => typeof x === 'string'))) {
          const f = await r.filiais.obter(alvo);
          if (f) await publicarPronto(c, await eventoFilial(r, f));
        }
      }
      for (const campo of ['condicao_cliente_novo', 'limite_credito_cliente_novo'] as const) {
        if (campo in mudados) await r.parametros.gravar(SECAO_VENDAS, campo, mudados[campo] ?? null);
      }
    },
  });

  const faturamento = definirParametros({
    secao: 'faturamento-e-nfe',
    esquema: ParametrosFaturamentoENfe,
    acao: 'cadastros.parametro.gerir',
    async ler(c) {
      const filiais = await filiaisAtivas(R(c));
      return filiais.length > 0 ? { filiais: filiais.map(linhaDaFilial) } : {};
    },
    /** A tabela é inteira: uma linha para cada filial ativa, sem repetida nem desconhecida, e cada linha pela regra da filial. */
    async validar(c, novos) {
      const ativas = await filiaisAtivas(R(c));
      const porId = new Map(ativas.map((f) => [f.id, f]));
      const v: Violacao[] = [];
      const vistos = new Set<string>();
      novos.filiais.forEach((linha, i) => {
        const filial = porId.get(linha.filial_id);
        if (!filial) v.push({ rn: 'REF', campo: `filiais.${i}.filial_id`, mensagem: 'Filial inexistente ou inativa' });
        else if (vistos.has(linha.filial_id)) v.push({ rn: 'REF', campo: `filiais.${i}.filial_id`, mensagem: 'Filial repetida na tabela' });
        else v.push(...validarLinhaFilialFaturamento({ uf: filial.endereco.uf, municipio_ibge: filial.endereco.municipio_ibge, ie: filial.ie ?? null, crt: filial.crt }, linha, i));
        vistos.add(linha.filial_id);
      });
      if (v.length === 0 && vistos.size !== ativas.length) v.push({ rn: 'REF', campo: 'filiais', mensagem: 'A tabela traz uma linha para cada filial ativa: recarregue a página' });
      exigir(v);
      const novas = novos.filiais.filter((l) => l.emissora && !porId.get(l.filial_id)?.emissora).length;
      const desmarcadas = novos.filiais.filter((l) => !l.emissora && porId.get(l.filial_id)?.emissora).length;
      if (novas - desmarcadas > 0) await exigirVagaFilialEmissora(R(c), novas - desmarcadas);
    },
    async gravar(c, _mudados, novos) {
      const r = R(c);
      const atuais = new Map((await filiaisAtivas(r)).map((f) => [f.id, f]));
      for (const linha of novos.filiais) {
        const antes = atuais.get(linha.filial_id);
        if (!antes) throw erros.naoEncontrado('Filial');
        const mudou = JSON.stringify(linhaDaFilial(antes)) !== JSON.stringify(linha);
        if (!mudou) continue;
        const parcial: Partial<FilialDados> = {
          emissora: linha.emissora, nfe_serie: linha.nfe_serie, nfe_numero_inicial: linha.nfe_numero_inicial,
          regime_pis_cofins: linha.regime_pis_cofins, industrial_ipi: linha.estabelecimento_industrial,
        };
        const depois = await r.filiais.atualizar(antes.id, parcial);
        if (depois) await publicarPronto(c, await eventoFilial(r, depois));
      }
    },
  });

  const cadastros = definirParametros({
    secao: SECAO_CADASTROS,
    esquema: ParametrosCadastros,
    acao: 'cadastros.parametro.gerir',
    async ler(c) {
      return soGravados(await R(c).parametros.ler(SECAO_CADASTROS), ['obrigatorios_cliente', 'obrigatorios_produto']);
    },
    async gravar(c, mudados) {
      for (const campo of ['obrigatorios_cliente', 'obrigatorios_produto'] as const) {
        if (campo in mudados) await R(c).parametros.gravar(SECAO_CADASTROS, campo, mudados[campo]);
      }
    },
  });

  // O PUT é de escrita: a mensagem do 403 diz o que o perfil não pode fazer (T-0129).
  return [...vendas, ...faturamento, ...cadastros].map((rota) => (rota.metodo === 'GET' ? rota : { ...rota, semPermissao: MENSAGEM_403 }));
}

/** O que a regra RN-CAD-14 e o cliente novo leem: os valores gravados com o padrão do contrato (`{}`/`null` = como hoje). */
export async function lerObrigatorios(r: Repositorios): Promise<ObrigatoriosPorCadastro> {
  const g = await r.parametros.ler(SECAO_CADASTROS);
  return {
    cliente: ParametrosCadastros.shape.obrigatorios_cliente.parse(g.obrigatorios_cliente),
    produto: ParametrosCadastros.shape.obrigatorios_produto.parse(g.obrigatorios_produto),
  };
}

export async function lerPadroesClienteNovo(r: Repositorios): Promise<{ condicao_cliente_novo: string | null; limite_credito_cliente_novo: number | null }> {
  const g = await r.parametros.ler(SECAO_VENDAS);
  return {
    condicao_cliente_novo: ParametrosVendasEPedido.shape.condicao_cliente_novo.parse(g.condicao_cliente_novo),
    limite_credito_cliente_novo: ParametrosVendasEPedido.shape.limite_credito_cliente_novo.parse(g.limite_credito_cliente_novo),
  };
}
