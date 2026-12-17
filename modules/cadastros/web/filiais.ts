/**
 * Filial no BKO (RF-CAD-08, T-0088): lista pelo SDK e formulário de criação e edição. O cadastro legal da filial (CNPJ, IE, CRT,
 * regime de PIS/COFINS, endereço) roda aqui pelas mesmas funções do `domain` que a API usa (RN-CAD-02, RN-CAD-03, RN-FIS-02); a API
 * revalida e devolve o 422 por campo (`errosDaApi`). O CNPJ só entra na criação. Filial padrão, emite NF-e, série, número inicial e
 * estabelecimento industrial não são deste formulário desde a T-0152 (ADR 0026): ficam em Parâmetros › Vendas e pedido e Faturamento e
 * NF-e. A numeração corrente da NF-e é do faturamento. Ambiente fiscal e certificado são da empresa (core).
 */
import type { Perfil } from '@macuxierp/platform-sdk';
import { formatarDocumento } from '@macuxierp/platform-sdk/formatar';
import { definirPaginaLista } from '@macuxierp/platform-sdk/listas';
import { Filial, FilialAtualizacao, FilialDados, IdExternoValor, RegimePisCofins } from '../contracts';
import { validarFilial } from '../domain';
import { CAMPOS_ENDERECO, camposVisiveis, corpoDoPatch, enderecoDoFormulario, faltandoObrigatorios, opcoes, simNao, colunaSituacao, soDigitos, validarEnderecoTela, vazioParaNulo, type CampoEdicao, type Corpo, type Erros, type Modo, type Valores } from './edicao';

export const ROTA_FILIAIS = '/cadastros/filiais';
export const ROTA_FILIAL_NOVA = '/cadastros/filiais/novo';
export const ROTA_FILIAL = '/cadastros/filiais/:id';
export const API_FILIAIS = '/v1/cadastros/filiais';

export type FilialResumo = Filial;

export const ROTULO_CRT: Readonly<Record<FilialDados['crt'], string>> = { '1': 'Simples Nacional', '2': 'Simples Nacional (excesso de sublimite)', '3': 'Regime normal', '4': 'MEI' };
export const ROTULO_REGIME_PIS_COFINS: Readonly<Record<RegimePisCofins, string>> = { cumulativo: 'Cumulativo', nao_cumulativo: 'Não cumulativo' };

export const codigoDaFilial = (f: { external_id?: string | null; cnpj?: string }): string =>
  f.external_id ?? (f.cnpj ? f.cnpj.replace(/\D/g, '').slice(8, 12) : '');

export const paginaFiliais = definirPaginaLista({
  id: 'filiais', api: API_FILIAIS, item: Filial, busca: true, inativos: true,
  colunas: [
    { id: 'external_id', titulo: 'Código', valor: (f) => codigoDaFilial(f) },
    { id: 'cnpj', titulo: 'CNPJ', valor: (f) => formatarDocumento(f.cnpj) },
    { id: 'razao_social', titulo: 'Razão social', valor: (f) => f.razao_social },
    { id: 'ie', titulo: 'IE', valor: (f) => f.ie ?? '' },
    { id: 'crt', titulo: 'Regime tributário', valor: (f) => ROTULO_CRT[f.crt] },
    { id: 'padrao', titulo: 'Padrão', valor: (f) => simNao(f.padrao) },
    { id: 'nfe_serie', titulo: 'Série NF-e', valor: (f) => f.nfe_serie },
    { id: 'industrial_ipi', titulo: 'Industrial (IPI)', valor: (f) => simNao(f.industrial_ipi) },
    // RN-FIS-02: só a filial de CRT 3 tem regime; nos demais a célula vem vazia.
    { id: 'regime_pis_cofins', titulo: 'Regime PIS/COFINS', valor: (f) => (f.regime_pis_cofins ? ROTULO_REGIME_PIS_COFINS[f.regime_pis_cofins] : '') },
    colunaSituacao(),
  ],
  csv: { arquivo: 'filiais.csv' },
  vazio: { semFiltro: 'Nenhuma filial cadastrada.', comFiltro: 'Nenhuma filial com estes filtros.' },
});

export const CAMPOS_FILIAL: readonly CampoEdicao[] = [
  { nome: 'external_id', rotulo: 'Código', tipo: 'texto', colunas: 2 },
  { nome: 'cnpj', rotulo: 'CNPJ', tipo: 'texto', obrigatorio: true, soCriacao: true, colunas: 3 },
  { nome: 'razao_social', rotulo: 'Razão social', tipo: 'texto', obrigatorio: true, colunas: 4 },
  { nome: 'nome_fantasia', rotulo: 'Nome fantasia', tipo: 'texto', colunas: 3 },
  // Sem o regime (CRT diferente de 3) a IE e o CRT tomam 6 colunas cada: a linha fecha em 12 sem buraco.
  { nome: 'ie', rotulo: 'Inscrição estadual', tipo: 'texto', colunas: 4, colunasSe: (v) => (v.crt === '3' ? 4 : 6) },
  { nome: 'crt', rotulo: 'Regime tributário (CRT)', tipo: 'selecao', obrigatorio: true, opcoes: opcoes(ROTULO_CRT), colunas: 4, colunasSe: (v) => (v.crt === '3' ? 4 : 6) },
  { nome: 'regime_pis_cofins', rotulo: 'Regime de PIS/COFINS', tipo: 'selecao', obrigatorio: true, opcoes: opcoes(ROTULO_REGIME_PIS_COFINS), mostrarSe: (v) => v.crt === '3', colunas: 4 },
  // T-0152 (ADR 0026): filial padrão, emite NF-e, série, número inicial e estabelecimento industrial saíram do formulário; vão em
  // Parâmetros › Vendas e pedido e Parâmetros › Faturamento e NF-e. CNPJ, IE, endereço e CRT (e o regime, que o CRT 3 exige) ficam aqui.
  // Sem latitude e longitude (a filial não tem coluna): Bairro 4, Município 6 e UF 2 fecham a linha.
  ...CAMPOS_ENDERECO.map((c) => (c.nome === 'end_bairro' ? { ...c, colunas: 4 as const } : c.nome === 'end_municipio_ibge' ? { ...c, colunas: 6 as const } : c.nome === 'end_uf' ? { ...c, colunas: 2 as const } : c)),
];

