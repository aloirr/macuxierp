/**
 * Regras puras do assistente de 3 etapas "Nova empresa" em popup amplo (960 px) do Macuxi ERP (T-0240).
 * Sem dependência de DOM — 100% testável unitariamente.
 */
import {
  Cnpj,
  CriarEmpresaComPlanoEntrada,
  DOMINIO_BASE_MACUXI,
  EmailUsuario,
  PADRAO_IDENTIFICADOR_USUARIO,
  SenhaNova,
  SlugSubdominioEmpresa,
  UFS,
  formatarCentavos,
  fusoSugeridoPorUf,
  normalizarSlugSubdominio,
  subdominioReservado,
  valorAnual,
  valorMensal,
  type CicloAssinatura,
  type ModoInicioAssinatura,
  type Plano,
} from '@macuxierp/platform-sdk';
import { z } from 'zod';

export type EtapaNovaEmpresaErp = 1 | 2 | 3;

export const ETAPAS_NOVA_EMPRESA_ERP = [
  { numero: 1 as const, titulo: 'Dados e Endereço' },
  { numero: 2 as const, titulo: 'Plano e Licenças' },
  { numero: 3 as const, titulo: 'Administrador' },
] as const;

export const OPCOES_REGIME_TRIBUTARIO = [
  { valor: '1', regimeReceita: 'simples' as const, rotulo: 'Simples Nacional' },
  { valor: '2', regimeReceita: 'simples' as const, rotulo: 'Simples Nacional (excesso de sublimite)' },
  { valor: '3', regimeReceita: 'normal' as const, rotulo: 'Regime normal (Lucro Presumido / Lucro Real)' },
  { valor: '4', regimeReceita: 'mei' as const, rotulo: 'MEI (Microempreendedor Individual)' },
] as const;

export const OPCOES_MODO_INICIO: ReadonlyArray<{
  valor: ModoInicioAssinatura;
  rotulo: string;
  apenasSuperadmin?: boolean;
}> = [
  { valor: 'ativa', rotulo: 'Assinatura ativa' },
  { valor: 'teste_14_dias', rotulo: '14 dias de teste' },
  { valor: 'piloto', rotulo: 'Piloto interno — sem cobrança', apenasSuperadmin: true },
];

export interface EstadoNovaEmpresaErp {
  etapa: EtapaNovaEmpresaErp;
  // Etapa 1 — Dados e Endereço
  cnpj: string;
  razao_social: string;
  nome_fantasia: string;
  crt: '1' | '2' | '3' | '4';
  regime_receita: 'mei' | 'simples' | 'normal';
  porte: string;
  cnae_principal: string;
  cnae_secundarios: string[];
  situacao_cadastral: string;
  situacao_cadastral_data: string;
  data_abertura: string;
  natureza_juridica: string;
  fonte_receita: 'brasilapi' | 'viacep' | 'receita-aberta' | 'cache' | 'sefaz' | 'manual';
  consultado_em: string | null;
  ie: string;
  ie_isento: boolean;
  ie_anterior: string;
  inscricao_municipal: string;
  email_fiscal: string;
  telefone: string;
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  municipio: string;
  municipio_ibge: string;
  uf: string;
  fuso: string;
  slug_subdominio: string;
  subdominio_editado: boolean;
  // Etapa 2 — Plano e Licenças
  plano_id: string;
  ciclo: CicloAssinatura;
  modo_inicio: ModoInicioAssinatura;
  usuarios_extras: number;
  filiais_extras: number;
  integracao_fdv_avulsa: boolean;
  vendedores_fdv: number;
  // Etapa 3 — Administrador
  criar_admin: boolean;
  admin_nome: string;
  admin_usuario: string;
  admin_senha: string;
  admin_deve_trocar_senha: boolean;
  admin_ativar_email: boolean;
}

export function criarEstadoInicialNovaEmpresa(planos: readonly Plano[]): EstadoNovaEmpresaErp {
  const planoInicial =
    planos.find((p) => p.ativo && p.codigo === 'profissional') ??
    planos.find((p) => p.ativo && p.cobranca) ??
    planos.find((p) => p.ativo) ??
    null;
  return {
    etapa: 1,
    cnpj: '',
    razao_social: '',
    nome_fantasia: '',
    crt: '1',
    regime_receita: 'simples',
    porte: '',
    cnae_principal: '',
    cnae_secundarios: [],
    situacao_cadastral: '',
    situacao_cadastral_data: '',
    data_abertura: '',
    natureza_juridica: '',
    fonte_receita: 'manual',
    consultado_em: null,
    ie: '',
    ie_isento: false,
    ie_anterior: '',
    inscricao_municipal: '',
    email_fiscal: '',
    telefone: '',
    cep: '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    municipio: '',
    municipio_ibge: '',
    uf: 'AM',
    fuso: 'America/Manaus',
    slug_subdominio: '',
    subdominio_editado: false,
    plano_id: planoInicial?.id ?? '',
    ciclo: 'mensal',
    modo_inicio: 'ativa',
    usuarios_extras: 0,
    filiais_extras: 0,
    integracao_fdv_avulsa: false,
    vendedores_fdv: 12,
    criar_admin: true,
    admin_nome: '',
    admin_usuario: '',
    admin_senha: '',
    admin_deve_trocar_senha: true,
    admin_ativar_email: false,
  };
}

