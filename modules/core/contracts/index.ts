/**
 * Contratos públicos do módulo core (Zod). Única parte importável por outros módulos e pelos shells.
 * Mudança incompatível = nova versão do contrato (@2) + ADR + recado aos consumidores.
 * JSON em snake_case, igual às colunas (desenho T-0002, seção 3).
 */
import { Cnpj, ConsultaLista, DataNascimentoIso, EmailUsuario, FUSO_PADRAO, MODULOS, paginaDe, PERFIS } from '@macuxierp/platform-sdk';
import { z } from 'zod';
import { FORMATO_FICHA } from './ficha-receita';
import { MENSAGEM_FILIAL_DO_USUARIO, SituacaoUsuario } from './usuarios-config';
import { OrigemCertificado } from '@macuxierp/platform-sdk/certificado-origem';

export const MODULO = 'core' as const;

/** Identificador do tenant (UUID). Repetido por módulo de propósito: o tipo vem sempre de contracts. */
export const TenantId = z.string().uuid();

export const Id = z.string().uuid();
const Instante = z.string().datetime();

/** RN-CORE-01: perfis da v1, um por usuário por empresa. */
export const Perfil = z.enum(PERFIS);
export type Perfil = z.infer<typeof Perfil>;

/** RN-CORE-43 (ADR 0025): nível 1 = vendedor e demais, 2 = supervisor, 3 = gerente, null = sem superior. */
export const NIVEL_HIERARQUIA: Readonly<Record<Perfil, 1 | 2 | 3 | null>> = {
  vendedor: 1, administrativo: 1, faturista: 1, fiscal: 1, leitura: 1, supervisor: 2, gerente: 3, administrador: null, analista_implantacao: null,
};
/** RN-CORE-46: só estes perfis podem ficar sem acesso ao sistema. */
export const PERFIS_SEM_ACESSO_PERMITIDO = ['vendedor', 'supervisor', 'gerente', 'administrativo'] as const;

/** ADR 0025: usuário resumido (superior, gerente herdado), só leitura. */
export const ResumoUsuario = z.object({ id: Id, nome: z.string(), external_id: z.string().max(64).nullable() });
export type ResumoUsuario = z.infer<typeof ResumoUsuario>;

const Telefone = z.string().regex(/^\d{10,11}$/, 'Telefone com DDD, 10 ou 11 dígitos.');

/** ADR 0005: tamanho máximo do `.pfx` enviado. */
export const PFX_TAMANHO_MAXIMO = 50 * 1024;
/** RF-CORE-04: o aviso de vencimento do A1 começa a 30 dias ou menos. */
export const DIAS_ALERTA_A1 = 30;

/** Consulta das listas (contrato `.coord/contratos/listas.md`): `limite`, `cursor`, `busca` e `inativos`, do SDK. */
export const ListaConsulta = ConsultaLista;
export type ListaConsulta = ConsultaLista;

// Empresa (RF-CORE-01)
export const Empresa = z.object({
  id: Id,
  razao_social: z.string().min(2).max(FORMATO_FICHA.max.razao),
  nome_fantasia: z.string().max(FORMATO_FICHA.max.razao).nullable(),
  cnpj: Cnpj,
  ie: z.string().max(14).nullable(),
  updated_at: Instante,
});
export type Empresa = z.infer<typeof Empresa>;

/**
 * O CNPJ da empresa não muda por aqui: ele amarra a raiz do A1 (D4). `updated_at` é o token de concorrência. O fuso não é da
 * empresa: é do tenant e se edita em Parâmetros › Geral (RN-CORE-52, T-0152).
 */
export const EmpresaEditar = z.object({
  razao_social: z.string().trim().min(2).max(FORMATO_FICHA.max.razao),
  nome_fantasia: z.string().trim().max(FORMATO_FICHA.max.razao).nullable(),
  ie: z.string().trim().max(14).nullable(),
  updated_at: Instante.optional(),
});
export type EmpresaEditar = z.infer<typeof EmpresaEditar>;

