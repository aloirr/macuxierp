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

export function rotuloSituacaoBanco(situacao: SituacaoBancoInspecionado): string {
  switch (situacao) {
    case 'vazio':
      return 'Vazio';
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

/** Selo só na exceção: estados normais (`vazio`, `pronto`, `com_tabelas`) ficam em texto limpo Grafite. */
export function ehSituacaoExcecaoBanco(situacao: SituacaoBancoInspecionado): boolean {
  return situacao === 'rls_pendente' || situacao === 'inacessivel';
}

export function bancoTemDadosInspecionado(banco: BancoInspecionado | undefined): boolean {
  if (!banco) return false;
  return banco.tabelas_qtd > 0 || banco.situacao === 'pronto' || banco.situacao === 'com_tabelas' || banco.situacao === 'rls_pendente';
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