/** Normaliza texto livre (nome fantasia ou razão social) para sugestão válida de subdomínio via SDK. */
export function sugerirSubdominio(texto: string): string {
  const limpo = normalizarSlugSubdominio(texto);
  if (!limpo || subdominioReservado(limpo)) return '';
  return limpo;
}

/** Normaliza a digitação manual de subdomínio mantendo apenas `[a-z0-9-]`. */
export function normalizarEntradaSubdominio(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/--+/g, '-')
    .slice(0, 32);
}

/** Normaliza o identificador local do usuário antes de `@<subdominio>.<DOMINIO_BASE_MACUXI>`. */
export function normalizarIdentificadorUsuario(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/@.*$/, '')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 64);
}

export function montarEmailCorporativo(identificador: string, subdominio: string): string {
  const local = normalizarIdentificadorUsuario(identificador);
  const sub = normalizarEntradaSubdominio(subdominio);
  if (!local || !sub) return '';
  return `${local}@${sub}.${DOMINIO_BASE_MACUXI}`;
}

export function mascararCnpjInput(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 14);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export function mascararCepInput(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

export function formatarReaisCentavos(centavos: number): string {
  return formatarCentavos(centavos);
}

export function planosCatalogoVisiveis(planos: readonly Plano[]): Plano[] {
  return planos
    .filter((p) => p.ativo && p.cobranca && p.modalidade !== 'interno')
    .sort((a, b) => a.ordem - b.ordem);
}

/** Rótulos limpos para módulos nos cartões de plano (zero jargão interno como BKO). */
const ROTULOS_MODULO_PLANO: Readonly<Record<string, string>> = {
  core: 'Núcleo e usuários',
  cadastros: 'Cadastros',
  pedido: 'Pedidos',
  faturamento: 'Faturamento',
  fiscal: 'NF-e',
  'integracao-fdv': 'Integração FDV',
};

export function rotulosModulosDoPlano(plano: Plano): string {
  return plano.modulos
    .filter((m) => m !== 'core')
    .map((m) => ROTULOS_MODULO_PLANO[m] ?? m)
    .join(' · ');
}

export function adicionaisSelecionadosDoEstado(s: EstadoNovaEmpresaErp, plano: Plano | null): Record<string, number> {
  if (!plano) return {};
  const codigos = new Set(plano.adicionais.map((a) => a.codigo));
  const out: Record<string, number> = {};
  if (codigos.has('usuario_extra') && s.usuarios_extras > 0) out.usuario_extra = s.usuarios_extras;
  if (codigos.has('filial_extra') && s.filiais_extras > 0) out.filial_extra = s.filiais_extras;
  if (codigos.has('integracao_fdv') && s.integracao_fdv_avulsa) out.integracao_fdv = 1;
  return out;
}

export function resumoFinanceiroPlano(
  plano: Plano | null,
  s: EstadoNovaEmpresaErp,
): { mensalCentavos: number; anualCentavos: number; textoPrincipal: string; detalhe: string } {
  if (!plano) {
    return { mensalCentavos: 0, anualCentavos: 0, textoPrincipal: 'Selecione um plano', detalhe: '' };
  }
  if (s.modo_inicio === 'piloto') {
    return {
      mensalCentavos: 0,
      anualCentavos: 0,
      textoPrincipal: 'Sem cobrança',
      detalhe: '',
    };
  }
  const adicionais = adicionaisSelecionadosDoEstado(s, plano);
  const vendedores = plano.modalidade === 'combo_fdv' ? Math.max(0, s.vendedores_fdv) : 0;
  const mensalCentavos = valorMensal(plano, adicionais, vendedores);
  const anualCentavos = valorAnual(plano, adicionais, vendedores);
  const sufixoTeste = s.modo_inicio === 'teste_14_dias' ? ' após 14 dias grátis' : '';
  if (s.ciclo === 'anual') {
    return {
      mensalCentavos,
      anualCentavos,
      textoPrincipal: `${formatarCentavos(anualCentavos)}/ano${sufixoTeste}`,
      detalhe: `Equivalente a ${formatarCentavos(Math.round(anualCentavos / 12))}/mês`,
    };
  }
  return {
    mensalCentavos,
    anualCentavos,
    textoPrincipal: `${formatarCentavos(mensalCentavos)}/mês${sufixoTeste}`,
    detalhe: '',
  };
}

const PADRAO_IE_NUMERICA = /^[0-9]{2,14}$/;
const PADRAO_CNAE_NUMERICO = /^[0-9]{6,7}$/;

export function validarEtapa1NovaEmpresa(s: EstadoNovaEmpresaErp): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!Cnpj.safeParse(s.cnpj).success) {
    erros.cnpj = 'Informe um CNPJ válido com 14 dígitos.';
  }
  const razao = s.razao_social.trim();
  if (razao.length < 2 || razao.length > 150) {
    erros.razao_social = 'Informe a razão social (2 a 150 caracteres).';
  }
  const sub = s.slug_subdominio.trim().toLowerCase();
  if (!sub) {
    erros.slug_subdominio = 'Informe o subdomínio da empresa.';
  } else if (subdominioReservado(sub)) {
    erros.slug_subdominio = 'Este subdomínio é reservado pelo sistema.';
  } else if (sub.length < 2 || !SlugSubdominioEmpresa.safeParse(sub).success) {
    erros.slug_subdominio = 'Use de 2 a 32 letras minúsculas, dígitos ou hífen.';
  }
  if (!s.ie_isento) {
    const ieDig = s.ie.replace(/\D/g, '');
    if (s.ie.trim() && !PADRAO_IE_NUMERICA.test(ieDig)) {
      erros.ie = 'Inscrição estadual deve ter de 2 a 14 dígitos ou marque Isento.';
    }
  }
  const cnaeDig = s.cnae_principal.replace(/\D/g, '');
  if (s.cnae_principal.trim() && !PADRAO_CNAE_NUMERICO.test(cnaeDig)) {
    erros.cnae_principal = 'CNAE principal deve ter 6 ou 7 dígitos.';
  }
  const uf = s.uf.trim().toUpperCase();
  if (!(UFS as readonly string[]).includes(uf)) {
    erros.uf = 'Selecione a UF.';
  }
  const cepDig = s.cep.replace(/\D/g, '');
  if (cepDig && cepDig.length !== 8) {
    erros.cep = 'CEP deve ter 8 dígitos.';
  }
  const numero = s.numero.trim();
  if (!numero) {
    erros.numero = 'Informe o número do endereço (ou S/N).';
  } else if (numero.length > 20) {
    erros.numero = 'Número deve ter até 20 caracteres.';
  }
  const ibgeDig = s.municipio_ibge.replace(/\D/g, '');
  if (ibgeDig && ibgeDig.length !== 7) {
    erros.municipio_ibge = 'Código IBGE deve ter 7 dígitos.';
  }
  const email = s.email_fiscal.trim();
  if (email && !EmailUsuario.safeParse(email).success) {
    erros.email_fiscal = 'Informe um e-mail fiscal válido.';
  }
  const tel = s.telefone.replace(/\D/g, '');
  if (tel && (tel.length < 10 || tel.length > 11)) {
    erros.telefone = 'Telefone deve ter 10 ou 11 dígitos com DDD.';
  }
  return erros;
}

