/**
 * SQLSTATE das funções da 0033, da 0038 e das cargas do portal (T-0058) → erro HTTP do portal `/config` (ADR 0012 §4, ADR 0013 §2). Mensagens fixas: o texto do banco nunca
 * chega ao cliente nem ao log (pode trazer valor de coluna). O resto segue como está (ErroApi do plugin; erro de
 * programação vira 500 no handler global).
 */
import {
  CODIGO_EMAIL_ATUAL_DIVERGENTE,
  CODIGO_EMAIL_EM_USO,
  CODIGO_HIERARQUIA,
  CODIGO_ULTIMO_ADMIN_EQUIPE,
  CODIGO_SEM_ACESSO_CONFIG,
  CODIGO_TROCAR_SENHA,
  CODIGOS_ERRO_EXCLUIR_EMPRESA,
  CODIGOS_ESTADO_MUDOU_ZERAR,
  ErroApi,
  erros,
  CODIGO_EMAIL_EQUIPE_EM_USO,
  MENSAGEM_EMAIL_ATUAL_DIVERGENTE,
  MENSAGEM_EMAIL_EQUIPE_EM_USO,
  MENSAGEM_HIERARQUIA,
  MENSAGEM_SEM_ACESSO_CONFIG,
  MENSAGEM_ULTIMO_ADMIN_EQUIPE,
  MENSAGEM_SEM_CREDENCIAL_FDV,
  MENSAGENS_CARGA_PORTAL,
  MENSAGENS_EXCLUIR_EMPRESA,
  SQLSTATES_CARGA_PORTAL,
} from '@macuxierp/platform-sdk';
import { MSG_SEM_LICENCA } from '@macuxierp/integracao-fdv/contracts';

/** SQLSTATE próprio da 0033: sessão de superadmin inválida (revogada, vencida, ociosa, inativa ou troca pendente). */
export const SQLSTATE_SESSAO_INVALIDA = 'MXS01';
/** SQLSTATE próprios da 0038 (ADR 0013 §2, "Erros novos das funções"): sem credencial ativa, troca otimista, estado mudou. */
const SQLSTATE_SEM_CREDENCIAL_FDV = 'MXI01';
const SQLSTATE_CREDENCIAL_MUDOU = 'MXI02';
const SQLSTATE_ESTADO_MUDOU = 'MXI03';
/** SQLSTATE da 0039: escrita do portal em empresa fora de `ativo` ou sem o módulo `integracao-fdv` (ADR 0013 §2, emenda). */
const SQLSTATE_SEM_LICENCA_FDV = 'MXI04';

/**
 * SQLSTATE próprios da 0076 (45 A, ADR 0012 §1-A), da `superadmin_abrir_sessao_pelo_bko`: o usuário do BKO com troca de
 * senha pendente e o usuário sem um superadmin válido com o mesmo e-mail.
 */
const SQLSTATE_BKO_TROCA_PENDENTE = 'MXS11';
const SQLSTATE_SEM_ACESSO_CONFIG = 'MXS12';

/** Os dois SQLSTATE da 0076 → 403 com mensagem fixa; `null` para qualquer outro erro (segue como está). */
export function erroEntrarPeloBko(e: unknown): ErroApi | null {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === SQLSTATE_BKO_TROCA_PENDENTE) return new ErroApi(403, CODIGO_TROCAR_SENHA, MENSAGEM_TROCAR_SENHA_BKO);
  if (code === SQLSTATE_SEM_ACESSO_CONFIG) return new ErroApi(403, CODIGO_SEM_ACESSO_CONFIG, MENSAGEM_SEM_ACESSO_CONFIG);
  return null;
}

/**
 * SQLSTATE próprios da 0093 (T-0140-B, banco-dados): o ator `consulta_equipe` numa função só de Administrador (MXS13,
 * também nas funções de Empresas e Integrações), o último administrador ativo (MXS14) e o e-mail (normalizado) já usado
 * por outra conta de plataforma (MXS15).
 */
export const SQLSTATES_EQUIPE = Object.freeze({ semPermissao: 'MXS13', ultimoAdmin: 'MXS14', emailEmUso: 'MXS15', hierarquia: 'MXS16', emailAtualDivergente: 'MXS17' });

/**
 * O DETAIL do 23514 das funções da 0110 (T-0165) que passa a `detalhes.codigo` do 422 (lista fechada; qualquer outro
 * texto do banco fica de fora).
 */
