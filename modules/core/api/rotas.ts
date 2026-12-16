/**
 * Plugin `/v1/core` (desenho T-0002, seção 3). A ordem sessão → perfil → tenant → licença é da API (`executarAutorizado`);
 * aqui cada rota declara a `acao` e REVALIDA a regra no `domain` (a API sempre revalida). Auditoria nas ações (A);
 * logs nunca recebem corpo, e-mail, senha nem `.pfx` (nenhuma rota loga).
 */
import { randomUUID, X509Certificate } from 'node:crypto';
import {
  CABECALHOS_SENHA_PROVISORIA,
  CAMINHO_CORE_ASSINATURA,
  CAMINHO_CORE_PLANOS,
  CODIGOS_ERRO_PLANOS,
  conferirNovoUsuario,
  conferirTrocaDePlano,
  definirPlugin,
  ErroApi,
  erroSenhaConfirmacaoNaoConfere,
  MENSAGEM_PLANO_ABAIXO_DO_USO,
  MENSAGEM_PLANO_INATIVO,
  MENSAGEM_TESTE_VENCIDO,
  mensagemLicencasEsgotadas,
  planosLigados,
  TrocarPlanoSchema,
  VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS,
  ErroCertificado,
  csvDaLista,
  definirParametros,
  definirRota,
  DOMINIO_BASE_MACUXI,
  emailPertenceAoSubdominio,
  armazenamentoIndisponivel,
  erros,
  fusoDaRota,
  mensagemContaExistenteOutroSistema,
  paginar,
  PERFIS,
  PERMISSOES,
  validarCadeiaIcpBrasil,
  type ContextoRota,
  type PluginModulo,
} from '@macuxierp/platform-sdk';
import { manifest } from '../manifest';
import { paginaAuditoria, paginaLicencas, paginaUsuarios } from '../web/listas';
import {
  AmbienteConsulta,
  AmbienteTrocar,
  CertificadoEnviar,
  CertificadosConsulta,
  EmpresaEditar,
  EVENTO_AMBIENTE,
  EVENTO_CERTIFICADO,
  EVENTO_EMPRESA,
  EVENTO_USUARIO,
  Id,
  LiberarAcessoUsuarioCorpo,
  ParametrosGeral,
  PFX_TAMANHO_MAXIMO,
  TRABALHO_EXPORTAR,
  ListaConsulta,
  ListaUsuariosConsulta,
  SuperioresValidosConsulta,
  UsuarioCriarCorpo,
  UsuarioEditarCorpo,
  UsuariosResumoConsulta,
  VerificarIdentidadeCorpo,
  type ContextoSubdominioResposta,
  type VerificarIdentidadeResposta,
  type UsuarioEmailEnviado,
  type AuditoriaItemLista,
  type CertificadoResumo,
  type Empresa,
  type Exportacao,
  restritoA,
  type Perfil,
  type Usuario,
  type UsuarioExcluido,
  MENSAGEM_EMAIL_EM_USO_NA_EMPRESA,
} from '../contracts';
import { ORIGEM_CERTIFICADO_PADRAO } from '@macuxierp/platform-sdk/certificado-origem';
import {
  avaliarAcesso,
  avaliarSuperior,
  LIMITES_BKO,
  MENSAGEM_HIERARQUIA_CLIENTE,
  podeAgirSobreUsuarioCliente,
  registrarNaJanela,
  type AcaoSobreUsuarioCliente,
  type AlvoUsuarioCliente,
  type RegraJanela,
  avaliarTrocaComSubordinados,
  superioresAceitos,
  MENSAGEM_CICLO,
  MENSAGEM_USUARIO_SEM_ACESSO,
} from '../domain';
import { alertaVencimento, avaliarFiliaisDoUsuario, avaliarFusoDoTenant, avaliarCertificado, normalizarEmailUsuario, avaliarTrocaAmbienteTenant, diasParaVencer, situacaoDoUsuario } from '../domain';
import { alterarUsuarioComTrava, excluirUsuarioComTrava, type OpcoesAlterarUsuario } from './alterar-usuario';
import { cifrarColunasA1 } from './colunas-a1';
import { criarPortaIdentidadesRemotasCorePadrao } from './identidades-remotas';
import { rotasNotificacoes } from './notificacoes';
import { rotasPerfisAcesso } from './perfis-acesso';
import { sqlstate } from './erro-pg';
import { escopoNaTransacao } from './porta-hierarquia';
import { CODIGO_ACAO_INDISPONIVEL_EM_SUPORTE, ehSessaoSuporte, MENSAGEM_TROCA_EMAIL_EM_SUPORTE } from './sessao-suporte';
import {
  PfxInvalido,
  type ContasBko,
  type DependenciasCore,
  type LinhaAmbiente,
  type LinhaAuditoria,
  type LinhaCertificado,
  type LinhaEmpresa,
  type LinhaExportacao,
  type LinhaLicenca,
  type LinhaUsuario,
  type PatchUsuario,
} from './portas';

/** Teto de linhas de um CSV de lista (igual ao dos outros módulos). */
const MAXIMO_LINHAS_CSV = 10_000;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
/** Valida o parâmetro de rota com o `Id` dos contracts; 400 VALIDACAO se não for UUID. */
function idDoParam(params: Record<string, string>, nome: string): string {
  const r = Id.safeParse(params[nome]);
  if (!r.success) throw erros.validacao({ [nome]: 'UUID inválido' });
  return r.data;
}
const AMBIENTE_PADRAO = 'homologacao' as const;

function empresaDto(e: LinhaEmpresa): Empresa {
  return { id: e.id, razao_social: e.razao_social, nome_fantasia: e.nome_fantasia, cnpj: e.cnpj, ie: e.ie, updated_at: e.updated_at.toISOString() };
}

/** `agora` decide a situação (trava vigente = bloqueado, RN-CORE-17). */
function usuarioDto(u: LinhaUsuario, agora: Date): Usuario {
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    perfil: u.perfil,
    filial_ids: u.filial_ids,
    ativo: u.ativo,
    acessa_sistema: u.acessa_sistema ?? true,
    telefone: u.telefone ?? null,
    data_nascimento: u.data_nascimento ?? null,
    email_recuperacao: u.email_recuperacao ?? null,
    superior: u.superior ?? null,
    gerente: u.gerente ?? null,
    situacao: situacaoDoUsuario({ ativo: u.ativo, bloqueado_ate: u.bloqueado_ate ?? null }, agora),
    external_id: u.external_id,
    ultimo_acesso_em: iso(u.ultimo_acesso_em),
    updated_at: u.updated_at.toISOString(),
  };
}

function licencaDto(l: LinhaLicenca) {
  return { modulo: l.modulo, ativo: l.ativo, valido_ate: iso(l.valido_ate) };
}

/** Minimização (LGPD): a lista e o CSV levam quem, o quê e quando; `antes`/`depois` ficam no banco. */
function auditoriaDto({ antes: _a, depois: _d, ...a }: LinhaAuditoria): AuditoriaItemLista {
  return { ...a, usuario_nome: a.usuario_nome ?? null, ocorrido_em: a.ocorrido_em.toISOString() };
}

/** Filtros da auditoria (lista e CSV): o período chega em texto e vai ao repositório como `Date`. */
function filtroAuditoria(consulta: { entidade?: string; usuario_id?: string; usuario?: string; de?: string; ate?: string }) {
  return {
    entidade: consulta.entidade,
    usuario_id: consulta.usuario_id,
    usuario: consulta.usuario,
    de: consulta.de ? new Date(consulta.de) : undefined,
    ate: consulta.ate ? new Date(consulta.ate) : undefined,
  };
}

/** Auditoria e evento do usuário: sem nome nem e-mail (dado pessoal; `.coord/contratos/eventos.md`). */
/** ADR 0025 §8: ids e flags (acessa_sistema, superior_id); nunca e-mail, telefone nem nome. */
const usuarioSemPii = (u: LinhaUsuario) => ({
  id: u.id,
  perfil: u.perfil,
  filial_ids: u.filial_ids,
  ativo: u.ativo,
  acessa_sistema: u.acessa_sistema ?? true,
  superior_id: u.superior_id ?? null,
});