export * from './ficha-receita';
export * from './usuarios-config';
export * from './escopo-hierarquia';
export * from './perfis-acesso';

export { DataNascimentoIso };

const EmailRecuperacaoOpcional = z.union([EmailUsuario, z.literal('')]).transform((v) => (v === '' ? null : v)).nullable();

// Usuários (RF-CORE-02)
export const Usuario = z.object({
  id: Id,
  nome: z.string().min(2).max(80),
  /** ADR 0025: nulo no usuário sem acesso (RN-CORE-46). */
  email: z.string().email().nullable(),
  perfil: Perfil,
  filial_ids: z.array(Id),
  ativo: z.boolean(),
  /** ADR 0025, RN-CORE-46: ausente = acessa (resposta antiga). */
  acessa_sistema: z.boolean().optional(),
  telefone: Telefone.nullable().optional(),
  data_nascimento: DataNascimentoIso.nullable().optional(),
  email_recuperacao: EmailUsuario.nullable().optional(),
  /** RN-CORE-43: superior imediato; RN-CORE-45: gerente herdado, só leitura. */
  superior: ResumoUsuario.nullable().optional(),
  gerente: ResumoUsuario.nullable().optional(),
  /** RN-CORE-17 (v0.3.28): ativo, bloqueado (trava do login vigente) ou inativo. */
  situacao: SituacaoUsuario,
  external_id: z.string().max(64).nullable(),
  ultimo_acesso_em: Instante.nullable(),
  updated_at: Instante,
});
export type Usuario = z.infer<typeof Usuario>;

/**
 * RN-CORE-40: o corpo que a API recebe aceita `filial_ids` vazio ou ausente no Zod; quem recusa é o domain
 * (`avaliarFiliaisDoUsuario`), com 422 e "Escolha ao menos uma filial.". Os schemas de cliente (`UsuarioCriar`,
 * `UsuarioEditar`) exigem uma filial no formulário, antes de chamar a API.
 */
const UsuarioCriarBase = z.object({
  nome: z.string().trim().min(2).max(80),
  email: EmailUsuario.optional(),
  perfil: Perfil,
  filial_ids: z.array(Id).default([]),
  external_id: z.string().max(64).optional(),
  /** ADR 0025: ausente = acessa e sem superior (aditivo, sem quebrar o cliente de hoje); o domain recusa acessa_sistema sem e-mail (RN-CORE-46). */
  acessa_sistema: z.boolean().optional(),
  telefone: Telefone.optional(),
  data_nascimento: DataNascimentoIso.nullable().optional(),
  email_recuperacao: EmailRecuperacaoOpcional.optional(),
  superior_id: Id.nullable().optional(),
});
const emailRecuperacaoDistinto = (d: { email?: string | undefined; email_recuperacao?: string | null | undefined }) =>
  !d.email || !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase();
const erroEmailRecuperacaoIgual = {
  path: ['email_recuperacao'],
  message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.',
};
export const UsuarioCriarCorpo = UsuarioCriarBase.refine(emailRecuperacaoDistinto, erroEmailRecuperacaoIgual);
export const UsuarioCriar = UsuarioCriarBase.extend({ filial_ids: z.array(Id).min(1, MENSAGEM_FILIAL_DO_USUARIO) }).refine(
  emailRecuperacaoDistinto,
  erroEmailRecuperacaoIgual,
);
export type UsuarioCriar = z.infer<typeof UsuarioCriar>;

