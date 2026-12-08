import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { RegraDetalhe, FonteRegra } from '@macuxierp/fiscal/contracts';
import { CAMPOS_REGRA, ROTULO_COLUNA, ROTULO_TRIBUTO, TIPOS_CLIENTE, opcoesDoCampo, paginaRegras, textoPercentual, valoresDaRegra } from '@macuxierp/fiscal/web';
import { pode, type Perfil } from '@macuxierp/platform-sdk';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import { DadosInvalidos, NaoAutenticado, buscarRegistro, ehFalhaDeSessao, getValidado } from '@/lib/api';
import { falhaDaTela } from '@/lib/falha-tela';
import { UUID_COMPLETO } from '@/lib/uuid';
import { FormularioRegra } from '@/components/fiscal/formulario-regra';
import { Selo } from '@/components/descritor/ui-cliente';
import { JanelaCadastro, RegistroNaoEncontrado } from '@/components/descritor/janela-cadastro';
import { liberada } from '@/lib/descritor/cadastro';
import { alvoDaUrl, urlDaJanela } from '@/lib/descritor/janela';
import { idDaOrigem, lerOrigem } from '@/lib/descritor/origem';
import type { TelaListaBase } from '@/lib/descritor/tipos';
import { API_REGRA, COPIA_DA_REGRA, valoresDaCopiaDaRegra } from '@/lib/telas/fiscal';
import { ROTA_SENHA } from '@/lib/troca-pendente';

/**
 * Nova regra (T-0127): formulário vazio, com os padrões do módulo. Com `?de=<id>` (Duplicar, T-0147) abre preenchido com a regra de origem,
 * sem vigência nem fonte, para a pessoa ajustar; falha na leitura abre em branco. A API revalida e só aceita quem tem `fiscal.regra.editar`.
 */
export async function TelaRegraNova({ perfil, acesso, de }: { perfil: Perfil; acesso: string; de?: string | null }) {
  const origem = await lerOrigem(de, COPIA_DA_REGRA.ler, RegraDetalhe, acesso);
  const valores = origem ? valoresDaCopiaDaRegra(origem) : valoresDaRegra();
  return <FormularioRegra key={idDaOrigem(de) ?? 'nova'} modo="criar" perfil={perfil} valores={valores} />;
}

/** Regra aberta para editar: o `updated_at` viaja como If-Match; quem só vê abre com os campos desligados e sem a barra de escrita. */
export async function TelaRegraDetalhe({ acesso, perfil, id }: { acesso: string; perfil: Perfil; id: string }) {
  if (!UUID_COMPLETO.test(id)) notFound();
  try {
    const regra = await buscarRegistro(API_REGRA.replace(':id', id), RegraDetalhe, acesso, 'regra fiscal');
    if (regra === null) notFound();
    return <FormularioRegra modo="editar" perfil={perfil} valores={valoresDaRegra(regra)} id={regra.id} versao={regra.updated_at} />;
  } catch (e) {
    return falhaDaTela(e);
  }
}

/**
 * Janela da lista de regras fiscais (ERP-UI-03): abre `?novo=1`, `?novo=1&de=<id>` e `?editar=<id>` em `Dialogo tamanho="grande"`
 * sobre a lista filtrada, preservando busca (NCM/CFOP) e filtros de tributo, UF origem/destino, CRT e situação.
 */
