import {
  ConfigSmtpEntradaSchema,
  EnviarTesteSmtpEntradaSchema,
  MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
  type ConfigSmtpEntrada,
  type EnviarTesteSmtpEntrada,
  type EnviarTesteSmtpResposta,
  type EscopoSmtp,
  type StatusSmtp,
  type TestarConexaoSmtpResposta,
  type TlsSmtp,
} from '@macuxierp/platform-sdk';

export interface FormularioSmtpEstado {
  host: string;
  porta: string;
  tls: TlsSmtp;
  usuario: string;
  senha: string;
  remetente: string;
  destinatario: string;
  escopo: EscopoSmtp;
}

export type TomDiagnosticoSmtp = 'neutro' | 'ok' | 'aviso' | 'erro';

export interface DiagnosticoSmtpVisual {
  tom: TomDiagnosticoSmtp;
  titulo: string;
  detalhe: string;
  categoria?: string;
  latenciaMs?: number;
}

export type ResultadoAcaoSmtp<T> =
  | { ok: true; valor: T }
  | { ok: false; erro: string; campos?: Record<string, string> };

export interface AcoesTelaSmtp {
  testarConexao: (entrada: ConfigSmtpEntrada) => Promise<ResultadoAcaoSmtp<TestarConexaoSmtpResposta>>;
  enviarTeste: (entrada: EnviarTesteSmtpEntrada) => Promise<ResultadoAcaoSmtp<EnviarTesteSmtpResposta>>;
  salvar: (entrada: ConfigSmtpEntrada) => Promise<ResultadoAcaoSmtp<StatusSmtp>>;
  deixarPendente: () => Promise<ResultadoAcaoSmtp<StatusSmtp>>;
}

/** Estado inicial do formulário SMTP: zero presets/sugestões não autorizadas; senha sempre vazia. */
export function criarFormularioSmtpInicial(status: StatusSmtp): FormularioSmtpEstado {
  return {
    host: status.host ?? '',
    porta: status.porta !== undefined ? String(status.porta) : '',
    tls: status.tls ?? 'starttls',
    usuario: status.usuario ?? '',
    senha: '',
    remetente: status.remetente ?? '',
    destinatario: '',
    escopo: status.escopo ?? 'produto',
  };
}

export function formatarDataManausCurta(iso?: string): string {
  if (!iso) return 'Nunca testado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(d)
    .replace(',', '');
}

export function rotuloEscopoSmtp(escopo: EscopoSmtp): string {
  return escopo === 'ambos' ? 'Macuxi ERP e Macuxi FDV' : 'Somente este produto';
}

export function rotuloSegurancaSmtp(tls?: TlsSmtp): string {
  if (tls === 'tls') return 'TLS implícito';
  if (tls === 'starttls') return 'STARTTLS';
  return 'Sem criptografia definida';
}

export function rotuloCategoriaSmtp(categoria: string): string {
  switch (categoria) {
    case 'ok':
      return 'OK';
    case 'dns':
      return 'Falha de DNS';
    case 'rede_porta':
      return 'Falha de rede / porta';
    case 'tls':
      return 'Falha de TLS / STARTTLS';
    case 'autenticacao':
      return 'Falha de autenticação SMTP';
    case 'remetente_rejeitado':
      return 'Remetente (From) rejeitado';
    case 'destinatario_rejeitado':
      return 'Destinatário rejeitado';
    case 'validacao':
      return 'Dados inválidos';
    default:
      return categoria;
  }
}

function extrairErrosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

/**
 * Monta e valida o payload base de configuração SMTP (`salvar` e `testarConexao`).
 * - Exige `senha` apenas quando `!temSenhaSalva`.
 * - Quando `temSenhaSalva === true` e o campo senha está vazio, omite `senha` para preservar a senha cifrada no servidor.
 */
