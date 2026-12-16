/**
 * Adaptador SQL do `RepositorioPlataforma` (ADR 0012, seção 4): chama só as funções SECURITY DEFINER de lista fechada da
 * 0033 e da 0035, dentro da transação de plataforma (`BancoPlataforma.comPlataforma`: papel `macuxierp_config` e a sessão do
 * superadmin na configuração local). Nenhum SELECT em tabela: o banco revalida a sessão e grava a auditoria.
 * O unique_violation (23505) de slug ou e-mail repetido vira `null` (409 na rota); os demais SQLSTATE seguem para a apps/api.
 */
import { DETALHE_CODIGO_RESERVADO, erros, MENSAGEM_CODIGO_RESERVADO, type EmpresaPlataforma, type Licenca, type SituacaoEmpresaEntrada, type Transacao } from '@macuxierp/platform-sdk';
import {
  MENSAGEM_EMAIL_EM_USO_NA_EMPRESA,
  MENSAGEM_ULTIMO_ADMIN,
  type CampoContato,
  type CnaeDescrito,
  type FichaReceitaPlana,
  type FilialConfig,
  type FichaReceitaPlanaMascarada,
  type MotivoBloqueioCnpj,
  type NotificacaoPublicar,
  type NotificacaoPublicacao,
  type UsuarioConfigEditar,
  type UsuarioExcluido,
} from '../contracts';
import { codigosParaDescrever, descreverFicha, MENSAGEM_SEM_CNPJ } from '../domain';
import { ehEmailEmUso, sqlstate } from './erro-pg';
import type { AcaoSituacaoUsuario, ItemUsuarioBanco, RepositorioPlataforma } from './plataforma';

/** SQLSTATE da `empresa_trocar_cnpj` que viram bloqueio tratado (RN-CORE-16). */
const BLOQUEIOS_TROCA_CNPJ: Record<string, MotivoBloqueioCnpj> = {
  '23514': 'cnpj_invalido',
  MXC05: 'nfe_autorizada_producao',
  MXC06: 'cnpj_igual',
  '23505': 'cnpj_em_uso',
};

/** Teto de página da empresas_listar (0033: limite 1..201). */
const LIMITE_PAGINA_PLATAFORMA = 201;

const repetido = (e: unknown): boolean => sqlstate(e) === '23505';

async function semRepetido<R>(fn: () => Promise<R>): Promise<R | null> {
  try {
    return await fn();
  } catch (e) {
    if (ehEmailEmUso(e)) throw erros.emailEmUso();
    if (repetido(e)) return null;
    throw e;
  }
}

/** A função de plataforma devolve sempre uma linha; sem ela, o erro é de programação (500). */
async function primeiraLinha<L>(tx: Transacao, sql: string, parametros: readonly unknown[]): Promise<L> {
  const [l] = await tx.consultar<L>(sql, parametros);
  if (!l) throw new Error('função de plataforma sem retorno');
  return l;
}

/**
 * Descrição do CNAE e nome do município na ficha mascarada (0066): as duas funções de plataforma numa query só, na mesma
 * transação da leitura. Sem códigos, nenhuma consulta. Falha do banco segue para a apps/api (a ficha não sai pela metade).
 */
async function comDescricoes(tx: Transacao, ficha: FichaReceitaPlanaMascarada | null | undefined): Promise<FichaReceitaPlanaMascarada | null> {
  if (!ficha) return null;
  const { cnaes, municipios } = codigosParaDescrever(ficha);
  if (cnaes.length === 0 && municipios.length === 0) return descreverFicha(ficha, [], []);
  const [l] = await tx.consultar<{ c: CnaeDescrito[] | null; m: { codigo: string; nome: string | null }[] | null }>(
    'SELECT plataforma.cnae_descricoes($1::text[]) c, plataforma.municipio_nomes($2::text[]) m',
    [cnaes, municipios],
  );
  return descreverFicha(ficha, l?.c, l?.m);
}

