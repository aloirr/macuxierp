/**
 * T-0065 (a) (testes): fumaça das telas × API real. A v0.3.5 saiu com a aba Cargas do /config chamando um GET que a API não
 * tinha (404). Aqui, TODO GET que o web chama (BKO em apps/web/src e as funções de API de modules/<m>/web, mais o portal
 * /config) vai à API de produção (`appPgDeTeste` com `modulos: 'producao'`, via `montarApiPg`) e não pode cair no 404
 * genérico do `setNotFoundHandler` (apps/api/src/app.ts: `{ codigo: 'NAO_ENCONTRADO', mensagem: 'Rota não encontrada' }`)
 * nem dar 5xx. 200 e 4xx de regra (inclusive 404 de registro inexistente, que traz outra mensagem) são aceitos.
 *
 * Parâmetros (camada a; a camada b segue o campo `origem` do JSON): empresa = o tenant de teste; filial = filial real criada pela API; cadastro e entidade = valores válidos do
 * SDK; demais `:id` = UUID fictício (404 de regra aceito). Dados fictícios. Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CAMINHOS_BANCO_DADOS_PLATAFORMA,
  CAMINHOS_CARGAS_PLATAFORMA,
  CAMINHOS_EMAIL_PLATAFORMA,
  CAMINHOS_ENTRADA_PLATAFORMA,
  CAMINHOS_IA_PLATAFORMA,
  CAMINHOS_PERFIS_PLATAFORMA,
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CADASTROS_CARGA_PORTAL,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  CAMINHOS_INTEGRACAO_FDV_TENANT,
  ENTIDADES_CARGA_PORTAL,
  ENTIDADES_ENTRADA,
  ENTIDADES_ENVIO_FDV,
  PREFIXO_PLATAFORMA,
} from '../../../packages/platform-sdk/src/index';
import { CAMINHOS_API_REST_PLATAFORMA } from '../../../packages/platform-sdk/src/portal-api-rest';
import { PG_DISPONIVEL } from '../../../packages/platform-sdk/src/pg-testes';
import { clienteValido, filialValida, produtoValido } from '../../../modules/cadastros/api/fixtures-teste';
import { BUSCA, caminhoDaBusca, caminhosPorIds, fonteComBusca } from '../../../apps/web/src/lib/descritor/busca';
import { urlDaConfiguracaoDaFilial, urlDoDanfe, urlDoXml } from '../../../modules/faturamento/web/index';
import { apiItensPreco } from '../../../modules/cadastros/web/index';
import { ROTAS_NOTIFICACOES, ROTAS_USUARIOS_CONFIG } from '../../../modules/core/contracts/index';
import { ROTAS_CARTEIRA } from '../../../modules/cadastros/contracts/index';
import { API_REGRA } from '../../../apps/web/src/lib/telas/fiscal';
import { PAGINAS_REGISTRADAS } from '../../../apps/web/src/lib/paginas';
import { telaDaRota } from '../../../apps/web/src/lib/telas';
import type { ExecutorDeAcoes, TelaDescrita } from '../../../apps/web/src/lib/descritor/tipos';
import { montarApiPg } from '../../apoio/api-pg';
import { arquivosDoWeb, ehRotaInexistente, preencherCaminho, RAIZ, UUID_FICTICIO } from '../../apoio/caminhos';
import { atalhosPortal, inserirSuperadmin } from '../../apoio/portal-pg';

const ID = ':id';
/** Id passado às funções de caminho das telas (`api(id)`, `eventosApi(id)`): sem caracteres que o `encodeURIComponent` troque. */
const ID_DA_TELA = 'IDDATELAT0065';

// ---------------------------------------------------------------- 1. varredura do fonte

/**
 * Início de uma chamada GET do web. Os wrappers são os de apps/web/src/lib/api.ts, lib/listas.ts e lib/config/api.ts e o
 * `chamar` dos clientes dos módulos; a declaração da função (`function baixarCsv(`) é descartada à parte, e também a chamada nos
 * arquivos que importam `baixarCsv` de `@/lib/baixar-csv` (#717, só monta o arquivo no navegador, sem GET; o de `lib/api.ts` continua
 * varrido).
 */