export function montarPayloadConfigSmtp(
  form: FormularioSmtpEstado,
  temSenhaSalva: boolean,
): { ok: true; dados: ConfigSmtpEntrada } | { ok: false; erro: string; campos: Record<string, string> } {
  const senhaInformada = form.senha.length > 0 ? form.senha : undefined;
  const bruto = {
    host: form.host.trim(),
    porta: form.porta.trim(),
    tls: form.tls,
    usuario: form.usuario.trim(),
    ...(senhaInformada !== undefined ? { senha: senhaInformada } : {}),
    remetente: form.remetente.trim(),
    escopo: form.escopo,
  };
  const parsed = ConfigSmtpEntradaSchema.safeParse(bruto);
  const campos = parsed.success ? {} : extrairErrosZod(parsed.error.issues);

  if (!temSenhaSalva && !senhaInformada) {
    campos.senha = 'Informe a senha SMTP para ativar ou testar pela primeira vez.';
  }

  if (!parsed.success || Object.keys(campos).length > 0) {
    return {
      ok: false,
      erro: 'Revise os campos destacados antes de continuar.',
      campos,
    };
  }
  return { ok: true, dados: parsed.data };
}

/**
 * Monta e valida o payload do envio de e-mail de teste (`enviarTeste`).
 * Exige `destinatario` preenchido e aplica a mesma regra de preservação de senha quando `temSenhaSalva === true`.
 */
export function montarPayloadEnvioTesteSmtp(
  form: FormularioSmtpEstado,
  temSenhaSalva: boolean,
): { ok: true; dados: EnviarTesteSmtpEntrada } | { ok: false; erro: string; campos: Record<string, string> } {
  const dest = form.destinatario.trim();
  if (!dest) {
    return {
      ok: false,
      erro: 'Destinatário obrigatório para enviar e-mail de teste.',
      campos: { destinatario: 'Informe o e-mail destinatário para o envio de teste.' },
    };
  }
  const senhaInformada = form.senha.length > 0 ? form.senha : undefined;
  const bruto = {
    host: form.host.trim(),
    porta: form.porta.trim(),
    tls: form.tls,
    usuario: form.usuario.trim(),
    ...(senhaInformada !== undefined ? { senha: senhaInformada } : {}),
    remetente: form.remetente.trim(),
    escopo: form.escopo,
    destinatario: dest,
  };
  const parsed = EnviarTesteSmtpEntradaSchema.safeParse(bruto);
  const campos = parsed.success ? {} : extrairErrosZod(parsed.error.issues);

  if (!temSenhaSalva && !senhaInformada) {
    campos.senha = 'Informe a senha SMTP para enviar o e-mail de teste.';
  }

  if (!parsed.success || Object.keys(campos).length > 0) {
    return {
      ok: false,
      erro: campos.destinatario ?? 'Revise os campos destacados antes de enviar o teste.',
      campos,
    };
  }
  return { ok: true, dados: parsed.data };
}

export function diagnosticoDeTesteConexao(res: TestarConexaoSmtpResposta): DiagnosticoSmtpVisual {
  const cat = rotuloCategoriaSmtp(res.categoria);
  if (res.ok && res.categoria === 'ok') {
    return {
      tom: 'ok',
      titulo: `Conexão e autenticação validadas (${res.latencia_ms} ms).`,
      detalhe: res.mensagem,
      categoria: res.categoria,
      latenciaMs: res.latencia_ms,
    };
  }
  return {
    tom: 'erro',
    titulo: `${cat} (${res.latencia_ms} ms).`,
    detalhe: res.mensagem,
    categoria: res.categoria,
    latenciaMs: res.latencia_ms,
  };
}

export function diagnosticoDeEnvioTeste(
  res: EnviarTesteSmtpResposta,
  destinatario: string,
): DiagnosticoSmtpVisual {
  const cat = rotuloCategoriaSmtp(res.categoria);
  if (res.ok && res.aceita_pelo_servidor) {
    const detalhe = res.mensagem.includes('Mensagem aceita pelo servidor SMTP')
      ? res.mensagem
      : MENSAGEM_ENVIO_TESTE_ACEITO_SMTP;
    return {
      tom: 'ok',
      titulo: `Mensagem aceita pelo servidor SMTP para ${destinatario.trim()} (${res.latencia_ms} ms).`,
      detalhe,
      categoria: res.categoria,
      latenciaMs: res.latencia_ms,
    };
  }
  return {
    tom: 'erro',
    titulo: `${cat} (${res.latencia_ms} ms).`,
    detalhe: res.mensagem,
    categoria: res.categoria,
    latenciaMs: res.latencia_ms,
  };
}