/**
 * Erros das funções da ficha (0063) em HTTP, com mensagem fixa (o texto do banco nunca sai: pode trazer nome de campo
 * ou valor): 23514 = ficha recusada (422), P0002 = sem a empresa ou sem o dado (404), 55000 = sem core.empresa (409).
 * MXS01 (sessão inválida, 401) segue para o mapa de erros da apps/api, o mesmo das demais funções de plataforma.
 */
async function comErrosDaFicha<R>(fn: () => Promise<R>): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    switch (sqlstate(e)) {
      case '23514':
      case '22001': // string_data_right_truncation: estourar o tamanho é erro, nunca NULL silencioso
        throw erros.regra('RN-CORE-14', 'A ficha da Receita foi recusada', { ficha: 'Dados inválidos' });
      case 'P0002':
        throw erros.naoEncontrado('Dado da empresa');
      case '55000':
        throw erros.conflito(MENSAGEM_SEM_CNPJ);
      default:
        throw e;
    }
  }
}

/**
 * Erros das funções de usuário da 0078 em HTTP, com mensagem fixa (o texto do banco não sai): P0002 = empresa ou usuário
 * inexistente ou de outro tenant (404), MXU01 = último administrador ativo (RN-CORE-01, 422), 23505 = e-mail em uso
 * (RN-CORE-17, 409), 23514 = perfil, nome ou campo recusado (422). MXS01 segue para o mapa da apps/api (401).
 */
async function comErrosDeUsuario<R>(fn: () => Promise<R>): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    if (ehEmailEmUso(e)) throw erros.emailEmUso();
    switch (sqlstate(e)) {
      case 'P0002':
        throw erros.naoEncontrado('Usuário');
      case 'MXU01':
        throw erros.regra('RN-CORE-01', MENSAGEM_ULTIMO_ADMIN);
      case '23505':
        throw erros.conflito(MENSAGEM_EMAIL_EM_USO_NA_EMPRESA);
      case '23514':
        throw erros.regra('RN-CORE-17', 'Os dados do usuário foram recusados', { usuario: 'Dados inválidos' });
      default:
        throw e;
    }
  }
}

const usuario = <R = ItemUsuarioBanco>(tx: Transacao, sql: string, parametros: readonly unknown[]): Promise<R> =>
  comErrosDeUsuario(async () => (await primeiraLinha<{ u: R }>(tx, sql, parametros)).u);

/**
 * T-0134: `tem_fdv` vem do banco (0080, lê a licença da integração FDV). Antes da 0080 o campo não vem: vale `false`.
 */
const comTemFdv = <E extends object>(e: E): E & Pick<EmpresaPlataforma, 'tem_fdv'> => ({ ...e, tem_fdv: (e as { tem_fdv?: unknown }).tem_fdv === true });

const empresa = async (tx: Transacao, sql: string, parametros: readonly unknown[]): Promise<EmpresaPlataforma> =>
  comTemFdv((await primeiraLinha<{ e: EmpresaPlataforma }>(tx, sql, parametros)).e);

export class RepositorioPlataformaSql implements RepositorioPlataforma {
  async listarEmpresas(tx: Transacao, p: { busca?: string; cursor?: string; limite: number }): Promise<EmpresaPlataforma[]> {
    const ls = await tx.consultar<{ e: EmpresaPlataforma }>('SELECT e FROM plataforma.empresas_listar($1, $2::uuid, $3) e', [
      p.busca ?? null,
      p.cursor ?? null,
      p.limite,
    ]);
    return ls.map((l) => comTemFdv(l.e));
  }

  /** A linha do `empresa_ler`: a empresa e, na chave `ficha` (0063), a ficha mascarada ainda sem descrições. */
  private async lerLinha(tx: Transacao, id: string): Promise<(EmpresaPlataforma & { ficha?: FichaReceitaPlanaMascarada | null }) | null> {
    const [l] = await tx.consultar<{ e: (EmpresaPlataforma & { ficha?: FichaReceitaPlanaMascarada | null }) | null }>('SELECT plataforma.empresa_ler($1::uuid) e', [id]);
    return l?.e ? comTemFdv(l.e) : null;
  }

