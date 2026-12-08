'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { paginaDe, pode } from '@macuxierp/platform-sdk';
import { CarteiraAcrescentar, CarteiraResultado, CarteiraResumo, CarteiraRetirar, ListaCarteira, ListaMovimentosCarteira } from '@macuxierp/cadastros/contracts';
import { ListaUsuariosResumo } from '@macuxierp/core/contracts';
import { ApiIndisponivel, DadosInvalidos, NaoAutenticado, SemPermissao, buscarRegistro, escreverJson, getValidado, textoSemPermissao } from '@/lib/api';
import { SESSAO_EXPIRADA, escritaPermitida, leituraPermitida, resultadoDaResposta, type ResultadoEscrita } from '@/lib/descritor/escrita';
import type { Opcao } from '@/lib/descritor/fontes';
import { opcoesComUsados } from '@/lib/descritor/opcoes-servidor';
import type { ValoresFormulario } from '@/lib/descritor/tipos';
import { MANIFESTOS } from '@/lib/manifestos';
import { EDITAR_CLIENTE } from '@/lib/telas/cadastros';
import { caminhoEscrita, consultaCarteira, consultaClientesParaAcrescentar, consultaHistorico, consultaResumo, consultaVendedores, idValido } from '@/lib/carteira-api';
import type { MovimentoDeEscrita } from '@/lib/carteira';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { SEM_PERMISSAO, SEM_RESPOSTA } from '@/lib/textos';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';

/**
 * Leituras e escritas da página Parâmetros › Carteira (T-0152, PR 10b; contrato da T-0151). Cada ação passa pelas barreiras do shell (sessão, licença
 * do módulo e perfil no manifesto, só os caminhos literais abaixo) e chama a API com o token do cookie httpOnly. A API revalida perfil,
 * tenant, licença e o escopo da equipe (RN-CAD-21, RN-CORE-47): o 403 dela chega à tela como veio, sem filtro no cliente. Nada vai a log.
 */
export type Leitura<T> = { ok: true; dados: T } | { ok: false; mensagem: string };

const TEXTO_BUSCA_INVALIDA = 'Confira a busca e tente de novo.';

/** Sessão, licença do módulo e perfil no manifesto (só a primeira barreira: a API revalida), e o token do cookie httpOnly. */
async function liberar(modulo: 'core' | 'cadastros'): Promise<{ ok: true; acesso: string } | { ok: false; mensagem: string }> {
  const { eu } = await contexto();
  if (!leituraPermitida(`/v1/${modulo}/carteira`, eu, MANIFESTOS)) return { ok: false, mensagem: SEM_PERMISSAO };
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  return acesso ? { ok: true, acesso } : { ok: false, mensagem: SESSAO_EXPIRADA };
}

/** Roda a leitura com o token e traduz as falhas da API em texto para a tela (o 403 leva a mensagem da própria rota). */
async function lido<T>(modulo: 'core' | 'cadastros', buscar: (acesso: string) => Promise<T>): Promise<Leitura<T>> {
  const l = await liberar(modulo);
  if (!l.ok) return l;
  try {
    return { ok: true, dados: await buscar(l.acesso) };
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof SemPermissao) return { ok: false, mensagem: textoSemPermissao(e, 'Seu perfil não pode ver esta carteira.') };
    if (e instanceof DadosInvalidos) return { ok: false, mensagem: TEXTO_BUSCA_INVALIDA };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    throw e;
  }
}

const NAO_RECONHECIDO = { ok: false, mensagem: 'Pedido não reconhecido.' } as const;

/** Busca de vendedor (`GET /v1/core/usuarios/resumo?perfil=vendedor&busca=`): qualquer vendedor da visão de quem pergunta, inclusive sem acesso ao sistema. */
export async function lerVendedores(busca: string): Promise<Leitura<z.infer<typeof ListaUsuariosResumo>>> {
  if (typeof busca !== 'string') return NAO_RECONHECIDO;
  return lido('core', (acesso) => getValidado(`/v1/core/usuarios/resumo?${consultaVendedores(busca)}`, ListaUsuariosResumo, acesso, 'vendedores', true));
}