export async function JanelaDaRegraFiscal({
  tela,
  rota,
  busca,
  perfil,
  acesso,
}: {
  tela: TelaListaBase;
  rota: string;
  busca: URLSearchParams;
  perfil: Perfil;
  acesso: string;
}) {
  const alvo = alvoDaUrl(busca);
  if (!alvo) return null;

  const filtros = filtrosDaUrl(tela.pagina, busca);
  const urlDaLista = urlDaJanela(rota, filtros);

  try {
    if ('novo' in alvo) {
      if (!liberada(perfil, 'fiscal.regra.editar')) return null;
      const origem = alvo.de ? await lerOrigem(alvo.de, COPIA_DA_REGRA.ler, RegraDetalhe, acesso) : null;
      const valores = origem ? valoresDaCopiaDaRegra(origem) : valoresDaRegra();
      return (
        <JanelaCadastro titulo="Nova regra fiscal" tamanho="grande" urlDaLista={urlDaLista} salvo="Regra fiscal salva.">
          <FormularioRegra key={alvo.de ? `de-${alvo.de}` : 'nova'} modo="criar" perfil={perfil} valores={valores} filtrosAtivos={filtros} />
        </JanelaCadastro>
      );
    }

    const id = alvo.editar;
    const regra = await buscarRegistro(API_REGRA.replace(':id', id), RegraDetalhe, acesso, 'regra fiscal');
    if (regra === null) {
      return (
        <JanelaCadastro titulo="Editar regra fiscal" tamanho="grande" urlDaLista={urlDaLista} salvo="Regra fiscal salva.">
          <RegistroNaoEncontrado />
        </JanelaCadastro>
      );
    }
    const nome = `${regra.tributo.toUpperCase()} ${regra.ncm_prefixo ?? 'Todos os NCM'}`;
    const titulo = pode(perfil, 'fiscal.regra.editar') ? `Editar regra fiscal · ${nome}` : `Regra fiscal · ${nome}`;
    return (
      <JanelaCadastro titulo={titulo} tamanho="grande" urlDaLista={urlDaLista} salvo="Regra fiscal salva.">
        <FormularioRegra
          key={`${regra.id}-${regra.updated_at}`}
          modo="editar"
          perfil={perfil}
          valores={valoresDaRegra(regra)}
          id={regra.id}
          versao={regra.updated_at}
          filtrosAtivos={filtros}
        />
      </JanelaCadastro>
    );
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    return null;
  }
}

const Tributo = z.object({
  ok: z.boolean(),
  regra_id: z.string().uuid().optional(),
  versao: z.string().optional(),
  fonte: FonteRegra.nullable().optional(),
  erros: z.array(z.object({ mensagem: z.string() }).passthrough()).optional(),
});
const Resolucao = z.object({ data_emissao: z.string(), icms: Tributo, ipi: Tributo, pis: Tributo, cofins: Tributo });

/** Tipo da fonte em português: o mesmo texto da coluna "Tipo da fonte" da lista do fiscal (uma montagem só, a do módulo). */
const colunaTipoFonte = paginaRegras.colunas.find((c) => c.id === 'fonte_tipo');
const tipoDaFonte = (fonte: { tipo: string; referencia: string } | null | undefined): string => (fonte && colunaTipoFonte ? String((colunaTipoFonte.valor as (l: unknown) => unknown)({ fonte })) : '');

/** Campos do formulário da regra que dizem o CST e a alíquota de cada tributo (a mesma lista de opções do formulário, com "código – nome"). */
const CAMPO_CST = { icms: 'codigo', ipi: 'cst_ipi', pis: 'cst_pis', cofins: 'cst_cofins' } as const;
const CAMPO_ALIQUOTA = { icms: 'aliquota_icms', ipi: 'aliquota_ipi', pis: 'aliquota_pis', cofins: 'aliquota_cofins' } as const;
const campoDaRegra = (nome: string) => CAMPOS_REGRA.find((c) => c.nome === nome);
/** Opções de um campo de seleção do formulário, sem a vazia (a consulta tem o próprio "Selecione"). */
const opcoesSemVazia = (nome: string) => (campoDaRegra(nome)?.opcoes ?? []).filter((o) => o.valor !== '');
const textoDoCst = (tributo: keyof typeof CAMPO_CST, codigo: string | null | undefined): string => {
  const campo = campoDaRegra(CAMPO_CST[tributo]);
  if (!campo || !codigo) return '';
  return opcoesDoCampo(campo, codigo).find((o) => o.valor === codigo)?.rotulo ?? codigo;
};

/**
 * CST e alíquota são enfeite da linha: leitura da regra com 5xx, 403 ou fora do contrato deixa só as duas colunas vazias (a regra escolhida
 * segue na tabela). Sessão vencida e senha provisória continuam subindo para o redirect.
 */
async function detalheDaRegra(id: string, acesso: string) {
  try {
    return await buscarRegistro(API_REGRA.replace(':id', id), RegraDetalhe, acesso, 'regra fiscal');
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return null;
  }
}

const CAMPOS_VALE = ['ncm', 'cfop', 'uf_origem', 'uf_destino', 'tipo_cliente', 'crt'] as const;

/**
 * "Qual regra vale" (RN-FIS-01): a consulta fica na URL (`vale_ncm`, `vale_cfop`...), então funciona sem JavaScript e a resposta é a da API
 * (`GET /v1/fiscal/regras/resolver`): a mesma escolha do cálculo. Só leitura (`fiscal.ver`); o botão fica na barra do bloco.
 */