  async lerEmpresa(tx: Transacao, id: string): Promise<EmpresaPlataforma | null> {
    const e = await this.lerLinha(tx, id);
    if (!e) return null;
    if (!e.ficha) return e;
    return { ...e, ficha: await comDescricoes(tx, e.ficha) } as EmpresaPlataforma;
  }

  criarEmpresa(tx: Transacao, p: { slug: string | null; uf: string | null; nome: string; fuso: string; request_id: string }): Promise<EmpresaPlataforma | null> {
    // 0037: `p_uf` no fim; slug nulo = sorteio pela UF. 23514 (check) = código ou UF inválido (texto do RAISE, sem dado pessoal).
    return semRepetido(async () => {
      try {
        return await empresa(tx, 'SELECT plataforma.empresa_criar($1, $2, $3, $4, $5) e', [p.slug, p.nome, p.fuso, p.request_id, p.uf]);
      } catch (e) {
        if (sqlstate(e) !== '23514') throw e;
        // 0037: textos do RAISE 'uf invalida', 'uf difere do codigo', 'fuso desconhecido' e 'slug reservado'. O texto do
        // banco não é repassado: cada caso vira mensagem fixa no campo (`uf`, `fuso` ou `codigo`). Sorteio sem vaga dá 23505.
        // 0049: o CHECK do código reservado (MACUXI) traz o DETAIL `DETALHE_CODIGO_RESERVADO`; vira a mensagem do SDK no campo `codigo`.
        if ((e as { detail?: unknown } | null)?.detail === DETALHE_CODIGO_RESERVADO) {
          throw erros.regra('RN-CORE-11', MENSAGEM_CODIGO_RESERVADO, { codigo: MENSAGEM_CODIGO_RESERVADO });
        }
        const msg = String((e as { message?: unknown }).message ?? '');
        const [campo, texto] = /\buf difere\b/i.test(msg)
          ? ['uf', 'A UF precisa ser a do código']
          : /\buf\b/i.test(msg)
            ? ['uf', 'UF inválida']
            : /\bfuso\b/i.test(msg)
              ? ['fuso', 'Fuso desconhecido']
              : ['codigo', 'Código inválido'];
        throw erros.regra('RN-CORE-11', texto, { [campo]: texto });
      }
    });
  }

  alterarSituacao(tx: Transacao, p: { id: string; situacao: SituacaoEmpresaEntrada['situacao']; motivo: string; request_id: string }): Promise<EmpresaPlataforma> {
    return empresa(tx, 'SELECT plataforma.empresa_situacao($1::uuid, $2, $3, $4) e', [p.id, p.situacao, p.motivo, p.request_id]);
  }

  alterarModulos(tx: Transacao, p: { id: string; modulos: Licenca[]; request_id: string }): Promise<EmpresaPlataforma> {
    const modulos = p.modulos.map((m) => ({ modulo: m.modulo, ativo: m.ativo, valido_ate: m.valido_ate ? m.valido_ate.toISOString() : null }));
    return empresa(tx, 'SELECT plataforma.empresa_modulos($1::uuid, $2::jsonb, $3) e', [p.id, JSON.stringify(modulos), p.request_id]);
  }

  criarPrimeiroAdmin(
    tx: Transacao,
    p: { id: string; email: string; nome: string; senha_hash: string; request_id: string },
  ): Promise<{ usuario_id: string } | null> {
    return semRepetido(() =>
      primeiraLinha<{ usuario_id: string }>(tx, 'SELECT plataforma.empresa_primeiro_admin_criar($1::uuid, $2, $3, $4, $5) usuario_id', [
        p.id,
        p.email,
        p.nome,
        p.senha_hash,
        p.request_id,
      ]),
    );
  }