export function validarEtapa2NovaEmpresa(s: EstadoNovaEmpresaErp, planos: readonly Plano[]): Record<string, string> {
  const erros: Record<string, string> = {};
  const plano = planos.find((p) => p.id === s.plano_id && p.ativo);
  if (!plano) {
    erros.plano_id = 'Selecione um plano para continuar.';
    return erros;
  }
  if (plano.modalidade === 'combo_fdv' && (!Number.isInteger(s.vendedores_fdv) || s.vendedores_fdv < 1)) {
    erros.vendedores_fdv = 'Informe ao menos 1 vendedor móvel.';
  }
  return erros;
}

export function validarEtapa3NovaEmpresa(s: EstadoNovaEmpresaErp): Record<string, string> {
  if (!s.criar_admin) return {};
  const erros: Record<string, string> = {};
  if (s.admin_nome.trim().length < 2) {
    erros.admin_nome = 'Informe o nome completo do administrador.';
  }
  const ident = normalizarIdentificadorUsuario(s.admin_usuario);
  const email = montarEmailCorporativo(ident, s.slug_subdominio);
  if (!ident || !PADRAO_IDENTIFICADOR_USUARIO.test(ident) || !email || !EmailUsuario.safeParse(email).success) {
    erros.admin_usuario = 'Informe um identificador de usuário válido.';
  }
  const senhaParse = SenhaNova.safeParse(s.admin_senha);
  if (!senhaParse.success) {
    erros.admin_senha = senhaParse.error.issues[0]?.message ?? 'Use ao menos 8 caracteres, com letras e caractere especial.';
  }
  return erros;
}

