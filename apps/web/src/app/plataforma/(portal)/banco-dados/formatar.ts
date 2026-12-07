import type { BancoInspecionado, ProgressoOperacaoBanco, SituacaoBancoInspecionado } from '@macuxierp/platform-sdk';

/**
 * Formatação e helpers puros da tela `/plataforma › Banco de Dados` (Frente D, ADR 0028).
 * Horários sempre exibidos no fuso de Manaus (`America/Manaus`, UTC−4).
 */

const FMT_INTEIRO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const FMT_DECIMAL_1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const FMT_DECIMAL_2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatarInteiro(n: number): string {
  return FMT_INTEIRO.format(Math.max(0, Math.round(n)));
}

/** Formata bytes em GB/MB/KB legíveis no padrão pt-BR (ex.: `6,4 GB`, `2,18 GB`, `890 MB`). */
export function formatarBytes(bytes: number, casasGb = 2): string {
  const valor = Math.max(0, bytes);
  const gb = valor / 1024 ** 3;
  if (gb >= 1) {
    return `${(casasGb === 1 ? FMT_DECIMAL_1 : FMT_DECIMAL_2).format(gb)} GB`;
  }
  const mb = valor / 1024 ** 2;
  if (mb >= 1) {
    return `${FMT_INTEIRO.format(Math.round(mb))} MB`;
  }
  const kb = valor / 1024;
  if (kb >= 1) {
    return `${FMT_INTEIRO.format(Math.round(kb))} KB`;
  }
  return `${FMT_INTEIRO.format(valor)} B`;
}

/** Formata instante ISO UTC no padrão `DD/MM/AAAA às HH:MM (Manaus)`. */
export function formatarDataManaus(isoUtc: string): string {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return '—';
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? '';
  return `${p('day')}/${p('month')}/${p('year')} às ${p('hour')}:${p('minute')} (Manaus)`;
}

/** Formata instante do último backup no padrão curto `Backup DD/MM às HH:MM`. */
export function formatarBackupCurto(isoUtc: string | null): string {
  if (!isoUtc) return 'Sem backup registrado';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return 'Sem backup registrado';
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? '';
  return `Backup ${p('day')}/${p('month')} às ${p('hour')}:${p('minute')}`;
}

export function formatarDuracao(ms: number | undefined): string {
  if (ms === undefined || ms < 0) return '';
  const seg = Math.max(1, Math.round(ms / 1000));
  const min = Math.floor(seg / 60);
  const resto = seg % 60;
  return min > 0 ? `${min}m ${resto}s` : `${resto}s`;
}

export function rotuloPrivilegioPapel(papel: string): string {
  switch (papel) {
    case 'macuxierp_app':
    case 'macuxierp_worker':
      return 'Padrão (sem superuser / bypassrls)';
    case 'macuxierp_leitura':
      return 'Somente leitura';
    case 'macuxierp_config':
      return 'Portal Superadmin';
    default:
      return 'Restrito';
  }
}

/**
 * Extrai a versão numérica limpa do PostgreSQL, removendo sufixos de pacote de sistema operacional.
 * Ex.: `"16.14 (Ubuntu 16.14-1.pgdg22.04+1)"` → `"16.14"`; `"PostgreSQL 16.4 (Debian ...)"` → `"16.4"`.
 */
export function versaoPgCurta(versao: string | null | undefined): string {
  const limpo = (versao ?? '').trim().replace(/^PostgreSQL\s+/i, '');
  const m = limpo.match(/^(\d+(?:\.\d+)*)/);
  return m ? m[1]! : limpo || '—';
}

/** Remove o sufixo `.sql` do identificador da última migração para exibição limpa no cartão KPI. */
export function formatarMigracaoCurta(migracao: string | null | undefined): string {
  const limpo = (migracao ?? '').trim();
  if (!limpo) return '—';
  return limpo.replace(/\.sql$/i, '');
}

/** Lê `admin_usuario` opcional do servidor atual de forma segura, com fallback honesto. */
export function resolverAdminUsuarioAtual(
  servidor: { admin_usuario?: string | null } | null | undefined,
): string {
  const u = servidor?.admin_usuario?.trim();
  return u || 'Configurado na VM';
}