  async inicializarCadastro(
    tx: Transacao,
    p: { id: string; dados: Record<string, unknown>; request_id: string },
  ): Promise<{ empresa: EmpresaPlataforma; filial_matriz_id: string | null }> {
    try {
      const l = await primeiraLinha<{ r: { empresa: EmpresaPlataforma; filial_matriz_id: string | null } }>(
        tx,
        'SELECT plataforma.empresa_inicializar_cadastro($1::uuid, $2::jsonb, $3) AS r',
        [p.id, JSON.stringify(p.dados), p.request_id],
      );
      return {
        empresa: comTemFdv(l.r.empresa),
        filial_matriz_id: l.r.filial_matriz_id ?? null,
      };
    } catch (e) {
      const code = sqlstate(e);
      const detail = String((e as { detail?: unknown } | null)?.detail ?? '');
      if (code === '23505') {
        if (detail === 'cnpj_duplicado') throw erros.conflito('Já existe empresa cadastrada com este CNPJ');
        if (detail === 'subdominio_duplicado') throw erros.conflito('Este subdomínio já está em uso por outra empresa');
        throw erros.conflito('Já existe cadastro conflitante para esta empresa');
      }
      if (code === '23514') {
        if (detail === 'subdominio_invalido') throw erros.validacao({ slug_subdominio: 'Subdomínio inválido' });
        if (detail === 'subdominio_reservado') throw erros.validacao({ slug_subdominio: 'Subdomínio reservado pelo sistema' });
        if (detail === 'cnpj_invalido') throw erros.validacao({ cnpj: 'CNPJ inválido' });
        const msg = String((e as { message?: unknown } | null)?.message ?? 'Dados cadastrais inválidos');
        throw erros.validacao({ cadastro: msg });
      }
      throw e;
    }
  }

  criarPrimeiroAdminCompleto(
    tx: Transacao,
    p: {
      id: string;
      email: string;
      nome: string;
      senha_hash: string;
      deve_trocar_senha: boolean;
      filial_ids: readonly string[];
      request_id: string;
    },
  ): Promise<{ usuario_id: string } | null> {
    return semRepetido(() =>
      primeiraLinha<{ usuario_id: string }>(
        tx,
        'SELECT plataforma.empresa_primeiro_admin_criar_completo($1::uuid, $2, $3, $4, $5, $6::uuid[], $7) usuario_id',
        [p.id, p.email, p.nome, p.senha_hash, p.deve_trocar_senha, [...p.filial_ids], p.request_id],
      ),
    );
  }

  async ativarEmailCorporativo(
    tx: Transacao,
    p: { tenantId: string; email: string; nome: string; senha_hash: string; request_id: string },
  ): Promise<boolean> {
    await tx.consultar('SAVEPOINT sp_mail_conta_nova_emp');
    try {
      await tx.consultar(
        'SELECT plataforma.mail_conta_ativar_com_hash($1, $2, $3, $4::uuid, $5, $6, $7, $8, $9) AS id',
        [p.email, p.nome, '', p.tenantId, p.senha_hash, p.nome, '', null, p.request_id],
      );
      await tx.consultar('RELEASE SAVEPOINT sp_mail_conta_nova_emp');
      return true;
    } catch (e) {
      await tx.consultar('ROLLBACK TO SAVEPOINT sp_mail_conta_nova_emp');
      const code = sqlstate(e);
      if (code === '42883' || code === '42P01' || code === '42501') {
        return false;
      }
      throw e;
    }
  }

  async lerEmpresaComFicha(tx: Transacao, id: string): Promise<{ empresa: EmpresaPlataforma; ficha: FichaReceitaPlanaMascarada | null } | null> {
    const e = await this.lerLinha(tx, id);
    if (!e) return null;
    const { ficha, ...empresa } = e;
    // Sem descrições: o Revelar e a /receita só precisam da ficha para decidir; quem devolve a ficha descreve (descreverFicha).
    return { empresa, ficha: ficha ?? null };
  }