export const CODIGOS_REGRA_0110: ReadonlySet<string> = new Set([
  'perfil_invalido',
  'email_invalido',
  'hmac_invalido',
  'hash_invalido',
  'alvo_inativo',
  'permissao_invalida',
  'par_travado',
  'conta_permanente',
  'email_recuperacao_invalido',
]);
const MENSAGENS_REGRA_0110: Readonly<Record<string, string>> = Object.freeze({
  conta_permanente: 'Esta conta é permanente e não pode ser inativada, excluída ou ter o e-mail alterado.',
  email_recuperacao_invalido: 'Informe um e-mail de recuperação válido e diferente do e-mail de acesso.',
});
/** Índice único do e-mail da equipe (0033): `email WHERE deleted_at IS NULL`, numa corrida da criação. */
const INDICE_EMAIL_EQUIPE = 'superadmin_email_uq';

const erroEmailEquipe = () =>
  new ErroApi(409, 'CONFLITO', MENSAGEM_EMAIL_EQUIPE_EM_USO, { email: MENSAGEM_EMAIL_EQUIPE_EM_USO }, { codigo: CODIGO_EMAIL_EQUIPE_EM_USO });

/** Índice único do e-mail no sistema todo (0079, ADR 0021 §8.2): `lower(btrim(email)) WHERE deleted_at IS NULL`. */
const INDICE_EMAIL_GLOBAL = 'usuario_email_global_uq';

/**
 * O 23505 do e-mail já usado em outra empresa (0079): o `exigir_email_livre` (mensagem fixa `email_em_uso`, sem o e-mail)
 * ou o índice `usuario_email_global_uq` numa corrida. A mensagem do banco só é comparada, nunca repassada.
 */
function emailEmUso(e: unknown): boolean {
  const x = e as { constraint?: unknown; message?: unknown };
  return x.constraint === INDICE_EMAIL_GLOBAL || x.message === CODIGO_EMAIL_EM_USO;
}

const MENSAGEM_TROCAR_SENHA_BKO = 'Troque a sua senha antes de abrir a Configuração.';
const MENSAGEM_CREDENCIAL_MUDOU = 'A credencial mudou; recarregue a página.';
const MENSAGEM_ESTADO_MUDOU = 'O estado mudou; recarregue a página.';
/** Texto do bloqueio por motivo (36 A, RD-2324): sem motivo conhecido, vale o da licença do ERP, do catálogo da integração (RD-2340). */
const MENSAGEM_EMPRESA_INATIVA_FDV = 'A empresa precisa estar ativa.';

/**
 * O DETAIL do `MXI03` traz o código do domain (`portal_carga_completa` e `portal_retomar` da 0038; o zerar: `lote_em_voo`).
 * Só estes passam a `detalhes.codigo`; qualquer outro texto do banco fica de fora.
 */
const CODIGOS_ESTADO_MUDOU: ReadonlySet<string> = new Set(['entidade_desabilitada', 'lote_em_voo', 'sem_pausa']);
/**
 * O DETAIL do `MXI04` (0039) e do `MXC04` (`cadastros.portal_carga_iniciar`, T-0058) traz o motivo; só estes dois passam
 * a `detalhes.codigo`.
 */
const CODIGOS_SEM_LICENCA: ReadonlySet<string> = new Set(['empresa_inativa', 'modulo_desligado']);

/**
 * `MXC03` do "Zerar dados" (`cadastros.portal_zerar`, 0043, RN-CAD-10): o estado mudou entre o plano e o efeito. O DETAIL
 * passa a `detalhes.codigo` só pela lista fechada do SDK (`CODIGOS_ESTADO_MUDOU_ZERAR`); outro texto do banco fica de fora.
 */
const SQLSTATE_ZERAR_ESTADO_MUDOU = 'MXC03';
const CODIGOS_ZERAR_ESTADO_MUDOU: ReadonlySet<string> = new Set(CODIGOS_ESTADO_MUDOU_ZERAR);

function codigoDoDetalhe(e: unknown, permitidos: ReadonlySet<string>): { codigo: string } | undefined {
  const detalhe = (e as { detail?: unknown }).detail;
  return typeof detalhe === 'string' && permitidos.has(detalhe) ? { codigo: detalhe } : undefined;
}

