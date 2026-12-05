import type { FichaAssinatura, LicencaModuloPlataforma, ManifestoModulo, ModuloId, Perfil } from '@macuxierp/platform-sdk';
import { MODULOS, MODULOS_BASE } from '@macuxierp/platform-sdk';
import { NOMES_MODULOS } from '@/lib/nomes-modulos';

/**
 * Modelo puro da tela de Licenças (Superadmin e BKO — Tabela Padrão Modelo 1, SYS-07).
 * - Selo só na exceção: `regular` é texto limpo; `no_limite` (aviso), `excedida` (erro), `vencida` (erro) e `inativa` (neutro) usam selo.
 * - Zero dados inventados: contagens de usuários, contratadas e validades vêm exclusivamente da API real.
 */
export type SituacaoLicencaLinha = 'regular' | 'no_limite' | 'excedida' | 'vencida' | 'inativa';

export interface LinhaLicencaTela {
  modulo: ModuloId;
  nome: string;
  ativo: boolean;
  validoAte: string | null | undefined;
  usuariosEmUso: number | null;
  contratadas: number | null;
  situacao: SituacaoLicencaLinha;
  pendente?: boolean;
}

export interface UsuarioResumoLicenca {
  perfil: Perfil;
  situacao: string;
  isencao_licenca?: string | null;
}

/** Módulos exibidos/gerenciáveis na tela de Licenças (exclui o `core`, base obrigatória). */
export const MODULOS_LICENCIADOS: readonly ModuloId[] = MODULOS.filter((m) => !MODULOS_BASE.includes(m));

/** Nome amigável do módulo na tela de Licenças. */
export const nomeModuloLicenca = (m: ModuloId): string => (m === 'core' ? 'Core' : NOMES_MODULOS[m]);

/**
 * Conta usuários ativos (não inativos) cujo perfil tem acesso ao módulo segundo o manifesto real.
 * Se a lista de usuários não estiver disponível (`null`), retorna `null` (exibido como `—`).
 */
export function contarUsuariosDoModulo(
  modulo: ModuloId,
  usuarios: readonly UsuarioResumoLicenca[] | null,
  manifestos: readonly Pick<ManifestoModulo, 'id' | 'perfis'>[],
): number | null {
  if (usuarios === null) return null;
  const manifesto = manifestos.find((m) => m.id === modulo);
  if (!manifesto) return null;
  const perfis = new Set<Perfil>(manifesto.perfis);
  return usuarios.filter((u) => u.situacao !== 'inativo' && perfis.has(u.perfil)).length;
}

/** Calcula a situação da linha conforme SYS-07 (selo só na exceção). */
export function calcularSituacaoLicenca(entrada: {
  ativo: boolean;
  vencida: boolean;
  testeVencido: boolean;
  usuariosEmUso: number | null;
  contratadas: number | null;
}): SituacaoLicencaLinha {
  if (!entrada.ativo) return 'inativa';
  if (entrada.vencida) return 'vencida';
  if (entrada.testeVencido) return 'excedida';
  if (entrada.contratadas !== null && entrada.usuariosEmUso !== null) {
    if (entrada.usuariosEmUso > entrada.contratadas) return 'excedida';
    if (entrada.usuariosEmUso === entrada.contratadas) return 'no_limite';
  }
  return 'regular';
}

export const ROTULO_SITUACAO_LINHA: Readonly<Record<SituacaoLicencaLinha, string>> = {
  regular: 'Regular',
  no_limite: 'No limite',
  excedida: 'Excedida',
  vencida: 'Vencida',
  inativa: 'Inativa',
};

export const CLASSE_SELO_SITUACAO: Readonly<Record<Exclude<SituacaoLicencaLinha, 'regular'>, string>> = {
  no_limite: 'selo-aviso',
  excedida: 'selo-erro',
  vencida: 'selo-aviso',
  inativa: 'selo-inativo',
};

export function formatarUsuariosModulo(qtd: number | null): string {
  if (qtd === null) return '—';
  return qtd === 1 ? '1 usuário' : `${qtd} usuários`;
}