  async descreverFicha(tx: Transacao, ficha: FichaReceitaPlanaMascarada): Promise<FichaReceitaPlanaMascarada> {
    return (await comDescricoes(tx, ficha)) ?? ficha;
  }

  async gravarReceita(tx: Transacao, p: { id: string; ficha: FichaReceitaPlana; request_id: string }): Promise<{ ficha: FichaReceitaPlanaMascarada | null; alterados: string[] }> {
    return comErrosDaFicha(async () =>
      primeiraLinha<{ r: { ficha: FichaReceitaPlanaMascarada | null; alterados: string[] } }>(tx, 'SELECT plataforma.empresa_gravar_receita($1::uuid, $2::jsonb, $3) r', [
        p.id,
        JSON.stringify(p.ficha),
        p.request_id,
      ]).then(async (l) => ({ ...l.r, ficha: await comDescricoes(tx, l.r.ficha) })),
    );
  }

  async revelarContato(tx: Transacao, p: { id: string; campo: CampoContato; request_id: string }): Promise<string> {
    return comErrosDaFicha(async () =>
      (await primeiraLinha<{ v: string }>(tx, 'SELECT plataforma.empresa_contato_revelar($1::uuid, $2, $3) v', [p.id, p.campo, p.request_id])).v,
    );
  }

  async salvarFicha(tx: Transacao, p: { id: string; ficha: FichaReceitaPlana; request_id: string }): Promise<{ ficha: FichaReceitaPlanaMascarada | null; alterados: string[] }> {
    // RN-CORE-16: p_ficha é a ficha plana direta; o banco calcula e audita os alterados (só nomes).
    return comErrosDaFicha(async () =>
      primeiraLinha<{ r: { ficha: FichaReceitaPlanaMascarada | null; alterados: string[] } }>(tx, 'SELECT plataforma.empresa_salvar_ficha($1::uuid, $2::jsonb, $3) r', [
        p.id,
        JSON.stringify(p.ficha),
        p.request_id,
      ]).then(async (l) => ({ ...l.r, ficha: await comDescricoes(tx, l.r.ficha) })),
    );
  }

  async cnpjEmUso(tx: Transacao, p: { id: string; cnpj: string }): Promise<boolean> {
    // Sem função nova: percorre a empresas_listar (empresas vivas, sem a de referência) pelo cursor. Troca rara, só do superadmin.
    for (let cursor: string | undefined; ; ) {
      const pagina = await this.listarEmpresas(tx, { cursor, limite: LIMITE_PAGINA_PLATAFORMA });
      if (pagina.some((e) => e.id !== p.id && e.cnpj === p.cnpj)) return true;
      if (pagina.length < LIMITE_PAGINA_PLATAFORMA) return false;
      cursor = pagina[pagina.length - 1]!.id;
    }
  }

  /** O evento sai na empresa_trocar_cnpj (0077), mesma transação; o cadastros consome e atualiza a filial padrão (RN-CORE-14). */
  async trocarCnpj(tx: Transacao, p: { id: string; cnpj: string; request_id: string }): Promise<{ cnpj: string; event_id: string } | { bloqueado: MotivoBloqueioCnpj }> {
    try {
      const l = await primeiraLinha<{ r: { cnpj: string; event_id: string } }>(tx, 'SELECT plataforma.empresa_trocar_cnpj($1::uuid, $2, $3) r', [p.id, p.cnpj, p.request_id]);
      return { cnpj: l.r.cnpj, event_id: l.r.event_id };
    } catch (e) {
      const motivo = BLOQUEIOS_TROCA_CNPJ[String(sqlstate(e))];
      if (motivo) return { bloqueado: motivo };
      return comErrosDaFicha(() => Promise.reject(e));
    }
  }

  async revelarEmailPrimeiroAdmin(tx: Transacao, p: { id: string; request_id: string }): Promise<string> {
    return (await primeiraLinha<{ email: string }>(tx, 'SELECT plataforma.empresa_primeiro_admin_email($1::uuid, $2) email', [p.id, p.request_id])).email;
  }

