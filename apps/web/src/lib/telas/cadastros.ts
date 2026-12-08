/**
 * Adaptador do cadastros no BKO (v0.3.28): Clientes, Produtos, Filiais e Tabelas de preço (só o cabeçalho; os itens em lote não têm
 * descritor), cada uma com lista, novo e edição. Nenhuma regra de negócio aqui: colunas, filtros, campos por perfil e modo, validação
 * (RN-CAD-01, RN-CAD-02, RN-CAD-06, RN-FIS-02) e o corpo do POST e do PATCH vêm de `@macuxierp/cadastros/web`; a API revalida
 * perfil, tenant e licença do módulo (regra 6). Sem dado pessoal em log.
 */
import { z } from 'zod';
import { EnderecoClienteItem } from '@macuxierp/cadastros/contracts';
import {
  API_CLIENTES, ClienteResumo, ROTA_CLIENTE, ROTA_CLIENTE_NOVO, ROTA_CLIENTES, camposDoCliente, corpoAlterarCliente, corpoCriarCliente, paginaClientes, validarCliente, valoresDoCliente,
  API_FILIAIS, ROTA_FILIAIS, ROTA_FILIAL, ROTA_FILIAL_NOVA, camposDaFilial, corpoAlterarFilial, corpoCriarFilial, paginaFiliais, validarFilialTela, valoresDaFilial,
  API_PRODUTOS, ROTA_PRODUTO, ROTA_PRODUTO_NOVO, ROTA_PRODUTOS, camposDoProduto, corpoAlterarProduto, corpoCriarProduto, paginaProdutos, validarProduto, valoresDoProduto,
  API_TABELAS_PRECO, ROTA_TABELA_PRECO, ROTA_TABELA_PRECO_NOVA, ROTA_TABELAS_PRECO, camposDaTabelaPreco, corpoAlterarTabelaPreco, corpoCriarTabelaPreco, paginaTabelasPreco, validarTabelaPreco, valoresDaTabelaPreco,
  type CampoEdicao, type Modo,
} from '@macuxierp/cadastros/web';
import { colunasDoPerfil } from '@macuxierp/platform-sdk/listas';
import type { Perfil } from '@macuxierp/platform-sdk';
import { cadastroDe, tituloExcluir, type CadastroDeclarado } from '../descritor/cadastro';
import type { CampoFormulario, ColunasCampo, FiltroTela, TelaDescrita, TelaFormulario, TelaLista } from '../descritor/tipos';
import { colunasDoModulo, novaChave } from './comum';

export {
  ROTA_CLIENTES, ROTA_CLIENTE_NOVO, ROTA_CLIENTE, ROTA_PRODUTOS, ROTA_PRODUTO_NOVO, ROTA_PRODUTO, ROTA_FILIAIS, ROTA_FILIAL_NOVA, ROTA_FILIAL, ROTA_TABELAS_PRECO, ROTA_TABELA_PRECO_NOVA, ROTA_TABELA_PRECO,
};

/** Sem o perfil (nunca acontece no shell, que sempre o passa) vale o de menos privilégio. */
const MENOS_PRIVILEGIADO: Perfil = 'vendedor';

type Tipo = 'texto' | 'numero' | 'dinheiro' | 'data' | 'status';
type Valores = Readonly<Record<string, string>>;

// ---- Peças comuns ----

/** Filtro "Situação" que toda lista do cadastros declara (`inativos`); os seletores de cadastro leem do próprio cadastros. */
export const FILTRO_INATIVOS: FiltroTela = { chave: 'inativos', rotulo: 'Situação', tipo: 'selecao', vazio: 'Só ativos', opcoes: [{ valor: 'true', rotulo: 'Ativos e inativos' }] };

const SIM_NAO = [{ valor: 'true', rotulo: 'Sim' }, { valor: 'false', rotulo: 'Não' }] as const;

const inicioLinhaDe = (c: CampoEdicao): boolean => (c as { inicioLinha?: boolean }).inicioLinha === true;
const colunasSeDe = (c: CampoEdicao): CampoFormulario['colunasSe'] => (c as { colunasSe?: CampoFormulario['colunasSe'] }).colunasSe;
const colunasDe = (c: CampoEdicao): ColunasCampo | undefined => (c as { colunas?: ColunasCampo }).colunas;