function certificadoDto(c: LinhaCertificado, agora: Date): CertificadoResumo {
  return {
    id: c.id,
    filial_id: c.filial_id,
    titular: c.titular,
    cnpj: c.cnpj,
    valido_de: c.valido_de.toISOString(),
    valido_ate: c.valido_ate.toISOString(),
    impressao_digital: c.impressao_digital,
    dias_para_vencer: diasParaVencer(c.valido_ate, agora),
    alerta_vencimento: alertaVencimento(c.valido_ate, agora),
    ativo: c.ativo,
    origem: c.origem,
  };
}

const ambienteDto = (a: LinhaAmbiente) => ({ filial_id: a.filial_id, ambiente: a.ambiente, recado_aprovacao: a.recado_aprovacao });

const converterToken = (token: string | undefined): Date | undefined => (token === undefined ? undefined : new Date(token));
function ou409<T>(linha: T | null): T {
  if (linha === null) throw erros.conflito('O registro mudou desde a leitura: recarregue e tente de novo');
  return linha;
}

async function publicar(c: ContextoRota, nome: string, agregado_id: string, payload: Record<string, unknown>): Promise<void> {
  // `versao` do envelope = versão do agregado (o consumidor descarta a menor já aplicada): ms UTC da alteração.
  await c.publicar({ nome, agregado_id, versao: c.agora.getTime(), payload });
}

/**
 * Gatilhos da 0047 (SQLSTATE MXA01): A1 de teste em filial em produção ou ida para produção com A1 de teste vira 422
 * RN-CORE-08, com o DETAIL do banco (`a1_de_teste` ou `a1_de_teste_em_producao`) em `detalhes.motivo`. Outro erro segue como está.
 */
const MOTIVOS_A1 = ['a1_de_teste', 'a1_de_teste_em_producao'] as const;
export function traduzirA1DeTeste(e: unknown): unknown {
  if (sqlstate(e) !== 'MXA01') return e;
  const pg = e as { detail?: unknown; message?: unknown };
  const motivo = MOTIVOS_A1.find((m) => m === pg.detail) ?? MOTIVOS_A1[0];
  const mensagem = typeof pg.message === 'string' && pg.message ? pg.message : 'certificado A1 de teste não pode ser usado em produção; envie o certificado real';
  return erros.regra('RN-CORE-08', mensagem, undefined, { motivo });
}

