import {
  CABECALHO_CSRF_CONFIG,
  CAMINHO_CONSULTAR_CNPJ_PLATAFORMA,
  CAMINHO_EMPRESA_ATIVA_PLATAFORMA,
  CAMINHO_FOTO_PERFIL_PLATAFORMA,
  CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
  ConsultarCnpjPlataformaResposta,
  ContextoEmpresasPlataforma,
  COOKIE_CONFIG,
  CriarEmpresaComPlanoEntrada,
  EmailPrimeiroAdminResposta,
  EmpresaPlataforma,
  EuPlataforma,
  PADRAO_UUID,
  PREFIXO_PLATAFORMA,
  TokenEmpresaPlataformaResposta,
  paginaDe,
  CODIGO_TROCAR_SENHA,
  AuditoriaEquipe,
  CriarUsuarioEquipeEnviada,
  EmailEnviadoResposta,
  PerfilPlataformaMatriz,
  PerfisPlataformaResposta,
  CAMINHOS_PERFIS_PLATAFORMA,
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  caminhoProgramaComId,
  ProgramaRepositorio,
  ProgramasRepositorioResposta,
  type CriarProgramaRepositorioEntrada,
  type EditarProgramaRepositorioEntrada,
  CODIGO_HIERARQUIA,
  type EditarPerfilPlataformaEntrada,
  type CriarUsuarioEquipeEntrada,
  type EditarUsuarioEquipeEntrada,
  type SituacaoUsuarioEquipeEntrada,
  CAMINHOS_EQUIPE_PLATAFORMA,
  caminhoEquipeComId,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  CAMINHOS_PLANOS_PLATAFORMA,
  CAMINHOS_TOTP_PLATAFORMA,
  FichaAssinaturaSchema,
  PlanoSchema,
  type FichaAssinatura,
  type IsencaoLicenca,
  type Plano,
  type TrocarPlanoEntrada,
  EquipeMacuxi,
  IntegracaoFdvPlataforma,
  IntegracaoFdvRenomeada,
  IntegracaoFdvRevogada,
  RespostaAceitoFdv,
  MonitorConectorFdv,
  RespostaReprocessarFdv,
  LogCadastroFdvPlataforma,
  ResumoCadastrosFdv,
  ErrosLoteFdvPlataforma,
  RespostaRetomadaFdv,
  RespostaTestarPlataforma,
  EntidadeEnvioFdv,
  type ConfigurarIntegracaoPlataformaEntrada,
  type DefinirCredencialPlataformaEntrada,
  type RenomearIntegracaoFdvEntrada,
  type RevogarIntegracaoFdvEntrada,
  type AlterarModulosEntrada,
  type CriarEmpresaEntrada,
  type PrimeiroAdminEntrada,
  type SituacaoEmpresaEntrada,
  type TrocarSenhaEntrada,
  CAMINHOS_BANCO_DADOS_PLATAFORMA,
  StatusBancoResposta,
  TestarBancoResposta,
  InspecionarBancoResposta,
  PrepararBancoResposta,
  CopiarBancoResposta,
  ProgressoOperacaoBanco,
  AtivarBancoResposta,
  ReverterBancoResposta,
  type TestarBancoEntrada,
  type InspecionarBancoEntrada,
  type PrepararBancoEntrada,
  type CopiarBancoEntrada,
  type AtivarBancoEntrada,
  type ReverterBancoEntrada,
  CAMINHOS_EMAIL_PLATAFORMA,
  PainelEmailPlataformaResposta,
  CriarContaMailResposta,
  RedefinirSenhaMailResposta,
  TestarConexaoResendResposta,
  ListarEntregasMailResposta,
  UsuarioElegivelEmail,
  SubdominioEmpresaMail,
  PainelContasUnificadasResposta,
  type AtivarContaMailComHashEntrada,
  type SalvarConfigDnsMailEntrada,
  type AtualizarContaUnificadaEntrada,
  type DefinirSubdominioEmpresaEntrada,
  type CriarContaMailEntrada,
  type AtualizarContaMailEntrada,
  type RedefinirSenhaMailEntrada,
  type CriarCaixaMailEntrada,
  type AtualizarCaixaMailEntrada,
  type DefinirMembrosCaixaMailEntrada,
  type AssinaturaPadraoMailEntrada,
  type SalvarConfigResendMailEntrada,
  CAMINHOS_IA_PLATAFORMA,
  ListarProvedoresIaResposta,
  ProvedorIaResumo,
  ProvedorIaSchema,
  TestarProvedorIaResposta,
  type DefinirAtivoProvedorIaEntrada,
  type ProvedorIa,
  type SalvarProvedorIaEntrada,
  CAMINHOS_SMTP_PLATAFORMA,
  StatusSmtpSchema,
  TestarConexaoSmtpRespostaSchema,
  EnviarTesteSmtpRespostaSchema,
  type ConfigSmtpEntrada,
  type EnviarTesteSmtpEntrada,
  type EnviarTesteSmtpResposta,
  type StatusSmtp,
  type TestarConexaoSmtpEntrada,
  type TestarConexaoSmtpResposta,
} from '@macuxierp/platform-sdk';
import { ListaPublicacoes, type NotificacaoPublicar } from '@macuxierp/core/contracts';
import { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import {
  ListaFiliaisConfig,
  ListaUsuariosConfig,
  ROTAS_USUARIOS_CONFIG,
  UsuarioConfig,
  UsuarioConfigEnvioEmail,
  UsuarioExcluido,
  type UsuarioConfigCriar,
  type UsuarioConfigEditarEnvio,
  ContatoRevelado,
  FichaReceitaPlanaMascarada,
  PreviaReceita,
  ROTAS_FICHA,
  ResultadoSalvarFicha,
  ResultadoTrocaCnpj,
  SituacaoTrocaCnpj,
  type CampoContato,
  type EdicaoFicha,
  type TrocaCnpj,
} from '@macuxierp/core/contracts';
import { z } from 'zod';
import { buscarNaApi } from '../api';
import { sinalDeBloqueioNaResposta } from '../login-regras';
import { idDaRequisicao } from '../request-id';
import { type DetalhesErro, ConfigContaBloqueada, ConfigIndisponivel, ConfigMuitasTentativas, ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from './erros';

/** Cliente das rotas `/v1/plataforma/*` (ADR 0012). Só no servidor: o token da sessão nunca chega ao navegador. */
const ListaEmpresas = paginaDe(EmpresaPlataforma);
export type ListaEmpresas = z.infer<typeof ListaEmpresas>;

export interface Pedido {
  token?: string;
  corpo?: unknown;
  /** Multipart (carga, T-0058): vai como veio, sem `content-type` (o fetch põe a fronteira). */
  formulario?: FormData;
  chave?: string;
  timeoutMs?: number;
}

export async function chamar(metodo: string, caminho: string, p: Pedido = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (p.token) headers.cookie = `${COOKIE_CONFIG}=${p.token}`;
  // CSRF (ADR 0012): toda escrita leva o cabeçalho.
  if (metodo !== 'GET') headers[CABECALHO_CSRF_CONFIG] = '1';
  if (p.corpo !== undefined) headers['content-type'] = 'application/json';
  if (p.chave) headers['idempotency-key'] = p.chave;
  try {
    return await buscarNaApi(`${PREFIXO_PLATAFORMA}${caminho}`, { method: metodo, headers, body: p.formulario ?? (p.corpo === undefined ? undefined : JSON.stringify(p.corpo)) }, p.timeoutMs);
  } catch {
    throw new ConfigIndisponivel('API não respondeu');
  }
}

/** Mapeia o status de erro; nunca repassa o corpo cru. */
export async function recusar(r: Response): Promise<never> {
  if (r.status === 401) {
    const corpo401 = (await r.clone().json().catch(() => null)) as { codigo?: unknown } | null;
    if (corpo401?.codigo === 'SEGUNDO_FATOR_PENDENTE') {
      throw new ErroPlataforma(401, 'SEGUNDO_FATOR_PENDENTE');
    }
    throw new ConfigNaoAutenticado();
  }
  if (r.status === 429) throw new ConfigMuitasTentativas(Number(r.headers.get('retry-after')) || undefined); // o tempo de espera vem do Retry-After (segundos)
  const requestId = await idDaRequisicao(r); // clona: o corpo segue legível abaixo
  let corpo: { codigo?: unknown; mensagem?: unknown; campos?: Record<string, unknown>; detalhes?: { codigo?: unknown; motivo?: unknown; bloqueios?: unknown } } = {};
  try {
    corpo = (await r.json()) as typeof corpo;
  } catch {
    /* corpo fora do formato: segue só com o status */
  }
  const codigo = typeof corpo.codigo === 'string' ? corpo.codigo : '';
  if (sinalDeBloqueioNaResposta(r.status, corpo)) throw new ConfigContaBloqueada();
  // T-0165: a hierarquia (403 HIERARQUIA) tem mensagem própria; qualquer outro 403 é falta de permissão.
  if (r.status === 403 && codigo !== CODIGO_TROCAR_SENHA && codigo !== CODIGO_HIERARQUIA) throw new ConfigSemPermissao();
  // 503 com código (ex.: CHAVE_INTEGRACAO_AUSENTE, ADR 0013 §3) é erro da plataforma, com mensagem própria; 5xx sem código segue indisponível.
  if ((r.status >= 400 && r.status < 500) || (r.status === 503 && codigo)) {
    const campos = Object.fromEntries(Object.entries(corpo.campos ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    // a mensagem da API é sanitizada para uma linha curta (até 200 chars); nunca o corpo cru
    const m = typeof corpo.mensagem === 'string' ? corpo.mensagem.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    // só o código e os bloqueios curtos ('cadastro:motivo') passam dos detalhes; o resto da API fica de fora
    const d = corpo.detalhes;
    const detalhes: DetalhesErro = {};
    if (typeof d?.codigo === 'string' && d.codigo.length <= 60) detalhes.codigo = d.codigo;
    if (typeof d?.motivo === 'string' && /^[a-z_]{1,40}$/.test(d.motivo)) detalhes.motivo = d.motivo;
    if (Array.isArray(d?.bloqueios)) detalhes.bloqueios = d.bloqueios.filter((b): b is string => typeof b === 'string' && /^[a-z_]{1,40}:[a-z_]{1,40}$/.test(b));
    throw new ErroPlataforma(r.status, codigo, campos, m, detalhes);
  }
  throw new ConfigIndisponivel(`HTTP ${r.status}`, requestId);
}

export async function validado<S extends z.ZodTypeAny>(r: Response, schema: S): Promise<z.infer<S>> {
  if (!r.ok) return recusar(r);
  const dados = schema.safeParse(await r.json().catch(() => null));
  if (!dados.success) throw new ConfigIndisponivel('resposta fora do contrato');
  return dados.data;
}

/** Só UUID entra no caminho (nada de `../` vindo da URL). */
export function idEmpresa(id: string): string {
  if (!PADRAO_UUID.test(id)) throw new ErroPlataforma(404, 'NAO_ENCONTRADO');
  return id;
}

export async function euPlataforma(token: string): Promise<EuPlataforma> {
  return validado(await chamar('GET', '/auth/eu', { token }), EuPlataforma);
}

/** v0.3.46 (caixinha lateral): define a empresa ativa da sessão de plataforma (`ultima_empresa_id`). */
export async function definirEmpresaAtivaPlataforma(token: string, empresaId: string): Promise<ContextoEmpresasPlataforma> {
  return validado(await chamar('PUT', CAMINHO_EMPRESA_ATIVA_PLATAFORMA, { token, corpo: { empresa_id: idEmpresa(empresaId) } }), ContextoEmpresasPlataforma);
}

const CAMINHO_RELATIVO_TOKEN_EMPRESA = CAMINHO_TOKEN_EMPRESA_PLATAFORMA.startsWith(PREFIXO_PLATAFORMA)
  ? CAMINHO_TOKEN_EMPRESA_PLATAFORMA.slice(PREFIXO_PLATAFORMA.length)
  : CAMINHO_TOKEN_EMPRESA_PLATAFORMA;

/** Fase ERP-1C: emite JWT efêmero BKO (15 min, `sup: true`) para a empresa ativa/informada sob RLS, mantendo `mx_config` isolado em `/v1/plataforma/*`. */
export async function emitirTokenEmpresaPlataforma(token: string, empresaId?: string): Promise<TokenEmpresaPlataformaResposta> {
  const corpo = empresaId !== undefined ? { empresa_id: idEmpresa(empresaId) } : {};
  return validado(await chamar('POST', CAMINHO_RELATIVO_TOKEN_EMPRESA, { token, corpo }), TokenEmpresaPlataformaResposta);
}

/** Acesso (T-0140-B): a equipe da Macuxi ERP. Os caminhos vêm do SDK (`CAMINHOS_EQUIPE_PLATAFORMA`); o UUID é conferido na ação. */
export async function listarEquipe(token: string): Promise<EquipeMacuxi> {
  return validado(await chamar('GET', CAMINHOS_EQUIPE_PLATAFORMA.listar, { token }), EquipeMacuxi);
}

/** Criar leva Idempotency-Key e devolve a senha provisória, que só passa pela resposta (nunca em log nem em estado persistente). */
export async function criarUsuarioEquipe(token: string, corpo: CriarUsuarioEquipeEntrada, chave: string): Promise<CriarUsuarioEquipeEnviada> {
  return validado(await chamar('POST', CAMINHOS_EQUIPE_PLATAFORMA.criar, { token, corpo, chave }), CriarUsuarioEquipeEnviada);
}

export async function editarUsuarioEquipe(token: string, id: string, corpo: EditarUsuarioEquipeEntrada): Promise<void> {
  const r = await chamar('PATCH', caminhoEquipeComId(CAMINHOS_EQUIPE_PLATAFORMA.editar, id), { token, corpo });
  if (!r.ok) await recusar(r);
}

export async function situacaoUsuarioEquipe(token: string, id: string, corpo: SituacaoUsuarioEquipeEntrada): Promise<void> {
  const r = await chamar('POST', caminhoEquipeComId(CAMINHOS_EQUIPE_PLATAFORMA.situacao, id), { token, corpo });
  if (!r.ok) await recusar(r);
}

/** T-0165 (RN-CORE-57): manda ao titular uma senha temporária de 24 h; sem corpo, e a resposta não traz a senha. */
export async function enviarSenhaTemporariaEquipe(token: string, id: string): Promise<EmailEnviadoResposta> {
  return validado(await chamar('POST', caminhoEquipeComId(CAMINHOS_EQUIPE_PLATAFORMA.senhaTemporaria, id), { token }), EmailEnviadoResposta);
}

/** T-0165 (RN-CORE-55): a matriz vigente de Administrador e Analista; só o Master (403 para os demais). */
export async function lerPerfis(token: string): Promise<PerfisPlataformaResposta> {
  return validado(await chamar('GET', CAMINHOS_PERFIS_PLATAFORMA.ler, { token }), PerfisPlataformaResposta);
}

/** `PUT /perfis` com Idempotency-Key: os pares que mudam; devolve a matriz vigente do perfil. */
export async function editarPerfil(token: string, corpo: EditarPerfilPlataformaEntrada, chave: string): Promise<PerfilPlataformaMatriz> {
  return validado(await chamar('PUT', CAMINHOS_PERFIS_PLATAFORMA.editar, { token, corpo, chave }), PerfilPlataformaMatriz);
}

/** REP (0119): Plataforma › Repositórios de programas. */
export async function listarProgramas(token: string): Promise<ProgramasRepositorioResposta> {
  return validado(await chamar('GET', CAMINHOS_PROGRAMAS_PLATAFORMA.listar, { token }), ProgramasRepositorioResposta);
}

export async function criarPrograma(token: string, corpo: CriarProgramaRepositorioEntrada, chave: string): Promise<ProgramaRepositorio> {
  return validado(await chamar('POST', CAMINHOS_PROGRAMAS_PLATAFORMA.criar, { token, corpo, chave }), ProgramaRepositorio);
}

export async function editarPrograma(token: string, id: string, corpo: EditarProgramaRepositorioEntrada, chave: string): Promise<ProgramaRepositorio> {
  const caminho = caminhoProgramaComId(idEmpresa(id));
  return validado(await chamar('PUT', caminho, { token, corpo, chave }), ProgramaRepositorio);
}

export async function excluirPrograma(token: string, id: string): Promise<void> {
  const caminho = caminhoProgramaComId(idEmpresa(id));
  const r = await chamar('DELETE', caminho, { token });
  if (!r.ok) await recusar(r);
}

export async function auditoriaEquipe(token: string): Promise<AuditoriaEquipe> {
  return validado(await chamar('GET', CAMINHOS_EQUIPE_PLATAFORMA.auditoria, { token }), AuditoriaEquipe);
}

export async function sairPlataforma(token: string): Promise<void> {
  await chamar('POST', '/auth/sair', { token }).catch(() => undefined);
}

export async function trocarSenhaPlataforma(token: string, corpo: TrocarSenhaEntrada): Promise<void> {
  const r = await chamar('POST', '/auth/senha', { token, corpo });
  if (!r.ok) await recusar(r);
}

/** PUT /v1/plataforma/auth/perfil/foto (204). Salva ou remove a foto de perfil do operador da Plataforma (T-0171). */
export async function salvarFotoPerfilPlataforma(token: string, foto_data_url: string | null): Promise<void> {
  const r = await chamar('PUT', CAMINHO_FOTO_PERFIL_PLATAFORMA, { token, corpo: { foto_data_url } });
  if (!r.ok) await recusar(r);
}

export async function listarEmpresas(token: string, q: { busca?: string; cursor?: string } = {}): Promise<ListaEmpresas> {
  const qs = new URLSearchParams();
  if (q.busca) qs.set('busca', q.busca);
  if (q.cursor) qs.set('cursor', q.cursor);
  const s = qs.toString();
  return validado(await chamar('GET', `/empresas${s ? `?${s}` : ''}`, { token }), ListaEmpresas);
}

/** T-0153 (RN-CORE-49): comunicados do sino, só superadministrador (a API revalida). O `publicacao_id` é a chave de idempotência. */
export async function listarPublicacoes(token: string, cursor?: string): Promise<ListaPublicacoes> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return validado(await chamar('GET', `/notificacoes${qs}`, { token }), ListaPublicacoes);
}

export async function publicarNotificacao(token: string, corpo: NotificacaoPublicar): Promise<{ publicacao_id: string; empresas: number; repetida: boolean }> {
  return validado(await chamar('POST', '/notificacoes', { token, corpo, chave: corpo.publicacao_id }), z.object({ publicacao_id: z.string().uuid(), empresas: z.number().int().min(0), repetida: z.boolean() }));
}

export async function retirarNotificacao(token: string, publicacaoId: string): Promise<void> {
  const r = await chamar('DELETE', `/notificacoes/${idEmpresa(publicacaoId)}`, { token });
  if (!r.ok) await recusar(r);
}

/** Detalhe da empresa com a ficha da Receita MASCARADA (T-0101); ficha ausente ou fora do contrato vira `null`, sem derrubar a tela. */
const EmpresaComFicha = EmpresaPlataforma.extend({ ficha: FichaReceitaPlanaMascarada.nullable().catch(null) });

export async function lerEmpresa(token: string, id: string): Promise<z.infer<typeof EmpresaComFicha>> {
  return validado(await chamar('GET', `/empresas/${idEmpresa(id)}`, { token }), EmpresaComFicha);
}

/** Caminho de `ROTAS_FICHA` (RN-CORE-16) sem o prefixo do portal (o `chamar` o põe), com o id já conferido. */
const rotaFicha = (r: { caminho: string }, id: string) => r.caminho.slice(PREFIXO_PLATAFORMA.length).replace(':id', idEmpresa(id));

/** Ficha editável (RN-CORE-16): "Atualizar pela Receita" só traz a prévia (não grava); contatos mascarados. */
export async function previaReceita(token: string, id: string, chave: string): Promise<PreviaReceita> {
  return validado(await chamar(ROTAS_FICHA.previaReceita.metodo, rotaFicha(ROTAS_FICHA.previaReceita, id), { token, chave }), PreviaReceita);
}

/**
 * "Salvar" da ficha (RN-CORE-16): grava e audita (só nomes de campo). A rota só responde `ok` ou `sem_mudanca`; a falha vem como
 * erro HTTP (400/409/422). O estado `erro` do contrato não é usado pela tela: se vier, é resposta fora do contrato.
 */
const [SalvoOk, SalvoSemMudanca] = ResultadoSalvarFicha.options;
const SalvoFicha = z.discriminatedUnion('estado', [SalvoOk, SalvoSemMudanca]);
export async function salvarFicha(token: string, id: string, corpo: EdicaoFicha, chave: string): Promise<z.infer<typeof SalvoFicha>> {
  return validado(await chamar(ROTAS_FICHA.salvar.metodo, rotaFicha(ROTAS_FICHA.salvar, id), { token, corpo, chave }), SalvoFicha);
}

/** Se o CNPJ pode ser trocado agora (RN-CORE-16): a tela sabe antes de tentar e mostra o motivo do bloqueio. */
export async function lerSituacaoCnpj(token: string, id: string): Promise<SituacaoTrocaCnpj> {
  return validado(await chamar(ROTAS_FICHA.situacaoCnpj.metodo, rotaFicha(ROTAS_FICHA.situacaoCnpj, id), { token }), SituacaoTrocaCnpj);
}

/** Troca do CNPJ (RN-CORE-16, só superadmin); a API revalida e devolve o bloqueio com a mensagem. */
export async function trocarCnpj(token: string, id: string, corpo: TrocaCnpj, chave: string): Promise<ResultadoTrocaCnpj> {
  return validado(await chamar(ROTAS_FICHA.trocarCnpj.metodo, rotaFicha(ROTAS_FICHA.trocarCnpj, id), { token, corpo, chave }), ResultadoTrocaCnpj);
}

/** `POST .../contato/{email|telefone}` (no-store, auditado pela API: sem Idempotency-Key). O valor só vai à tela. */
export async function revelarContato(token: string, id: string, campo: CampoContato): Promise<ContatoRevelado> {
  return validado(await chamar('POST', `/empresas/${idEmpresa(id)}/contato/${campo}`, { token }), ContatoRevelado);
}

export async function criarEmpresa(token: string, corpo: CriarEmpresaEntrada, chave: string): Promise<EmpresaPlataforma> {
  return validado(await chamar('POST', '/empresas', { token, corpo, chave }), EmpresaPlataforma);
}

/** T-0240: consulta avulsa da Receita para pré-preenchimento da Etapa 1 de Nova empresa (sem persistir). */
export async function consultarCnpjPlataforma(token: string, cnpj: string): Promise<ConsultarCnpjPlataformaResposta> {
  return validado(
    await chamar('POST', CAMINHO_CONSULTAR_CNPJ_PLATAFORMA, { token, corpo: { cnpj } }),
    ConsultarCnpjPlataformaResposta,
  );
}

const CriarEmpresaComPlanoResposta = z.object({
  empresa: EmpresaPlataforma,
  assinatura: FichaAssinaturaSchema.optional(),
  filial_matriz_id: z.string().uuid().nullable().optional(),
  admin_id: z.string().uuid().nullable().optional(),
  email_corporativo_ativado: z.boolean().optional(),
});
export type CriarEmpresaComPlanoResposta = z.infer<typeof CriarEmpresaComPlanoResposta>;

/** T-0240: cria empresa completa (tenant + cadastro + filial matriz + subdomínio + plano + 1º admin) atomicamente. */
export async function criarEmpresaComPlano(
  token: string,
  corpo: z.input<typeof CriarEmpresaComPlanoEntrada>,
  chave: string,
): Promise<CriarEmpresaComPlanoResposta> {
  return validado(
    await chamar('POST', CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano, { token, corpo, chave }),
    CriarEmpresaComPlanoResposta,
  );
}

export async function alterarModulos(token: string, id: string, corpo: z.input<typeof AlterarModulosEntrada>): Promise<EmpresaPlataforma> {
  return validado(await chamar('PUT', `/empresas/${idEmpresa(id)}/modulos`, { token, corpo }), EmpresaPlataforma);
}

export async function alterarSituacao(token: string, id: string, corpo: SituacaoEmpresaEntrada, chave: string): Promise<EmpresaPlataforma> {
  return validado(await chamar('PUT', `/empresas/${idEmpresa(id)}/situacao`, { token, corpo, chave }), EmpresaPlataforma);
}

/** A criação e a redefinição confirmam a entrega da senha temporária por e-mail (RN-CORE-58). */
export async function criarPrimeiroAdmin(token: string, id: string, corpo: PrimeiroAdminEntrada, chave: string): Promise<EmailEnviadoResposta> {
  return validado(await chamar('POST', `/empresas/${idEmpresa(id)}/primeiro-admin`, { token, corpo, chave }), EmailEnviadoResposta);
}

export async function redefinirSenhaPrimeiroAdmin(token: string, id: string, chave: string): Promise<EmailEnviadoResposta> {
  return validado(await chamar('POST', `/empresas/${idEmpresa(id)}/primeiro-admin/senha`, { token, chave }), EmailEnviadoResposta);
}

/** `POST .../primeiro-admin/email` (no-store): o e-mail inteiro, só para a tela. Escrita auditada pela API: sem Idempotency-Key. */
export async function mostrarEmailPrimeiroAdmin(token: string, id: string): Promise<EmailPrimeiroAdminResposta> {
  return validado(await chamar('POST', `/empresas/${idEmpresa(id)}/primeiro-admin/email`, { token }), EmailPrimeiroAdminResposta);
}

/** Integração FDV (ADR 0013): rotas de `CAMINHOS_INTEGRACAO_FDV_PLATAFORMA`; a chave do conector só vai no corpo e nunca volta. */
const rotaFdv = (modelo: string, id: string, entidade?: string) => {
  const e = entidade === undefined ? undefined : EntidadeEnvioFdv.safeParse(entidade);
  if (e && !e.success) throw new ErroPlataforma(400, 'VALIDACAO');
  return modelo.replace(':id', idEmpresa(id)).replace(':entidade', e?.success ? e.data : '');
};

export async function lerIntegracaoFdv(token: string, id: string): Promise<IntegracaoFdvPlataforma> {
  return validado(await chamar('GET', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ler, id), { token }), IntegracaoFdvPlataforma);
}

export async function definirCredencialFdv(token: string, id: string, corpo: DefinirCredencialPlataformaEntrada): Promise<IntegracaoFdvPlataforma> {
  return validado(await chamar('PUT', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.credencial, id), { token, corpo }), IntegracaoFdvPlataforma);
}

/** Rotas da fase 1 do FDV (T-0166): renomear (PUT) e revogar (POST, vale sem licença do módulo), pela `credencial_id` que a tela leu. */
export async function renomearIntegracaoFdv(token: string, id: string, corpo: RenomearIntegracaoFdvEntrada): Promise<IntegracaoFdvRenomeada> {
  return validado(await chamar('PUT', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.nome, id), { token, corpo }), IntegracaoFdvRenomeada);
}