export function formatarContratadas(contratadas: number | null): string {
  return contratadas === null ? 'Ilimitado' : String(contratadas);
}

/** Confere se uma data `valido_ate` já venceu em relação a `agora`. */
export function licencaVencida(validoAte: string | null | undefined, agora: Date = new Date()): boolean {
  if (!validoAte) return false;
  const ts = Date.parse(validoAte);
  return Number.isFinite(ts) && ts <= agora.getTime();
}

/**
 * Monta as linhas iniciais do Superadmin a partir dos dados reais de `empresa.modulos`, `usuarios` e `assinatura`.
 * Mostra os módulos ativos e os módulos marcados com alteração pendente (não salva).
 */
export function montarLinhasPlataforma(entrada: {
  modulosSalvos: readonly LicencaModuloPlataforma[];
  marcados: ReadonlySet<ModuloId>;
  usuarios: readonly UsuarioResumoLicenca[] | null;
  assinatura: FichaAssinatura | null;
  manifestos: readonly Pick<ManifestoModulo, 'id' | 'perfis'>[];
  agora?: Date;
}): LinhaLicencaTela[] {
  const agora = entrada.agora ?? new Date();
  const contratadas = entrada.assinatura?.usuarios.contratado ?? null;
  const testeVencido = entrada.assinatura?.teste_vencido === true;
  const emUsoAssinatura = entrada.assinatura?.usuarios.em_uso ?? null;
  const mapaSalvos = new Map(entrada.modulosSalvos.map((m) => [m.modulo, m]));

  return MODULOS_LICENCIADOS.flatMap((modulo): LinhaLicencaTela[] => {
    const salvo = mapaSalvos.get(modulo);
    const ativoSalvo = salvo?.ativo === true;
    const ativoAtual = entrada.marcados.has(modulo);
    const pendente = ativoSalvo !== ativoAtual;
    if (!ativoAtual && !pendente) return [];
    const validoAte = salvo?.valido_ate ?? null;
    const vencida = ativoAtual && licencaVencida(validoAte, agora);
    const usuariosModulo = contarUsuariosDoModulo(modulo, entrada.usuarios, entrada.manifestos);
    const usuariosReferencia = usuariosModulo ?? emUsoAssinatura;
    const situacao = calcularSituacaoLicenca({
      ativo: ativoAtual,
      vencida,
      testeVencido,
      usuariosEmUso: emUsoAssinatura ?? usuariosReferencia,
      contratadas,
    });
    return [
      {
        modulo,
        nome: nomeModuloLicenca(modulo),
        ativo: ativoAtual,
        validoAte,
        usuariosEmUso: usuariosReferencia,
        contratadas,
        situacao,
        pendente,
      },
    ];
  });
}

/** Monta as linhas somente leitura do BKO a partir de `/v1/core/licencas` (ou `eu.modulos`) e `/v1/core/assinatura`. */
export function montarLinhasBko(entrada: {
  licencas: readonly { modulo: ModuloId; ativo: boolean; validoAte: string | null | undefined }[];
  assinatura: FichaAssinatura | null;
  agora?: Date;
}): LinhaLicencaTela[] {
  const agora = entrada.agora ?? new Date();
  const contratadas = entrada.assinatura?.usuarios.contratado ?? null;
  const emUso = entrada.assinatura?.usuarios.em_uso ?? null;
  const testeVencido = entrada.assinatura?.teste_vencido === true;

  return entrada.licencas.map((l) => {
    const vencida = l.ativo && licencaVencida(l.validoAte, agora);
    const situacao = calcularSituacaoLicenca({
      ativo: l.ativo,
      vencida,
      testeVencido,
      usuariosEmUso: emUso,
      contratadas,
    });
    return {
      modulo: l.modulo,
      nome: nomeModuloLicenca(l.modulo),
      ativo: l.ativo,
      validoAte: l.validoAte,
      usuariosEmUso: emUso,
      contratadas,
      situacao,
    };
  });
}
