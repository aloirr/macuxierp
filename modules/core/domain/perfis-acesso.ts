/**
 * Regras puras de Perfis de acesso editáveis da empresa (P2, RN-CORE-60; P1P2-SIM aprovado 03/12/2026).
 * Sem acesso a banco, HTTP ou relógio.
 */
import {
  BASES_PERFIL_ACESSO,
  MODULOS_MATRIZ_PERFIL,
  ROTULO_BASE_PERFIL,
  VERBOS_MATRIZ_PERFIL,
  VERBOS_NAO_APLICAVEIS_MATRIZ,
  type BasePerfilAcesso,
  type MatrizPerfisAcesso,
  type ModuloMatrizPerfil,
  type OrigemPerfilAcesso,
  type VerboMatrizPerfil,
} from '../contracts/perfis-acesso';

export const ESCOPO_PADRAO_POR_BASE: Readonly<Record<BasePerfilAcesso, string>> = {
  administrador: 'Acesso total na empresa',
  administrativo: 'Clientes, produtos e estoque',
  faturista: 'Cadastros, pedidos e emissão de NF-e',
  fiscal: 'Regras fiscais, XML e eventos NF-e',
  gerente: 'Cadastros, preços, pedidos e faturamento',
  leitura: 'Somente consulta operacional',
  supervisor: 'Consulta operacional e carteira',
  vendedor: 'Pedidos e consulta de clientes',
};

export const MATRIZ_PADRAO_POR_BASE: Readonly<Record<BasePerfilAcesso, MatrizPerfisAcesso>> = {
  administrador: {
    empresa: { ver: true, criar: true, editar: true, inativar: true },
    cadastros: { ver: true, criar: true, editar: true, inativar: true },
    precos_credito: { ver: true, criar: false, editar: true, inativar: false },
    pedidos: { ver: true, criar: true, editar: true, inativar: true },
    faturamento: { ver: true, criar: true, editar: true, inativar: true },
    fiscal: { ver: true, criar: true, editar: true, inativar: true },
    integracao_fdv: { ver: true, criar: false, editar: true, inativar: false },
  },
  administrativo: {
    empresa: { ver: true, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: true, editar: true, inativar: false },
    precos_credito: { ver: true, criar: false, editar: false, inativar: false },
    pedidos: { ver: true, criar: false, editar: false, inativar: false },
    faturamento: { ver: true, criar: false, editar: false, inativar: false },
    fiscal: { ver: false, criar: false, editar: false, inativar: false },
    integracao_fdv: { ver: true, criar: false, editar: false, inativar: false },
  },
  faturista: {
    empresa: { ver: true, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: true, editar: true, inativar: false },
    precos_credito: { ver: true, criar: false, editar: false, inativar: false },
    pedidos: { ver: true, criar: true, editar: true, inativar: false },
    faturamento: { ver: true, criar: true, editar: true, inativar: false },
    fiscal: { ver: true, criar: false, editar: false, inativar: false },
    integracao_fdv: { ver: true, criar: false, editar: false, inativar: false },
  },
  fiscal: {
    empresa: { ver: true, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: false, editar: true, inativar: false },
    precos_credito: { ver: false, criar: false, editar: false, inativar: false },
    pedidos: { ver: true, criar: false, editar: false, inativar: false },
    faturamento: { ver: true, criar: true, editar: true, inativar: true },
    fiscal: { ver: true, criar: true, editar: true, inativar: true },
    integracao_fdv: { ver: false, criar: false, editar: false, inativar: false },
  },
  gerente: {
    empresa: { ver: true, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: true, editar: true, inativar: true },
    precos_credito: { ver: true, criar: false, editar: true, inativar: false },
    pedidos: { ver: true, criar: true, editar: true, inativar: true },
    faturamento: { ver: true, criar: true, editar: true, inativar: false },
    fiscal: { ver: true, criar: false, editar: false, inativar: false },
    integracao_fdv: { ver: true, criar: false, editar: true, inativar: false },
  },
  leitura: {
    empresa: { ver: true, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: false, editar: false, inativar: false },
    precos_credito: { ver: true, criar: false, editar: false, inativar: false },
    pedidos: { ver: true, criar: false, editar: false, inativar: false },
    faturamento: { ver: true, criar: false, editar: false, inativar: false },
    fiscal: { ver: true, criar: false, editar: false, inativar: false },
    integracao_fdv: { ver: true, criar: false, editar: false, inativar: false },
  },
  supervisor: {
    empresa: { ver: true, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: false, editar: false, inativar: false },
    precos_credito: { ver: true, criar: false, editar: false, inativar: false },
    pedidos: { ver: true, criar: true, editar: true, inativar: false },
    faturamento: { ver: true, criar: false, editar: false, inativar: false },
    fiscal: { ver: false, criar: false, editar: false, inativar: false },
    integracao_fdv: { ver: false, criar: false, editar: false, inativar: false },
  },
  vendedor: {
    empresa: { ver: false, criar: false, editar: false, inativar: false },
    cadastros: { ver: true, criar: false, editar: false, inativar: false },
    precos_credito: { ver: true, criar: false, editar: false, inativar: false },
    pedidos: { ver: true, criar: true, editar: true, inativar: false },
    faturamento: { ver: false, criar: false, editar: false, inativar: false },
    fiscal: { ver: false, criar: false, editar: false, inativar: false },
    integracao_fdv: { ver: false, criar: false, editar: false, inativar: false },
  },
};