export async function lerClientesDaCarteira(p: { usuario_id: string; busca?: string; cursor?: string }): Promise<Leitura<z.infer<typeof ListaCarteira>>> {
  if (!idValido(p?.usuario_id)) return NAO_RECONHECIDO;
  const q = consultaCarteira({ busca: typeof p.busca === 'string' ? p.busca : '', cursor: p.cursor });
  return lido('cadastros', (acesso) => getValidado(`/v1/cadastros/carteira/${p.usuario_id}?${q}`, ListaCarteira, acesso, 'carteira', true));
}

export async function lerResumoDaCarteira(p: { usuario_id: string; busca?: string }): Promise<Leitura<z.infer<typeof CarteiraResumo>>> {
  if (!idValido(p?.usuario_id)) return NAO_RECONHECIDO;
  const q = consultaResumo(typeof p.busca === 'string' ? p.busca : '');
  return lido('cadastros', (acesso) => getValidado(`/v1/cadastros/carteira/${p.usuario_id}/resumo${q}`, CarteiraResumo, acesso, 'resumo da carteira', true));
}

export async function lerHistoricoDaCarteira(p: { usuario_id: string; cursor?: string }): Promise<Leitura<z.infer<typeof ListaMovimentosCarteira>>> {
  if (!idValido(p?.usuario_id)) return NAO_RECONHECIDO;
  const q = consultaHistorico(p.cursor);
  return lido('cadastros', (acesso) => getValidado(`/v1/cadastros/carteira/${p.usuario_id}/historico?${q}`, ListaMovimentosCarteira, acesso, 'histórico da carteira', true));
}

/** O mínimo de cada cliente para a janela "Acrescentar" (razão social, nome fantasia, CNPJ e se já tem vendedor); o resto do cadastro não sobe. */
const ClienteDaBusca = z.object({
  id: z.string().uuid(),
  razao_social: z.string(),
  nome_fantasia: z.string().nullish(),
  tipo_pessoa: z.enum(['PJ', 'PF']).optional(),
  documento: z.string().optional(),
  vendedor_id: z.string().uuid().nullish(),
});
export interface ClienteBuscado { id: string; nome: string; documento: string | null; comVendedor: boolean }

export async function lerClientesParaAcrescentar(busca: string): Promise<Leitura<ClienteBuscado[]>> {
  if (typeof busca !== 'string' || busca.trim().length < 2) return { ok: true, dados: [] };
  const r = await lido('cadastros', (acesso) => getValidado(`/v1/cadastros/clientes?${consultaClientesParaAcrescentar(busca)}`, paginaDe(ClienteDaBusca), acesso, 'clientes', true));
  if (!r.ok) return r;
  // CPF não sobe (LGPD): só o CNPJ de pessoa jurídica.
  return { ok: true, dados: r.dados.itens.map((c) => ({ id: c.id, nome: c.nome_fantasia?.trim() || c.razao_social, documento: c.tipo_pessoa === 'PJ' && c.documento ? c.documento : null, comVendedor: Boolean(c.vendedor_id) })) };
}

export interface PedidoMovimento {
  movimento: MovimentoDeEscrita;
  /** O vendedor dono da carteira (`:usuario_id` da rota). */
  usuario_id: string;
  corpo: unknown;
  idempotencia: string;
}
export type ResultadoMovimento = ResultadoEscrita & { quantidade?: number };

const CORPO: Record<MovimentoDeEscrita, z.ZodTypeAny> = { acrescentar: CarteiraAcrescentar, retirar: CarteiraRetirar };

/**
 * Acrescentar ou retirar (`POST /v1/cadastros/carteira/:usuario_id/<movimento>`, `Idempotency-Key` obrigatória). A transferência é da janela reutilizável da T-0151 (`components/carteira`). Barreiras do shell: movimento e id
 * conhecidos, corpo no contrato, perfil com `cadastros.carteira.transferir`, licença do cadastros. Fora da equipe a API devolve 403 e a mensagem dela vai à tela.
 */