export const camposDaFilial = (perfil: Perfil, modo: Modo) =>
  camposVisiveis(CAMPOS_FILIAL, perfil, modo).map((c) =>
    modo === 'editar' && c.nome === 'razao_social'
      ? { ...c, colunas: 6 as const }
      : modo === 'editar' && c.nome === 'nome_fantasia'
        ? { ...c, colunas: 4 as const }
        : c,
  );

export function valoresDaFilial(f: FilialResumo): Valores {
  const e = f.endereco;
  return {
    external_id: f.external_id ?? '', cnpj: formatarDocumento(f.cnpj), razao_social: f.razao_social, nome_fantasia: f.nome_fantasia ?? '', ie: f.ie ?? '', crt: f.crt, regime_pis_cofins: f.regime_pis_cofins ?? '',
    end_cep: e.cep, end_logradouro: e.logradouro, end_numero: e.numero, end_complemento: e.complemento ?? '', end_bairro: e.bairro, end_municipio_ibge: e.municipio_ibge, end_uf: e.uf,
  };
}

/** O regime só existe no CRT 3 (RN-FIS-02); nos demais a tela não o mostra e ele vai vazio. */
const regimeDoFormulario = (v: Valores) => (v.crt === '3' ? vazioParaNulo(v.regime_pis_cofins) : null);

/** Campo da violação do `domain` (nome na API) para o campo do formulário. */
const CAMPO_DO_FORMULARIO: Readonly<Record<string, string>> = { municipio_ibge: 'end_municipio_ibge', uf: 'end_uf' };

export function validarFilialTela(v: Valores, modo: Modo, perfil: Perfil): Erros {
  const e = faltandoObrigatorios(camposDaFilial(perfil, modo), v);
  const ext = vazioParaNulo(v.external_id);
  if (ext !== null && !IdExternoValor.safeParse(ext).success) e.external_id = `Informe um código válido (até ${IdExternoValor.maxLength} caracteres)`;
  if (modo === 'criar' && !e.cnpj && !FilialDados.shape.cnpj.safeParse(soDigitos(v.cnpj)).success) e.cnpj = 'Confira o CNPJ: ele não é válido';
  validarEnderecoTela(v, e);
  const crt = FilialDados.shape.crt.safeParse(v.crt);
  const regime = regimeDoFormulario(v);
  if (regime !== null && !RegimePisCofins.safeParse(regime).success) e.regime_pis_cofins = 'Escolha cumulativo ou não cumulativo';
  if (!e.end_municipio_ibge && !e.end_uf && !e.regime_pis_cofins) {
    // A série e a emissão da NF-e não são do formulário (T-0152): aqui valem só município, IE e regime; a API revalida o conjunto (D8).
    for (const x of validarFilial({
      uf: (v.end_uf ?? '').trim().toUpperCase(), municipio_ibge: (v.end_municipio_ibge ?? '').trim(), ie: vazioParaNulo(v.ie), emissora: false,
      nfe_serie: null, nfe_numero_inicial: null, ...(crt.success ? { crt: crt.data, regime_pis_cofins: regime as RegimePisCofins | null } : {}),
    })) e[CAMPO_DO_FORMULARIO[x.campo] ?? x.campo] ??= x.mensagem;
  }
  return e;
}

function corpoComum(v: Valores, modo: Modo): Corpo {
  const c: Corpo = {
    external_id: vazioParaNulo(v.external_id),
    razao_social: (v.razao_social ?? '').trim(), nome_fantasia: vazioParaNulo(v.nome_fantasia), ie: vazioParaNulo(v.ie)?.toUpperCase() ?? null, crt: v.crt,
    regime_pis_cofins: regimeDoFormulario(v),
    endereco: enderecoDoFormulario(v),
  };
  if (modo === 'criar') c.cnpj = soDigitos(v.cnpj);
  return c;
}

/** Corpo do POST; `null` se o contrato recusar (a tela mostra os erros de `validarFilialTela`). */
export function corpoCriarFilial(v: Valores): FilialDados | null {
  const r = FilialDados.safeParse(corpoComum(v, 'criar'));
  return r.success ? r.data : null;
}

/** Corpo do PATCH com o que mudou; o endereço, se mudou em qualquer campo, vai inteiro. Sem mudança, `null`. */
export function corpoAlterarFilial(v: Valores, original: FilialResumo): Corpo | null {
  return corpoDoPatch(corpoComum(v, 'editar'), original as unknown as Record<string, unknown>, FilialAtualizacao);
}