  // Usuários da empresa (0078, RN-CORE-01 e RN-CORE-17): o banco revalida a sessão do superadmin, trava e audita.
  listarUsuarios(tx: Transacao, id: string): Promise<ItemUsuarioBanco[]> {
    return usuario<ItemUsuarioBanco[]>(tx, 'SELECT plataforma.empresa_usuarios_listar($1::uuid) u', [id]);
  }

  // Filiais da empresa (0086, T-0130): P0002 (empresa inexistente) = 404; MXS01 segue para o mapa da apps/api (401).
  async listarFiliais(tx: Transacao, id: string): Promise<FilialConfig[]> {
    try {
      return (await primeiraLinha<{ f: FilialConfig[] }>(tx, 'SELECT plataforma.empresa_filiais_listar($1::uuid) f', [id])).f;
    } catch (e) {
      throw sqlstate(e) === 'P0002' ? erros.naoEncontrado('Empresa') : e;
    }
  }

  criarUsuario(
    tx: Transacao,
    p: {
      id: string;
      email: string;
      nome: string;
      perfil: string;
      senha_hash: string;
      filial_ids: readonly string[];
      request_id: string;
      data_nascimento?: string | null;
      email_recuperacao?: string | null;
    },
  ): Promise<ItemUsuarioBanco> {
    if (p.data_nascimento !== undefined || p.email_recuperacao !== undefined) {
      return usuario(
        tx,
        'SELECT plataforma.empresa_usuario_criar_completo($1::uuid, $2, $3, $4, $5, $6::uuid[], $7, $8::date, $9) u',
        [
          p.id,
          p.email,
          p.nome,
          p.perfil,
          p.senha_hash,
          p.filial_ids,
          p.request_id,
          p.data_nascimento ?? null,
          p.email_recuperacao ?? null,
        ],
      );
    }
    return usuario(tx, 'SELECT plataforma.empresa_usuario_criar($1::uuid, $2, $3, $4, $5, $6::uuid[], $7) u', [
      p.id, p.email, p.nome, p.perfil, p.senha_hash, p.filial_ids, p.request_id,
    ]);
  }

  editarUsuario(tx: Transacao, p: { id: string; usuario: string; patch: UsuarioConfigEditar; email_atual?: string; hmac_de?: string; hmac_para?: string; request_id: string }): Promise<ItemUsuarioBanco> {
    // 0110: a de 7 argumentos; sem troca de e-mail os três vão NULL (o banco só os exige com `email` no patch).
    return usuario(tx, 'SELECT plataforma.empresa_usuario_editar($1::uuid, $2::uuid, $3::jsonb, $4, $5, $6, $7) u', [
      p.id, p.usuario, JSON.stringify(p.patch), p.email_atual ?? null, p.hmac_de ?? null, p.hmac_para ?? null, p.request_id,
    ]);
  }

  emailDoUsuario(tx: Transacao, p: { id: string; usuario: string }): Promise<string> {
    return comErrosDeUsuario(async () => (await primeiraLinha<{ e: string }>(tx, 'SELECT plataforma.empresa_usuario_email($1::uuid, $2::uuid) e', [p.id, p.usuario])).e);
  }

  enviarSenhaTemporariaUsuario(tx: Transacao, p: { id: string; usuario: string; temporaria_hash: string; request_id: string }): Promise<Date> {
    return comErrosDeUsuario(async () =>
      (await primeiraLinha<{ e: Date }>(tx, 'SELECT plataforma.usuario_enviar_senha_temporaria($1::uuid, $2::uuid, $3, $4) e', [p.id, p.usuario, p.temporaria_hash, p.request_id])).e,
    );
  }