/** Campo do descritor do módulo no campo do formulário genérico (dinheiro digita como número, em reais; sim/não vira seleção). */
export const paraCampo = (c: CampoEdicao): CampoFormulario => ({
  nome: c.nome, rotulo: c.rotulo, tipo: c.tipo === 'dinheiro' ? 'numero' : c.tipo === 'booleano' ? 'selecao' : c.tipo,
  ...(c.obrigatorio ? { obrigatorio: true } : {}), ...(c.fonte ? { fonte: c.fonte } : {}), ...(c.ajuda ? { ajuda: c.ajuda } : {}), ...((c as { marcador?: string }).marcador ? { marcador: (c as { marcador?: string }).marcador as string } : {}),
  ...(c.tipo === 'booleano' ? { opcoes: SIM_NAO } : c.opcoes ? { opcoes: c.opcoes } : {}), ...(c.mostrarSe ? { mostrarSe: c.mostrarSe } : {}),
  // T-0135: `colunas` chega do cadastros num PR do dono; a leitura tolerante compila com e sem o campo no tipo.
  ...(colunasDe(c) ? { colunas: colunasDe(c) as ColunasCampo } : {}),
  // T-0125 (RD da Filial): `colunasSe` (opcional, do cadastros #976) muda a largura conforme o digitado; leitura tolerante, sem ele vale `colunas`.
  ...(colunasSeDe(c) ? { colunasSe: colunasSeDe(c) as NonNullable<CampoFormulario['colunasSe']> } : {}),
  // v0.3.31: `inicioLinha` (opcional, do cadastros) força começar linha nova; leitura tolerante como `colunas`.
  ...(inicioLinhaDe(c) ? { inicioLinha: true } : {}),
});
const camposDe = (campos: (perfil: Perfil, modo: Modo) => CampoEdicao[], modo: Modo) => (perfil: Perfil): readonly CampoFormulario[] => campos(perfil, modo).map(paraCampo);

interface PaginaDoModulo { colunas: readonly { id: string; valor: unknown }[] }

/** Lista do cadastros a partir da página do módulo: colunas, busca e CSV vêm do descritor; o shell liga a rota, o selo de situação e o botão "Novo". */
export function listaDe(pagina: PaginaDoModulo, o: { rotuloBusca: string; filtros?: readonly FiltroTela[]; tipos: Readonly<Record<string, Tipo>>; novo: NonNullable<TelaLista['novo']>; rota: string; rotuloLinha: string; campoRotulo: string; /** Padrão de cadastro (T-0147). A rota e a permissão vêm de `rota` e `novo`. */ cadastro?: Omit<CadastroDeclarado, 'rota' | 'novo' | 'editar'> }): TelaLista {
  return {
    tipo: 'lista',
    pagina: pagina as unknown as TelaLista['pagina'],
    rotuloBusca: o.rotuloBusca,
    filtrosTela: o.filtros ?? [FILTRO_INATIVOS],
    /** Colunas que o perfil vê (o custo só com `cadastros.produto.editar`; o limite do cliente, com `cadastros.cliente.credito`). */
    colunas: (perfil) => colunasDoModulo(colunasDoPerfil(pagina as unknown as Parameters<typeof colunasDoPerfil>[0], perfil), o.tipos),
    linha: (item) => Object.fromEntries(pagina.colunas.map((c) => [c.id, String((c.valor as (l: unknown) => unknown)(item) ?? '')])),
    selos: (item) => ({ inativo: item.inativo === true ? [{ texto: 'Inativo', tom: 'neutro' }] : [] }),
    novo: o.novo,
    rotaDaLinha: (l) => o.rota.replace(':id', String(l.id)),
    rotuloDaLinha: (l) => `${o.rotuloLinha} ${String(l[o.campoRotulo] ?? '')}`.trim(),
    nomeDoRegistro: (l) => String(l[o.campoRotulo] ?? ''),
    ...(o.cadastro ? { cadastro: cadastroDe({ ...o.cadastro, rota: o.rota, novo: o.novo.rota, ...(o.novo.criar ? { editar: o.novo.criar } : {}) }) } : {}),
  };
}