const CAMPOS_ETAPA_1 = new Set([
  'cnpj',
  'razao_social',
  'nome_fantasia',
  'crt',
  'ie',
  'im',
  'cnae_principal',
  'email_fiscal',
  'telefone',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'municipio',
  'municipio_ibge',
  'uf',
  'fuso',
  'slug_subdominio',
]);

const CAMPOS_ETAPA_2 = new Set(['plano_id', 'vendedores_fdv', 'modo_inicio']);

/** Determina a primeira etapa que contém algum campo com erro retornado pela API. */
export function etapaDoCampoErro(campos: Record<string, string>): EtapaNovaEmpresaErp | null {
  const chaves = Object.keys(campos);
  if (chaves.some((k) => CAMPOS_ETAPA_1.has(k))) return 1;
  if (chaves.some((k) => CAMPOS_ETAPA_2.has(k))) return 2;
  if (chaves.some((k) => k.startsWith('admin_'))) return 3;
  return null;
}

export function montarCorpoCriarEmpresaComPlano(
  s: EstadoNovaEmpresaErp,
  planos: readonly Plano[],
  pedidoId: string,
  opcoes: { podeUsarPiloto?: boolean } = {},
): z.input<typeof CriarEmpresaComPlanoEntrada> {
  const plano = planos.find((p) => p.id === s.plano_id) ?? null;
  const uf = (UFS as readonly string[]).includes(s.uf.trim().toUpperCase())
    ? (s.uf.trim().toUpperCase() as (typeof UFS)[number])
    : 'AM';
  const fuso = s.fuso.trim() || fusoSugeridoPorUf(uf);
  const cepDig = s.cep.replace(/\D/g, '');
  const ibgeDig = s.municipio_ibge.replace(/\D/g, '');
  const telDig = s.telefone.replace(/\D/g, '');
  const cnaeDig = s.cnae_principal.replace(/\D/g, '');
  const ieDig = s.ie.replace(/\D/g, '');
  const ieFinal = s.ie_isento ? 'ISENTO' : PADRAO_IE_NUMERICA.test(ieDig) ? ieDig : null;
  const modoInicio: ModoInicioAssinatura =
    s.modo_inicio === 'piloto' && opcoes.podeUsarPiloto === false ? 'ativa' : s.modo_inicio;

  return {
    empresa: {
      uf,
      nome: s.razao_social.trim().slice(0, 120),
      fuso,
    },
    cadastro: {
      cnpj: s.cnpj.replace(/\D/g, ''),
      razao_social: s.razao_social.trim(),
      nome_fantasia: s.nome_fantasia.trim() || null,
      ie: ieFinal,
      inscricao_municipal: s.inscricao_municipal.trim() || null,
      logradouro: s.logradouro.trim() || null,
      numero: s.numero.trim() || null,
      complemento: s.complemento.trim() || null,
      bairro: s.bairro.trim() || null,
      cep: cepDig.length === 8 ? cepDig : null,
      municipio_ibge: ibgeDig.length === 7 ? ibgeDig : null,
      uf,
      email: s.email_fiscal.trim().toLowerCase() || null,
      telefone: telDig.length >= 10 && telDig.length <= 11 ? telDig : null,
      cnae_principal: PADRAO_CNAE_NUMERICO.test(cnaeDig) ? cnaeDig.padStart(7, '0') : null,
      cnae_secundarios: s.cnae_secundarios.length > 0 ? s.cnae_secundarios : null,
      regime_receita: s.regime_receita,
      crt: s.crt,
      situacao_cadastral: s.situacao_cadastral.trim() || null,
      situacao_cadastral_data: s.situacao_cadastral_data.trim() || null,
      data_abertura: s.data_abertura.trim() || null,
      natureza_juridica: s.natureza_juridica.trim() || null,
      porte: s.porte.trim() || null,
      fonte: s.fonte_receita,
      consultado_em: s.consultado_em,
      slug_subdominio: s.slug_subdominio.trim().toLowerCase(),
      criar_filial_matriz: true,
    },
    assinatura: {
      plano_id: s.plano_id,
      ciclo: s.ciclo,
      adicionais: adicionaisSelecionadosDoEstado(s, plano),
      teste: modoInicio === 'teste_14_dias',
      modo_inicio: modoInicio,
      ...(plano?.modalidade === 'combo_fdv' ? { vendedores_fdv: s.vendedores_fdv } : {}),
      pedido_id: pedidoId,
    },
    ...(s.criar_admin
      ? {
          admin: {
            nome: s.admin_nome.trim(),
            email: montarEmailCorporativo(s.admin_usuario, s.slug_subdominio),
            senha: s.admin_senha,
            deve_trocar_senha: s.admin_deve_trocar_senha,
            ativar_email_corporativo: s.admin_ativar_email,
          },
        }
      : {}),
    simular: false,
  };
}