const BAIXAR_CSV_LOCAL = /import\s*\{[^}]*\bbaixarCsv\b[^}]*\}\s*from\s*'@\/lib\/baixar-csv'/;
const CHAMADA_GET = /\b(?:chamar\(\s*'GET'\s*,|getValidado\(|buscarRegistro\(|buscarPagina\(|baixarCsv\(|baixarArquivo\()\s*/g;

/** Texto bruto do primeiro argumento a partir de `i` (até a `,` ou o `)` do mesmo nível), pulando textos e templates. */
function primeiroArgumento(src: string, i: number): string {
  let nivel = 0;
  let j = i;
  for (; j < src.length; j++) {
    const c = src[j];
    if (c === "'" || c === '"') j = src.indexOf(c, j + 1);
    else if (c === '`') j = fimDoTemplate(src, j);
    else if ('([{'.includes(c!)) nivel++;
    else if (')]}'.includes(c!)) {
      if (nivel === 0) break;
      nivel--;
    } else if (c === ',' && nivel === 0) break;
  }
  return src.slice(i, j).trim();
}

/** Índice da crase que fecha o template aberto em `i` (templates aninhados em `${}` inclusos). */
function fimDoTemplate(src: string, i: number): number {
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === '`') return j;
    if (src[j] === '$' && src[j + 1] === '{') j = fimDaExpressao(src, j + 2);
  }
  throw new Error('template sem fim');
}
function fimDaExpressao(src: string, i: number): number {
  let nivel = 0;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === '`') j = fimDoTemplate(src, j);
    else if (c === "'" || c === '"') j = src.indexOf(c, j + 1);
    else if (c === '{') nivel++;
    else if (c === '}') {
      if (nivel === 0) return j;
      nivel--;
    }
  }
  throw new Error('expressão sem fim');
}

/** Caminho de um literal: `${}` num segmento inteiro → `:id`; colado (consulta) → some; corta no `?`. Null se não é literal de caminho. */
function caminhoDoLiteral(arg: string): string | null {
  if (arg.startsWith("'")) return arg.slice(1, -1).split('?')[0]!;
  if (!arg.startsWith('`') || arg.startsWith('`${')) return null;
  let s = '';
  for (let j = 1; j < arg.length - 1; j++) {
    if (arg[j] === '$' && arg[j + 1] === '{') {
      const fim = fimDaExpressao(arg, j + 2);
      const depois = arg[fim + 1];
      s += s.endsWith('/') && (depois === '/' || depois === '`' || depois === '?') ? ID : '';
      j = fim;
    } else s += arg[j];
  }
  return s.split('?')[0]!;
}

/** Prefixo dos caminhos do arquivo (portal ou cliente de módulo); '' quando o caminho já é completo (`/v1/...`). */
function prefixoDo(arquivo: string, src: string): string {
  if (arquivo.startsWith('apps/web/src/lib/config/')) return PREFIXO_PLATAFORMA;
  return /\$\{cfg\.baseUrl\}(\/v1\/[a-z-]+)\$\{caminho\}/.exec(src)?.[1] ?? '';
}

interface Varredura {
  literais: { origem: string; caminho: string }[];
  dinamicas: string[];
}
function varrer(): Varredura {
  const v: Varredura = { literais: [], dinamicas: [] };
  for (const abs of arquivosDoWeb()) {
    const src = readFileSync(abs, 'utf8');
    const arquivo = relative(RAIZ, abs).split('\\').join('/');
    const prefixo = prefixoDo(arquivo, src);
    const csvLocal = BAIXAR_CSV_LOCAL.test(src);
    for (const m of src.matchAll(CHAMADA_GET)) {
      if (/function\s+$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
      if (csvLocal && m[0].startsWith('baixarCsv(')) continue;
      const arg = primeiroArgumento(src, m.index + m[0].length);
      const linha = src.slice(0, m.index).split('\n').length;
      const chave = `${arquivo} :: ${arg.replace(/\s+/g, ' ')}`;
      // Template com parâmetro que não é id (ex.: a entidade do Log FDV): classificado à mão no NAO_EXTRAIVEIS, cuja
      // fonte em GETS_ESTRUTURADOS gera os caminhos reais; sem isto viraria um `:id` com UUID fictício (RD-1733).
      const caminho = chave in NAO_EXTRAIVEIS ? null : caminhoDoLiteral(arg);
      if (caminho === null) v.dinamicas.push(chave);
      else v.literais.push({ origem: `${arquivo}:${linha}`, caminho: `${prefixo}${caminho}` });
    }
  }
  return v;
}

/**
 * Chamadas GET do web com caminho não literal, e de onde o caminho vem (coberto pelas fontes estruturadas abaixo).
 * Chamada nova com caminho não literal: classifique aqui e garanta que a fonte dela entra em `GETS_ESTRUTURADOS`.
 */
const NAO_EXTRAIVEIS: Readonly<Record<string, string>> = {
  'apps/web/src/components/descritor/lista-generica.tsx :: tela.pagina.api': 'lista da tela (TelaLista.pagina.api)',
  // T-0150: as fontes dos filtros, dos formulários e da grade de preços saíram de lista-generica, tela-generica e itens-preco para o
  // opcoes-servidor (lista curta até 200 e rótulos por `?ids=`); produto e cliente passam a ser buscados pela Server Action acoes-busca.
  // T-0151: urlDaFonte aceita o `?perfil=` do resumo de usuários do core (fonte do Superior).
  'apps/web/src/lib/descritor/opcoes-servidor.ts :: urlDaFonte(fonte)': 'fontes dos filtros, dos formulários e da grade de preços (TelaLista.filtrosTela[].fonte, campos[].fonte, itens.fonte; T-0150, urlDaFonte T-0151)',
  'apps/web/src/lib/descritor/opcoes-servidor.ts :: caminho': 'rótulos por id das fontes (`<fonte>?ids=a,b&limite=N`, caminhosPorIds; T-0150)',
  'apps/web/src/app/(shell)/[modulo]/[...pagina]/acoes-busca.ts :: caminho': 'sugestões do seletor com busca (`<fonte>?busca=<texto>&limite=20`, caminhoDaBusca, só produtos e clientes; T-0150)',
  'apps/web/src/components/descritor/tela-generica.tsx :: tela.api(id)': 'detalhe (TelaDetalhe.api)',
  'apps/web/src/components/usuarios/janela-do-usuario.tsx :: urlDaFonte(fonte)': 'fontes da janela do usuário (campos[].fonte: Superior pelo resumo de usuários, T-0151)',
  'apps/web/src/components/descritor/tela-generica.tsx :: tela.edicao.ler(id)': 'registro da edição (TelaFormulario.edicao.ler, v0.3.28)',
  'apps/web/src/components/descritor/tela-generica.tsx :: tela.motivosApi': 'catálogo de motivos (TelaDetalhe.motivosApi)',
  'apps/web/src/components/descritor/tela-generica.tsx :: tela.eventosApi(id)': 'histórico (TelaDetalhe.eventosApi)',
  'apps/web/src/app/(shell)/[modulo]/[...pagina]/acoes.ts :: caminho': 'leituras dos diálogos (ExecutorDeAcoes.leituras, via leituraDeclarada)',
  'apps/web/src/app/exportar-csv/route.ts :: `${tela.pagina.api}/exportar${paraQuery(filtros)}`': 'CSV da lista (`<TelaLista.pagina.api>/exportar`)',
  'apps/web/src/lib/proxy-download.ts :: caminho': 'XML e DANFE da nota (urlDoXml/urlDoDanfe, lista fechada de lib/arquivos.ts) e CSV do Log FDV (caminhoDoLogCsv)',
  'apps/web/src/lib/descritor/origem.ts :: caminho(id)': 'registro de origem do Duplicar (`?de=<id>`; TelaFormulario.copia.ler e COPIA_DA_REGRA, T-0147)',
  // T-0158 (#1311): telas próprias do pedido; os caminhos reais (/v1/pedido/pedidos e as listas do cadastros) já estão no JSON por outras telas.
  'apps/web/src/components/pedido/lista-pedidos.tsx :: tela.pagina.api': 'lista de pedidos (LISTA_PEDIDOS.pagina.api = /v1/pedido/pedidos, T-0158)',
  'apps/web/src/components/pedido/novo-pedido.tsx :: urlDaFonte(`${CADASTROS}/condicoes-pagamento`)': 'condições com o financeiro do prazo no Novo pedido (fonte /v1/cadastros/condicoes-pagamento, T-0158)',
  'apps/web/src/lib/pedido-refs.ts :: caminho': 'nomes e códigos por id da lista de pedidos (`<fonte do cadastros>?ids=`: filiais, vendedores, clientes e condições, caminhosPorIds; T-0158)',
  'apps/web/src/lib/listas.ts :: urlDaLista(caminhoApi, filtros)': 'miolo do buscarPagina (mesma lista de TelaLista.pagina.api)',
  'apps/web/src/lib/config/api.ts :: rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ler, id)': 'aba Integração do /config (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ler)',
  'apps/web/src/lib/config/api.ts :: rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.monitor, id)': 'monitor do conector na aba Integração (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.monitor)',
  'apps/web/src/lib/config/api.ts :: rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.log, id, entidade)': 'log da carga por cadastro na aba Integração (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.log)',
  'apps/web/src/lib/config/api.ts :: rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ligacoes, id)': 'contadores e histórico da ligação ERP → Macuxi FDV na aba Integrações (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ligacoes, T-0131)',
  'apps/web/src/lib/config/api.ts :: rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.cadastros, id)': 'tabela por cadastro da tela Integração (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.cadastros, T-0145a)',
  "apps/web/src/lib/config/api.ts :: rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.loteErros, id).replace(':lote', lote)": 'Ver erros do lote no Visualizar log da tela Integração (CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.loteErros, T-0145a)',
  // T-0161: dois parâmetros (empresa e lote); o lote entra como o UUID fictício em GETS_ESTRUTURADOS (formato 1, um parâmetro só).
  "apps/web/src/lib/config/entrada-api.ts :: rota(CAMINHO_LOTE_ERROS_ENTRADA, id).replace(':lote', lote)":
    'Ver erros do lote da entrada no Visualizar log (T-0161)',
  'apps/web/src/lib/config/api.ts :: CAMINHOS_PERFIS_PLATAFORMA.ler': 'matriz da tela Perfis da plataforma (T-0165)',
  'apps/web/src/lib/config/api.ts :: CAMINHOS_PROGRAMAS_PLATAFORMA.listar': 'lista da tela Repositórios de programas da plataforma (REP)',
  // T-0166: a janela Entidades e o Visualizar log da entrada levam `?conector_id=` (e o log, a entidade); fonte em GETS_ESTRUTURADOS.
  "apps/web/src/lib/config/entrada-api.ts :: `${rota(CAMINHOS_ENTRADA_PLATAFORMA.entidades, id)}?conector_id=${encodeURIComponent(conectorId)}`":
    'janela Entidades da entrada (CAMINHOS_ENTRADA_PLATAFORMA.entidades, T-0166)',
  "apps/web/src/lib/config/entrada-api.ts :: `${rota(CAMINHOS_ENTRADA_PLATAFORMA.log, id).replace(':entidade', e.data)}?conector_id=${encodeURIComponent(conectorId)}`":
    'Visualizar log da entrada por entidade (CAMINHOS_ENTRADA_PLATAFORMA.log, por ENTIDADES_ENTRADA, T-0166)',
  'apps/web/src/lib/config/api.ts :: CAMINHOS_EQUIPE_PLATAFORMA.listar': 'lista da equipe na tela Acesso do /config (CAMINHOS_EQUIPE_PLATAFORMA.listar, #1055)',
  'apps/web/src/lib/config/api.ts :: CAMINHOS_EQUIPE_PLATAFORMA.auditoria': 'auditoria da equipe na tela Acesso do /config (CAMINHOS_EQUIPE_PLATAFORMA.auditoria, T-0140-B)',
  'apps/web/src/lib/config/api.ts :: caminhoUsuario(ROTAS_USUARIOS_CONFIG.filiais.caminho, id)': 'filiais da empresa no cadastro de usuário do /config (ROTAS_USUARIOS_CONFIG.filiais, #1011)',
  "apps/web/src/lib/config/cargas-api.ts :: caminho('situacao', id)": 'aba Cargas do /config (CAMINHOS_CARGAS_PLATAFORMA.situacao)',
  "apps/web/src/lib/config/cargas-api.ts :: caminho('modelo', id, cadastro)": 'modelo da carga (CAMINHOS_CARGAS_PLATAFORMA.modelo, por cadastro)',
  'apps/web/src/app/(shell)/[modulo]/[...pagina]/telas-quadro.tsx :: FILIAIS': 'filiais do quadro de configuração da NF-e (constante FILIAIS do telas-quadro.tsx)',
  'apps/web/src/app/(shell)/[modulo]/[...pagina]/telas-quadro.tsx :: urlDaConfiguracaoDaFilial(f.id)': 'configuração fiscal de cada filial no quadro (urlDaConfiguracaoDaFilial)',
  'apps/web/src/app/(shell)/[modulo]/[...pagina]/acoes-log-fdv.ts :: `/v1/integracao-fdv/entidades/${encodeURIComponent(e)}/log`':
    'Log do BKO por cadastro (CAMINHOS_INTEGRACAO_FDV_TENANT.log, por ENTIDADES_ENVIO_FDV)',
  "apps/web/src/app/(shell)/[modulo]/[...pagina]/tela-fiscal.tsx :: API_REGRA.replace(':id', id)": 'detalhe da regra fiscal (API_REGRA de lib/telas/fiscal, T-0127)',
  'apps/web/src/components/cadastros-outros/itens-preco.tsx :: apiItensPreco(id)': 'itens da tabela de preço (apiItensPreco do cadastros; T-0123 lote C)',
  "modules/integracao-fdv/web/cliente.ts :: CAMINHOS_INTEGRACAO_FDV_TENANT.log.replace('/integracao-fdv', '').replace(':entidade', encodeURIComponent(entidade))":
    'Log do BKO por cadastro (CAMINHOS_INTEGRACAO_FDV_TENANT.log, por ENTIDADES_ENVIO_FDV)',
  // T-0152: GET /v1/<módulo>/parametros/<seção> de cada descritor de DESCRITORES_PARAMETROS (apps/web/src/lib/parametros-descritor.ts).
  // O registro entra vazio no PR do engenheiro-apps (nenhum GET); o primeiro descritor de módulo traz a fonte em GETS_ESTRUTURADOS.
  'apps/web/src/lib/parametros-bloco.ts :: caminhoDosParametros(d.modulo, d.secao)':
    'parâmetros da seção no módulo dono (caminhoDosParametros de DESCRITORES_PARAMETROS, montado pelo descritor; T-0152)',
  // T-0168 Fase 4 (ADR 0027): listagens da tela Plataforma › Integração (credenciais API REST, webhooks e DLQ).
  'apps/web/src/lib/config/api-rest-api.ts :: rotaEmpresa(C.credenciais, empresaId)':
    'credenciais API REST da empresa (CAMINHOS_API_REST_PLATAFORMA.credenciais, T-0168)',
  'apps/web/src/lib/config/api-rest-api.ts :: `${base}${qs}`':
    'webhooks API REST da empresa (CAMINHOS_API_REST_PLATAFORMA.webhooks, T-0168)',
  'apps/web/src/lib/config/api-rest-api.ts :: `${base}${sufixo}`':
    'fila de falhas (DLQ) de webhooks API REST (CAMINHOS_API_REST_PLATAFORMA.webhookDlq, T-0168)',
  // Frente D (ADR 0028): tela Plataforma › Banco de Dados (status e progresso de operação).
  'apps/web/src/lib/config/api.ts :: CAMINHOS_BANCO_DADOS_PLATAFORMA.status':
    'status do servidor de banco de dados no /config (CAMINHOS_BANCO_DADOS_PLATAFORMA.status, ADR 0028)',
  'apps/web/src/lib/config/api.ts :: caminho':
    'progresso de operação do banco de dados no /config (CAMINHOS_BANCO_DADOS_PLATAFORMA.operacao, ADR 0028)',
  // Frente E (ADR 0029 + T-0238): tela Plataforma › E-mail (painel, usuários elegíveis e histórico de entregas).
  'apps/web/src/lib/config/api.ts :: CAMINHOS_EMAIL_PLATAFORMA.painel':
    'painel do Macuxi Mail no /config (CAMINHOS_EMAIL_PLATAFORMA.painel, ADR 0029)',
  'apps/web/src/lib/config/api.ts :: CAMINHOS_EMAIL_PLATAFORMA.usuariosElegiveis':
    'usuários elegíveis do ERP e FDV em Plataforma › E-mail (CAMINHOS_EMAIL_PLATAFORMA.usuariosElegiveis, T-0238)',
  'apps/web/src/lib/config/api.ts :: `${CAMINHOS_EMAIL_PLATAFORMA.entregas}${sufixo}`':
    'histórico de entregas do Macuxi Mail no /config (CAMINHOS_EMAIL_PLATAFORMA.entregas, ADR 0029)',
  // Paridade Superadmin /plataforma/ia (ADR 0090): listagem de provedores de IA.
  'apps/web/src/lib/config/api.ts :: CAMINHOS_IA_PLATAFORMA.provedores':
    'provedores de IA no /config (CAMINHOS_IA_PLATAFORMA.provedores, ADR 0090)',
};

// ---------------------------------------------------------------- 2. fontes estruturadas

const FONTES_DE = (t: TelaDescrita): string[] =>
  t.tipo === 'lista'
    ? t.filtrosTela.flatMap((f) => (f.fonte ? [f.fonte] : []))
    : t.tipo === 'formulario'
      ? [...t.campos.flatMap((c) => (c.fonte ? [c.fonte] : [])), ...(t.itens ? [t.itens.fonte] : [])]
      : [];
const LEITURAS_DE = (e: ExecutorDeAcoes | undefined): string[] => (e?.leituras ?? []).map((l) => l.caminho);

function getsDasTelas(): { origem: string; caminho: string }[] {
  const r: { origem: string; caminho: string }[] = [];
  for (const p of PAGINAS_REGISTRADAS) {
    const t = telaDaRota(p.rota);
    if (!t) continue;
    const de = (caminho: string, o: string) => r.push({ origem: `tela ${p.rota} (${o})`, caminho });
    for (const f of FONTES_DE(t)) de(f, 'fonte');
    if (t.tipo === 'formulario' && t.edicao) de(t.edicao.ler(ID_DA_TELA), 'edição');
    if (t.tipo === 'formulario' && t.copia) de(t.copia.ler(ID_DA_TELA), 'origem do Duplicar');
    if (t.tipo === 'lista') {
      de(t.pagina.api, 'lista');
      de(`${t.pagina.api}/exportar`, 'exportar CSV');
      for (const l of [...LEITURAS_DE(t.acaoDaLinha), ...LEITURAS_DE(t.acaoDaBarra)]) de(l, 'leitura do diálogo');
    } else if (t.tipo === 'detalhe') {
      de(t.api(ID_DA_TELA), 'detalhe');
      if (t.motivosApi) de(t.motivosApi, 'motivos');
      if (t.eventosApi) de(t.eventosApi(ID_DA_TELA), 'eventos');
      for (const l of LEITURAS_DE(t)) de(l, 'leitura do diálogo');
    }
  }
  return r;
}

const GETS_ESTRUTURADOS = (): { origem: string; caminho: string }[] => [
  ...getsDasTelas(),
  { origem: 'download XML da nota (urlDoXml)', caminho: urlDoXml(ID) },
  { origem: 'download DANFE da nota (urlDoDanfe)', caminho: urlDoDanfe(ID) },
  { origem: 'configuração fiscal da filial no quadro (urlDaConfiguracaoDaFilial)', caminho: urlDaConfiguracaoDaFilial(ID) },
  { origem: 'itens da tabela de preço (apiItensPreco, T-0123 lote C)', caminho: apiItensPreco(ID) },
  { origem: 'fonte da grade de itens da tabela de preço (filiais)', caminho: '/v1/cadastros/filiais' },
  { origem: 'fonte da grade de itens da tabela de preço (produtos)', caminho: '/v1/cadastros/produtos' },
  { origem: 'clientes recebidos do FDV (Integração FDV)', caminho: `/v1${CAMINHOS_INTEGRACAO_FDV_TENANT.clientesRecebidos}` },
  ...ENTIDADES_ENVIO_FDV.map((e) => ({ origem: `Log do BKO (${e})`, caminho: `/v1${CAMINHOS_INTEGRACAO_FDV_TENANT.log.replace(':entidade', e)}` })),
  ...ENTIDADES_ENVIO_FDV.map((e) => ({ origem: `CSV do Log do BKO (${e}, caminhoDoLogCsv)`, caminho: `/v1${CAMINHOS_INTEGRACAO_FDV_TENANT.logCsv.replace(':entidade', e)}` })),
  { origem: 'aba Integração do /config', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ler}` },
  { origem: 'monitor do conector na aba Integração', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.monitor}` },
  { origem: 'ligações da aba Integrações (T-0131)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ligacoes}` },
  { origem: 'tabela por cadastro da tela Integração (T-0145a)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.cadastros}` },
  { origem: 'Ver erros do lote na tela Integração (T-0145a; o lote é o UUID fictício: formato 1, um parâmetro só)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.loteErros.replace(':lote', UUID_FICTICIO)}` },
  { origem: 'Ver erros do lote da entrada (T-0161; o lote é o UUID fictício: formato 1, um parâmetro só)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_ENTRADA_PLATAFORMA.ler}/lotes/${UUID_FICTICIO}/erros` },
  { origem: 'matriz da tela Perfis da plataforma', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_PERFIS_PLATAFORMA.ler}` },
  { origem: 'lista da tela Repositórios de programas da plataforma (REP)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.listar}` },
  { origem: 'janela Entidades da entrada (T-0166)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_ENTRADA_PLATAFORMA.entidades}` },
  ...ENTIDADES_ENTRADA.map((e) => ({ origem: `Visualizar log da entrada (${e}, T-0166)`, caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_ENTRADA_PLATAFORMA.log.replace(':entidade', e)}` })),
  { origem: 'equipe na tela Acesso do /config (#1055)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA.listar}` },
  { origem: 'auditoria da equipe na tela Acesso do /config (T-0140-B)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA.auditoria}` },
  { origem: 'filiais da empresa no cadastro de usuário do /config (#1011)', caminho: ROTAS_USUARIOS_CONFIG.filiais.caminho },
  { origem: 'detalhe da regra fiscal (T-0127)', caminho: API_REGRA },
  ...ENTIDADES_ENVIO_FDV.map((e) => ({ origem: `log da carga na aba Integração (${e})`, caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.log.replace(':entidade', e)}` })),
  { origem: 'aba Cargas do /config', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_CARGAS_PLATAFORMA.situacao}` },
  ...ENTIDADES_CARGA_PORTAL.map((c) => ({ origem: `modelo da carga (${c})`, caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_CARGAS_PLATAFORMA.modelo.replace(':cadastro', c)}` })),
  // T-0151 (ADR 0025): as leituras da hierarquia e da carteira que a aba Carteira, o "Transferir carteira" e o cadastro do usuário
  // chamam. Entram aqui pelo contrato (ROTAS_CARTEIRA do cadastros) antes da tela, para a lista não depender do PR do web.
  { origem: 'carteira do usuário (ROTAS_CARTEIRA.listar, T-0151)', caminho: ROTAS_CARTEIRA.listar },
  { origem: 'resumo da carteira (ROTAS_CARTEIRA.resumo, T-0151)', caminho: ROTAS_CARTEIRA.resumo },
  { origem: 'histórico da carteira (ROTAS_CARTEIRA.historico, T-0151)', caminho: ROTAS_CARTEIRA.historico },
  // O core não exporta constante destas três (modules/core/api/rotas.ts, #1172): o caminho segue o da rota, com o prefixo do módulo.
  { origem: 'seletor de vendedor (GET /v1/core/usuarios/resumo, RN-CORE-47, T-0151)', caminho: '/v1/core/usuarios/resumo' },
  { origem: 'usuário aberto na janela (GET /v1/core/usuarios/:id, T-0151)', caminho: '/v1/core/usuarios/:id' },
  { origem: 'superiores válidos do usuário (RN-CORE-43, T-0151)', caminho: '/v1/core/usuarios/:id/superiores-validos' },
  { origem: 'histórico do superior do usuário (RN-CORE-43, T-0151)', caminho: '/v1/core/usuarios/:id/historico-superior' },
  // T-0153: o sino do BKO e a tela Notificações do /config leem do contrato (a API já está no main). Vêm daqui, e não só da
  // varredura, para o fumaca-rotas.json ser o mesmo antes e depois do PR do shell (engenheiro-apps).
  { origem: 'sino e lista de notificações do BKO (ROTAS_NOTIFICACOES.listar, T-0153)', caminho: ROTAS_NOTIFICACOES.listar.caminho },
  { origem: 'publicações de notificação do /config (ROTAS_NOTIFICACOES.publicacoes, T-0153)', caminho: ROTAS_NOTIFICACOES.publicacoes.caminho },
  // T-0168 Fase 4 (ADR 0027): tela Plataforma › Integração (API REST, webhooks e DLQ).
  { origem: 'credenciais API REST da empresa (T-0168)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_API_REST_PLATAFORMA.credenciais}` },
  { origem: 'webhooks API REST da empresa (T-0168)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_API_REST_PLATAFORMA.webhooks}` },
  { origem: 'fila de falhas (DLQ) de webhooks API REST (T-0168)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_API_REST_PLATAFORMA.webhookDlq}` },
  // Frente D (ADR 0028): tela Plataforma › Banco de Dados (status e progresso de operação).
  { origem: 'status do banco de dados no /config (ADR 0028)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_BANCO_DADOS_PLATAFORMA.status}` },
  { origem: 'progresso de operação do banco de dados no /config (ADR 0028)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_BANCO_DADOS_PLATAFORMA.operacao}` },
  // Frente E (ADR 0029): tela Plataforma › E-mail (painel e histórico de entregas).
  { origem: 'painel do Macuxi Mail no /config (ADR 0029)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_EMAIL_PLATAFORMA.painel}` },
  { origem: 'histórico de entregas do Macuxi Mail no /config (ADR 0029)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_EMAIL_PLATAFORMA.entregas}` },
  // Paridade Superadmin /plataforma/ia (ADR 0090): listagem de provedores de IA.
  { origem: 'provedores de IA no /config (ADR 0090)', caminho: `${PREFIXO_PLATAFORMA}${CAMINHOS_IA_PLATAFORMA.provedores}` },
];

// ---------------------------------------------------------------- 3. a lista

const VARREDURA = varrer();
const GETS = new Map<string, string>();
for (const g of [...VARREDURA.literais, ...GETS_ESTRUTURADOS()]) {
  // A consulta (`?perfil=supervisor` da fonte do Superior, T-0151) não é rota: a fumaça chama o caminho.
  const c = g.caminho.split('?')[0]!.split(ID_DA_TELA).join(ID).replace(/:[a-z_]*id\b/g, ID);
  if (!GETS.has(c)) GETS.set(c, g.origem);
}
const CASOS = [...GETS].sort(([a], [b]) => a.localeCompare(b)).map(([caminho, origem]) => ({ caminho, origem }));
/** Rotas fixas medidas em 2026-11-23 (T-0065), fora os GET modelo da carga: a lista nunca encolhe calada. */
const ROTAS_FIXAS = 43;
/** Piso = 43 rotas fixas + 1 GET modelo por cadastro de CADASTROS_CARGA_PORTAL (8 na v0.3.7 = 51). */
const PISO_DE_ROTAS = ROTAS_FIXAS + CADASTROS_CARGA_PORTAL.length;

/**
 * Camada (b) do docs/testes/fumaca-publicar.md: a mesma lista, em JSON, para o passo de fumaça do producao-publicar.
 * Sem o arquivo de onde a chamada saiu (traz número de linha e mudaria a cada edição do web); o campo `origem` do JSON é
 * outra coisa: de onde vem o parâmetro. Regenerar: campo `regenerar` do JSON.
 */
const ARQUIVO_JSON = join(RAIZ, 'tests', 'integracao', 'rotas', 'fumaca-rotas.json');

/** Pendência 4: ver docs/testes/fumaca-publicar.md, seção Parâmetros. */
type Origem =
  | { tipo: 'lista'; de: string; campo: 'itens[0].id' }
  | { tipo: 'ficticio' }
  | { tipo: 'contexto'; nome: 'empresa' | 'filial' };
const PARAMETRO = /:[a-z_]+/g;
const CAMINHOS = new Set(CASOS.map((c) => c.caminho));
function origemDe(caminho: string): Origem | undefined {
  const i = caminho.search(PARAMETRO);
  if (i < 0) return undefined;
  const antes = caminho.slice(0, i);
  if (antes === `${PREFIXO_PLATAFORMA}/empresas/`) return { tipo: 'contexto', nome: 'empresa' };
  if (antes.endsWith('/filiais/')) return { tipo: 'contexto', nome: 'filial' };
  const lista = antes.slice(0, -1);
  if (CAMINHOS.has(lista)) return { tipo: 'lista', de: `GET ${lista}`, campo: 'itens[0].id' };
  return { tipo: 'ficticio' };
}
const ROTAS_DO_JSON = CASOS.map(({ caminho }) => {
  const origem = origemDe(caminho);
  return {
    metodo: 'GET',
    caminho,
    area: caminho.startsWith(`${PREFIXO_PLATAFORMA}/`) ? 'plataforma' : 'bko',
    ...(origem ? { origem } : {}),
  };
});
const JSON_DA_EXTRACAO = `${JSON.stringify(
  {
    formato: 1,
    gerado_por: 'tests/integracao/rotas/fumaca-telas.db.test.ts (T-0065)',
    regenerar: 'MACUXI_FUMACA_GERAR=1 pnpm exec vitest run --config tests/vitest.config.ts tests/integracao/rotas/fumaca-telas.db.test.ts',
    uuid_ficticio: UUID_FICTICIO,
    rotas: ROTAS_DO_JSON,
  },
  null,
  2,
)}\n`;
if (process.env.MACUXI_FUMACA_GERAR === '1') writeFileSync(ARQUIVO_JSON, JSON_DA_EXTRACAO);

describe('fumaça das telas: a lista de GETs do web (T-0065)', () => {
  it('tests/integracao/rotas/fumaca-rotas.json é igual à extração (regenerar com MACUXI_FUMACA_GERAR=1)', () => {
    expect(readFileSync(ARQUIVO_JSON, 'utf8')).toBe(JSON_DA_EXTRACAO);
  });
  it('toda chamada GET com caminho não literal está classificada em NAO_EXTRAIVEIS (e nada sobra lá)', () => {
    // T-0110: aceita só enquanto o fonte tiver a tela "Clientes recebidos"; sai depois do PR do apps.
    const saiNaT0110 = 'apps/web/src/app/(shell)/[modulo]/[...pagina]/tela-integracao-fdv.tsx :: caminhoApiClientesRecebidos(consulta)';
    // A mesma chamada em dois pontos do arquivo (ex.: API_REGRA no detalhe e no "Qual regra vale" da tela-fiscal, #1021) é uma
    // classificação só: compara o conjunto.
    // T-0140-B: a auditoria da equipe entra com o PR da tela (engenheiro-apps); até o merge dele, o fonte ainda não a chama.
    const entraNaT0140B = 'apps/web/src/lib/config/api.ts :: CAMINHOS_EQUIPE_PLATAFORMA.auditoria';
    // T-0152: os parâmetros por seção entram com o PR do engenheiro-apps (apps/web/src/lib/parametros-bloco.ts); até o merge dele, o fonte não os chama.
    const entraNaT0152 = 'apps/web/src/lib/parametros-bloco.ts :: caminhoDosParametros(d.modulo, d.secao)';
    // T-0166: a janela Entidades e o log da entrada entram com o PR do engenheiro-apps (entrada-api.ts); até o merge dele, o fonte não as chama.
    const entraNaT0166 = Object.keys(NAO_EXTRAIVEIS).filter((c) => c.includes('CAMINHOS_ENTRADA_PLATAFORMA.entidades') || c.includes('CAMINHOS_ENTRADA_PLATAFORMA.log'));
    const opcionais = new Set<string>([entraNaT0140B, entraNaT0152, ...entraNaT0166]);
    const dinamicas = [...new Set(VARREDURA.dinamicas)].filter((c) => c !== saiNaT0110);
    const classificadas = Object.keys(NAO_EXTRAIVEIS).filter((c) => !opcionais.has(c) || dinamicas.includes(c));
    expect(dinamicas.sort()).toEqual(classificadas.sort());
  });
  it('v0.3.28: os GETs de edição de Clientes, Produtos, Filiais e Tabelas de preço estão na lista (TelaFormulario.edicao.ler)', () => {
    for (const c of ['clientes', 'produtos', 'filiais', 'tabelas-preco']) expect(CAMINHOS.has(`/v1/cadastros/${c}/${ID}`), c).toBe(true);
  });
  it(`a lista tem pelo menos ${PISO_DE_ROTAS} rotas, todas /v1/...`, () => {
    expect(CASOS.length).toBeGreaterThanOrEqual(PISO_DE_ROTAS);
    for (const { caminho } of CASOS) expect(caminho).toMatch(/^\/v1\/[a-z-]+\//);
  });
  it('formato 1: no máximo um parâmetro por rota', () => {
    for (const r of ROTAS_DO_JSON) expect(r.caminho.match(PARAMETRO)?.length ?? 0, r.caminho).toBeLessThanOrEqual(1);
  });
  it('pendência 4 (LGPD): o JSON não traz id real (UUID além do fictício), CNPJ, CPF nem e-mail', () => {
    const texto = readFileSync(ARQUIVO_JSON, 'utf8');
    const uuids = texto.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
    expect(uuids.filter((u) => u !== UUID_FICTICIO)).toEqual([]);
    const semUuid = texto.split(UUID_FICTICIO).join('');
    expect(semUuid).not.toMatch(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/); // CNPJ
    expect(semUuid).not.toMatch(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/); // CPF
    expect(semUuid).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/); // e-mail
  });
});

// ---------------------------------------------------------------- 4. a API real

describe.skipIf(!PG_DISPONIVEL)('fumaça das telas: todo GET do web existe na API de produção (T-0065, Postgres)', () => {
  let api: Awaited<ReturnType<typeof montarApiPg<'E'>>>;
  let portal: ReturnType<typeof atalhosPortal>;
  let token: string;
  let filial: string;

  const preencher = (modelo: string): string =>
    preencherCaminho(modelo, {
      'empresas/:id': api.t.E,
      'filiais/:id': filial,
      entidade: ENTIDADES_ENVIO_FDV[0]!,
      cadastro: ENTIDADES_CARGA_PORTAL[0]!,
    });
  const get = (url: string) =>
    url.startsWith(`${PREFIXO_PLATAFORMA}/`) ? portal.pedir('GET', url, { token }) : api.chamar('E', 'GET', url);

  beforeAll(async () => {
    api = await montarApiPg({ E: ['cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'] });
    portal = atalhosPortal(api.app);
    await inserirSuperadmin(api.b, 'sa-fumaca@exemplo.invalid');
    token = await portal.sessao('sa-fumaca@exemplo.invalid');
    const r = await api.chamar('E', 'POST', '/v1/cadastros/filiais', filialValida());
    expect(r.statusCode, r.body).toBeLessThan(300);
    filial = r.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await api?.fechar();
  });

  it('controle: caminho inventado dá o 404 genérico, no BKO e no portal (o teste pega o defeito)', async () => {
    const bko = await get('/v1/cadastros/rota-que-nao-existe-t0065');
    expect(ehRotaInexistente(bko.statusCode, bko.body), bko.body).toBe(true);
    const cfg = await get(`${PREFIXO_PLATAFORMA}/empresas/${api.t.E}/rota-que-nao-existe-t0065`);
    expect(ehRotaInexistente(cfg.statusCode, cfg.body), cfg.body).toBe(true);
  });

  const LISTAS_DE_ORIGEM = [...new Set(ROTAS_DO_JSON.flatMap((r) => (r.origem?.tipo === 'lista' ? [r.origem.de.slice('GET '.length)] : [])))];
  it.each(LISTAS_DE_ORIGEM)('pendência 4: a lista de origem GET %s devolve `itens[]`', async (lista) => {
    const r = await get(lista);
    expect(r.statusCode, r.body).toBe(200);
    expect(Array.isArray(r.json<{ itens: unknown }>().itens), r.body).toBe(true);
  });

  /**
   * T-0150: o seletor com busca e o rótulo por id mandam query que a lista sem query não prova (`?busca=&limite=20` e `?ids=a,b&limite=N`).
   * As URLs saem das funções do próprio web (caminhoDaBusca, caminhosPorIds), sobre as fontes com busca das telas: a referência é o
   * que o web manda, não uma cópia escrita aqui. 400 de validação aqui seria a tela sem nomes (o web trata como "não carregou").
   */
  const FONTES_COM_BUSCA = [...new Set(GETS_ESTRUTURADOS().map((g) => g.caminho).filter(fonteComBusca))].sort();
  it('T-0150: as telas têm fonte com busca (produtos e clientes)', () => {
    expect(FONTES_COM_BUSCA).toEqual(['/v1/cadastros/clientes', '/v1/cadastros/produtos']);
  });
  it.each(FONTES_COM_BUSCA)('T-0150: %s aceita a busca do seletor (até 20 sugestões) e os rótulos por id em blocos do web', async (fonte) => {
    const criado = fonte.endsWith('/produtos')
      ? await api.chamar('E', 'POST', fonte, produtoValido({ codigo: 'BUSCA150', descricao: 'Produto busca T-0150', cest: '0300700' }))
      : await api.chamar('E', 'POST', fonte, clienteValido(filial, { razao_social: 'Cliente busca T-0150 Ltda' }));
    expect(criado.statusCode, criado.body).toBe(201);
    const id = criado.json<{ id: string }>().id;
    const busca = await get(caminhoDaBusca(fonte, 'busca T-0150')!);
    expect(busca.statusCode, busca.body).toBe(200);
    const achados = busca.json<{ itens: { id: string }[] }>().itens;
    expect(achados.length).toBeLessThanOrEqual(BUSCA.limite);
    expect(achados.map((i) => i.id)).toContain(id);
    // Um id real e o resto fictício, no tamanho de bloco que o web usa: o real volta, os fictícios não, e o bloco cheio não é recusado.
    // O tamanho do bloco sai do próprio caminhosPorIds (o `limite` do primeiro bloco cheio), não de uma constante copiada aqui.
    const ficticio = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const amostra = caminhosPorIds(fonte, Array.from({ length: 1000 }, (_, i) => ficticio(i)));
    const tamanhoDoBloco = Number(new URLSearchParams(amostra[0]!.split('?')[1]).get('limite'));
    expect(amostra.length).toBeGreaterThan(1);
    expect(tamanhoDoBloco).toBeGreaterThan(1);
    const ficticios = Array.from({ length: tamanhoDoBloco }, (_, i) => ficticio(i));
    const blocos = caminhosPorIds(fonte, [id, ...ficticios]);
    expect(blocos).toHaveLength(2);
    const devolvidos: string[] = [];
    for (const b of blocos) {
      const r = await get(b);
      expect(r.statusCode, `GET ${b.slice(0, 80)}…: ${r.body}`).toBe(200);
      devolvidos.push(...r.json<{ itens: { id: string }[] }>().itens.map((i) => i.id));
    }
    expect(devolvidos).toEqual([id]);
  });

  it.each(CASOS)('GET $caminho ($origem)', async ({ caminho }) => {
    const url = preencher(caminho);
    const r = await get(url);
    expect(ehRotaInexistente(r.statusCode, r.body), `GET ${url}: rota inexistente na API (${r.body})`).toBe(false);
    // Frente D (ADR 0028): sem o daemon macuxi-dbctl no container de teste, a consulta de operação responde 503 CONTROLADOR_INDISPONIVEL
    // após passar por autenticação e perfil Master (prova que a rota existe e executa; qualquer outro 5xx continua falhando).
    const controladorAusenteNoTeste =
      caminho === `${PREFIXO_PLATAFORMA}${CAMINHOS_BANCO_DADOS_PLATAFORMA.operacao}` &&
      r.statusCode === 503 &&
      r.body.includes('"CONTROLADOR_INDISPONIVEL"');
    if (!controladorAusenteNoTeste) {
      expect(r.statusCode, `GET ${url}: ${r.body}`).toBeLessThan(500);
    }
  });
});