export async function revogarIntegracaoFdv(token: string, id: string, corpo: RevogarIntegracaoFdvEntrada): Promise<IntegracaoFdvRevogada> {
  return validado(await chamar('POST', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.revogar, id), { token, corpo }), IntegracaoFdvRevogada);
}

export async function testarConexaoFdv(token: string, id: string, chave: string): Promise<RespostaTestarPlataforma> {
  return validado(await chamar('POST', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.testar, id), { token, chave }), RespostaTestarPlataforma);
}

export async function configurarIntegracaoFdv(token: string, id: string, corpo: ConfigurarIntegracaoPlataformaEntrada, chave: string): Promise<IntegracaoFdvPlataforma> {
  return validado(await chamar('PUT', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.configuracao, id), { token, corpo, chave }), IntegracaoFdvPlataforma);
}

/** `Idempotency-Key` obrigatória (ADR 0013, seção 5). */
export async function cargaCompletaFdv(token: string, id: string, entidade: string, chave: string): Promise<RespostaAceitoFdv> {
  return validado(await chamar('POST', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.cargaCompleta, id, entidade), { token, chave }), RespostaAceitoFdv);
}

export async function retomarFdv(token: string, id: string, entidade: string, chave: string): Promise<RespostaRetomadaFdv> {
  return validado(await chamar('POST', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.retomar, id, entidade), { token, chave }), RespostaRetomadaFdv);
}