interface Cadastro<R> {
  api: string; voltar: string; salvar: string;
  campos: (perfil: Perfil, modo: Modo) => CampoEdicao[];
  validar: (v: Valores, modo: Modo, perfil: Perfil) => Valores;
  criar: (v: Valores, perfil: Perfil) => unknown;
  abrir: (corpo: unknown) => { valores: Valores; original: R };
  patch: (v: Valores, original: R, perfil: Perfil) => unknown;
  /** Duplicar (T-0147): campos únicos ou fiscais que nascem em branco na cópia (`?de=<id>`); ausente = a tela não tem cópia (Produtos). */
  copiaEmBranco?: readonly string[];
  /** 'grande' força a janela grande do cadastro (linha de 12 colunas com campos curtos). */
  tamanho?: 'grande';
  /** Input no pé do campo (classe `formulario--alinhar-base`), para rótulo que quebra em 2 linhas. */
  alinharBase?: true;
}

/** Novo (POST) e edição (PATCH só do que mudou, em `api/:id`; a rota é declarada em `escritaDeclarada`) do mesmo cadastro. */
export function formularios<R>(f: Cadastro<R>): { novo: TelaFormulario; editar: TelaFormulario } {
  const base = { api: f.api, depois: () => f.voltar, voltar: f.voltar, novaChave } as const;
  const novo: TelaFormulario = {
    tipo: 'formulario', ...base, enviar: f.salvar, ...(f.tamanho ? { tamanho: f.tamanho } : {}), ...(f.alinharBase ? { alinharBase: f.alinharBase } : {}),
    campos: camposDe(f.campos, 'criar')(MENOS_PRIVILEGIADO), camposDoPerfil: camposDe(f.campos, 'criar'),
    validar: (v, _i, perfil) => ({ ...f.validar(v, 'criar', perfil ?? MENOS_PRIVILEGIADO) }),
    montar: (v, _i, perfil) => {
      const corpo = f.criar(v, perfil ?? MENOS_PRIVILEGIADO);
      if (!corpo) throw new Error('formulário inválido');
      return corpo;
    },
    ...(f.copiaEmBranco ? { copia: { ler: (id: string) => `${f.api}/${encodeURIComponent(id)}`, abrir: (c: unknown) => ({ ...f.abrir(c).valores }), emBranco: f.copiaEmBranco } } : {}),
  };
  const editar: TelaFormulario = {
    tipo: 'formulario', ...base, enviar: 'Salvar alterações', ...(f.tamanho ? { tamanho: f.tamanho } : {}), ...(f.alinharBase ? { alinharBase: f.alinharBase } : {}),
    campos: camposDe(f.campos, 'editar')(MENOS_PRIVILEGIADO), camposDoPerfil: camposDe(f.campos, 'editar'),
    validar: (v, _i, perfil) => ({ ...f.validar(v, 'editar', perfil ?? MENOS_PRIVILEGIADO) }),
    montar: () => { throw new Error('edição usa montarPatch'); },
    edicao: { ler: (id) => `${f.api}/${encodeURIComponent(id)}`, abrir: (c) => f.abrir(c), montarPatch: (v, original, perfil) => f.patch(v, original as R, perfil) },
  };
  return { novo, editar };
}

// ---- Clientes ----

const ClienteComEnderecos = ClienteResumo.extend({
  enderecos: z.array(EnderecoClienteItem).optional(),
});
type ClienteComEnderecos = z.infer<typeof ClienteComEnderecos>;

const LEITURAS_IBGE = [
  { caminho: '/v1/cadastros/ibge/ufs', schema: z.object({ itens: z.array(z.unknown()) }).passthrough() },
  { caminho: '/v1/cadastros/ibge/municipios', comConsulta: true, schema: z.object({ itens: z.array(z.unknown()) }).passthrough() },
  { caminho: '/v1/cadastros/ibge/bairros', comConsulta: true, schema: z.object({ itens: z.array(z.unknown()) }).passthrough() },
] as const;