export function criarPluginCore(deps: DependenciasCore): PluginModulo {
  const { repo } = deps;
  const novoId = deps.novoId ?? randomUUID;
  /** T-0124: o armazenamento padrão do SDK é o "indisponível" (sem MACUXI_S3_*); qualquer outro conta como ligado. */
  const exportacaoDisponivel = deps.armazenamento !== armazenamentoIndisponivel;
  /** T-0238: porta HMAC para consultar/sincronizar identidades no Macuxi FDV sem cruzar banco. */
  const identidadesRemotas = deps.identidadesRemotas ?? criarPortaIdentidadesRemotasCorePadrao();

  async function empresaOuErro(c: ContextoRota): Promise<LinhaEmpresa> {
    const e = await repo.empresa(c.tx);
    if (!e) throw erros.naoEncontrado('Empresa');
    return e;
  }

  /** RN-CORE-40: ao menos uma filial (422) e só filiais vivas do tenant da sessão (0090; o uuid[] do usuário não tem FK). */
  async function exigirFiliaisDoUsuario(c: ContextoRota, operacao: 'criar' | 'editar', filial_ids: readonly string[] | undefined): Promise<void> {
    const vazia = avaliarFiliaisDoUsuario({ operacao, filial_ids });
    if (!vazia.ok) throw erros.regra('RN-CORE-40', vazia.mensagem);
    if (filial_ids === undefined) return;
    const filiais_da_empresa = await repo.filiaisDoTenant(c.tx, filial_ids);
    const r = avaliarFiliaisDoUsuario({ operacao, filial_ids, filiais_da_empresa });
    if (!r.ok) throw erros.regra('RN-CORE-40', r.mensagem);
  }

  /** RN-PLA-04 (T-0054, ADR 0022 §4): confere vaga de usuário na mesma transação quando MACUXIERP_PLANOS=1. */
  async function exigirVagaUsuario(c: ContextoRota): Promise<void> {
    if (!planosLigados() || !repo.situacaoLicencas) return;
    const sit = await repo.situacaoLicencas(c.tx);
    const r = conferirNovoUsuario(sit, { item: 'usuarios', delta: 1 });
    if (r.ok) return;
    if (r.codigo === CODIGOS_ERRO_PLANOS.testeVencido) {
      throw new ErroApi(422, CODIGOS_ERRO_PLANOS.testeVencido, MENSAGEM_TESTE_VENCIDO);
    }
    throw new ErroApi(422, CODIGOS_ERRO_PLANOS.licencasEsgotadas, mensagemLicencasEsgotadas('usuarios'), undefined, {
      item: r.detalhes.item,
      contratado: r.detalhes.contratado,
      em_uso: r.detalhes.em_uso,
    });
  }

  /** Janelas em memória (uma API por VM, ADR 0003; reiniciar zera): chave -> marcas em ms. Recusada, a tentativa não conta. */
  const janelas = new Map<string, number[]>();
  function limitar(chave: string, regra: RegraJanela, agora: Date): void {
    const r = registrarNaJanela(janelas.get(chave) ?? [], agora.getTime(), regra);
    if (r.marcas.length === 0) janelas.delete(chave);
    else janelas.set(chave, r.marcas);
    if (janelas.size > 10_000) for (const [k, m] of janelas) if (agora.getTime() - (m[m.length - 1] ?? 0) > 3_600_000) janelas.delete(k);
    if (!r.permitido) {
      const quando = r.retry_after_s >= 120 ? `${Math.ceil(r.retry_after_s / 60)} min` : `${r.retry_after_s} s`;
      throw erros.muitasTentativas(`Muitas tentativas. Tente de novo em ${quando}.`, r.retry_after_s);
    }
  }

  /** RN-CORE-58: sem a porta das contas (sem e-mail) nada que mande senha acontece: 503, nunca a senha na resposta. */
  function contasOuErro(c: ContextoRota): ContasBko {
    if (!deps.contas) throw erros.indisponivel('Envio de e-mail');
    return deps.contas({ sessao: c.sessao, request_id: c.request_id });
  }

  /** RN-CORE-54 (domain) em toda rota que age sobre outro usuário; 403 `HIERARQUIA`, sem dado do alvo. */
  function exigirPodeAgir(c: ContextoRota, alvo: AlvoUsuarioCliente, acao: AcaoSobreUsuarioCliente): void {
    const r = podeAgirSobreUsuarioCliente({ id: c.sessao.usuario_id, perfil: c.sessao.perfil as Perfil }, alvo, acao);
    if (!r.ok) throw new ErroApi(403, 'HIERARQUIA', MENSAGEM_HIERARQUIA_CLIENTE, undefined, { motivo: r.motivo });
  }
  async function exigirPodeAgirSobre(c: ContextoRota, params: Record<string, string>, acao: AcaoSobreUsuarioCliente): Promise<LinhaUsuario> {
    const u = await usuarioOuErro(c, params);
    exigirPodeAgir(c, { id: u.id, perfil: u.perfil }, acao);
    return u;
  }

  /**
   * RN-CORE-56: a senha de quem edita, no mesmo pedido da troca de e-mail. No máximo 5 por pessoa a cada 15 min (RN-CORE-42:
   * certas ou erradas; passou disso, 429 sem conferir). A errada não conta como falha de login (nada de `falhas_login`).
   * Ausente, vazia ou errada = o mesmo 400 em `campos.senha_confirmacao` (não revela qual).
   */
  async function confirmarSenhaDeQuemEdita(c: ContextoRota, senha: string | undefined): Promise<void> {
    // Modo suporte (Fase ERP-1B): `usuario_id` é `superadmin_id` (sem linha em `plataforma.usuario`); nunca burlar RN-CORE-56.
    if (ehSessaoSuporte(c.sessao)) {
      throw new ErroApi(403, CODIGO_ACAO_INDISPONIVEL_EM_SUPORTE, MENSAGEM_TROCA_EMAIL_EM_SUPORTE);
    }
    // Fora da transação (sobrevive ao ROLLBACK da recusa); só o motivo, nunca senha, e-mail ou hash.
    const recusar = (motivo: 'senha' | 'limite'): void =>
      c.auditarForaDaTransacao?.({ acao: 'core.usuario.confirmar_senha_recusada', entidade: 'usuario', entidade_id: c.sessao.usuario_id, depois: { motivo } });
    if (senha === undefined || senha === '') { recusar('senha'); throw erroSenhaConfirmacaoNaoConfere(); }
    try {
      limitar(`senha:${c.sessao.usuario_id}`, LIMITES_BKO.confirmar_senha, c.agora);
    } catch (e) {
      recusar('limite');
      throw e;
    }
    if (!deps.verificarSenha) throw erros.indisponivel('Confirmação de senha');
    const hash = await repo.hashDaSenha(c.tx, c.sessao.usuario_id);
    if (!hash || !(await deps.verificarSenha(hash, senha))) { recusar('senha'); throw erroSenhaConfirmacaoNaoConfere(); }
  }

  /** RN-CORE-57: 20 envios por hora por quem envia e 1 a cada 60 s por alvo (429 com o tempo de espera, antes de qualquer escrita). */
  function limitarEnvio(c: ContextoRota, alvoId: string): void {
    limitar(`envio-alvo:${alvoId}`, LIMITES_BKO.envio_por_alvo, c.agora);
    limitar(`envio:${c.sessao.usuario_id}`, LIMITES_BKO.envio_por_remetente, c.agora);
  }

  /** RN-CORE-57: a temporária de 24 h, em paralelo à senha atual; o e-mail sai depois do COMMIT. */
  const VALIDADE_TEMPORARIA_MS = VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS * 3_600_000;

  async function usuarioOuErro(c: ContextoRota, params: Record<string, string>): Promise<LinhaUsuario> {
    const u = await repo.usuarioPorId(c.tx, idDoParam(params, 'id'));
    if (!u) throw erros.naoEncontrado('Usuário');
    return u;
  }

  /** RN-CORE-43 e RN-CORE-45: superior e gerente herdado (resumos) em uma consulta de trios e outra de nomes, para qualquer tamanho de lista. */
  async function enriquecer(c: ContextoRota, linhas: LinhaUsuario[]): Promise<LinhaUsuario[]> {
    if (linhas.length === 0) return linhas;
    const trios = new Map((await repo.hierarquias(c.tx, linhas.map((l) => l.id))).map((h) => [h.usuario_id, h]));
    const ids = new Set<string>();
    for (const h of trios.values()) for (const x of [h.superior_id, h.gerente_id]) if (x) ids.add(x);
    const nomes = new Map((await repo.resumos(c.tx, [...ids])).map((r) => [r.id, r]));
    return linhas.map((l) => {
      const h = trios.get(l.id);
      return { ...l, superior: (h?.superior_id && nomes.get(h.superior_id)) || null, gerente: (h?.gerente_id && nomes.get(h.gerente_id)) || null };
    });
  }
  async function enriquecerUm(c: ContextoRota, l: LinhaUsuario): Promise<LinhaUsuario> {
    return (await enriquecer(c, [l]))[0] as LinhaUsuario;
  }

  /**
   * RN-CORE-43, 44 e 46 com o domain (a API sempre revalida; o banco defende com CHECKs e gatilho). `usuario` traz os
   * valores EFETIVOS (o que fica gravado depois da operação); 422 com a mensagem do domain.
   */
  async function exigirHierarquia(
    c: ContextoRota,
    usuario: { id: string; perfil: Perfil; superior_id: string | null; acessa_sistema: boolean; email: string | null },
    conferirSuperior: boolean,
  ): Promise<void> {
    const acesso = avaliarAcesso({ perfil: usuario.perfil, acessa_sistema: usuario.acessa_sistema, email: usuario.email });
    if (!acesso.ok) throw erros.regra('RN-CORE-46', acesso.mensagem);
    if (!conferirSuperior) return;
    const sup = usuario.superior_id ? await repo.usuarioPorId(c.tx, usuario.superior_id) : null;
    const candidato = usuario.superior_id
      ? { id: usuario.superior_id, perfil: (sup?.perfil ?? 'leitura') as Perfil, ativo: sup?.ativo ?? false, excluido: !sup }
      : null;
    const r = avaliarSuperior({ usuario: { id: usuario.id, perfil: usuario.perfil }, superior: candidato, abaixo: usuario.superior_id ? await repo.subordinados(c.tx, usuario.id) : [] });
    if (!r.ok) throw erros.regra(r.mensagem === MENSAGEM_CICLO ? 'RN-CORE-44' : 'RN-CORE-43', r.mensagem);
  }

  /** RN-CORE-43: trocar perfil, inativar ou excluir quem tem subordinados vivos é recusado. */
  async function exigirSemSubordinados(c: ContextoRota, id: string, op: { muda_perfil: boolean; inativa_ou_exclui: boolean }): Promise<void> {
    if (!op.muda_perfil && !op.inativa_ou_exclui) return;
    const r = avaliarTrocaComSubordinados({ subordinados_vivos: await repo.contarSubordinadosDiretos(c.tx, id), ...op });
    if (!r.ok) throw erros.regra('RN-CORE-43', r.mensagem);
  }

  /** ADR 0025 §5.2: os ouvintes (projeção do vendedor no cadastros) rodam na mesma transação da gravação. */
  async function avisarOuvintes(antes: LinhaUsuario | null, depois: LinhaUsuario, opcoes: { excluido?: boolean; so_hierarquia?: boolean } = {}): Promise<void> {
    for (const o of deps.ouvintesUsuario ?? []) {
      await o.usuarioGravado({
        id: depois.id,
        perfil: depois.perfil,
        perfil_anterior: antes?.perfil ?? null,
        nome: depois.nome,
        filial_ids: depois.filial_ids,
        ativo: depois.ativo,
        excluido: opcoes.excluido ?? false,
        external_id: depois.external_id,
        so_hierarquia: opcoes.so_hierarquia ?? false,
      });
    }
  }

  /** Em modo suporte `usuario_id` é um `superadmin_id` (fora de `plataforma.usuario`); não gravar como `app.usuario_id`. */
  async function definirAutorSeUsuario(c: ContextoRota): Promise<void> {
    if (!ehSessaoSuporte(c.sessao)) await repo.definirAutor(c.tx, c.sessao.usuario_id);
  }

  /** RN-CORE-01: a sequência (trava, leitura, contagem, domain, gravação) é a de `alterarUsuarioComTrava`. */
  async function mudarUsuario(c: ContextoRota, params: Record<string, string>, patch: PatchUsuario, acao: string, opcoes: OpcoesAlterarUsuario = {}): Promise<LinhaUsuario | null> {
    await definirAutorSeUsuario(c);
    if (patch.ativo === false) await exigirSemSubordinados(c, idDoParam(params, 'id'), { muda_perfil: false, inativa_ou_exclui: true });
    const r = await alterarUsuarioComTrava(repo, c.tx, idDoParam(params, 'id'), patch, c.agora, opcoes);
    if (r.tipo === 'nao_encontrado') throw erros.naoEncontrado('Usuário');
    if (r.tipo === 'sem_mudanca') {
      // 2A-02: mesmo se já estava inativo, garante que nenhuma sessão legada permaneça aberta na transação.
      if (patch.ativo === false && 'revogarSessoesUsuario' in repo && typeof repo.revogarSessoesUsuario === 'function') {
        await repo.revogarSessoesUsuario(c.tx, r.atual.id, c.agora);
      }
      return null;
    }
    if (r.tipo === 'recusado') throw erros.regra('RN-CORE-01', r.mensagem);
    if (r.tipo === 'conflito') return ou409<LinhaUsuario>(null);
    const { antes, depois: novo } = r;
    await c.auditar({ acao, entidade: 'usuario', entidade_id: novo.id, antes: usuarioSemPii(antes), depois: usuarioSemPii(novo) });
    await publicar(c, EVENTO_USUARIO, novo.id, usuarioSemPii(novo));
    await avisarOuvintes(antes, novo, { so_hierarquia: opcoes.soHierarquia });
    if (patch.ativo !== undefined && novo.email) {
      await identidadesRemotas.sincronizar({ email: novo.email, ativa: novo.ativo }).catch(() => undefined);
    }
    return novo;
  }

  const rotas = [
    // Empresa (RF-CORE-01)
    definirRota({
      metodo: 'GET',
      caminho: '/empresa',
      acao: 'core.empresa.ver',
      async executar(c) {
        const e = await empresaOuErro(c);
        return { corpo: empresaDto(e), cabecalhos: { ETag: e.updated_at.toISOString() } };
      },
    }),
    definirRota({
      metodo: 'PATCH',
      caminho: '/empresa',
      acao: 'core.empresa.editar',
      corpo: EmpresaEditar,
      async executar(c, { corpo }) {
        const atual = await empresaOuErro(c);
        const nova = ou409(await repo.atualizarEmpresa(c.tx, { razao_social: corpo.razao_social, nome_fantasia: corpo.nome_fantasia, ie: corpo.ie }, c.agora, converterToken(corpo.updated_at)));
        await c.auditar({ acao: 'core.empresa.alterada', entidade: 'empresa', entidade_id: nova.id, antes: empresaDto(atual), depois: empresaDto(nova) });
        await publicar(c, EVENTO_EMPRESA, c.sessao.tenant_id, { ...empresaDto(nova), fuso: fusoDaRota(c) }); // o @1 mantém o `fuso`, agora o do tenant (RN-CORE-52)
        return { corpo: empresaDto(nova), cabecalhos: { ETag: nova.updated_at.toISOString() } };
      },
    }),

    // Usuários (RF-CORE-02, RN-CORE-01). `/exportar` vem antes de `/:id`: o caminho fixo vence o parâmetro.
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/exportar',
      acao: 'core.usuario.gerir',
      consulta: ListaUsuariosConsulta,
      async executar(c, { consulta }) {
        const linhas = await enriquecer(c, await repo.listarUsuarios(c.tx, { ...consulta, inativos: consulta.inativos ?? false, cursor: undefined, limite: MAXIMO_LINHAS_CSV }));
        return csvDaLista(paginaUsuarios, c.sessao.perfil, linhas.map((u) => usuarioDto(u, c.agora)), c.fuso);
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios',
      acao: 'core.usuario.gerir',
      consulta: ListaUsuariosConsulta,
      async executar(c, { consulta }) {
        const linhas = await repo.listarUsuarios(c.tx, { ...consulta, inativos: consulta.inativos ?? false, limite: consulta.limite + 1 });
        const p = paginar(linhas, consulta.limite);
        return { corpo: { itens: (await enriquecer(c, p.itens)).map((u) => usuarioDto(u, c.agora)), proximo_cursor: p.proximo_cursor } };
      },
    }),
    // RN-CORE-47: o seletor de vendedor (carteira, filtros). Perfil `core.perfil.ver`; o gerente e o supervisor recebem só a equipe.
    // Sem e-mail nem telefone. Antes de `/usuarios/:id`.
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/resumo',
      acao: 'core.perfil.ver',
      consulta: UsuariosResumoConsulta,
      async executar(c, { consulta }) {
        const escopo = await escopoNaTransacao(repo, c.tx, { id: c.sessao.usuario_id, perfil: c.sessao.perfil as Perfil });
        const restrito_a = restritoA(escopo);
        const linhas = await repo.listarUsuarios(c.tx, { ...consulta, inativos: true, restrito_a, limite: consulta.limite + 1 });
        const p = paginar(linhas, consulta.limite);
        const itens = p.itens.map((u) => {
          const d = usuarioDto(u, c.agora);
          return { id: d.id, nome: d.nome, perfil: d.perfil, acessa_sistema: d.acessa_sistema, situacao: d.situacao };
        });
        return { corpo: { itens, proximo_cursor: p.proximo_cursor } };
      },
    }),
    // T-0238: subdomínio único da empresa + verificação/liberação de identidade única ERP ↔ FDV (antes de `/usuarios/:id`)
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/contexto-subdominio',
      acao: 'core.usuario.gerir',
      async executar(c) {
        const slug = repo.subdominioDoTenant ? await repo.subdominioDoTenant(c.tx) : null;
        const resposta: ContextoSubdominioResposta = {
          slug_subdominio: slug,
          dominio_completo: slug ? `${slug}.${DOMINIO_BASE_MACUXI}` : null,
        };
        return { corpo: resposta };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/verificar-identidade',
      acao: 'core.usuario.gerir',
      corpo: VerificarIdentidadeCorpo,
      async executar(_c, { corpo }) {
        const email = normalizarEmailUsuario(corpo.email);
        const remota = await identidadesRemotas.consultarPorEmail(email);
        if (!remota.encontrada) {
          const resposta: VerificarIdentidadeResposta = { encontrada: false };
          return { corpo: resposta };
        }
        const nome = remota.nome ?? email;
        const resposta: VerificarIdentidadeResposta = {
          encontrada: true,
          sistema: remota.sistema ?? 'fdv',
          nome,
          ...(remota.cargo ? { cargo: remota.cargo } : {}),
          ...(remota.sistemas_ativos ? { sistemas_ativos: remota.sistemas_ativos } : {}),
          mensagem: mensagemContaExistenteOutroSistema(remota.sistema ?? 'fdv', nome),
        };
        return { corpo: resposta };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/liberar-acesso',
      acao: 'core.usuario.gerir',
      corpo: LiberarAcessoUsuarioCorpo,
      async executar(c, { corpo }) {
        exigirPodeAgir(c, { perfil: corpo.perfil }, 'criar');
        await exigirFiliaisDoUsuario(c, 'criar', corpo.filial_ids);
        const email = normalizarEmailUsuario(corpo.email);
        const slugLocal = repo.subdominioDoTenant ? await repo.subdominioDoTenant(c.tx) : null;
        if (slugLocal && !emailPertenceAoSubdominio(email, slugLocal)) {
          throw erros.regra('RN-CORE-61', `O e-mail deve terminar em @${slugLocal}.${DOMINIO_BASE_MACUXI}.`);
        }
        const remota = await identidadesRemotas.consultarPorEmail(email);
        if (!remota.encontrada || !remota.senha_hash_argon2id) {
          throw erros.naoEncontrado('Conta no Macuxi FDV para liberação de acesso');
        }
        if (slugLocal && remota.slug_subdominio && remota.slug_subdominio.toLowerCase() !== slugLocal.toLowerCase()) {
          throw erros.regra('RN-CORE-61', 'A conta informada pertence a outra empresa.');
        }
        await exigirVagaUsuario(c);
        if (!repo.liberarAcessoIdentidade) {
          throw erros.indisponivel('Liberação de acesso por identidade única');
        }
        await definirAutorSeUsuario(c);
        const nomeFinal = corpo.nome ?? remota.nome ?? email.split('@')[0] ?? 'Usuário';
        const criado = await repo.liberarAcessoIdentidade(
          c.tx,
          {
            tenantId: c.sessao.tenant_id,
            email,
            nome: nomeFinal,
            perfil: corpo.perfil,
            senhaHash: remota.senha_hash_argon2id,
            filialIds: corpo.filial_ids,
            requestId: c.request_id,
          },
          c.agora,
        );
        await c.auditar({ acao: 'core.usuario.acesso_liberado', entidade: 'usuario', entidade_id: criado.id, depois: usuarioSemPii(criado) });
        await publicar(c, EVENTO_USUARIO, criado.id, usuarioSemPii(criado));
        await avisarOuvintes(null, criado);
        const dto = usuarioDto(await enriquecerUm(c, criado), c.agora);
        return { status: 201, corpo: dto };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios',
      acao: 'core.usuario.gerir',
      corpo: UsuarioCriarCorpo,
      async executar(c, { corpo }) {
        exigirPodeAgir(c, { perfil: corpo.perfil }, 'criar'); // RN-CORE-54: ninguém cria com perfil acima do seu
        await exigirFiliaisDoUsuario(c, 'criar', corpo.filial_ids);
        const id = novoId();
        const acessa = corpo.acessa_sistema ?? true;
        const email = corpo.email ? normalizarEmailUsuario(corpo.email) : null;
        // RN-CORE-43, 44 e 46 (422 com a mensagem do domain). Sem acesso, o e-mail é opcional; com acesso, obrigatório.
        await exigirHierarquia(c, { id, perfil: corpo.perfil, superior_id: corpo.superior_id ?? null, acessa_sistema: acessa, email }, (corpo.superior_id ?? null) !== null);
        // RN-CORE-05: o reenvio com o mesmo external_id devolve o usuário já criado, sem senha nova.
        if (corpo.external_id) {
          const repetido = await repo.usuarioPorExternalId(c.tx, corpo.external_id);
          if (repetido) return { status: 200, corpo: usuarioDto(await enriquecerUm(c, repetido), c.agora) };
        }
        if (email) {
          const slugLocal = repo.subdominioDoTenant ? await repo.subdominioDoTenant(c.tx) : null;
          if (slugLocal && email.endsWith(`.${DOMINIO_BASE_MACUXI}`) && !emailPertenceAoSubdominio(email, slugLocal)) {
            throw erros.regra('RN-CORE-61', `O e-mail deve terminar em @${slugLocal}.${DOMINIO_BASE_MACUXI}.`);
          }
          if (await repo.usuarioPorEmail(c.tx, email)) throw erros.conflito(MENSAGEM_EMAIL_EM_USO_NA_EMPRESA);
          // T-0238: bloqueia recriação duplicada quando a conta já existe no Macuxi FDV — operador deve usar `Liberar acesso`.
          const remota = await identidadesRemotas.consultarPorEmail(email);
          if (remota.encontrada) {
            const sistemaOrigem = remota.sistema ?? 'fdv';
            const nomeRemoto = remota.nome ?? email;
            throw new ErroApi(
              409,
              'CONTA_EXISTENTE_OUTRO_SISTEMA',
              mensagemContaExistenteOutroSistema(sistemaOrigem, nomeRemoto),
              undefined,
              { sistema: sistemaOrigem, nome: nomeRemoto },
            );
          }
        }
        await exigirVagaUsuario(c);
        // RN-CORE-18: o e-mail de outra empresa a RLS esconde daqui; quem barra é o índice global (0079), traduzido no repositório.
        // RN-CORE-58: a conta nasce com um hash que ninguém conhece; a temporária (24 h) vai por e-mail no modelo boas-vindas.
        const contas = acessa && email ? contasOuErro(c) : null;
        if (contas && email) limitar(`envio:${c.sessao.usuario_id}`, LIMITES_BKO.envio_por_remetente, c.agora);
        const temporaria = contas && email ? await contas.senhaTemporaria({ para: email, modelo: 'boas_vindas' }) : null;
        await definirAutorSeUsuario(c);
        const emailRecuperacaoCriar = corpo.email_recuperacao ? normalizarEmailUsuario(corpo.email_recuperacao) : null;
        if (email && emailRecuperacaoCriar && emailRecuperacaoCriar === email) {
          throw erros.validacao({ email_recuperacao: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' });
        }
        const criado = await repo.criarUsuario(
          c.tx,
          {
            id,
            nome: corpo.nome,
            email,
            perfil: corpo.perfil,
            filial_ids: corpo.filial_ids,
            ativo: true,
            external_id: corpo.external_id ?? null,
            acessa_sistema: acessa,
            telefone: corpo.telefone ?? null,
            data_nascimento: corpo.data_nascimento ?? null,
            email_recuperacao: emailRecuperacaoCriar,
            superior_id: corpo.superior_id ?? null,
            senha_hash: contas ? await contas.hashDescartado() : null,
          },
          c.agora,
        );
        if (temporaria) await repo.emitirSenhaTemporaria(c.tx, criado.id, temporaria.hash, new Date(c.agora.getTime() + VALIDADE_TEMPORARIA_MS));
        await c.auditar({ acao: 'core.usuario.criado', entidade: 'usuario', entidade_id: criado.id, depois: usuarioSemPii(criado) });
        await publicar(c, EVENTO_USUARIO, criado.id, usuarioSemPii(criado));
        await avisarOuvintes(null, criado);
        const dto = usuarioDto(await enriquecerUm(c, criado), c.agora);
        // RN-CORE-58: a resposta nunca leva senha; `email_enviado` diz que a temporária saiu por e-mail (depois do COMMIT).
        if (!temporaria) return { status: 201, corpo: dto };
        return { status: 201, corpo: { ...dto, email_enviado: true }, cabecalhos: { ...CABECALHOS_SENHA_PROVISORIA } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/:id',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const u = await usuarioOuErro(c, params);
        return { corpo: usuarioDto(await enriquecerUm(c, u), c.agora), cabecalhos: { ETag: u.updated_at.toISOString() } };
      },
    }),
    definirRota({
      metodo: 'PATCH',
      caminho: '/usuarios/:id',
      acao: 'core.usuario.gerir',
      corpo: UsuarioEditarCorpo,
      async executar(c, { corpo, params }) {
        const { updated_at: token, senha_confirmacao, ...resto } = corpo;
        const patch: PatchUsuario = {
          ...resto,
          ...(resto.email ? { email: normalizarEmailUsuario(resto.email) } : {}),
          ...(resto.email_recuperacao !== undefined
            ? { email_recuperacao: resto.email_recuperacao ? normalizarEmailUsuario(resto.email_recuperacao) : null }
            : {}),
        };
        await exigirFiliaisDoUsuario(c, 'editar', patch.filial_ids);
        const atual = await usuarioOuErro(c, params);
        const mudaPerfil = patch.perfil !== undefined && patch.perfil !== atual.perfil;
        const mudaSuperior = patch.superior_id !== undefined && patch.superior_id !== (atual.superior_id ?? null);
        const mudaAcesso = patch.acessa_sistema !== undefined && patch.acessa_sistema !== (atual.acessa_sistema ?? true);
        const emailAntigo = atual.email; // antes da gravação (o dublê em memória muda o mesmo objeto)
        const trocaEmail = patch.email !== undefined && patch.email !== emailAntigo;
        // RN-CORE-54: o alvo não está acima de quem edita; ninguém concede perfil acima do seu nem muda o próprio perfil, a própria situação ou o próprio e-mail.
        exigirPodeAgir(c, { id: atual.id, perfil: atual.perfil }, 'editar');
        if (mudaPerfil) exigirPodeAgir(c, { id: atual.id, perfil: patch.perfil as Perfil, perfil_atual: atual.perfil }, 'conceder');
        if (patch.ativo !== undefined && patch.ativo !== atual.ativo) exigirPodeAgir(c, { id: atual.id, perfil: atual.perfil }, 'inativar');
        if (trocaEmail) exigirPodeAgir(c, { id: atual.id, perfil: atual.perfil }, 'trocar_email');
        // RN-CORE-56: com `email` no corpo a senha de quem edita é obrigatória (mesmo quando o e-mail não muda); o campo nunca segue adiante.
        if (resto.email !== undefined) await confirmarSenhaDeQuemEdita(c, senha_confirmacao);
        if (!trocaEmail) delete patch.email;
        // Valores efetivos depois da gravação: o domain avalia o que vai ficar, não só o que veio no corpo.
        const efetivo = {
          id: atual.id,
          perfil: (patch.perfil ?? atual.perfil) as Perfil,
          superior_id: patch.superior_id !== undefined ? patch.superior_id : (atual.superior_id ?? null),
          acessa_sistema: patch.acessa_sistema ?? atual.acessa_sistema ?? true,
          email: patch.email ?? atual.email,
        };
        const emailRecEfetivo = patch.email_recuperacao !== undefined ? patch.email_recuperacao : (atual.email_recuperacao ?? null);
        if (efetivo.email && emailRecEfetivo && emailRecEfetivo === efetivo.email) {
          throw erros.validacao({ email_recuperacao: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' });
        }
        if (mudaPerfil || mudaSuperior || mudaAcesso || patch.email !== undefined) await exigirHierarquia(c, efetivo, mudaPerfil || mudaSuperior);
        await exigirSemSubordinados(c, atual.id, { muda_perfil: mudaPerfil, inativa_ou_exclui: false });
        if (patch.email && trocaEmail) {
          const outro = await repo.usuarioPorEmail(c.tx, patch.email);
          if (outro && outro.id !== atual.id) throw erros.conflito(MENSAGEM_EMAIL_EM_USO_NA_EMPRESA);
        }
        // RN-CORE-46 e RN-CORE-58: dar acesso a quem não tinha cria a conta com hash descartado (o CHECK do banco exige e-mail e senha) e manda a temporária por e-mail.
        const contas = (mudaAcesso && efetivo.acessa_sistema) || trocaEmail ? contasOuErro(c) : null;
        const darAcesso = mudaAcesso && efetivo.acessa_sistema && efetivo.email !== null;
        const temporaria = darAcesso && contas && efetivo.email ? await contas.senhaTemporaria({ para: efetivo.email, modelo: 'boas_vindas' }) : null;
        if (temporaria) {
          limitarEnvio(c, atual.id);
          patch.senha_hash = await (contas as ContasBko).hashDescartado();
        }
        // RN-CORE-56 (D4 A): só o HMAC do e-mail de/para na auditoria; sem a chave do servidor, 503 antes de gravar.
        const hmacs = trocaEmail && contas && patch.email ? { de: emailAntigo ? contas.hmacEmail(emailAntigo) : null, para: contas.hmacEmail(patch.email) } : null;
        const soHierarquia = mudaSuperior && !mudaPerfil && patch.nome === undefined && patch.ativo === undefined && patch.filial_ids === undefined;
        if (Object.keys(patch).length === 0) return { corpo: usuarioDto(await enriquecerUm(c, atual), c.agora), cabecalhos: { ETag: atual.updated_at.toISOString() } };
        if (patch.ativo === true && !atual.ativo) await exigirVagaUsuario(c);
        const novo = (await mudarUsuario(c, params, patch, 'core.usuario.alterado', { token: converterToken(token), soHierarquia })) as LinhaUsuario;
        if (temporaria) await repo.emitirSenhaTemporaria(c.tx, novo.id, temporaria.hash, new Date(c.agora.getTime() + VALIDADE_TEMPORARIA_MS));
        if (hmacs) {
          await c.auditar({ acao: 'core.usuario.email_alterado', entidade: 'usuario', entidade_id: novo.id, depois: { de_hmac: hmacs.de, para_hmac: hmacs.para } });
          // RN-CORE-56: aviso ao e-mail ANTIGO, sem citar o novo; sai depois do COMMIT. Não revoga sessões.
          if (emailAntigo && contas) contas.avisarEmailAlterado(emailAntigo);
        }
        // RN-CORE-45: trocar o superior de um supervisor muda o gerente de todos os vendedores dele; cada um é republicado.
        if (mudaSuperior && novo.perfil === 'supervisor') {
          const ids = await repo.subordinados(c.tx, novo.id, 'vendedor');
          const vendedores = await repo.listarUsuarios(c.tx, { limite: MAXIMO_LINHAS_CSV, inativos: true, restrito_a: ids });
          for (const v of vendedores) await avisarOuvintes(v, v, { so_hierarquia: true });
        }
        const dto = usuarioDto(await enriquecerUm(c, novo), c.agora);
        return { corpo: temporaria ? { ...dto, email_enviado: true } : dto, cabecalhos: { ETag: novo.updated_at.toISOString() } };
      },
    }),
    // RN-CORE-17: o DELETE é o Inativar (reversível) mantido por compatibilidade; a tela usa POST .../inativar.
    definirRota({
      metodo: 'DELETE',
      caminho: '/usuarios/:id',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        await exigirPodeAgirSobre(c, params, 'inativar');
        await mudarUsuario(c, params, { ativo: false }, 'core.usuario.inativado', { somenteSeAtivo: true });
        return { status: 204 };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/inativar',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        await exigirPodeAgirSobre(c, params, 'inativar');
        const novo = await mudarUsuario(c, params, { ativo: false }, 'core.usuario.inativado', { somenteSeAtivo: true });
        return { corpo: usuarioDto(await enriquecerUm(c, novo ?? (await usuarioOuErro(c, params))), c.agora) };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/reativar',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const atual = await exigirPodeAgirSobre(c, params, 'inativar');
        if (atual.ativo) return { corpo: usuarioDto(await enriquecerUm(c, atual), c.agora) };
        await exigirVagaUsuario(c);
        const novo = (await mudarUsuario(c, params, { ativo: true }, 'core.usuario.reativado')) ?? atual;
        return { corpo: usuarioDto(await enriquecerUm(c, novo), c.agora) };
      },
    }),
    // RN-CORE-17: exclusão lógica (deleted_at); some da lista, libera o e-mail e mantém auditoria e guarda. RN-CORE-01 trava o último admin.
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/excluir',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        await exigirPodeAgirSobre(c, params, 'excluir');
        await exigirSemSubordinados(c, idDoParam(params, 'id'), { muda_perfil: false, inativa_ou_exclui: true });
        await definirAutorSeUsuario(c);
        const r = await excluirUsuarioComTrava(repo, c.tx, idDoParam(params, 'id'), c.agora);
        if (r.tipo === 'nao_encontrado') throw erros.naoEncontrado('Usuário');
        if (r.tipo === 'recusado') throw erros.regra('RN-CORE-01', r.mensagem);
        await c.auditar({ acao: 'core.usuario.excluido', entidade: 'usuario', entidade_id: r.depois.id, antes: usuarioSemPii(r.antes), depois: usuarioSemPii(r.depois) });
        await publicar(c, EVENTO_USUARIO, r.depois.id, usuarioSemPii(r.depois));
        await avisarOuvintes(r.antes, r.depois, { excluido: true });
        const excluido: UsuarioExcluido = { id: r.depois.id, situacao: 'excluido' };
        return { corpo: excluido };
      },
    }),
    // RN-CORE-58 e 2A-02: redefinir mata a senha atual (hash descartado), revoga sessões vivas na mesma transação e manda a temporária por e-mail; ninguém vê a senha.
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/redefinir-senha',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const u = await exigirPodeAgirSobre(c, params, 'enviar_senha_temporaria');
        if (u.acessa_sistema === false || !u.email) throw erros.regra('RN-CORE-46', MENSAGEM_USUARIO_SEM_ACESSO);
        const contas = contasOuErro(c);
        limitarEnvio(c, u.id);
        const { hash } = await contas.senhaTemporaria({ para: u.email, modelo: 'senha_temporaria_equipe' });
        await repo.definirSenha(c.tx, u.id, await contas.hashDescartado(), c.agora);
        await repo.emitirSenhaTemporaria(c.tx, u.id, hash, new Date(c.agora.getTime() + VALIDADE_TEMPORARIA_MS));
        await c.auditar({ acao: 'core.usuario.senha_redefinida', entidade: 'usuario', entidade_id: u.id });
        const resposta: UsuarioEmailEnviado = { email_enviado: true };
        return { corpo: resposta, cabecalhos: { ...CABECALHOS_SENHA_PROVISORIA } };
      },
    }),
    // RN-CORE-57: a temporária de 24 h, uso único, em paralelo à senha atual (que segue valendo) e sem revogar sessões.
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/senha-temporaria',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const u = await exigirPodeAgirSobre(c, params, 'enviar_senha_temporaria');
        if (u.acessa_sistema === false || !u.email) throw erros.regra('RN-CORE-46', MENSAGEM_USUARIO_SEM_ACESSO);
        if (!u.ativo) throw erros.regra('RN-CORE-17', 'Usuário inativo não recebe senha temporária.');
        const contas = contasOuErro(c);
        limitarEnvio(c, u.id);
        const { hash } = await contas.senhaTemporaria({ para: u.email, modelo: 'senha_temporaria_equipe' });
        await repo.emitirSenhaTemporaria(c.tx, u.id, hash, new Date(c.agora.getTime() + VALIDADE_TEMPORARIA_MS));
        await c.auditar({ acao: 'core.usuario.senha_temporaria_enviada', entidade: 'usuario', entidade_id: u.id, depois: { validade_horas: VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS } });
        const resposta: UsuarioEmailEnviado = { email_enviado: true };
        return { corpo: resposta, cabecalhos: { ...CABECALHOS_SENHA_PROVISORIA } };
      },
    }),

    // Hierarquia (ADR 0025): histórico do superior e seletor de superiores válidos (RN-CORE-43).
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/:id/historico-superior',
      acao: 'core.usuario.gerir',
      consulta: ListaConsulta,
      async executar(c, { params, consulta }) {
        const u = await usuarioOuErro(c, params);
        const linhas = await repo.historicoSuperior(c.tx, u.id, { limite: consulta.limite + 1, cursor: consulta.cursor });
        const p = paginar(linhas, consulta.limite);
        const itens = p.itens.map((h) => ({ ...h, alterado_em: h.alterado_em.toISOString() }));
        return { corpo: { itens, proximo_cursor: p.proximo_cursor } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/:id/superiores-validos',
      acao: 'core.usuario.gerir',
      consulta: SuperioresValidosConsulta,
      async executar(c, { params, consulta }) {
        const u = await usuarioOuErro(c, params);
        const perfil = (consulta.perfil ?? u.perfil) as Perfil;
        // Quem está abaixo do usuário (ciclo, RN-CORE-44) e ele mesmo ficam de fora; a lista já vem só de ativos e vivos.
        const abaixo = new Set([u.id, ...(await repo.subordinados(c.tx, u.id))]);
        const candidatos = await repo.candidatosSuperior(c.tx, superioresAceitos(perfil));
        return { corpo: { itens: candidatos.filter((x) => !abaixo.has(x.id)) } };
      },
    }),

    // Perfis e licenças, só leitura (RF-CORE-03, D12)
    definirRota({
      metodo: 'GET',
      caminho: '/perfis',
      // T-0087 (RN-CORE-09): perfis e permissões são só do administrador da empresa, como os usuários.
      acao: 'core.usuario.gerir',
      async executar() {
        const itens = PERFIS.map((perfil) => ({
          perfil,
          acoes: Object.entries(PERMISSOES)
            .filter(([, perfis]) => (perfis as readonly string[]).includes(perfil))
            .map(([acao]) => acao),
        }));
        return { corpo: { itens } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/licencas',
      acao: 'core.licenca.ver',
      async executar(c) {
        const itens = (await repo.licencas(c.tx)).map(licencaDto);
        return { corpo: { itens, proximo_cursor: null } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/licencas/exportar',
      acao: 'core.licenca.ver',
      async executar(c) {
        const itens = (await repo.licencas(c.tx)).map(licencaDto);
        return csvDaLista(paginaLicencas, c.sessao.perfil, itens, c.fuso);
      },
    }),
    // Plano e assinatura da empresa no BKO (T-0054 / 0135): só administrador, 404 quando MACUXIERP_PLANOS está desligada.
    definirRota({
      metodo: 'GET',
      caminho: CAMINHO_CORE_PLANOS,
      acao: 'core.licenca.ver',
      async executar(c) {
        if (!planosLigados()) throw erros.naoEncontrado('Planos');
        if (!repo.listarPlanos) throw erros.indisponivel('Catálogo de planos');
        return { corpo: { planos: await repo.listarPlanos(c.tx) } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: CAMINHO_CORE_ASSINATURA,
      acao: 'core.licenca.ver',
      async executar(c) {
        if (!planosLigados()) throw erros.naoEncontrado('Assinatura');
        if (!repo.fichaAssinatura) throw erros.indisponivel('Assinatura');
        const assinatura = await repo.fichaAssinatura(c.tx, c.sessao.tenant_id);
        return { corpo: { assinatura } };
      },
    }),
    definirRota({
      metodo: 'PUT',
      caminho: CAMINHO_CORE_ASSINATURA,
      acao: 'core.licenca.ver',
      corpo: TrocarPlanoSchema,
      async executar(c, { corpo }) {
        if (!planosLigados()) throw erros.naoEncontrado('Assinatura');
        if (!repo.fichaAssinatura || !repo.listarPlanos || !repo.alterarAssinatura) {
          throw erros.indisponivel('Assinatura');
        }
        const atual = await repo.fichaAssinatura(c.tx, c.sessao.tenant_id);
        if (!atual) throw erros.naoEncontrado('Assinatura');
        const planos = await repo.listarPlanos(c.tx);
        const planoNovo =
          corpo.plano_id === atual.plano.id
            ? atual.plano
            : planos.find((p) => p.id === corpo.plano_id && p.ativo && p.modalidade !== 'interno');
        if (!planoNovo || !planoNovo.ativo) {
          throw new ErroApi(422, CODIGOS_ERRO_PLANOS.planoInativo, MENSAGEM_PLANO_INATIVO);
        }
        // RN-PLA-05: a API sempre revalida antes de gravar (o banco confere de novo com FOR UPDATE).
        const conf = conferirTrocaDePlano(planoNovo, corpo.adicionais, {
          usuarios_em_uso: atual.usuarios.em_uso,
          filiais_emissoras_em_uso: atual.filiais_emissoras.em_uso,
        });
        if (!conf.ok) {
          const primeiro = conf.itens[0];
          throw new ErroApi(422, CODIGOS_ERRO_PLANOS.planoAbaixoDoUso, MENSAGEM_PLANO_ABAIXO_DO_USO, undefined, {
            ...(primeiro ? { item: primeiro.item, contratado: primeiro.contratado, em_uso: primeiro.em_uso } : {}),
            itens: conf.itens.map((x) => `${x.item}:${x.em_uso}/${x.contratado}`),
          });
        }
        const assinatura = await repo.alterarAssinatura(c.tx, {
          planoId: corpo.plano_id,
          ciclo: corpo.ciclo,
          adicionais: corpo.adicionais,
          vendedoresFdv: corpo.vendedores_fdv ?? null,
          pedidoId: corpo.pedido_id ?? null,
        });
        await c.auditar({
          acao: 'plataforma.assinatura.trocar',
          entidade: 'assinatura',
          entidade_id: assinatura.id,
          antes: { plano: atual.plano.codigo, versao: atual.plano.versao, ciclo: atual.ciclo, adicionais: atual.adicionais },
          depois: {
            plano: assinatura.plano.codigo,
            versao: assinatura.plano.versao,
            ciclo: assinatura.ciclo,
            adicionais: assinatura.adicionais,
          },
        });
        return { corpo: { assinatura } };
      },
    }),

    // Certificado A1 (RF-CORE-04, ADR 0005, RN-CORE-06)
    definirRota({
      metodo: 'GET',
      caminho: '/certificados',
      acao: 'core.certificado.gerir',
      consulta: CertificadosConsulta,
      async executar(c, { consulta }) {
        const itens = (await repo.certificados(c.tx, consulta.filial_id)).map((x) => certificadoDto(x, c.agora));
        return { corpo: { itens } };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/certificados',
      acao: 'core.certificado.gerir',
      corpo: CertificadoEnviar,
      // Multipart: filial_id e senha são campos de texto; o `.pfx` vem em `arquivo` (a API barra acima do limite com 413).
      multipart: { arquivos: [{ campo: 'arquivo', tamanhoMaximo: PFX_TAMANHO_MAXIMO }] },
      async executar(c, { corpo, arquivos }) {
        const recebido = arquivos.arquivo;
        if (!recebido) throw erros.validacao({ arquivo: 'Envie o arquivo .pfx' });
        const pfx = recebido.conteudo();
        if (pfx.length === 0) throw erros.validacao({ arquivo: 'O arquivo .pfx está vazio' });
        const empresa = await empresaOuErro(c);
        let dados;
        try {
          dados = await deps.leitorPfx.abrir(pfx, corpo.senha);
        } catch (e) {
          if (e instanceof PfxInvalido) throw erros.regra('RN-CORE-06', 'Não foi possível abrir o certificado: confira o arquivo e a senha');
          if (e instanceof ErroCertificado) throw erros.regra('RN-CORE-06', e.message);
          throw e;
        }
        const av = avaliarCertificado({ cnpjEmpresa: empresa.cnpj, cnpjCertificado: dados.cnpj, validoDe: dados.valido_de, validoAte: dados.valido_ate, agora: c.agora, fuso: fusoDaRota(c) });
        if (!av.ok) throw erros.regra('RN-CORE-06', av.mensagem);
        // T-0079 (RN-CORE-06, ADR 0005): em produção, exige cadeia ICP-Brasil válida e keyUsage digitalSignature;
        // em homologação mantém compatibilidade com certificado autoassinado/de teste.
        const { certificado_der, cadeia_der, ...metadados } = dados;
        if (certificado_der) {
          const [ambienteLinha] = await repo.ambientes(c.tx, corpo.filial_id);
          const ambienteAtual = ambienteLinha?.ambiente ?? AMBIENTE_PADRAO;
          const vCadeia = validarCadeiaIcpBrasil({
            titular: new X509Certificate(certificado_der),
            cadeia: (cadeia_der ?? []).map((b) => new X509Certificate(b)),
            ambiente: ambienteAtual,
            agora: c.agora,
          });
          if (!vCadeia.ok) throw erros.regra('RN-CORE-06', vCadeia.mensagem, undefined, { motivo: vCadeia.codigo });
        }
        const id = novoId();
        const cifrado = cifrarColunasA1({ chave: deps.chaveA1, tenantId: c.sessao.tenant_id, pfx, senha: corpo.senha });
        try {
          await repo.substituirCertificado(c.tx, { id, filial_id: corpo.filial_id, ...metadados, ...cifrado, chave_versao: deps.chaveVersao ?? 1 }, c.agora);
        } catch (e) {
          throw traduzirA1DeTeste(e);
        }
        const resumo = certificadoDto({ id, filial_id: corpo.filial_id, ...metadados, ativo: true, origem: ORIGEM_CERTIFICADO_PADRAO }, c.agora);
        await c.auditar({ acao: 'core.certificado.enviado', entidade: 'certificado', entidade_id: id, depois: { filial_id: resumo.filial_id, cnpj: resumo.cnpj, valido_ate: resumo.valido_ate, impressao_digital: resumo.impressao_digital } });
        await publicar(c, EVENTO_CERTIFICADO, id, { id, filial_id: resumo.filial_id, cnpj: resumo.cnpj, valido_ate: resumo.valido_ate, impressao_digital: resumo.impressao_digital, ativo: true });
        return { status: 201, corpo: resumo };
      },
    }),

    // Ambiente fiscal por filial (RN-CORE-08)
    definirRota({
      metodo: 'GET',
      caminho: '/ambientes-fiscais',
      acao: 'core.ambiente.ver',
      consulta: AmbienteConsulta,
      async executar(c, { consulta }) {
        const linhas = (await repo.ambientes(c.tx, consulta.filial_id)).map(ambienteDto);
        // Sem linha, vale homologação.
        if (consulta.filial_id && linhas.length === 0) linhas.push({ filial_id: consulta.filial_id, ambiente: AMBIENTE_PADRAO, recado_aprovacao: null });
        return { corpo: { itens: linhas } };
      },
    }),
    definirRota({
      metodo: 'PUT',
      caminho: '/ambientes-fiscais/:filial_id',
      acao: 'core.ambiente.trocar',
      corpo: AmbienteTrocar,
      async executar(c, { corpo, params }) {
        const filialId = idDoParam(params, 'filial_id');
        const [atualLinha] = await repo.ambientes(c.tx, filialId);
        const atual = atualLinha?.ambiente ?? null;
        const r = avaliarTrocaAmbienteTenant({ atual, novo: corpo.ambiente });
        if (!r.ok) throw erros.regra('RN-CORE-08', r.mensagem);
        if (!r.muda && atualLinha) return { corpo: ambienteDto(atualLinha) };
        const nova: LinhaAmbiente & { ambiente: 'homologacao' } = { filial_id: filialId, ambiente: r.ambiente, recado_aprovacao: null };
        await repo.gravarAmbiente(c.tx, { ...nova, alterado_por: c.sessao.usuario_id }, c.agora);
        const dto = ambienteDto(nova);
        await c.auditar({
          acao: 'core.ambiente.trocado',
          entidade: 'ambiente_fiscal',
          entidade_id: nova.filial_id,
          antes: { ambiente: atual ?? AMBIENTE_PADRAO, recado_aprovacao: atualLinha?.recado_aprovacao ?? null },
          depois: { ...dto, origem: 'api' },
        });
        await publicar(c, EVENTO_AMBIENTE, nova.filial_id, dto);
        return { corpo: dto };
      },
    }),

    // Auditoria (RF-CORE-05)
    definirRota({
      metodo: 'GET',
      caminho: '/auditoria',
      acao: 'core.auditoria.ver',
      consulta: paginaAuditoria.consulta,
      async executar(c, { consulta }) {
        const linhas = await repo.auditoria(c.tx, { ...filtroAuditoria(consulta), limite: consulta.limite + 1, cursor: consulta.cursor });
        const p = paginar(linhas, consulta.limite);
        return { corpo: { itens: p.itens.map(auditoriaDto), proximo_cursor: p.proximo_cursor } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/auditoria/exportar',
      acao: 'core.auditoria.ver',
      consulta: paginaAuditoria.consulta,
      async executar(c, { consulta }) {
        const linhas = await repo.auditoria(c.tx, { ...filtroAuditoria(consulta), limite: MAXIMO_LINHAS_CSV });
        return csvDaLista(paginaAuditoria, c.sessao.perfil, linhas.map(auditoriaDto), c.fuso);
      },
    }),

    // Exportação LGPD (RF-CORE-06): 202 e o worker gera o .zip
    definirRota({
      metodo: 'POST',
      caminho: '/exportacoes',
      acao: 'core.exportacao.pedir',
      async executar(c) {
        // T-0124: sem os secrets MACUXI_S3_* o armazenamento é o "indisponível": recusa antes de gravar ou enfileirar.
        if (!exportacaoDisponivel) throw erros.indisponivel('Exportação de dados');
        const e = await repo.criarExportacao(c.tx, novoId(), c.sessao.usuario_id, c.agora);
        await c.enfileirar({ tipo: TRABALHO_EXPORTAR, payload: { exportacao_id: e.id }, external_id: e.id });
        await c.auditar({ acao: 'core.exportacao.pedida', entidade: 'exportacao', entidade_id: e.id });
        return { status: 202, corpo: exportacaoDto(e) };
      },
    }),
    // Caminho fixo antes do `:id`. O shell esconde a página de exportação quando `disponivel` é falso (T-0124).
    definirRota({
      metodo: 'GET',
      caminho: '/exportacoes/disponibilidade',
      acao: 'core.exportacao.pedir',
      async executar() {
        return { corpo: { disponivel: exportacaoDisponivel } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/exportacoes/:id',
      acao: 'core.exportacao.pedir',
      async executar(c, { params }) {
        const e = await repo.exportacao(c.tx, idDoParam(params, 'id'));
        if (!e) throw erros.naoEncontrado('Exportação');
        let url: string | null = null;
        if (e.estado === 'pronta' && e.arquivo_id) {
          const chave = await repo.chaveDoArquivo(c.tx, e.arquivo_id);
          if (chave) url = await deps.armazenamento.urlAssinada(chave, 24 * 3600);
        }
        return { corpo: exportacaoDto(e, url) };
      },
    }),

    // Parâmetros › Geral (T-0152, ADR 0026): `GET/PUT /parametros/geral`, ação `core.parametro.gerir` (administrador, licença do core).
    // O fuso é do tenant (RN-CORE-52): lê-se o `c.fuso` da requisição e grava-se pela `plataforma.gravar_fuso`.
    ...definirParametros({
      secao: 'geral',
      esquema: ParametrosGeral,
      acao: 'core.parametro.gerir',
      async ler(c) {
        return { fuso: fusoDaRota(c) };
      },
      async validar(_c, novos) {
        const fuso = avaliarFusoDoTenant(novos.fuso);
        if (!fuso.ok) throw erros.validacao({ fuso: fuso.mensagem });
      },
      async gravar(c, mudados) {
        if (mudados.fuso !== undefined) await repo.gravarFusoDoTenant(c.tx, mudados.fuso);
      },
    }),

    // Sino de notificações (T-0153, RN-CORE-48 a 50)
    ...rotasNotificacoes(repo),
    // Perfis de acesso editáveis por empresa (P2, 0120, RN-CORE-60)
    ...rotasPerfisAcesso(repo, deps.novoId),
  ];

  function exportacaoDto(e: LinhaExportacao, url: string | null = null): Exportacao {
    return { id: e.id, estado: e.estado, url, concluida_em: iso(e.concluida_em), expira_em: iso(e.expira_em) };
  }

  return definirPlugin(manifest, rotas);
}