/** Monitor do conector (T-0086): `GET .../integracao-fdv/monitor`, só leitura. */
export async function lerMonitorFdv(token: string, id: string): Promise<MonitorConectorFdv> {
  return validado(await chamar('GET', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.monitor, id), { token }), MonitorConectorFdv);
}

/** Ligações (T-0131, C-6): contadores Enviados e Aceitos, histórico de envios (até 50) e cabeçalho do Contato da ERP → Macuxi FDV, só leitura. */
export async function lerLigacoesFdv(token: string, id: string): Promise<LigacoesResposta> {
  return validado(await chamar('GET', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ligacoes, id), { token }), LigacoesResposta);
}

/** Reprocessar só falhas e pendentes (T-0086): `Idempotency-Key` obrigatória; com lote em voo a API responde 409 `CONFLITO`. */
export async function reprocessarFdv(token: string, id: string, entidade: string, chave: string): Promise<RespostaReprocessarFdv> {
  return validado(await chamar('POST', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.reprocessar, id, entidade), { token, chave }), RespostaReprocessarFdv);
}

/** Log do cadastro (T-0086): só códigos, campos e contagens (ADR 0013); sem dado de negócio. */
export async function lerLogFdv(token: string, id: string, entidade: string): Promise<LogCadastroFdvPlataforma> {
  return validado(await chamar('GET', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.log, id, entidade), { token }), LogCadastroFdvPlataforma);
}