export async function mexerNaCarteira(p: PedidoMovimento): Promise<ResultadoMovimento> {
  if (!(p?.movimento in CORPO) || !idValido(p.usuario_id) || typeof p.idempotencia !== 'string' || p.idempotencia.length < 8 || p.idempotencia.length > 100) return { ok: false, mensagem: 'Ação não reconhecida.' };
  const corpo = CORPO[p.movimento]!.safeParse(p.corpo);
  if (!corpo.success) return { ok: false, mensagem: 'Confira os clientes escolhidos e tente de novo.' };
  const { eu } = await contexto();
  const caminho = caminhoEscrita(p.movimento, p.usuario_id);
  if (!pode(eu.usuario.perfil, 'cadastros.carteira.transferir') || !escritaPermitida('POST', caminho, eu, MANIFESTOS)) return { ok: false, mensagem: SEM_PERMISSAO };
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, mensagem: SESSAO_EXPIRADA };
  try {
    const r = await escreverJson('POST', caminho, corpo.data, acesso, { idempotencia: p.idempotencia });
    const resultado = resultadoDaResposta(r.status, r.ok, r.corpo);
    const qtd = r.ok ? CarteiraResultado.safeParse(r.corpo) : null;
    return qtd?.success ? { ...resultado, quantidade: qtd.data.quantidade } : resultado;
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    throw e;
  }
}

export interface ClienteParaEdicaoCarteira {
  id: string;
  valores: ValoresFormulario;
  original: unknown;
  opcoes: Readonly<Record<string, readonly Opcao[]>>;
  falhou: boolean;
}

/**
 * ERP-UI-07: carrega o cliente e as opções de cadastro para o popup de edição dentro de Parâmetros › Carteira,
 * sem sair da tela nem desmontar vendedor/busca/seleção. Respeita licença, perfil (`cadastros.cliente.editar`) e permissões por campo.
 */
export async function lerClienteParaEdicaoNaCarteira(id: string): Promise<Leitura<ClienteParaEdicaoCarteira>> {
  if (!idValido(id)) return NAO_RECONHECIDO;
  const { eu } = await contexto();
  const perfil = eu.usuario.perfil;
  if (!pode(perfil, 'cadastros.cliente.editar') || !leituraPermitida('/v1/cadastros/clientes', eu, MANIFESTOS)) {
    return { ok: false, mensagem: SEM_PERMISSAO };
  }
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, mensagem: SESSAO_EXPIRADA };
  try {
    const dados = await buscarRegistro(`/v1/cadastros/clientes/${id}`, z.unknown(), acesso, 'cliente');
    if (dados === null) return { ok: false, mensagem: 'Registro não encontrado.' };
    if (!EDITAR_CLIENTE.edicao) return { ok: false, mensagem: 'Formulário não encontrado.' };
    const aberto = EDITAR_CLIENTE.edicao.abrir(dados);
    const camposCadastro = (EDITAR_CLIENTE.camposDoPerfil?.(perfil) ?? EDITAR_CLIENTE.campos).filter((c) => c.tipo === 'cadastro' && c.fonte);
    const listas = await Promise.all(
      camposCadastro.map((c) => {
        const valorGravado = aberto.valores[c.nome];
        const usados = typeof valorGravado === 'string' && valorGravado !== '' ? [valorGravado] : [];
        return opcoesComUsados(c.fonte ?? '', usados, acesso, perfil);
      }),
    );
    const opcoes = Object.fromEntries(camposCadastro.map((c, i) => [c.nome, listas[i]?.opcoes ?? []]));
    const falhou = listas.some((l) => l.falhou);
    return {
      ok: true,
      dados: { id, valores: aberto.valores, original: aberto.original, opcoes, falhou },
    };
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof SemPermissao) return { ok: false, mensagem: textoSemPermissao(e, SEM_PERMISSAO) };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    throw e;
  }
}