  redefinirSenhaUsuario(tx: Transacao, p: { id: string; usuario: string; senha_hash: string; request_id: string }): Promise<ItemUsuarioBanco> {
    return usuario(tx, 'SELECT plataforma.empresa_usuario_redefinir_senha($1::uuid, $2::uuid, $3, $4) u', [p.id, p.usuario, p.senha_hash, p.request_id]);
  }

  mudarSituacaoUsuario(tx: Transacao, p: { id: string; usuario: string; acao: AcaoSituacaoUsuario; request_id: string }): Promise<ItemUsuarioBanco | UsuarioExcluido> {
    // Lista fechada: a ação escolhe uma de três funções fixas (nada de SQL montado com o valor).
    const funcao = { inativar: 'empresa_usuario_inativar', reativar: 'empresa_usuario_reativar', excluir: 'empresa_usuario_excluir' }[p.acao];
    return usuario(tx, `SELECT plataforma.${funcao}($1::uuid, $2::uuid, $3) u`, [p.id, p.usuario, p.request_id]);
  }

  /**
   * 0101: o banco conta as empresas que receberam; P0002 (empresa de destino inexistente) = 404.
   * RN-CORE-49 (3A-05): a repetição devolve 0 (`repetida`). A mesma trava consultiva da função 0101 é tomada antes
   * da conferência (reentrante na transação), então dois reenvios simultâneos não passam juntos.
   */
  async publicarNotificacao(tx: Transacao, p: NotificacaoPublicar & { request_id: string }): Promise<number> {
    await tx.consultar("SELECT pg_advisory_xact_lock(hashtextextended('core.notificacao:' || $1::uuid::text, 0))", [p.publicacao_id]);
    for (let cursor: string | undefined; ; ) {
      const pagina = await this.listarNotificacoes(tx, { cursor, limite: 200 });
      if (pagina.itens.some((x) => x.publicacao_id === p.publicacao_id)) return 0;
      if (!pagina.proximo_cursor) break;
      cursor = pagina.proximo_cursor;
    }
    try {
      const l = await primeiraLinha<{ n: number }>(
        tx,
        'SELECT plataforma.notificacao_publicar($1::uuid, $2, $3, $4, $5, $6::uuid, $7) n',
        [p.publicacao_id, p.tipo, p.titulo, p.texto, p.link, p.tenant_id, p.request_id],
      );
      return l.n;
    } catch (e) {
      throw sqlstate(e) === 'P0002' ? erros.naoEncontrado('Empresa') : e;
    }
  }

  async retirarNotificacao(tx: Transacao, p: { publicacao_id: string; request_id: string }): Promise<number> {
    const l = await primeiraLinha<{ n: number }>(tx, 'SELECT plataforma.notificacao_retirar($1::uuid, $2) n', [p.publicacao_id, p.request_id]);
    return l.n;
  }

  /**
   * `notificacoes_listar(p_cursor, p_limite)`: pede uma linha a mais para saber se há próxima página. O cursor é o texto opaco da coluna
   * `cursor` do banco (0101, `<micros>.<publicacao_id>`): o próximo é o da linha de índice limite - 1, repassado sem decodificar.
   */
  async listarNotificacoes(tx: Transacao, p: { cursor?: string; limite: number }): Promise<{ itens: NotificacaoPublicacao[]; proximo_cursor: string | null }> {
    const linhas = await tx.consultar<Omit<NotificacaoPublicacao, 'publicado_em'> & { publicado_em: Date; cursor: string }>(
      `SELECT publicacao_id, tipo, titulo, texto, link, publicado_em, empresas::int AS empresas, retirada, cursor
         FROM plataforma.notificacoes_listar($1, $2)`,
      [p.cursor ?? null, p.limite + 1],
    );
    const itens = linhas.slice(0, p.limite).map(({ cursor: _c, ...l }) => ({ ...l, publicado_em: l.publicado_em.toISOString() }));
    const proximo = linhas.length > p.limite ? (linhas[p.limite - 1]?.cursor ?? null) : null;
    return { itens, proximo_cursor: proximo };
  }

