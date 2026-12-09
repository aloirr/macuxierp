import {
  ConcluirSetupEntradaSchema,
  DestinoBancoEntrada,
  type ConcluirSetupEntrada,
  type EstadoSetup,
  type StatusSmtp,
} from '@macuxierp/platform-sdk';

export interface FormularioBancoSetup {
  host: string;
  porta: string;
  banco: string;
  volume_gib: string;
  admin_usuario: string;
  admin_senha: string;
  ca_pem: string;
}

export interface FormularioSuperadminSetup {
  nome: string;
  email: string;
  senha: string;
}

export type EstadoEtapaVisual = 'pendente' | 'ativa' | 'feita' | 'erro';

export interface EtapasBancoVisual {
  conectar: EstadoEtapaVisual;
  preparar: EstadoEtapaVisual;
  validar: EstadoEtapaVisual;
  ativar: EstadoEtapaVisual;
}

/** Formulário de banco no setup sem presets não autorizados (apenas valores já ativos no resumo, se houver). */
export function criarFormularioBancoSetupInicial(estado: EstadoSetup): FormularioBancoSetup {
  return {
    host: estado.banco_resumo?.host ?? '',
    porta: estado.banco_resumo?.porta !== undefined ? String(estado.banco_resumo.porta) : '',
    banco: estado.banco_resumo?.banco ?? '',
    volume_gib: '',
    admin_usuario: '',
    admin_senha: '',
    ca_pem: '',
  };
}

/** Status SMTP fallback quando `smtp_resumo` ainda não veio preenchido no `/v1/setup/estado`. */
export function statusSmtpInicialDoSetup(estado: EstadoSetup): StatusSmtp {
  if (estado.smtp_resumo) return estado.smtp_resumo;
  return {
    status: estado.etapas.smtp,
    tem_senha: false,
    escopo: 'produto',
  };
}

/** Conta etapas concluídas do painel de 3 cartões (Banco, SMTP, 1º Superadmin). */
export function contarEtapasProntas(estado: EstadoSetup): number {
  let n = 0;
  if (estado.etapas.banco === 'ativo') n += 1;
  if (estado.etapas.smtp === 'ativo') n += 1;
  if (estado.etapas.superadmin === 'concluido') n += 1;
  return n;
}

export function rotuloProgressoSetup(estado: EstadoSetup): string {
  const n = contarEtapasProntas(estado);
  if (estado.etapas.banco === 'ativo' && estado.etapas.smtp === 'pendente') {
    return `${n} de 3 etapas prontas (SMTP opcional)`;
  }
  return `${n} de 3 etapas prontas`;
}

/** Calcula o estado das 4 etapas do preparo do banco a partir do estado do setup e do fluxo local. */
export function calcularEtapasBancoSetup(params: {
  bancoAtivo: boolean;
  testeOk: boolean;
  preparoOk: boolean;
  validacaoOk: boolean;
  executando: 'testar' | 'preparar' | 'ativar' | null;
  erroEtapa: 'testar' | 'preparar' | 'ativar' | null;
}): EtapasBancoVisual {
  if (params.bancoAtivo) {
    return { conectar: 'feita', preparar: 'feita', validar: 'feita', ativar: 'feita' };
  }
  const conectar: EstadoEtapaVisual =
    params.erroEtapa === 'testar'
      ? 'erro'
      : params.testeOk
        ? 'feita'
        : 'ativa';
  const preparar: EstadoEtapaVisual =
    params.erroEtapa === 'preparar'
      ? 'erro'
      : params.preparoOk
        ? 'feita'
        : params.testeOk
          ? 'ativa'
          : 'pendente';
  const validar: EstadoEtapaVisual =
    params.erroEtapa === 'preparar' && params.preparoOk
      ? 'erro'
      : params.validacaoOk
        ? 'feita'
        : params.preparoOk || params.executando === 'preparar'
          ? 'ativa'
          : 'pendente';
  const ativar: EstadoEtapaVisual =
    params.erroEtapa === 'ativar'
      ? 'erro'
      : params.validacaoOk
        ? 'ativa'
        : 'pendente';
  return { conectar, preparar, validar, ativar };
}

function extrairErrosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export function validarDestinoBancoSetup(
  form: FormularioBancoSetup,
): { ok: true; dados: DestinoBancoEntrada } | { ok: false; erro: string; campos: Record<string, string> } {
  const bruto = {
    host: form.host.trim(),
    porta: form.porta.trim() || 5432,
    banco: form.banco.trim(),
    volume_gib: form.volume_gib.trim() || 20,
    admin_usuario: form.admin_usuario.trim(),
    admin_senha: form.admin_senha,
    ...(form.ca_pem.trim() ? { ca_pem: form.ca_pem.trim() } : {}),
  };
  const parsed = DestinoBancoEntrada.safeParse(bruto);
  if (!parsed.success) {
    return {
      ok: false,
      erro: 'Confira os dados do servidor PostgreSQL destacados.',
      campos: extrairErrosZod(parsed.error.issues),
    };
  }
  return { ok: true, dados: parsed.data };
}

export function validarPrimeiroSuperadmin(
  form: FormularioSuperadminSetup,
): { ok: true; dados: ConcluirSetupEntrada } | { ok: false; erro: string; campos: Record<string, string> } {
  const parsed = ConcluirSetupEntradaSchema.safeParse({
    nome: form.nome,
    email: form.email,
    senha: form.senha,
  });
  if (!parsed.success) {
    return {
      ok: false,
      erro: 'Revise os dados do primeiro Superadmin (senha mínima de 8 caracteres, com letras e caractere especial).',
      campos: extrairErrosZod(parsed.error.issues),
    };
  }
  return { ok: true, dados: parsed.data };
}