/** Rótulo somente leitura do certificado CA / TLS do servidor atual no Bloco 1 do popup. */
export function rotuloCertificadoAtual(servidor: { tls_ativo: boolean; tls_modo: string }): string {
  if (!servidor.tls_ativo) return 'Sem TLS';
  return servidor.tls_modo === 'verify-full'
    ? 'Certificado CA configurado (verify-full)'
    : 'TLS ativo (padrão do servidor)';
}

export type ModoCopiaServidor = 'completo' | 'limpo';

export function rotuloBotaoCopia(modo: ModoCopiaServidor): string {
  return modo === 'limpo' ? 'Criar banco limpo' : 'Copiar banco';
}

export interface FormularioDestinoBanco {
  host: string;
  porta: string;
  banco: string;
  volume_gib: string;
  admin_usuario: string;
  admin_senha: string;
  ca_pem: string;
}

/** Assinatura canônica do destino (sem a senha) usada para invalidar `operacao_id` quando o usuário edita o formulário. */
export function assinaturaDestino(f: FormularioDestinoBanco): string {
  return JSON.stringify([
    f.host.trim(),
    f.porta.trim(),
    f.banco.trim(),
    f.volume_gib.trim(),
    f.admin_usuario.trim(),
    f.ca_pem.trim(),
  ]);
}

export type SituacaoBancoExibicao =
  | SituacaoBancoInspecionado
  | 'incompleto'
  | 'preparado'
  | 'com_dados'
  | 'outro_sistema'
  | 'historico_ilegivel';

export function rotuloSituacaoBanco(situacao: SituacaoBancoExibicao): string {
  switch (situacao) {
    case 'vazio':
      return 'Vazio';
    case 'incompleto':
      return 'Incompleto';
    case 'preparado':
      return 'Preparado';
    case 'com_dados':
      return 'Com dados';
    case 'outro_sistema':
      return 'Outro sistema';
    case 'historico_ilegivel':
      return 'Histórico ilegível';
    case 'pronto':
      return 'Pronto';
    case 'com_tabelas':
      return 'Com tabelas';
    case 'rls_pendente':
      return 'RLS pendente';
    case 'inacessivel':
      return 'Inacessível';
  }
}

/** Selo só na exceção (ZERO badge verde): erros críticos em `erro`, alertas em `aviso`, estados normais em texto limpo. */
export function tomSituacaoExcecaoBanco(situacao: SituacaoBancoExibicao): 'erro' | 'aviso' | null {
  switch (situacao) {
    case 'incompleto':
    case 'historico_ilegivel':
    case 'inacessivel':
      return 'erro';
    case 'rls_pendente':
    case 'outro_sistema':
      return 'aviso';
    default:
      return null;
  }
}

/** Selo só na exceção: estados normais (`vazio`, `preparado`, `com_dados`, `pronto`, `com_tabelas`) ficam em texto limpo Grafite. */
export function ehSituacaoExcecaoBanco(situacao: SituacaoBancoExibicao): boolean {
  return tomSituacaoExcecaoBanco(situacao) !== null;
}

export function bancoTemDadosInspecionado(
  banco: (Omit<BancoInspecionado, 'situacao'> & { situacao: SituacaoBancoExibicao }) | undefined,
): boolean {
  if (!banco) return false;
  return (
    banco.tabelas_qtd > 0 ||
    banco.situacao === 'pronto' ||
    banco.situacao === 'preparado' ||
    banco.situacao === 'com_dados' ||
    banco.situacao === 'com_tabelas' ||
    banco.situacao === 'outro_sistema' ||
    banco.situacao === 'incompleto' ||
    banco.situacao === 'historico_ilegivel' ||
    banco.situacao === 'rls_pendente'
  );
}

export type ProgressoComErroWorker = Pick<ProgressoOperacaoBanco, 'erro_mensagem' | 'worker_retomado'> & {
  erro_worker?: string | null;
};

/** Formata a falha principal e eventual falha dupla ao retomar o worker (BD-04) para banner e cartão de cópia. */
export function formatarFalhaCopia(progresso: ProgressoComErroWorker): {
  erroPrincipal: string;
  erroWorker: string | null;
  mensagemToast: string;
} {
  const erroPrincipal = progresso.erro_mensagem?.trim() || 'A cópia falhou. O banco atual permanece intacto.';
  const erroWorker = progresso.erro_worker?.trim() || null;
  const mensagemToast = erroWorker
    ? `${erroPrincipal} Falha adicional ao retomar o worker: ${erroWorker}`
    : erroPrincipal;
  return { erroPrincipal, erroWorker, mensagemToast };
}