/**
 * Usuários da empresa (v0.3.29, `ROTAS_USUARIOS_CONFIG`, no-store): a tela não recalcula regra, usa `acoes` e `ultimo_admin_ativo` de cada linha.
 * RN-CORE-58: Criar, Redefinir senha e Enviar senha temporária não trazem senha (`email_enviado`): a temporária vai só por e-mail.
 */
const caminhoUsuario = (modelo: string, id: string, usuario?: string): string => {
  if (usuario !== undefined && !PADRAO_UUID.test(usuario)) throw new ErroPlataforma(404, 'NAO_ENCONTRADO');
  return modelo.replace('/v1/plataforma', '').replace(':id', idEmpresa(id)).replace(':usuario', usuario ?? '');
};

export async function listarUsuarios(token: string, id: string): Promise<ListaUsuariosConfig> {
  return validado(await chamar('GET', `/empresas/${idEmpresa(id)}/usuarios`, { token }), ListaUsuariosConfig);
}

export async function listarFiliais(token: string, id: string): Promise<ListaFiliaisConfig> {
  return validado(await chamar('GET', caminhoUsuario(ROTAS_USUARIOS_CONFIG.filiais.caminho, id), { token }), ListaFiliaisConfig);
}

export async function criarUsuario(token: string, id: string, corpo: UsuarioConfigCriar, chave: string): Promise<UsuarioConfigEnvioEmail> {
  return validado(await chamar('POST', caminhoUsuario(ROTAS_USUARIOS_CONFIG.criar.caminho, id), { token, corpo, chave }), UsuarioConfigEnvioEmail);
}