type PrefixoEnd = 'end' | 'end_cob' | 'end_ent';
const CAMPOS_END_SUFIXOS = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'uf', 'codigo_uf', 'municipio_ibge'] as const;

function extrairEnderecoBloco(v: Valores, prefixo: PrefixoEnd, tipo: 'principal' | 'cobranca' | 'entrega') {
  const k = (s: string) => (v[`${prefixo}_${s}`] ?? '').trim();
  const cep = k('cep').replace(/\D/g, '');
  const mun = k('municipio_ibge').replace(/\D/g, '');
  const uf = k('uf').toUpperCase();
  const codUf = k('codigo_uf').replace(/\D/g, '') || (mun.length === 7 ? mun.slice(0, 2) : '');
  return {
    tipo,
    logradouro: k('logradouro'),
    numero: k('numero'),
    complemento: k('complemento') || null,
    bairro: k('bairro'),
    municipio_ibge: mun,
    codigo_municipio: mun,
    uf,
    codigo_uf: codUf || undefined,
    cep,
    pais_bacen: '1058',
  };
}

function blocoEndPreenchido(v: Valores, prefixo: PrefixoEnd): boolean {
  if (v[`${prefixo}_mesmo_principal`] === 'true') return false;
  return CAMPOS_END_SUFIXOS.some((s) => (v[`${prefixo}_${s}`] ?? '').trim() !== '');
}

function validarBlocoEndOpcional(v: Valores, prefixo: PrefixoEnd, erros: Record<string, string>) {
  if (!blocoEndPreenchido(v, prefixo)) return;
  const e = extrairEnderecoBloco(v, prefixo, prefixo === 'end_cob' ? 'cobranca' : 'entrega');
  if (e.cep.length !== 8) erros[`${prefixo}_cep`] = 'Informe o CEP com 8 dígitos.';
  if (!e.logradouro) erros[`${prefixo}_logradouro`] = 'Informe o logradouro.';
  if (!e.numero) erros[`${prefixo}_numero`] = 'Informe o número.';
  if (!e.bairro) erros[`${prefixo}_bairro`] = 'Informe o bairro.';
  if (e.uf.length !== 2) erros[`${prefixo}_uf`] = 'Selecione a UF.';
  if (e.municipio_ibge.length !== 7) erros[`${prefixo}_municipio_ibge`] = 'Selecione o município (IBGE).';
}

function valoresEnderecosDoCliente(c: ClienteComEnderecos): Record<string, string> {
  const lista = c.enderecos ?? [];
  const principal = lista.find((e) => e.tipo === 'principal') ?? lista[0];
  const cobranca = lista.find((e) => e.tipo === 'cobranca');
  const entrega = lista.find((e) => e.tipo === 'entrega');
  const mapear = (prefixo: PrefixoEnd, e: EnderecoClienteItem | undefined): Record<string, string> => ({
    [`${prefixo}_cep`]: e?.cep ?? '',
    [`${prefixo}_logradouro`]: e?.logradouro ?? '',
    [`${prefixo}_numero`]: e?.numero ?? '',
    [`${prefixo}_complemento`]: e?.complemento ?? '',
    [`${prefixo}_bairro`]: e?.bairro ?? '',
    [`${prefixo}_uf`]: e?.uf ?? '',
    [`${prefixo}_codigo_uf`]: e?.codigo_uf ?? (e?.municipio_ibge ? e.municipio_ibge.slice(0, 2) : ''),
    [`${prefixo}_municipio_ibge`]: e?.codigo_municipio ?? e?.municipio_ibge ?? '',
  });
  return {
    ...mapear('end', principal),
    end_cob_mesmo_principal: cobranca ? 'false' : 'true',
    ...mapear('end_cob', cobranca),
    end_ent_mesmo_principal: entrega ? 'false' : 'true',
    ...mapear('end_ent', entrega),
  };
}