export function erroDaPlataforma(e: unknown): unknown {
  if (e instanceof ErroApi) return e;
  switch ((e as { code?: unknown } | null)?.code) {
    case SQLSTATE_SESSAO_INVALIDA:
      return erros.naoAutenticado();
    case SQLSTATE_SEM_CREDENCIAL_FDV:
      return erros.conflito(MENSAGEM_SEM_CREDENCIAL_FDV);
    case SQLSTATE_CREDENCIAL_MUDOU:
      return erros.conflito(MENSAGEM_CREDENCIAL_MUDOU);
    case SQLSTATE_ESTADO_MUDOU:
      return new ErroApi(409, 'CONFLITO', MENSAGEM_ESTADO_MUDOU, undefined, codigoDoDetalhe(e, CODIGOS_ESTADO_MUDOU));
    case SQLSTATE_SEM_LICENCA_FDV: {
      const motivo = codigoDoDetalhe(e, CODIGOS_SEM_LICENCA);
      const texto = motivo?.codigo === 'empresa_inativa' ? MENSAGEM_EMPRESA_INATIVA_FDV : MSG_SEM_LICENCA;
      return new ErroApi(422, 'RN-CORE-02', texto, undefined, motivo);
    }
    // Cargas do portal (T-0058, ADR 0013, adendo de 23/11/2026). MXC01: código fixo do contrato
    // (`CODIGOS_DETALHE_CARGA_PORTAL`), nunca o DETAIL do banco; MXC04: o DETAIL só pela lista fechada, como o MXI04.
    case SQLSTATES_CARGA_PORTAL.cargaEmAndamento:
      return new ErroApi(409, 'CONFLITO', MENSAGENS_CARGA_PORTAL.cargaEmAndamento, undefined, { codigo: 'carga_em_andamento' });
    case SQLSTATE_ZERAR_ESTADO_MUDOU:
      return new ErroApi(409, 'CONFLITO', MENSAGENS_CARGA_PORTAL.estadoMudouZerar, undefined, codigoDoDetalhe(e, CODIGOS_ZERAR_ESTADO_MUDOU));
    case SQLSTATES_CARGA_PORTAL.semLicenca:
      return new ErroApi(422, 'RN-CORE-02', MENSAGENS_CARGA_PORTAL.semLicenca, undefined, codigoDoDetalhe(e, CODIGOS_SEM_LICENCA));
    // Gestão da equipe (0093, T-0140-B): mensagens fixas do SDK, nunca o texto do banco.
    case SQLSTATES_EQUIPE.ultimoAdmin:
      return new ErroApi(409, CODIGO_ULTIMO_ADMIN_EQUIPE, MENSAGEM_ULTIMO_ADMIN_EQUIPE);
    case SQLSTATES_EQUIPE.emailEmUso:
      return erroEmailEquipe();
    case SQLSTATES_EQUIPE.semPermissao:
      return erros.perfilSemPermissao();
    // T-0165 (0110): a trava fixa da hierarquia (RN-CORE-53 e 54) e o e-mail que mudou entre a leitura e a escrita.
    case SQLSTATES_EQUIPE.hierarquia:
      return new ErroApi(403, CODIGO_HIERARQUIA, MENSAGEM_HIERARQUIA);
    case SQLSTATES_EQUIPE.emailAtualDivergente:
      return new ErroApi(409, 'CONFLITO', MENSAGEM_EMAIL_ATUAL_DIVERGENTE, undefined, { codigo: CODIGO_EMAIL_ATUAL_DIVERGENTE });
    case 'MXA10': // 0140: tentar ativar provedor de IA sem chave cadastrada
      return new ErroApi(422, 'IA_SEM_CHAVE', 'Cadastre a chave de API antes de ativar o provedor.');
    case 'P0002': // no_data_found: empresa ou administrador inexistente
      return erros.naoEncontrado('Registro');
    case '23505': // unique_violation: empresa que já tem administrador, slug ou e-mail em uso
      // ADR 0021 §1 e §8.4: o e-mail repetido em qualquer empresa (o índice da 0079, numa corrida) tem o texto do SDK
      if (emailEmUso(e)) return erros.emailEmUso();
      if ((e as { constraint?: unknown }).constraint === INDICE_EMAIL_EQUIPE) return erroEmailEquipe();
      return erros.conflito('Conflito com um registro existente');
    case '22023': {
      const hint = (e as { hint?: unknown }).hint;
      const detalheBruto = (e as { detail?: unknown }).detail;
      let detalheJson: unknown;
      if (typeof detalheBruto === 'string') {
        try {
          detalheJson = JSON.parse(detalheBruto);
        } catch {
          detalheJson = undefined;
        }
      }
      if (hint === 'LICENCAS_ESGOTADAS') {
        const d = (detalheJson ?? {}) as { item?: 'usuarios' | 'filiais_emissoras'; contratado?: number; em_uso?: number };
        const rotulo = d.item === 'filiais_emissoras' ? 'filial emissora' : 'usuário';
        return new ErroApi(
          422,
          'LICENCAS_ESGOTADAS',
          `O plano da empresa não tem mais licenças de ${rotulo}. Fale com a Macuxi para ampliar.`,
          undefined,
          typeof d.contratado === 'number' && typeof d.em_uso === 'number'
            ? { item: d.item ?? 'usuarios', contratado: d.contratado, em_uso: d.em_uso }
            : undefined,
        );
      }
      if (hint === 'TESTE_VENCIDO') {
        return new ErroApi(422, 'TESTE_VENCIDO', 'O período de teste terminou. Fale com a Macuxi para continuar cadastrando.');
      }
      if (hint === 'PLANO_ABAIXO_DO_USO') {
        return new ErroApi(
          422,
          'PLANO_ABAIXO_DO_USO',
          'O plano escolhido não comporta o uso atual da empresa.',
          undefined,
          Array.isArray(detalheJson) ? { itens: detalheJson } : undefined,
        );
      }
      if (hint === 'PLANO_INATIVO') {
        return new ErroApi(422, 'PLANO_INATIVO', 'O plano escolhido não está mais ativo.');
      }
      if (hint === 'ADICIONAL_NAO_VENDIDO') {
        return new ErroApi(422, 'ADICIONAL_NAO_VENDIDO', 'O adicional informado não está disponível neste plano.');
      }
      if (hint === 'ADICIONAL_NAO_CONTRATADO') {
        return new ErroApi(422, 'ADICIONAL_NAO_CONTRATADO', 'A integração com o Macuxi FDV não está no plano desta empresa.');
      }
      if (hint === 'CODIGO_REUSADO') {
        return new ErroApi(401, 'NAO_AUTENTICADO', 'Código inválido.');
      }
      if (hint === 'TOTP_JA_ATIVO') {
        return new ErroApi(409, 'TOTP_JA_ATIVO', 'O autenticador já está ativo nesta conta.');
      }
      if (hint === 'SEGREDO_PENDENTE_AUSENTE') {
        return new ErroApi(422, 'SEGREDO_PENDENTE_AUSENTE', 'Inicie o cadastro do autenticador antes de ativar.');
      }
      if (hint === CODIGOS_ERRO_EXCLUIR_EMPRESA.producaoFiscal) {
        return new ErroApi(422, CODIGOS_ERRO_EXCLUIR_EMPRESA.producaoFiscal, MENSAGENS_EXCLUIR_EMPRESA.producaoFiscal);
      }
      if (hint === CODIGOS_ERRO_EXCLUIR_EMPRESA.empresaSistema) {
        return new ErroApi(422, CODIGOS_ERRO_EXCLUIR_EMPRESA.empresaSistema, MENSAGENS_EXCLUIR_EMPRESA.empresaSistema);
      }
      if (hint === CODIGOS_ERRO_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido) {
        return new ErroApi(
          400,
          CODIGOS_ERRO_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido,
          MENSAGENS_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido,
          { codigo_confirmacao: MENSAGENS_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido },
        );
      }
      return new ErroApi(422, 'REGRA_PLATAFORMA', 'Pedido recusado pelas regras da plataforma');
    }
    // check_violation: slug reservado, fuso, situação, motivo, módulos, core desligado, senha que mudou (0033); na 0038,
    // cadastro fora da F2 ou repetido, limite fora de 1 a 5.000, chave cifrada ausente e evento de carga inicial fora do
    // formato (empresa fora de `ativo` e módulo desligado saem como MXI04 desde a 0039).
    // Na 0110 (T-0165), o DETAIL diz o motivo (lista fechada `CODIGOS_REGRA_0110`, em `detalhes.codigo`).
    case '23514': {
      const detalhe = codigoDoDetalhe(e, CODIGOS_REGRA_0110);
      const mensagem = (detalhe?.codigo && MENSAGENS_REGRA_0110[detalhe.codigo]) || 'Pedido recusado pelas regras da plataforma';
      return new ErroApi(422, 'REGRA_PLATAFORMA', mensagem, undefined, detalhe);
    }
    default:
      return e;
  }
}