export function verboAplicavelNoModulo(modulo: ModuloMatrizPerfil, verbo: VerboMatrizPerfil): boolean {
  const nao = VERBOS_NAO_APLICAVEIS_MATRIZ[modulo];
  return !nao || !nao.includes(verbo);
}

/**
 * RN-CORE-60: normaliza a matriz — verbos não aplicáveis ficam sempre `false`, e qualquer ação de escrita
 * (criar, editar, inativar) liga automaticamente `ver` naquele módulo.
 */
export function normalizarMatrizPerfil(matriz: MatrizPerfisAcesso): MatrizPerfisAcesso {
  const out = {} as Record<ModuloMatrizPerfil, { ver: boolean; criar: boolean; editar: boolean; inativar: boolean }>;
  for (const m of MODULOS_MATRIZ_PERFIL) {
    const src = matriz[m];
    const criar = verboAplicavelNoModulo(m, 'criar') ? Boolean(src.criar) : false;
    const editar = verboAplicavelNoModulo(m, 'editar') ? Boolean(src.editar) : false;
    const inativar = verboAplicavelNoModulo(m, 'inativar') ? Boolean(src.inativar) : false;
    const ver = Boolean(src.ver) || criar || editar || inativar;
    out[m] = { ver, criar, editar, inativar };
  }
  return out as MatrizPerfisAcesso;
}

export function matrizesIguais(a: MatrizPerfisAcesso, b: MatrizPerfisAcesso): boolean {
  for (const m of MODULOS_MATRIZ_PERFIL) {
    for (const v of VERBOS_MATRIZ_PERFIL) {
      if (a[m][v] !== b[m][v]) return false;
    }
  }
  return true;
}

export function ehCodigoBasePerfil(codigo: string): codigo is BasePerfilAcesso {
  return (BASES_PERFIL_ACESSO as readonly string[]).includes(codigo);
}

/** Gera slug seguro (`^[a-z0-9][a-z0-9_-]{1,59}$`) a partir do nome informado pelo usuário. */
export function gerarCodigoPerfil(nome: string, sufixo = ''): string {
  const base = nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const limpo = base.length >= 2 ? base : `perfil_${base || 'novo'}`;
  const comSufixo = sufixo ? `${limpo.slice(0, 60 - sufixo.length - 1)}_${sufixo}` : limpo.slice(0, 60);
  return /^[a-z0-9]/.test(comSufixo) ? comSufixo : `p_${comSufixo.slice(0, 58)}`;
}

/** RN-CORE-60: para os 8 perfis padrão, origem vira `personalizado` quando a matriz, nome ou base divergem do padrão original. */
export function origemAposEdicaoPerfil(
  codigo: string,
  nome: string,
  basePerfil: BasePerfilAcesso,
  permissoesNormalizadas: MatrizPerfisAcesso,
): OrigemPerfilAcesso {
  if (!ehCodigoBasePerfil(codigo)) return 'personalizado';
  const igualBase = basePerfil === codigo;
  const igualNome = nome.trim() === ROTULO_BASE_PERFIL[codigo];
  const igualMatriz = matrizesIguais(permissoesNormalizadas, MATRIZ_PADRAO_POR_BASE[codigo]);
  return igualBase && igualNome && igualMatriz ? 'padrao' : 'personalizado';
}

export type DecisaoPerfilAcesso = { ok: true } | { ok: false; status: 409 | 422; mensagem: string };

/** RN-CORE-60: o perfil padrão Administrador mantém sempre acesso total e base `administrador`. */
export function avaliarEdicaoPerfilAcesso(
  atual: { codigo: string },
  entrada: { base_perfil: BasePerfilAcesso; permissoes: MatrizPerfisAcesso },
): DecisaoPerfilAcesso {
  if (atual.codigo !== 'administrador') return { ok: true };
  if (entrada.base_perfil !== 'administrador') {
    return { ok: false, status: 422, mensagem: 'O perfil Administrador mantém sempre a base Administrador.' };
  }
  const norm = normalizarMatrizPerfil(entrada.permissoes);
  if (!matrizesIguais(norm, MATRIZ_PADRAO_POR_BASE.administrador)) {
    return { ok: false, status: 422, mensagem: 'O perfil Administrador mantém sempre acesso total na empresa.' };
  }
  return { ok: true };
}

/** RN-CORE-60: o perfil padrão Administrador nunca pode ser inativado. */
export function avaliarSituacaoPerfilAcesso(atual: { codigo: string }, ativo: boolean): DecisaoPerfilAcesso {
  if (atual.codigo === 'administrador' && !ativo) {
    return { ok: false, status: 422, mensagem: 'O perfil Administrador não pode ser inativado.' };
  }
  return { ok: true };
}

/** RN-CORE-60: perfis padrão não são excluídos; perfis personalizados com usuários vinculados exigem transferência prévia. */
export function avaliarExclusaoPerfilAcesso(atual: { codigo: string; usuarios: number }): DecisaoPerfilAcesso {
  if (ehCodigoBasePerfil(atual.codigo)) {
    return { ok: false, status: 422, mensagem: 'Perfis padrão da empresa não podem ser excluídos.' };
  }
  if (atual.usuarios > 0) {
    return { ok: false, status: 409, mensagem: 'Este perfil possui usuários vinculados. Transfira-os antes de excluir.' };
  }
  return { ok: true };
}