export async function editarUsuario(token: string, id: string, usuario: string, corpo: UsuarioConfigEditarEnvio): Promise<UsuarioConfig> {
  return validado(await chamar('PATCH', caminhoUsuario(ROTAS_USUARIOS_CONFIG.editar.caminho, id, usuario), { token, corpo }), UsuarioConfig);
}

export async function redefinirSenhaUsuario(token: string, id: string, usuario: string, chave: string): Promise<UsuarioConfigEnvioEmail> {
  return validado(await chamar('POST', caminhoUsuario(ROTAS_USUARIOS_CONFIG.redefinirSenha.caminho, id, usuario), { token, chave }), UsuarioConfigEnvioEmail);
}

/** T-0165 (RN-CORE-57): a temporária de 24 h vai por e-mail ao titular, em paralelo à senha atual; sem corpo, e a resposta não traz senha. */
export async function enviarSenhaTemporariaUsuario(token: string, id: string, usuario: string): Promise<UsuarioConfigEnvioEmail> {
  return validado(await chamar('POST', caminhoUsuario(ROTAS_USUARIOS_CONFIG.enviarSenhaTemporaria.caminho, id, usuario), { token }), UsuarioConfigEnvioEmail);
}

export async function inativarUsuario(token: string, id: string, usuario: string): Promise<UsuarioConfig> {
  return validado(await chamar('POST', caminhoUsuario(ROTAS_USUARIOS_CONFIG.inativar.caminho, id, usuario), { token }), UsuarioConfig);
}

