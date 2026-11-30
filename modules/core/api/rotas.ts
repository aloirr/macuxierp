/**
 * Plugin `/v1/core` (desenho T-0002, seção 3). A ordem sessão → perfil → tenant → licença é da API (`executarAutorizado`);
 * aqui cada rota declara a `acao` e REVALIDA a regra no `domain` (a API sempre revalida). Auditoria nas ações (A);
 * logs nunca recebem corpo, e-mail, senha nem `.pfx` (nenhuma rota loga).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  CABECALHOS_SENHA_PROVISORIA,
  definirPlugin,
  ErroCertificado,
  csvDaLista,
  definirRota,
  armazenamentoIndisponivel,
  erros,
  paginar,
  PERFIS,
  PERMISSOES,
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
  ParametroChave,
  ParametroGravar,
  PFX_TAMANHO_MAXIMO,
  TRABALHO_EXPORTAR,
  UsuarioCriarCorpo,
  UsuarioEditarCorpo,
  type AuditoriaItemLista,
  type CertificadoResumo,
  type Empresa,
  type Exportacao,
  type Usuario,
  type UsuarioExcluido,
  MENSAGEM_EMAIL_EM_USO_NA_EMPRESA,
} from '../contracts';
import { ORIGEM_CERTIFICADO_PADRAO } from '@macuxierp/platform-sdk/certificado-origem';
import { alertaVencimento, avaliarFiliaisDoUsuario, avaliarCertificado, normalizarEmailUsuario, avaliarTrocaAmbienteTenant, diasParaVencer, gerarSenhaProvisoria, situacaoDoUsuario } from '../domain';
import { alterarUsuarioComTrava, excluirUsuarioComTrava, type OpcoesAlterarUsuario } from './alterar-usuario';
import { cifrarColunasA1 } from './colunas-a1';
import { rotasNotificacoes } from './notificacoes';
import { sqlstate } from './erro-pg';
import {
  PfxInvalido,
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
  return { id: e.id, razao_social: e.razao_social, nome_fantasia: e.nome_fantasia, cnpj: e.cnpj, ie: e.ie, fuso: e.fuso, updated_at: e.updated_at.toISOString() };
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
const usuarioSemPii = (u: LinhaUsuario) => ({ id: u.id, perfil: u.perfil, filial_ids: u.filial_ids, ativo: u.ativo });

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
  const aleatorios = deps.aleatorios ?? ((n: number) => randomBytes(n));
  const novoId = deps.novoId ?? randomUUID;
  /** T-0124: o armazenamento padrão do SDK é o "indisponível" (sem MACUXI_S3_*); qualquer outro conta como ligado. */
  const exportacaoDisponivel = deps.armazenamento !== armazenamentoIndisponivel;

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

  async function usuarioOuErro(c: ContextoRota, params: Record<string, string>): Promise<LinhaUsuario> {
    const u = await repo.usuarioPorId(c.tx, idDoParam(params, 'id'));
    if (!u) throw erros.naoEncontrado('Usuário');
    return u;
  }

  /** RN-CORE-01: a sequência (trava, leitura, contagem, domain, gravação) é a de `alterarUsuarioComTrava`. */
  async function mudarUsuario(c: ContextoRota, params: Record<string, string>, patch: PatchUsuario, acao: string, opcoes: OpcoesAlterarUsuario = {}): Promise<LinhaUsuario | null> {
    const r = await alterarUsuarioComTrava(repo, c.tx, idDoParam(params, 'id'), patch, c.agora, opcoes);
    if (r.tipo === 'nao_encontrado') throw erros.naoEncontrado('Usuário');
    if (r.tipo === 'sem_mudanca') return null;
    if (r.tipo === 'recusado') throw erros.regra('RN-CORE-01', r.mensagem);
    if (r.tipo === 'conflito') return ou409<LinhaUsuario>(null);
    const { antes, depois: novo } = r;
    await c.auditar({ acao, entidade: 'usuario', entidade_id: novo.id, antes: usuarioSemPii(antes), depois: usuarioSemPii(novo) });
    await publicar(c, EVENTO_USUARIO, novo.id, usuarioSemPii(novo));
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
        try {
          new Intl.DateTimeFormat('pt-BR', { timeZone: corpo.fuso });
        } catch {
          throw erros.validacao({ fuso: 'Fuso horário inválido' });
        }
        const nova = ou409(await repo.atualizarEmpresa(c.tx, { razao_social: corpo.razao_social, nome_fantasia: corpo.nome_fantasia, ie: corpo.ie, fuso: corpo.fuso }, c.agora, converterToken(corpo.updated_at)));
        await c.auditar({ acao: 'core.empresa.alterada', entidade: 'empresa', entidade_id: nova.id, antes: empresaDto(atual), depois: empresaDto(nova) });
        await publicar(c, EVENTO_EMPRESA, c.sessao.tenant_id, empresaDto(nova));
        return { corpo: empresaDto(nova), cabecalhos: { ETag: nova.updated_at.toISOString() } };
      },
    }),

    // Usuários (RF-CORE-02, RN-CORE-01). `/exportar` vem antes de `/:id`: o caminho fixo vence o parâmetro.
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/exportar',
      acao: 'core.usuario.gerir',
      consulta: paginaUsuarios.consulta,
      async executar(c, { consulta }) {
        const linhas = await repo.listarUsuarios(c.tx, { ...consulta, inativos: consulta.inativos ?? false, cursor: undefined, limite: MAXIMO_LINHAS_CSV });
        return csvDaLista(paginaUsuarios, c.sessao.perfil, linhas.map((u) => usuarioDto(u, c.agora)), c.fuso);
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios',
      acao: 'core.usuario.gerir',
      consulta: paginaUsuarios.consulta,
      async executar(c, { consulta }) {
        const linhas = await repo.listarUsuarios(c.tx, { ...consulta, inativos: consulta.inativos ?? false, limite: consulta.limite + 1 });
        const p = paginar(linhas, consulta.limite);
        return { corpo: { itens: p.itens.map((u) => usuarioDto(u, c.agora)), proximo_cursor: p.proximo_cursor } };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios',
      acao: 'core.usuario.gerir',
      corpo: UsuarioCriarCorpo,
      async executar(c, { corpo }) {
        await exigirFiliaisDoUsuario(c, 'criar', corpo.filial_ids);
        // T-0151 (lote 2 trata acessa_sistema=false): até lá o e-mail segue obrigatório.
        if (!corpo.email) throw erros.regra('RN-CORE-46', 'Informe o e-mail do usuário.');
        const email = normalizarEmailUsuario(corpo.email);
        // RN-CORE-05: o reenvio com o mesmo external_id devolve o usuário já criado, sem senha nova.
        if (corpo.external_id) {
          const repetido = await repo.usuarioPorExternalId(c.tx, corpo.external_id);
          if (repetido) return { status: 200, corpo: usuarioDto(repetido, c.agora) };
        }
        if (await repo.usuarioPorEmail(c.tx, email)) throw erros.conflito(MENSAGEM_EMAIL_EM_USO_NA_EMPRESA);
        // RN-CORE-18: o e-mail de outra empresa a RLS esconde daqui; quem barra é o índice global (0079), traduzido no repositório.
        const senha = gerarSenhaProvisoria(aleatorios(256));
        const criado = await repo.criarUsuario(
          c.tx,
          { id: novoId(), nome: corpo.nome, email, perfil: corpo.perfil, filial_ids: corpo.filial_ids, ativo: true, external_id: corpo.external_id ?? null, senha_hash: await deps.hashSenha(senha) },
          c.agora,
        );
        await c.auditar({ acao: 'core.usuario.criado', entidade: 'usuario', entidade_id: criado.id, depois: usuarioSemPii(criado) });
        await publicar(c, EVENTO_USUARIO, criado.id, usuarioSemPii(criado));
        // A resposta carrega a senha provisória (exibida uma única vez): nunca pode ir a cache de proxy ou navegador.
        return { status: 201, corpo: { ...usuarioDto(criado, c.agora), senha_provisoria: senha }, cabecalhos: { ...CABECALHOS_SENHA_PROVISORIA } };
      },
    }),
    definirRota({
      metodo: 'GET',
      caminho: '/usuarios/:id',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const u = await usuarioOuErro(c, params);
        return { corpo: usuarioDto(u, c.agora), cabecalhos: { ETag: u.updated_at.toISOString() } };
      },
    }),
    definirRota({
      metodo: 'PATCH',
      caminho: '/usuarios/:id',
      acao: 'core.usuario.gerir',
      corpo: UsuarioEditarCorpo,
      async executar(c, { corpo, params }) {
        const { updated_at: token, ...patch } = corpo;
        await exigirFiliaisDoUsuario(c, 'editar', patch.filial_ids);
        const novo = (await mudarUsuario(c, params, patch, 'core.usuario.alterado', { token: converterToken(token) })) as LinhaUsuario;
        return { corpo: usuarioDto(novo, c.agora), cabecalhos: { ETag: novo.updated_at.toISOString() } };
      },
    }),
    // RN-CORE-17: o DELETE é o Inativar (reversível) mantido por compatibilidade; a tela usa POST .../inativar.
    definirRota({
      metodo: 'DELETE',
      caminho: '/usuarios/:id',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        await mudarUsuario(c, params, { ativo: false }, 'core.usuario.inativado', { somenteSeAtivo: true });
        return { status: 204 };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/inativar',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const novo = await mudarUsuario(c, params, { ativo: false }, 'core.usuario.inativado', { somenteSeAtivo: true });
        return { corpo: usuarioDto(novo ?? (await usuarioOuErro(c, params)), c.agora) };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/reativar',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const atual = await usuarioOuErro(c, params);
        if (atual.ativo) return { corpo: usuarioDto(atual, c.agora) };
        const novo = (await mudarUsuario(c, params, { ativo: true }, 'core.usuario.reativado')) ?? atual;
        return { corpo: usuarioDto(novo, c.agora) };
      },
    }),
    // RN-CORE-17: exclusão lógica (deleted_at); some da lista, libera o e-mail e mantém auditoria e guarda. RN-CORE-01 trava o último admin.
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/excluir',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const r = await excluirUsuarioComTrava(repo, c.tx, idDoParam(params, 'id'), c.agora);
        if (r.tipo === 'nao_encontrado') throw erros.naoEncontrado('Usuário');
        if (r.tipo === 'recusado') throw erros.regra('RN-CORE-01', r.mensagem);
        await c.auditar({ acao: 'core.usuario.excluido', entidade: 'usuario', entidade_id: r.depois.id, antes: usuarioSemPii(r.antes), depois: usuarioSemPii(r.depois) });
        await publicar(c, EVENTO_USUARIO, r.depois.id, usuarioSemPii(r.depois));
        const excluido: UsuarioExcluido = { id: r.depois.id, situacao: 'excluido' };
        return { corpo: excluido };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/usuarios/:id/redefinir-senha',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const u = await usuarioOuErro(c, params);
        const senha = gerarSenhaProvisoria(aleatorios(256));
        await repo.definirSenha(c.tx, u.id, await deps.hashSenha(senha), c.agora);
        await c.auditar({ acao: 'core.usuario.senha_redefinida', entidade: 'usuario', entidade_id: u.id });
        return { corpo: { senha_provisoria: senha }, cabecalhos: { ...CABECALHOS_SENHA_PROVISORIA } };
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
        const av = avaliarCertificado({ cnpjEmpresa: empresa.cnpj, cnpjCertificado: dados.cnpj, validoDe: dados.valido_de, validoAte: dados.valido_ate, agora: c.agora, fuso: empresa.fuso });
        if (!av.ok) throw erros.regra('RN-CORE-06', av.mensagem);
        const id = novoId();
        const cifrado = cifrarColunasA1({ chave: deps.chaveA1, tenantId: c.sessao.tenant_id, pfx, senha: corpo.senha });
        try {
          await repo.substituirCertificado(c.tx, { id, filial_id: corpo.filial_id, ...dados, ...cifrado, chave_versao: deps.chaveVersao ?? 1 }, c.agora);
        } catch (e) {
          throw traduzirA1DeTeste(e);
        }
        const resumo = certificadoDto({ id, filial_id: corpo.filial_id, ...dados, ativo: true, origem: ORIGEM_CERTIFICADO_PADRAO }, c.agora);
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

    // Parâmetros do tenant
    definirRota({
      metodo: 'GET',
      caminho: '/parametros',
      acao: 'core.parametro.gerir',
      async executar(c) {
        return { corpo: { itens: await repo.parametros(c.tx) } };
      },
    }),
    definirRota({
      metodo: 'PUT',
      caminho: '/parametros/:chave',
      acao: 'core.parametro.gerir',
      corpo: ParametroGravar,
      async executar(c, { corpo, params }) {
        const chave = ParametroChave.safeParse(params.chave);
        if (!chave.success) throw erros.validacao({ chave: 'Chave inválida' });
        const antes = (await repo.parametros(c.tx)).find((p) => p.chave === chave.data)?.valor ?? null;
        const parametroId = await repo.gravarParametro(c.tx, chave.data, corpo.valor, c.agora);
        await c.auditar({ acao: 'core.parametro.gravado', entidade: 'parametro', entidade_id: parametroId, antes, depois: corpo.valor });
        return { corpo: { chave: chave.data, valor: corpo.valor } };
      },
    }),

    // Sino de notificações (T-0153, RN-CORE-48 a 50)
    ...rotasNotificacoes(repo),
  ];

  function exportacaoDto(e: LinhaExportacao, url: string | null = null): Exportacao {
    return { id: e.id, estado: e.estado, url, concluida_em: iso(e.concluida_em), expira_em: iso(e.expira_em) };
  }

  return definirPlugin(manifest, rotas);
}