const RE_SOBRESCRITA = /sobrescrit|j[aá]\s+cont[eé]m\s+dados|DESTINO_COM_DADOS/i;

export function erroExigeSobrescrita(mensagem: string | null | undefined): boolean {
  return Boolean(mensagem && RE_SOBRESCRITA.test(mensagem));
}

export function opcoesBancosUnicos(principal: string, lista: readonly string[]): string[] {
  const vistos = new Set<string>();
  const saida: string[] = [];
  const incluir = (nome: string) => {
    const limpo = nome.trim();
    if (!limpo || vistos.has(limpo)) return;
    vistos.add(limpo);
    saida.push(limpo);
  };
  incluir(principal);
  for (const item of lista) incluir(item);
  return saida;
}

export const ORIGEM_BANCO_LIMPO = '__limpo__' as const;

export function ehOrigemBancoLimpo(origem: string): boolean {
  return origem === ORIGEM_BANCO_LIMPO;
}

/** Rótulos e modo de execução do modal unificado de `Copiar banco` (cópia completa × banco limpo). */
export function descreverModalCopia(origem: string): {
  modo: 'limpo' | 'copiar';
  titulo: string;
  rotuloConfirmar: string;
  exigeConfirmacaoForte: boolean;
} {
  if (ehOrigemBancoLimpo(origem)) {
    return {
      modo: 'limpo',
      titulo: 'Criar banco limpo',
      rotuloConfirmar: 'Confirmar banco limpo',
      exigeConfirmacaoForte: false,
    };
  }
  return {
    modo: 'copiar',
    titulo: 'Confirmar cópia',
    rotuloConfirmar: 'Confirmar cópia',
    exigeConfirmacaoForte: true,
  };
}

/**
 * Resolve o banco pré-selecionado no campo `Destino` do modal unificado:
 * 1. Prioriza sempre o banco digitado no formulário (`form.banco.trim()`);
 * 2. Se o formulário estiver vazio, só aceita `inspecao.banco_selecionado` quando a situação NÃO for `'outro_sistema'`
 *    (impede pré-selecionar por acidente um banco de outro sistema, como `macuxi` do FDV);
 * 3. Caso contrário, usa o banco atual do servidor (`servidorBanco`).
 */
export function resolverBancoPadraoModal(
  formBanco: string,
  inspecao?: {
    banco_selecionado?: string | null;
    bancos_destino?: readonly { nome: string; situacao: string }[];
  } | null,
  servidorBanco?: string | null,
): string {
  const digitado = formBanco.trim();
  if (digitado) return digitado;
  const selecionado = inspecao?.banco_selecionado?.trim();
  if (selecionado) {
    const info = inspecao?.bancos_destino?.find((b) => b.nome === selecionado);
    if (info?.situacao !== 'outro_sistema') return selecionado;
  }
  return servidorBanco?.trim() || 'macuxierp';
}

/** Formata segundos decorridos no padrão `mm:ss` para o cronômetro ao vivo da cópia. */
export function formatarCronometro(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  const min = Math.floor(total / 60);
  const seg = total % 60;
  return `${String(min).padStart(2, '0')}:${String(seg).padStart(2, '0')}`;
}

export function calcularSegundosDecorridos(iniciadaEmUtc: string | undefined, agoraMs: number): number {
  if (!iniciadaEmUtc) return 0;
  const inicioMs = Date.parse(iniciadaEmUtc);
  if (Number.isNaN(inicioMs)) return 0;
  return Math.max(0, Math.floor((agoraMs - inicioMs) / 1000));
}

export function calcularPercentualCopia(
  progresso: Pick<ProgressoOperacaoBanco, 'status' | 'etapa_atual' | 'etapas' | 'progresso_pct'>,
): number {
  if (typeof progresso.progresso_pct === 'number' && Number.isFinite(progresso.progresso_pct)) {
    return Math.max(0, Math.min(100, Math.round(progresso.progresso_pct)));
  }
  if (progresso.status === 'concluida') return 100;
  const concluidas = progresso.etapas.filter((e) => e.status === 'concluida').length;
  const ativa = progresso.etapas.some((e) => e.status === 'em_andamento') ? 10 : 0;
  return Math.max(5, Math.min(95, concluidas * 25 + ativa));
}