export async function reativarUsuario(token: string, id: string, usuario: string): Promise<UsuarioConfig> {
  return validado(await chamar('POST', caminhoUsuario(ROTAS_USUARIOS_CONFIG.reativar.caminho, id, usuario), { token }), UsuarioConfig);
}

export async function excluirUsuario(token: string, id: string, usuario: string): Promise<UsuarioExcluido> {
  return validado(await chamar('POST', caminhoUsuario(ROTAS_USUARIOS_CONFIG.excluir.caminho, id, usuario), { token }), UsuarioExcluido);
}

/** Tabela por cadastro (T-0145a, RN-INF-14): `GET .../integracao-fdv/cadastros`, só leitura. */
export async function lerCadastrosFdv(token: string, id: string): Promise<ResumoCadastrosFdv> {
  return validado(await chamar('GET', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.cadastros, id), { token }), ResumoCadastrosFdv);
}

/** "Ver erros" de um lote (T-0145a): `GET .../integracao-fdv/lotes/:lote/erros`; o lote só entra no caminho como UUID. */
export async function lerErrosLoteFdv(token: string, id: string, lote: string): Promise<ErrosLoteFdvPlataforma> {
  if (!PADRAO_UUID.test(lote)) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('GET', rotaFdv(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.loteErros, id).replace(':lote', lote), { token }), ErrosLoteFdvPlataforma);
}

/** T-0090 / ERP-04 (ADR 0012 §7-A): segundo fator (TOTP + códigos de recuperação). Nunca logar segredo, URI ou códigos. */
export interface CadastroTotpNormalizado {
  chave_base32: string;
  otpauth_uri: string;
}

const CadastroTotpResposta = z
  .object({
    chave_base32: z.string().min(16).optional(),
    segredo_base32: z.string().min(16).optional(),
    otpauth_uri: z.string().startsWith('otpauth://totp/'),
  })
  .refine((d) => Boolean(d.chave_base32 ?? d.segredo_base32), {
    message: 'Chave Base32 ausente na resposta do autenticador.',
  })
  .transform((d): CadastroTotpNormalizado => ({
    chave_base32: (d.chave_base32 ?? d.segredo_base32)!,
    otpauth_uri: d.otpauth_uri,
  }));
const AtivarTotpResposta = z.object({ codigos_recuperacao: z.array(z.string().min(8)).min(1) });
const OkResposta = z.object({ ok: z.boolean() });

export async function iniciarCadastroTotp(token: string): Promise<CadastroTotpNormalizado> {
  return validado(await chamar('POST', CAMINHOS_TOTP_PLATAFORMA.cadastrar, { token }), CadastroTotpResposta);
}

export async function ativarTotp(token: string, codigo: string): Promise<z.infer<typeof AtivarTotpResposta>> {
  return validado(await chamar('POST', CAMINHOS_TOTP_PLATAFORMA.ativar, { token, corpo: { codigo } }), AtivarTotpResposta);
}

export async function confirmarSegundoFator(token: string, corpo: { codigo?: string; recuperacao?: string }): Promise<void> {
  const codigo = (corpo.codigo ?? corpo.recuperacao ?? '').trim();
  await validado(await chamar('POST', CAMINHOS_TOTP_PLATAFORMA.segundoFator, { token, corpo: { codigo } }), OkResposta);
}

/** T-0054 (ADR 0022): catálogo de planos, assinatura da empresa e isenção de licença. Com bandeira desligada respondem 404. */
export async function listarPlanosPlataforma(token: string): Promise<Plano[]> {
  const r = await validado(await chamar('GET', '/planos', { token }), z.object({ planos: z.array(PlanoSchema) }));
  return r.planos;
}

export async function lerAssinaturaPlataforma(token: string, id: string): Promise<FichaAssinatura | null> {
  const r = await validado(
    await chamar('GET', `/empresas/${idEmpresa(id)}/assinatura`, { token }),
    z.object({ assinatura: FichaAssinaturaSchema.nullable() }),
  );
  return r.assinatura;
}

export async function trocarPlanoPlataforma(token: string, id: string, corpo: TrocarPlanoEntrada): Promise<FichaAssinatura> {
  const caminho = CAMINHOS_PLANOS_PLATAFORMA.assinatura.replace(':id', idEmpresa(id));
  const r = await validado(await chamar('PUT', caminho, { token, corpo }), z.object({ assinatura: FichaAssinaturaSchema }));
  return r.assinatura;
}

export async function marcarIsencaoLicencaPlataforma(
  token: string,
  id: string,
  usuarioId: string,
  isencao: IsencaoLicenca | null,
): Promise<UsuarioConfig> {
  const caminho = CAMINHOS_PLANOS_PLATAFORMA.isencaoLicenca
    .replace(':id', idEmpresa(id))
    .replace(':usuario_id', idEmpresa(usuarioId));
  return validado(await chamar('PUT', caminho, { token, corpo: { isencao_licenca: isencao } }), UsuarioConfig);
}

/** Frente D (ADR 0028): monitoramento e troca/cópia/reversão de servidor PostgreSQL (exclusivo Master). */
export const TIMEOUTS_BANCO_DADOS_MS = {
  status: 15_000,
  testar: 35_000,
  inspecionar: 35_000,
  preparar: 180_000,
  copiar: 30_000,
  operacao: 15_000,
  ativar: 150_000,
  reverter: 150_000,
} as const;

export async function lerStatusBanco(token: string): Promise<StatusBancoResposta> {
  return validado(await chamar('GET', CAMINHOS_BANCO_DADOS_PLATAFORMA.status, { token, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.status }), StatusBancoResposta);
}