export async function QualRegraVale({ acesso, rota, busca }: { acesso: string; rota: string; busca: URLSearchParams }) {
  const q = Object.fromEntries(CAMPOS_VALE.map((c) => [c, (busca.get(`vale_${c}`) ?? '').trim()]));
  const preenchida = CAMPOS_VALE.every((c) => q[c] !== '');
  let resultado: React.ReactElement | null = null;
  if (preenchida) {
    try {
      const r = await getValidado(`/v1/fiscal/regras/resolver?${new URLSearchParams(q).toString()}`, Resolucao, acesso, 'qual regra vale', true);
      // CST e alíquota vêm da própria regra escolhida (a resposta do resolver só traz o id, a versão e a fonte).
      const detalhe = Object.fromEntries(await Promise.all((['icms', 'ipi', 'pis', 'cofins'] as const).map(async (t) => {
        const id = r[t].regra_id;
        return [t, id && r[t].ok ? await detalheDaRegra(id, acesso) : null] as const;
      })));
      resultado = (
        <div className="tabela-rolavel">
          <table>
            <caption className="pular">Regra que vale para cada tributo</caption>
            <thead><tr><th scope="col">Tributo</th><th scope="col">Situação</th><th scope="col">CST</th><th scope="col">Alíquota</th><th scope="col">Versão</th><th scope="col">Tipo da fonte</th><th scope="col">Fonte</th></tr></thead>
            <tbody>
              {(['icms', 'ipi', 'pis', 'cofins'] as const).map((t) => {
                const x = r[t];
                return (
                  <tr key={t}>
                    <th scope="row">{ROTULO_TRIBUTO[t]}</th>
                    <td><Selo selo={{ texto: x.ok ? 'Regra encontrada' : 'Sem regra', tom: x.ok ? 'ok' : 'erro' }} />{!x.ok && x.erros?.[0] && <span className="apoio"> {x.erros[0].mensagem}</span>}</td>
                    <td>{textoDoCst(t, (detalhe[t] as Record<string, unknown> | null)?.[CAMPO_CST[t]] as string | null | undefined)}</td>
                    <td>{textoPercentual((detalhe[t] as Record<string, unknown> | null)?.[CAMPO_ALIQUOTA[t]] as number | null | undefined)}</td>
                    <td>{x.versao ?? ''}</td>
                    <td>{tipoDaFonte(x.fonte)}</td>
                    <td>{x.fonte ? x.fonte.referencia : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    } catch (e) {
      if (e instanceof DadosInvalidos) resultado = <p className="erro" role="alert">Confira os dados: NCM com 8 dígitos, CFOP com 4 e as UFs com 2 letras.</p>;
      else return falhaDaTela(e);
    }
  }
  const campo = (nome: (typeof CAMPOS_VALE)[number], rotulo: string, colunas: number, opcoes?: readonly { valor: string; rotulo: string }[]) => (
    <label className={`campo campo-col-${colunas}`}>
      <span>{rotulo}</span>
      {opcoes ? (
        <select name={`vale_${nome}`} defaultValue={q[nome]}><option value="">Selecione</option>{opcoes.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}</select>
      ) : (
        <input name={`vale_${nome}`} defaultValue={q[nome]} maxLength={nome === 'ncm' ? 8 : 4} autoComplete="off" />
      )}
    </label>
  );
  return (
    <section className="cartao-ficha cartao-consulta" aria-labelledby="h-vale">
      <h2 id="h-vale" className="titulo-cartao">Qual regra vale</h2>
      <form method="get" action={rota} className="formulario">
        {campo('ncm', 'NCM (produto)', 2)}
        {campo('cfop', 'CFOP', 2)}
        {campo('uf_origem', 'UF origem', 2, opcoesSemVazia('uf_origem'))}
        {campo('uf_destino', 'UF destino', 2, opcoesSemVazia('uf_destino'))}
        {campo('tipo_cliente', 'Cliente', 2, TIPOS_CLIENTE)}
        {campo('crt', ROTULO_COLUNA.crt, 2, opcoesSemVazia('crt'))}
        <div className="barra-acoes barra-bloco"><button className="mx-botao-secundario" type="submit">Consultar</button></div>
      </form>
      {resultado}
    </section>
  );
}
