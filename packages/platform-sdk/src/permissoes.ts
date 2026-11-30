/**
 * Perfil × ação (desenho T-0002, D3): a matriz do doc 03 ("Permissões, matriz da v1") numa fonte só.
 * Cada rota declara a `acao`; a API confere aqui antes do tenant e da licença (RN-CORE-02).
 * Ação nova = linha aqui + teste da matriz, pedida por recado ao engenheiro-software.
 */
import { PERFIS, PERFIS_V1, type ModuloId, type Perfil } from './modulo';

/**
 * Os 8 perfis da empresa na v1, em lista EXPLÍCITA (RN-CORE-09): um perfil novo em `PERFIS` não herda nenhum `.ver`
 * por padrão; cada ação dele entra aqui linha a linha. O analista de implantação fica fora (só consulta os cadastros).
 */
const TODOS = PERFIS_V1;
const ADM = ['administrador'] as const;
const ADM_GERENTE = ['administrador', 'gerente'] as const;
const CADASTRO = ['administrador', 'gerente', 'faturista'] as const;
/** ADR 0025 §4: o administrativo edita clientes e produtos, movimenta estoque, lança pedido manual e baixa título. */
const CADASTRO_ADMINISTRATIVO = [...CADASTRO, 'administrativo'] as const;
/** "Ver tudo" do doc 03: o vendedor vê só a própria carteira; supervisor e gerente, a própria equipe (RN-CORE-47; filtro no módulo). */
const VER = TODOS;
/** Consulta dos cadastros: "ver tudo" mais o analista de implantação (RN-CORE-09, "só os cadastros"). */
const VER_CADASTROS = PERFIS;

export const PERMISSOES = {
  // core (T-0006)
  'core.empresa.ver': TODOS,
  'core.empresa.editar': ADM,
  'core.usuario.gerir': ADM,
  'core.perfil.ver': TODOS,
  'core.licenca.ver': ADM, // D12: o tenant só lê; muda pelo scripts/plataforma/licenca.mjs
  'core.certificado.gerir': ADM,
  'core.ambiente.ver': ['administrador', 'fiscal', 'faturista'],
  'core.ambiente.trocar': ADM, // só volta para homologação; produção é do operador, ADR 0006 (RN-CORE-08)
  'core.auditoria.ver': ADM,
  'core.exportacao.pedir': ADM,
  'core.parametro.gerir': ADM,
  // T-0153 (RN-CORE-50): todo usuário ativo vê os comunicados da própria empresa e marca como lido, inclusive o analista de implantação
  'core.notificacao.ver': PERFIS,
  // cadastros (T-0007)
  'cadastros.ver': VER_CADASTROS,
  'cadastros.filial.editar': ADM,
  'cadastros.cliente.editar': CADASTRO_ADMINISTRATIVO,
  'cadastros.cliente.credito': ADM_GERENTE,
  'cadastros.produto.editar': CADASTRO_ADMINISTRATIVO,
  'cadastros.preco.editar': ADM_GERENTE,
  'cadastros.estoque.movimentar': CADASTRO_ADMINISTRATIVO,
  'cadastros.estoque.negativo': ADM_GERENTE, // RN-CAD-07
  'cadastros.condicao_pagamento.editar': ADM_GERENTE,
  'cadastros.condicao_pagamento.desativar_recusadas': ADM, // RN-CAD-09
  'cadastros.vendedor.editar': ADM_GERENTE,
  // RN-CAD-21 (ADR 0025 §10, H5): supervisor e gerente só na própria equipe (RN-CORE-47, escopo no domain/API; fora, 403).
  'cadastros.carteira.transferir': ['administrador', 'gerente', 'supervisor'],
  'cadastros.consulta.externa': CADASTRO,
  // ADR 0010, item 3 (RN-CORE-05): troca controlada do external_id
  'cadastros.external_id.trocar': ADM,
  // T-0026 (D8): carga de CSV; cada arquivo ainda confere a ação de edição da entidade (filial só o administrador).
  // T-0058 (decisão do PO): o analista de implantação não executa mais a carga no BKO.
  'cadastros.carga.executar': ['administrador', 'gerente'],
  // pedido, fiscal, faturamento e integração (F2 a F4; a matriz do doc 03 já fixa)
  'pedido.ver': VER,
  'pedido.pedido.aprovar': ADM_GERENTE,
  'pedido.pedido.lancar': CADASTRO_ADMINISTRATIVO, // T-0013 §4.1: criar, editar e revalidar o pedido manual
  'pedido.pedido.cancelar': ADM_GERENTE, // T-0013 §4.1
  'fiscal.ver': VER,
  'fiscal.regra.editar': ['administrador', 'fiscal'],
  'faturamento.ver': VER,
  'faturamento.nota.emitir': ['administrador', 'faturista', 'fiscal'], // emitir, cancelar, CC-e, inutilizar
  'faturamento.titulo.baixar': CADASTRO_ADMINISTRATIVO, // doc 03, matriz: administrador, gerente e faturista (RN-FAT-06); administrativo pela ADR 0025 §4
  'faturamento.configurar': ADM, // bandeira da filial "faturamento real com NF-e simulada" (PUT /filiais/:id/configuracao; titulos.md): só o administrador
  'integracao-fdv.ver': ['administrador', 'gerente', 'leitura'], // T-0011: os perfis do manifesto do módulo; o monitor não é "ver tudo"
  // Parâmetros por seção, gravados pelo módulo dono (ADR 0026, T-0152): GET e PUT /v1/<módulo>/parametros/<seção>.
  'cadastros.parametro.gerir': ADM,
  'pedido.parametro.gerir': ADM,
  'faturamento.parametro.gerir': ADM,
  'integracao-fdv.parametro.gerir': ADM,
} as const satisfies Record<string, readonly Perfil[]>;

export type Acao = keyof typeof PERMISSOES;

/** O perfil pode executar a ação? (D3) */
export function pode(perfil: Perfil, acao: Acao): boolean {
  return (PERMISSOES[acao] as readonly Perfil[]).includes(perfil);
}

/** Módulo dono da ação (prefixo antes do primeiro ponto): a licença conferida é a dele. */
export function moduloDaAcao(acao: Acao): ModuloId {
  return acao.slice(0, acao.indexOf('.')) as ModuloId;
}