export async function testarBanco(token: string, corpo: TestarBancoEntrada): Promise<TestarBancoResposta> {
  return validado(await chamar('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.testar, { token, corpo, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.testar }), TestarBancoResposta);
}

export async function inspecionarBanco(token: string, corpo: InspecionarBancoEntrada): Promise<InspecionarBancoResposta> {
  return validado(await chamar('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.inspecionar, { token, corpo, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.inspecionar }), InspecionarBancoResposta);
}

export async function prepararBanco(token: string, corpo: PrepararBancoEntrada, chave: string): Promise<PrepararBancoResposta> {
  return validado(await chamar('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.preparar, { token, corpo, chave, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.preparar }), PrepararBancoResposta);
}

export async function copiarBanco(token: string, corpo: CopiarBancoEntrada, chave: string): Promise<CopiarBancoResposta> {
  return validado(await chamar('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.copiar, { token, corpo, chave, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.copiar }), CopiarBancoResposta);
}

export async function lerOperacaoBanco(token: string, operacaoId: string): Promise<ProgressoOperacaoBanco> {
  if (!PADRAO_UUID.test(operacaoId)) throw new ErroPlataforma(400, 'VALIDACAO');
  const caminho = CAMINHOS_BANCO_DADOS_PLATAFORMA.operacao.replace(':id', operacaoId);
  return validado(await chamar('GET', caminho, { token, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.operacao }), ProgressoOperacaoBanco);
}

export async function ativarBanco(token: string, corpo: AtivarBancoEntrada, chave: string): Promise<AtivarBancoResposta> {
  return validado(await chamar('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.ativar, { token, corpo, chave, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.ativar }), AtivarBancoResposta);
}

export async function reverterBanco(token: string, corpo: ReverterBancoEntrada, chave: string): Promise<ReverterBancoResposta> {
  return validado(await chamar('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.reverter, { token, corpo, chave, timeoutMs: TIMEOUTS_BANCO_DADOS_MS.reverter }), ReverterBancoResposta);
}

// ---------------------------------------------------------------------------------------------------------------
// Frente E — Plataforma › E-mail (Macuxi Mail, ADR 0029)
// ---------------------------------------------------------------------------------------------------------------
const RespostaOkMail = z.object({ ok: z.literal(true) });
const RespostaCaixaCriada = z.object({ id: z.string(), email: z.string() });

export async function lerPainelEmail(token: string): Promise<PainelEmailPlataformaResposta> {
  return validado(await chamar('GET', CAMINHOS_EMAIL_PLATAFORMA.painel, { token }), PainelEmailPlataformaResposta);
}

export async function criarContaEmail(token: string, corpo: CriarContaMailEntrada): Promise<CriarContaMailResposta> {
  return validado(await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.contas, { token, corpo }), CriarContaMailResposta);
}

export async function atualizarContaEmail(token: string, id: string, corpo: AtualizarContaMailEntrada): Promise<{ ok: true }> {
  if (!PADRAO_UUID.test(id)) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('PATCH', CAMINHOS_EMAIL_PLATAFORMA.conta(id), { token, corpo }), RespostaOkMail);
}

export async function redefinirSenhaContaEmail(token: string, id: string, corpo: RedefinirSenhaMailEntrada): Promise<RedefinirSenhaMailResposta> {
  if (!PADRAO_UUID.test(id)) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.contaRedefinirSenha(id), { token, corpo }), RedefinirSenhaMailResposta);
}

export async function criarCaixaEmail(token: string, corpo: CriarCaixaMailEntrada): Promise<{ id: string; email: string }> {
  return validado(await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.caixas, { token, corpo }), RespostaCaixaCriada);
}

export async function atualizarCaixaEmail(token: string, id: string, corpo: AtualizarCaixaMailEntrada): Promise<{ ok: true }> {
  if (!PADRAO_UUID.test(id)) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('PATCH', CAMINHOS_EMAIL_PLATAFORMA.caixa(id), { token, corpo }), RespostaOkMail);
}

export async function definirMembrosCaixaEmail(token: string, id: string, corpo: DefinirMembrosCaixaMailEntrada): Promise<{ ok: true }> {
  if (!PADRAO_UUID.test(id)) throw new ErroPlataforma(400, 'VALIDACAO');
  return validado(await chamar('PUT', CAMINHOS_EMAIL_PLATAFORMA.caixaMembros(id), { token, corpo }), RespostaOkMail);
}

export async function salvarAssinaturaPadraoEmail(token: string, corpo: AssinaturaPadraoMailEntrada): Promise<{ ok: true }> {
  return validado(await chamar('PUT', CAMINHOS_EMAIL_PLATAFORMA.assinaturaPadrao, { token, corpo }), RespostaOkMail);
}

export async function salvarConfigResendEmail(token: string, corpo: SalvarConfigResendMailEntrada): Promise<PainelEmailPlataformaResposta> {
  return validado(await chamar('PUT', CAMINHOS_EMAIL_PLATAFORMA.config, { token, corpo }), PainelEmailPlataformaResposta);
}

export async function testarConexaoResendEmail(token: string): Promise<TestarConexaoResendResposta> {
  return validado(await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.configTestar, { token }), TestarConexaoResendResposta);
}

export async function revogarChavesResendEmail(token: string): Promise<{ ok: true }> {
  return validado(await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.configRevogar, { token }), RespostaOkMail);
}

export async function listarEntregasEmail(
  token: string,
  filtro: { tipo?: string; busca?: string; limite?: number } = {},
): Promise<ListarEntregasMailResposta> {
  const qs = new URLSearchParams();
  if (filtro.tipo) qs.set('tipo', filtro.tipo);
  if (filtro.busca) qs.set('busca', filtro.busca);
  if (filtro.limite) qs.set('limite', String(filtro.limite));
  const sufixo = qs.toString() ? `?${qs.toString()}` : '';
  return validado(await chamar('GET', `${CAMINHOS_EMAIL_PLATAFORMA.entregas}${sufixo}`, { token }), ListarEntregasMailResposta);
}

const RespostaUsuariosElegiveis = z.object({ usuarios: z.array(UsuarioElegivelEmail) });
const RespostaAtivarComHash = z.object({ id: z.string(), email: z.string(), deve_trocar_senha: z.boolean() });
const RespostaSubdominioProvisionado = z.object({ ok: z.boolean().optional(), subdominio: SubdominioEmpresaMail.optional(), mensagem: z.string().optional() });

export async function listarUsuariosElegiveisEmail(token: string) {
  return validado(await chamar('GET', CAMINHOS_EMAIL_PLATAFORMA.usuariosElegiveis, { token }), RespostaUsuariosElegiveis);
}

export async function ativarContaEmailComHash(token: string, corpo: AtivarContaMailComHashEntrada) {
  return validado(await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.contaAtivar, { token, corpo }), RespostaAtivarComHash);
}

export async function salvarConfigDnsEmail(token: string, corpo: SalvarConfigDnsMailEntrada): Promise<PainelEmailPlataformaResposta> {
  return validado(await chamar('PUT', CAMINHOS_EMAIL_PLATAFORMA.dnsConfig, { token, corpo }), PainelEmailPlataformaResposta);
}

export async function provisionarSubdominioEmail(token: string, slug: string) {
  return validado(
    await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.subdominioProvisionar(slug), { token }),
    RespostaSubdominioProvisionado,
  );
}

export async function revalidarSubdominioEmail(token: string, slug: string) {
  return validado(
    await chamar('POST', CAMINHOS_EMAIL_PLATAFORMA.subdominioRevalidar(slug), { token }),
    RespostaSubdominioProvisionado,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// T-0238 — Painel Unificado Plataforma › Contas (`/v1/plataforma/contas`) e Subdomínio da Empresa
// ---------------------------------------------------------------------------------------------------------------
export async function lerPainelContasUnificadas(token: string): Promise<PainelContasUnificadasResposta> {
  return validado(await chamar('GET', '/contas', { token }), PainelContasUnificadasResposta);
}

export async function atualizarContaUnificada(token: string, email: string, corpo: AtualizarContaUnificadaEntrada): Promise<{ ok: true }> {
  return validado(await chamar('PATCH', `/contas/${encodeURIComponent(email.trim().toLowerCase())}`, { token, corpo }), RespostaOkMail);
}

export async function inativarContaUnificada(token: string, email: string): Promise<{ ok: true }> {
  return validado(await chamar('POST', `/contas/${encodeURIComponent(email.trim().toLowerCase())}/inativar`, { token }), RespostaOkMail);
}

export async function definirSubdominioEmpresa(token: string, id: string, corpo: DefinirSubdominioEmpresaEntrada) {
  return validado(await chamar('PATCH', `/empresas/${idEmpresa(id)}/subdominio`, { token, corpo }), EmpresaPlataforma);
}

// ---------------------------------------------------------------------------------------------------------------
// Paridade ADR 0090 — Plataforma › Assistente IA (0140)
// ---------------------------------------------------------------------------------------------------------------
function provedorIaValido(provedor: ProvedorIa): ProvedorIa {
  const r = ProvedorIaSchema.safeParse(provedor);
  if (!r.success) throw new ErroPlataforma(400, 'VALIDACAO');
  return r.data;
}

export async function listarProvedoresIa(token: string): Promise<ListarProvedoresIaResposta> {
  return validado(await chamar('GET', CAMINHOS_IA_PLATAFORMA.provedores, { token }), ListarProvedoresIaResposta);
}

export async function salvarProvedorIa(
  token: string,
  provedor: ProvedorIa,
  corpo: SalvarProvedorIaEntrada,
): Promise<ProvedorIaResumo> {
  const p = provedorIaValido(provedor);
  return validado(
    await chamar('PUT', CAMINHOS_IA_PLATAFORMA.provedor.replace(':provedor', p), { token, corpo }),
    ProvedorIaResumo,
  );
}

export async function definirAtivoProvedorIa(
  token: string,
  provedor: ProvedorIa,
  corpo: DefinirAtivoProvedorIaEntrada,
): Promise<ProvedorIaResumo> {
  const p = provedorIaValido(provedor);
  return validado(
    await chamar('PATCH', CAMINHOS_IA_PLATAFORMA.ativo.replace(':provedor', p), { token, corpo }),
    ProvedorIaResumo,
  );
}

export async function testarProvedorIa(token: string, provedor: ProvedorIa): Promise<TestarProvedorIaResposta> {
  const p = provedorIaValido(provedor);
  return validado(
    await chamar('POST', CAMINHOS_IA_PLATAFORMA.testar.replace(':provedor', p), { token }),
    TestarProvedorIaResposta,
  );
}

export async function revogarProvedorIa(token: string, provedor: ProvedorIa): Promise<ProvedorIaResumo> {
  const p = provedorIaValido(provedor);
  return validado(
    await chamar('POST', CAMINHOS_IA_PLATAFORMA.revogar.replace(':provedor', p), { token }),
    ProvedorIaResumo,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Primeira configuração e Painel E-mail transacional (SMTP) — /v1/plataforma/smtp/*
// ---------------------------------------------------------------------------------------------------------------
const TIMEOUTS_SMTP_MS = {
  status: 15_000,
  testarConexao: 25_000,
  enviarTeste: 30_000,
  salvar: 25_000,
  pendente: 15_000,
} as const;

/** Literal '/smtp' garante extração estática no fumaca-telas e mantém paridade com CAMINHOS_SMTP_PLATAFORMA.status. */
export async function lerStatusSmtp(token: string): Promise<StatusSmtp> {
  const rotaStatus: typeof CAMINHOS_SMTP_PLATAFORMA.status = '/smtp';
  void rotaStatus;
  return validado(await chamar('GET', '/smtp', { token, timeoutMs: TIMEOUTS_SMTP_MS.status }), StatusSmtpSchema);
}

export async function testarConexaoSmtpPlataforma(
  token: string,
  corpo: TestarConexaoSmtpEntrada,
): Promise<TestarConexaoSmtpResposta> {
  return validado(
    await chamar('POST', CAMINHOS_SMTP_PLATAFORMA.testarConexao, {
      token,
      corpo,
      timeoutMs: TIMEOUTS_SMTP_MS.testarConexao,
    }),
    TestarConexaoSmtpRespostaSchema,
  );
}

export async function enviarTesteSmtpPlataforma(
  token: string,
  corpo: EnviarTesteSmtpEntrada,
): Promise<EnviarTesteSmtpResposta> {
  return validado(
    await chamar('POST', CAMINHOS_SMTP_PLATAFORMA.enviarTeste, {
      token,
      corpo,
      timeoutMs: TIMEOUTS_SMTP_MS.enviarTeste,
    }),
    EnviarTesteSmtpRespostaSchema,
  );
}

export async function salvarSmtpPlataforma(token: string, corpo: ConfigSmtpEntrada): Promise<StatusSmtp> {
  return validado(
    await chamar('POST', CAMINHOS_SMTP_PLATAFORMA.salvar, {
      token,
      corpo,
      timeoutMs: TIMEOUTS_SMTP_MS.salvar,
    }),
    StatusSmtpSchema,
  );
}

export async function marcarSmtpPendentePlataforma(token: string): Promise<StatusSmtp> {
  return validado(
    await chamar('POST', CAMINHOS_SMTP_PLATAFORMA.pendente, {
      token,
      timeoutMs: TIMEOUTS_SMTP_MS.pendente,
    }),
    StatusSmtpSchema,
  );
}