const camposUsuarioEditar = {
  nome: z.string().trim().min(2).max(80),
  perfil: Perfil,
  filial_ids: z.array(Id),
  ativo: z.boolean(),
  acessa_sistema: z.boolean(),
  email: EmailUsuario,
  telefone: Telefone.nullable(),
  data_nascimento: DataNascimentoIso.nullable(),
  email_recuperacao: EmailRecuperacaoOpcional,
  superior_id: Id.nullable(),
  updated_at: Instante,
  /** RN-CORE-56: a senha de quem edita, obrigatória só com `email` (a rota separa o campo; nunca vai a log, auditoria nem resposta). */
  senha_confirmacao: z.string().max(128),
};
const algoParaAlterar = (v: Record<string, unknown>) => Object.keys(v).some((k) => k !== 'updated_at' && k !== 'senha_confirmacao');
export const UsuarioEditarCorpo = z
  .object(camposUsuarioEditar)
  .partial()
  .refine(algoParaAlterar, { message: 'Nada para alterar' })
  .refine(
    (d) => !d.email || !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
    { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
  );
export const UsuarioEditar = z
  .object({ ...camposUsuarioEditar, filial_ids: z.array(Id).min(1, MENSAGEM_FILIAL_DO_USUARIO) })
  .partial()
  .refine(algoParaAlterar, { message: 'Nada para alterar' })
  .refine(
    (d) => !d.email || !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
    { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
  );
export type UsuarioEditar = z.infer<typeof UsuarioEditar>;

/**
 * RN-CORE-58 (T-0165): nenhuma resposta devolve senha de terceiro. Criar (com acesso) responde o usuário mais
 * `email_enviado: true`; Redefinir senha e Enviar senha temporária respondem só `{ email_enviado: true }`. A temporária
 * (24 h, uso único, RN-CORE-57) vai só por e-mail ao titular, depois do COMMIT.
 */
export const UsuarioEmailEnviado = z.object({ email_enviado: z.literal(true) });
export type UsuarioEmailEnviado = z.infer<typeof UsuarioEmailEnviado>;
export const UsuarioCriado = Usuario.extend({ email_enviado: z.literal(true).optional() });
export type UsuarioCriado = z.infer<typeof UsuarioCriado>;

/** @deprecated RN-CORE-58: nenhuma resposta devolve senha de terceiro. Fica só até a apps/web migrar para `UsuarioCriado`. */
export const UsuarioComSenhaProvisoria = Usuario.extend({ senha_provisoria: z.string() });
export type UsuarioComSenhaProvisoria = z.infer<typeof UsuarioComSenhaProvisoria>;
export const SenhaProvisoria = z.object({ senha_provisoria: z.string() });
export type SenhaProvisoria = z.infer<typeof SenhaProvisoria>;

/** ADR 0025: a lista aceita `perfil`, `superior_id` e `acessa_sistema` além da consulta padrão do SDK (T-0152 lista vendedores). */
export const ListaUsuariosConsulta = ListaConsulta.extend({
  perfil: Perfil.optional(),
  superior_id: Id.optional(),
  acessa_sistema: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
export type ListaUsuariosConsulta = z.infer<typeof ListaUsuariosConsulta>;

export const ListaUsuarios = paginaDe(Usuario);
export type ListaUsuarios = z.infer<typeof ListaUsuarios>;

// Subdomínio da empresa e Identidade Única ERP ↔ FDV (T-0238)
export const ContextoSubdominioResposta = z.object({
  slug_subdominio: z.string().nullable(),
  dominio_completo: z.string().nullable(),
});
export type ContextoSubdominioResposta = z.infer<typeof ContextoSubdominioResposta>;

export const VerificarIdentidadeCorpo = z.object({
  email: EmailUsuario,
});
export type VerificarIdentidadeCorpo = z.infer<typeof VerificarIdentidadeCorpo>;

export const VerificarIdentidadeResposta = z.object({
  encontrada: z.boolean(),
  sistema: z.enum(['erp', 'fdv']).optional(),
  nome: z.string().optional(),
  cargo: z.string().optional(),
  sistemas_ativos: z.array(z.enum(['erp', 'fdv', 'email'])).optional(),
  mensagem: z.string().optional(),
});
export type VerificarIdentidadeResposta = z.infer<typeof VerificarIdentidadeResposta>;

export const LiberarAcessoUsuarioCorpo = z.object({
  email: EmailUsuario,
  perfil: Perfil,
  filial_ids: z.array(Id).min(1, MENSAGEM_FILIAL_DO_USUARIO),
  nome: z.string().trim().min(2).max(80).optional(),
});
export type LiberarAcessoUsuarioCorpo = z.infer<typeof LiberarAcessoUsuarioCorpo>;

// Perfis e licenças, só leitura (RF-CORE-03, D12)
export const PerfilComAcoes = z.object({ perfil: Perfil, acoes: z.array(z.string()) });
export type PerfilComAcoes = z.infer<typeof PerfilComAcoes>;

export const Licenca = z.object({ modulo: z.enum(MODULOS), ativo: z.boolean(), valido_ate: Instante.nullable() });
export type Licenca = z.infer<typeof Licenca>;

// Certificado A1 (RF-CORE-04, ADR 0005). Nunca existe campo de `.pfx` nem de senha na resposta.
// POST /certificados é multipart: o `.pfx` vai no campo de arquivo `arquivo` (até 50 KB); estes são os campos de texto.
export const CertificadoEnviar = z.object({
  filial_id: Id,
  senha: z.string().min(1).max(200),
});
export type CertificadoEnviar = z.infer<typeof CertificadoEnviar>;

export const CertificadoResumo = z.object({
  id: Id,
  filial_id: Id,
  titular: z.string(),
  cnpj: Cnpj,
  valido_de: Instante,
  valido_ate: Instante,
  impressao_digital: z.string().length(64),
  dias_para_vencer: z.number().int(),
  /** RF-CORE-04: vence em 30 dias ou menos (ou já venceu). */
  alerta_vencimento: z.boolean(),
  ativo: z.boolean(),
  /** T-0080: 'teste' só vale em homologação. */
  origem: OrigemCertificado,
});
export type CertificadoResumo = z.infer<typeof CertificadoResumo>;

export const CertificadosConsulta = z.object({ filial_id: Id.optional() });
export const ListaCertificados = z.object({ itens: z.array(CertificadoResumo) });
export type ListaCertificados = z.infer<typeof ListaCertificados>;

// Ambiente fiscal por filial emissora (RN-CORE-08)
export const AmbienteFiscal = z.object({
  filial_id: Id,
  ambiente: z.enum(['homologacao', 'producao']),
  recado_aprovacao: z.string().nullable(),
});
export type AmbienteFiscal = z.infer<typeof AmbienteFiscal>;

export const AmbienteConsulta = z.object({ filial_id: Id.optional() });
/** RN-CORE-08 (ADR 0006): o enum mantém `producao` para o pedido receber 422 com a regra citada, não um 400 mudo. */
export const AmbienteTrocar = z.object({
  ambiente: z.enum(['homologacao', 'producao']),
});
export type AmbienteTrocar = z.infer<typeof AmbienteTrocar>;
export const ListaAmbientes = z.object({ itens: z.array(AmbienteFiscal) });

// Auditoria (RF-CORE-05)
export const AuditoriaItem = z.object({
  id: Id,
  usuario_id: Id.nullable(),
  acao: z.string(),
  entidade: z.string(),
  entidade_id: z.string().nullable(),
  antes: z.unknown(),
  depois: z.unknown(),
  ocorrido_em: Instante,
});
export type AuditoriaItem = z.infer<typeof AuditoriaItem>;
/** O item da auditoria na lista e no CSV não leva `antes`/`depois` (podem trazer dado do cadastro): só quem, o quê e quando. */
/** `usuario_nome`: nome de quem fez (join com `plataforma.usuario`, o mesmo da tela de Usuários); nulo = sistema ou portal. */
export const AuditoriaItemLista = AuditoriaItem.omit({ antes: true, depois: true }).extend({ usuario_nome: z.string().nullable() });
export type AuditoriaItemLista = z.infer<typeof AuditoriaItemLista>;
export const ListaAuditoria = paginaDe(AuditoriaItemLista);

// Exportação LGPD (RF-CORE-06): a API responde 202 e o worker gera o .zip
export const ExportacaoEstado = z.enum(['pendente', 'gerando', 'pronta', 'falhou', 'expirada']);
export type ExportacaoEstado = z.infer<typeof ExportacaoEstado>;
export const Exportacao = z.object({
  id: Id,
  estado: ExportacaoEstado,
  /** Link assinado de 24 h, só com o estado `pronta`. */
  url: z.string().nullable(),
  concluida_em: Instante.nullable(),
  expira_em: Instante.nullable(),
});
export type Exportacao = z.infer<typeof Exportacao>;
/** Tipo do trabalho que o worker executa (`plataforma.trabalho`); payload `{ exportacao_id }`. */
export const TRABALHO_EXPORTAR = 'core.exportar_dados' as const;

// Parâmetros › Geral (T-0152, ADR 0026): `GET/PUT /v1/core/parametros/geral`. O padrão de cada campo é o comportamento de hoje.
export const ParametrosGeral = z.object({
  /** RN-CORE-52: fuso IANA único do tenant (`plataforma.tenant.fuso`), lido por todos na hora do uso. */
  fuso: z.string().trim().min(3).max(60).default(FUSO_PADRAO),
});
export type ParametrosGeral = z.infer<typeof ParametrosGeral>;

// Eventos publicados (payload completo, `.coord/contratos/eventos.md`; nunca nome, e-mail, .pfx nem senha)
export const EVENTO_EMPRESA = 'core.empresa.alterada@1' as const;
export const EVENTO_USUARIO = 'core.usuario.alterado@1' as const;
export const EVENTO_CERTIFICADO = 'core.certificado.alterado@1' as const;
export const EVENTO_AMBIENTE = 'core.ambiente_fiscal.alterado@1' as const;

/**
 * `fuso` continua no payload do @1 (tirar o campo seria mudança incompatível, regra 3): vem do fuso do tenant
 * (`plataforma.tenant.fuso`, RN-CORE-52), não mais da empresa. Sem valor, o padrão de hoje.
 */
export const EventoEmpresaAlterada = Empresa.extend({ fuso: z.string().default(FUSO_PADRAO) });
export type EventoEmpresaAlterada = z.infer<typeof EventoEmpresaAlterada>;
export const EventoUsuarioAlterado = z.object({
  id: Id,
  perfil: Perfil,
  filial_ids: z.array(Id),
  ativo: z.boolean(),
  /** ADR 0025, aditivo no @1: nunca nome, e-mail nem telefone. */
  acessa_sistema: z.boolean().optional(),
  superior_id: Id.nullable().optional(),
});

// Hierarquia (ADR 0025, RN-CORE-43 a 46)
export const HistoricoSuperiorItem = z.object({
  id: Id,
  superior_de: ResumoUsuario.nullable(),
  superior_para: ResumoUsuario.nullable(),
  perfil: Perfil,
  alterado_em: Instante,
  alterado_por_nome: z.string().nullable(),
});
export type HistoricoSuperiorItem = z.infer<typeof HistoricoSuperiorItem>;
export const ListaHistoricoSuperior = paginaDe(HistoricoSuperiorItem);
export type ListaHistoricoSuperior = z.infer<typeof ListaHistoricoSuperior>;

/** RN-CORE-47: `GET /v1/core/usuarios/resumo` (perfil `core.perfil.ver`): quem o seletor de vendedor pode oferecer. Sem e-mail nem telefone. */
export const UsuarioResumoItem = z.object({
  id: Id,
  nome: z.string(),
  perfil: Perfil,
  acessa_sistema: z.boolean(),
  situacao: SituacaoUsuario,
});
export type UsuarioResumoItem = z.infer<typeof UsuarioResumoItem>;
export const ListaUsuariosResumo = paginaDe(UsuarioResumoItem);
export type ListaUsuariosResumo = z.infer<typeof ListaUsuariosResumo>;
export const UsuariosResumoConsulta = ListaConsulta.pick({ limite: true, cursor: true, busca: true }).extend({
  perfil: Perfil.optional(),
  acessa_sistema: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
export type UsuariosResumoConsulta = z.infer<typeof UsuariosResumoConsulta>;
/** `perfil` opcional: o perfil que o formulário está prestes a gravar (senão, o do usuário). */
export const SuperioresValidosConsulta = z.object({ perfil: Perfil.optional() });

/** Superiores que o seletor pode oferecer para o usuário (RN-CORE-43). */
export const ListaSuperioresValidos = z.object({ itens: z.array(ResumoUsuario.extend({ perfil: Perfil })) });
export type ListaSuperioresValidos = z.infer<typeof ListaSuperioresValidos>;

export const HierarquiaDoUsuario = z.object({
  usuario_id: Id,
  perfil: Perfil,
  superior_id: Id.nullable(),
  supervisor_id: Id.nullable(),
  gerente_id: Id.nullable(),
});
export type HierarquiaDoUsuario = z.infer<typeof HierarquiaDoUsuario>;

/** RN-CORE-47: o que o ator vê (clientes, pedidos, notas). `equipe.ids` = subordinados vivos, diretos e indiretos. */
export type EscopoDaEquipe = { tipo: 'tudo' } | { tipo: 'equipe'; ids: string[] } | { tipo: 'propria'; id: string };

/** Porta pública da hierarquia (RN-CORE-45): cadastros, pedido e faturamento consultam sem ler o schema plataforma. */
export interface PortaHierarquia {
  hierarquiaDe(usuario_id: string): Promise<HierarquiaDoUsuario | null>;
  /** Ids vivos abaixo do usuário (diretos e indiretos); filtro opcional por perfil. Escopo do supervisor. */
  subordinados(usuario_id: string, perfil?: Perfil): Promise<string[]>;
  resumos(ids: readonly string[]): Promise<ResumoUsuario[]>;
  /** RN-CORE-47: o escopo do ator (administrador e perfis sem equipe = tudo; gerente e supervisor = a equipe; vendedor = própria). */
  escopoDe(ator: { id: string; perfil: Perfil }): Promise<EscopoDaEquipe>;
  /** RN-CORE-46: cria (ou devolve) o usuário vendedor sem acesso com o id dado (= id do vendedor). Idempotente. */
  garantirVendedorSemAcesso(dados: { id: string; nome: string; filial_id: string; external_id: string | null; ativo: boolean }): Promise<void>;
}

/** Ouvinte síncrono, na mesma transação, de todo usuário gravado (a projeção do vendedor no cadastros). */
export const UsuarioGravado = z.object({
  id: Id,
  perfil: Perfil,
  perfil_anterior: Perfil.nullable(),
  nome: z.string(),
  filial_ids: z.array(Id),
  ativo: z.boolean(),
  excluido: z.boolean(),
  external_id: z.string().max(64).nullable(),
  /** true quando só a hierarquia acima mudou (republicar o vendedor ao FDV). */
  so_hierarquia: z.boolean(),
});
export type UsuarioGravado = z.infer<typeof UsuarioGravado>;
export interface OuvinteUsuarioGravado {
  usuarioGravado(u: UsuarioGravado): Promise<void>;
}
export const EventoCertificadoAlterado = z.object({
  id: Id,
  filial_id: Id,
  cnpj: Cnpj,
  valido_ate: Instante,
  impressao_digital: z.string().length(64),
  ativo: z.boolean(),
});
export const EventoAmbienteAlterado = AmbienteFiscal;

// Porta "filial tem A1 válido" (RN-CORE-06): o cadastros (consulta de IE) e o fiscal consultam sem ler a tabela do core.
export const A1ValidoDaFilial = z.discriminatedUnion('valido', [
  z.object({ valido: z.literal(true), valido_ate: Instante, dias_para_vencer: z.number().int() }),
  z.object({ valido: z.literal(false), motivo: z.enum(['sem_certificado', 'vencido', 'ainda_nao_vale']), mensagem: z.string() }),
]);
export type A1ValidoDaFilial = z.infer<typeof A1ValidoDaFilial>;

/** Porta pública implementada pela API do core. Nunca devolve certificado, senha nem CNPJ: só o veredito. */
export interface PortaA1 {
  a1ValidoDaFilial(filial_id: string): Promise<A1ValidoDaFilial>;
}
export * from './notificacoes';