function montarEnderecosEnvio(v: Valores) {
  const lista = [extrairEnderecoBloco(v, 'end', 'principal')];
  if (blocoEndPreenchido(v, 'end_cob')) lista.push(extrairEnderecoBloco(v, 'end_cob', 'cobranca'));
  if (blocoEndPreenchido(v, 'end_ent')) lista.push(extrairEnderecoBloco(v, 'end_ent', 'entrega'));
  return lista;
}

/** Filtros do descritor (`filial_id`, `vendedor_id`) mais o "inativos" que a página declara; os seletores leem do próprio cadastros. */
const FILTROS_CLIENTES: readonly FiltroTela[] = [
  { chave: 'filial_id', rotulo: 'Filial', tipo: 'cadastro', fonte: '/v1/cadastros/filiais' },
  { chave: 'vendedor_id', rotulo: 'Vendedor', tipo: 'cadastro', fonte: '/v1/cadastros/vendedores' },
  FILTRO_INATIVOS,
];

const CLIENTE = formularios<ClienteComEnderecos>({
  api: API_CLIENTES,
  voltar: ROTA_CLIENTES,
  salvar: 'Salvar',
  tamanho: 'grande',
  campos: camposDoCliente,
  validar: (v, modo, perfil) => {
    const e: Record<string, string> = { ...validarCliente(v, modo, perfil) };
    if (modo === 'editar' && blocoEndPreenchido(v, 'end')) {
      const p = extrairEnderecoBloco(v, 'end', 'principal');
      if (p.cep.length !== 8) e.end_cep = 'Informe o CEP com 8 dígitos.';
      if (!p.logradouro) e.end_logradouro = 'Informe o logradouro.';
      if (!p.numero) e.end_numero = 'Informe o número.';
      if (!p.bairro) e.end_bairro = 'Informe o bairro.';
      if (p.uf.length !== 2) e.end_uf = 'Selecione a UF.';
      if (p.municipio_ibge.length !== 7) e.end_municipio_ibge = 'Selecione o município (IBGE).';
    }
    validarBlocoEndOpcional(v, 'end_cob', e);
    validarBlocoEndOpcional(v, 'end_ent', e);
    return e;
  },
  criar: (v, perfil) => {
    const base = corpoCriarCliente(v, perfil);
    if (!base) return null;
    const extras = montarEnderecosEnvio(v).slice(1);
    const principalBase = base.enderecos[0];
    const mun = principalBase?.municipio_ibge ?? '';
    const principalComIbge = principalBase
      ? {
          ...principalBase,
          codigo_municipio: mun,
          codigo_uf: (v.end_codigo_uf ?? '').replace(/\D/g, '') || (mun.length === 7 ? mun.slice(0, 2) : undefined),
        }
      : undefined;
    return {
      ...base,
      enderecos: [...(principalComIbge ? [principalComIbge] : []), ...extras],
    };
  },
  abrir: (c) => {
    const r = ClienteComEnderecos.parse(c);
    return {
      valores: {
        ...valoresDoCliente(r),
        ...valoresEnderecosDoCliente(r),
      },
      original: r,
    };
  },
  patch: (v, original, perfil) => {
    const basePatch = corpoAlterarCliente(v, original, perfil);
    const origVals = valoresEnderecosDoCliente(original);
    const mudouEndereco =
      (original.enderecos !== undefined || blocoEndPreenchido(v, 'end'))
      && (
        CAMPOS_END_SUFIXOS.some((s) => (v[`end_${s}`] ?? '').trim() !== (origVals[`end_${s}`] ?? '').trim())
        || (v.end_cob_mesmo_principal ?? 'true') !== (origVals.end_cob_mesmo_principal ?? 'true')
        || CAMPOS_END_SUFIXOS.some((s) => (v[`end_cob_${s}`] ?? '').trim() !== (origVals[`end_cob_${s}`] ?? '').trim())
        || (v.end_ent_mesmo_principal ?? 'true') !== (origVals.end_ent_mesmo_principal ?? 'true')
        || CAMPOS_END_SUFIXOS.some((s) => (v[`end_ent_${s}`] ?? '').trim() !== (origVals[`end_ent_${s}`] ?? '').trim())
      );
    if (!mudouEndereco) return basePatch;
    const enderecos = montarEnderecosEnvio(v);
    if (enderecos[0]?.municipio_ibge.length !== 7) return basePatch;
    return { ...(basePatch ?? {}), enderecos };
  },
  copiaEmBranco: ['documento'], // CNPJ/CPF é único; `external_id` nunca se copia (NUNCA_COPIA)
});
export const NOVO_CLIENTE: TelaFormulario = { ...CLIENTE.novo, leituras: LEITURAS_IBGE };
export const EDITAR_CLIENTE: TelaFormulario = { ...CLIENTE.editar, leituras: LEITURAS_IBGE };
export const LISTA_CLIENTES: TelaLista = listaDe(paginaClientes, {
  rotuloBusca: 'Razão social, fantasia ou CNPJ/CPF', filtros: FILTROS_CLIENTES, rota: ROTA_CLIENTE, rotuloLinha: 'Abrir cliente', campoRotulo: 'razao_social',
  tipos: { prazo_medio_dias: 'numero', limite_credito_centavos: 'dinheiro', inativo: 'status' },
  novo: { rota: ROTA_CLIENTE_NOVO, rotulo: 'Novo cliente', criar: 'cadastros.cliente.editar' },
  cadastro: { api: API_CLIENTES, formularioNovo: NOVO_CLIENTE, janela: { nome: 'cliente', salvo: 'Cliente salvo.' }, excluir: { titulo: tituloExcluir('o cliente', 'razao_social') } },
});