  // Planos e assinaturas (T-0054, migração 0125, ADR 0022 §8): só funções sa_* da lista fechada.
  async listarPlanos(tx: Transacao): Promise<import('@macuxierp/platform-sdk').Plano[]> {
    const l = await primeiraLinha<{ p: import('@macuxierp/platform-sdk').Plano[] }>(tx, 'SELECT plataforma.sa_listar_planos() AS p', []);
    return l.p ?? [];
  }

  async lerAssinatura(tx: Transacao, tenantId: string): Promise<import('@macuxierp/platform-sdk').FichaAssinatura | null> {
    try {
      const l = await primeiraLinha<{ a: import('@macuxierp/platform-sdk').FichaAssinatura | null }>(
        tx,
        'SELECT plataforma.sa_ler_assinatura($1::uuid) AS a',
        [tenantId],
      );
      return l.a ?? null;
    } catch (e) {
      throw sqlstate(e) === 'P0002' ? erros.naoEncontrado('Empresa') : e;
    }
  }

  async gravarAssinatura(
    tx: Transacao,
    p: { tenantId: string; planoId: string; ciclo: 'mensal' | 'anual'; adicionais: Record<string, number>; teste: boolean; pedidoId: string | null },
  ): Promise<import('@macuxierp/platform-sdk').FichaAssinatura> {
    const { erroPgPlano } = await import('./erro-pg');
    try {
      const l = await primeiraLinha<{ a: import('@macuxierp/platform-sdk').FichaAssinatura }>(
        tx,
        'SELECT plataforma.sa_gravar_assinatura($1::uuid, $2::uuid, $3, $4::jsonb, $5, $6::uuid) AS a',
        [p.tenantId, p.planoId, p.ciclo, JSON.stringify(p.adicionais ?? {}), p.teste, p.pedidoId],
      );
      return l.a;
    } catch (e) {
      const traduzido = erroPgPlano(e);
      if (traduzido) throw traduzido;
      throw sqlstate(e) === 'P0002' ? erros.naoEncontrado('Empresa') : e;
    }
  }

  async trocarPlano(
    tx: Transacao,
    p: { tenantId: string; planoId: string; ciclo: 'mensal' | 'anual'; adicionais: Record<string, number>; vendedoresFdv: number | null; pedidoId: string | null },
  ): Promise<import('@macuxierp/platform-sdk').FichaAssinatura> {
    const { erroPgPlano } = await import('./erro-pg');
    try {
      const l = await primeiraLinha<{ a: import('@macuxierp/platform-sdk').FichaAssinatura }>(
        tx,
        'SELECT plataforma.sa_trocar_plano($1::uuid, $2::uuid, $3, $4::jsonb, $5::integer, $6::uuid) AS a',
        [p.tenantId, p.planoId, p.ciclo, JSON.stringify(p.adicionais ?? {}), p.vendedoresFdv, p.pedidoId],
      );
      return l.a;
    } catch (e) {
      const traduzido = erroPgPlano(e);
      if (traduzido) throw traduzido;
      throw sqlstate(e) === 'P0002' ? erros.naoEncontrado('Assinatura') : e;
    }
  }

  async marcarIsencaoLicenca(
    tx: Transacao,
    p: { tenantId: string; usuarioId: string; isencao: import('@macuxierp/platform-sdk').IsencaoLicenca | null },
  ): Promise<ItemUsuarioBanco> {
    const { erroPgPlano } = await import('./erro-pg');
    try {
      const l = await primeiraLinha<{ u: ItemUsuarioBanco }>(
        tx,
        'SELECT plataforma.sa_marcar_isencao_licenca($1::uuid, $2::uuid, $3) AS u',
        [p.tenantId, p.usuarioId, p.isencao],
      );
      return l.u;
    } catch (e) {
      const traduzido = erroPgPlano(e);
      if (traduzido) throw traduzido;
      throw sqlstate(e) === 'P0002' ? erros.naoEncontrado('Usuário') : e;
    }
  }
}