// ---- Produtos, Filiais e Tabelas de preço ----

const PRODUTO = formularios({
  api: API_PRODUTOS, voltar: ROTA_PRODUTOS, salvar: 'Salvar', tamanho: 'grande', campos: camposDoProduto, validar: validarProduto, criar: corpoCriarProduto,
  abrir: (c) => { const p = paginaProdutos.item.parse(c); return { valores: valoresDoProduto(p), original: p }; },
  patch: corpoAlterarProduto,
  copiaEmBranco: ['codigo', 'ean', 'caixa_master_ean'], // código e EANs são únicos; `external_id` nunca se copia (NUNCA_COPIA)
});

export const LISTA_PRODUTOS = listaDe(paginaProdutos, {
  rotuloBusca: 'Código, descrição ou EAN', tipos: { custo_centavos: 'dinheiro', inativo: 'status' }, rota: ROTA_PRODUTO, rotuloLinha: 'Abrir produto', campoRotulo: 'descricao',
  novo: { rota: ROTA_PRODUTO_NOVO, rotulo: 'Novo produto', criar: 'cadastros.produto.editar' },
  cadastro: { api: API_PRODUTOS, formularioNovo: PRODUTO.novo, janela: { nome: 'produto', salvo: 'Produto salvo.' }, excluir: { titulo: tituloExcluir('o produto', 'descricao') } },
});
const FILIAL = formularios({
  api: API_FILIAIS, voltar: ROTA_FILIAIS, salvar: 'Salvar', campos: camposDaFilial, validar: validarFilialTela, criar: (v) => corpoCriarFilial(v),
  abrir: (c) => { const f = paginaFiliais.item.parse(c); return { valores: valoresDaFilial(f), original: f }; },
  patch: (v, o) => corpoAlterarFilial(v, o),
  // CNPJ e IE são únicos por filial e nascem em branco. Padrão, emissão, série e número da NF-e saíram do formulário (T-0152, ADR 0026):
  // vivem nos Parâmetros e a cópia não os leva (regra 7, numeração sem buraco).
  copiaEmBranco: ['cnpj', 'ie'],
});
/** Cabeçalho da tabela de preço na grade de 12 colunas (MENOS É MAIS, ERP-UI-01/02): Nome em 6, Início em 3 e Fim em 3, fechando 12 colunas numa linha sem sobra lateral. */
const COLUNAS_TABELA_PRECO: Readonly<Record<string, 3 | 6>> = { nome: 6, vigencia_inicio: 3, vigencia_fim: 3 };
const camposDaTabelaPrecoNaGrade = (perfil: Perfil, modo: Modo) => camposDaTabelaPreco(perfil, modo).map(({ ajuda: _ajuda, ...c }) => ({ ...c, ...(c.nome === 'vigencia_fim' ? { rotulo: 'Fim (opcional)' } : {}), ...(c.nome in COLUNAS_TABELA_PRECO ? { colunas: COLUNAS_TABELA_PRECO[c.nome]! } : {}) }));
const TABELA = formularios({
  api: API_TABELAS_PRECO, voltar: ROTA_TABELAS_PRECO, salvar: 'Salvar', tamanho: 'grande', campos: camposDaTabelaPrecoNaGrade, validar: validarTabelaPreco, criar: (v) => corpoCriarTabelaPreco(v),
  abrir: (c) => { const t = paginaTabelasPreco.item.parse(c); return { valores: valoresDaTabelaPreco(t), original: t }; },
  patch: (v, o) => corpoAlterarTabelaPreco(v, o),
  copiaEmBranco: [], // a tabela padrão saiu do formulário (T-0152, ADR 0026): é parâmetro; a cópia não a leva
});

export const LISTA_FILIAIS = listaDe(paginaFiliais, {
  rotuloBusca: 'Razão social ou CNPJ', tipos: { nfe_serie: 'numero', inativo: 'status' }, rota: ROTA_FILIAL, rotuloLinha: 'Abrir filial', campoRotulo: 'razao_social',
  novo: { rota: ROTA_FILIAL_NOVA, rotulo: 'Nova filial', criar: 'cadastros.filial.editar' },
  cadastro: { api: API_FILIAIS, formularioNovo: FILIAL.novo, janela: { nome: 'filial', salvo: 'Filial salva.' }, excluir: { titulo: tituloExcluir('a filial', 'razao_social') } },
});
export const LISTA_TABELAS_PRECO = listaDe(paginaTabelasPreco, {
  rotuloBusca: 'Nome da tabela', tipos: { inativo: 'status' }, rota: ROTA_TABELA_PRECO, rotuloLinha: 'Abrir tabela de preço', campoRotulo: 'nome',
  novo: { rota: ROTA_TABELA_PRECO_NOVA, rotulo: 'Nova tabela de preço', criar: 'cadastros.preco.editar' },
  cadastro: {
    // ERP-UI-01/02: janela própria em abas ("Dados cadastrais" e "Itens de preço") sobre a lista, preservando busca e filtros.
    api: API_TABELAS_PRECO, formularioNovo: TABELA.novo, janela: { nome: 'tabela de preço', salvo: 'Tabela de preço salva.' }, janelaPropria: true,
    excluir: { titulo: tituloExcluir('a tabela', 'nome'), desabilitada: (l) => (l.padrao === true ? 'A tabela padrão não se exclui: marque outra como padrão antes.' : undefined) },
  },
});

export const NOVO_PRODUTO = PRODUTO.novo;
export const EDITAR_PRODUTO = PRODUTO.editar;
export const NOVA_FILIAL = FILIAL.novo;
export const EDITAR_FILIAL = FILIAL.editar;
export const NOVA_TABELA_PRECO = TABELA.novo;
export const EDITAR_TABELA_PRECO = TABELA.editar;

export const TELAS_CADASTROS: Readonly<Record<string, TelaDescrita>> = {
  [ROTA_CLIENTES]: LISTA_CLIENTES,
  [ROTA_CLIENTE_NOVO]: NOVO_CLIENTE,
  [ROTA_CLIENTE]: EDITAR_CLIENTE,
  [ROTA_PRODUTOS]: LISTA_PRODUTOS,
  [ROTA_PRODUTO_NOVO]: NOVO_PRODUTO,
  [ROTA_PRODUTO]: EDITAR_PRODUTO,
  [ROTA_FILIAIS]: LISTA_FILIAIS,
  [ROTA_FILIAL_NOVA]: NOVA_FILIAL,
  [ROTA_FILIAL]: EDITAR_FILIAL,
  [ROTA_TABELAS_PRECO]: LISTA_TABELAS_PRECO,
  [ROTA_TABELA_PRECO_NOVA]: NOVA_TABELA_PRECO,
  [ROTA_TABELA_PRECO]: EDITAR_TABELA_PRECO,
};
