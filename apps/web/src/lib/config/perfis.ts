import {
  ASSUNTOS_PLATAFORMA,
  ROTULO_ASSUNTO_PLATAFORMA,
  ROTULO_PERFIL_PLATAFORMA,
  VERBOS_PLATAFORMA,
  type AssuntoPlataforma,
  type EditarPerfilPlataformaEntrada,
  type MatrizPermissoesPlataforma,
  type PerfilPlataformaMatriz,
  type VerboPlataforma,
} from '@macuxierp/platform-sdk';
import { compararTexto } from '@/lib/ordem';

/** Tela Perfis (T-0165, RN-CORE-53 a RN-CORE-55): a matriz assunto × verbo que o Master edita. Funções puras, testadas sem rede. */

/** Descrição de cada perfil na lista (a simulação "T65 aprovado"). */
export const DESCRICAO_PERFIL: Readonly<Record<string, string>> = {
  superadmin: 'Tudo, sempre',
  administrador: 'Gere a plataforma, menos perfis',
  consulta_equipe: 'Consulta; cuida dos usuários dos clientes',
};

/** Verbos que não existem para o assunto: a célula mostra "—" e não vai ao `PUT` (ficam como estão no banco). */
const NAO_SE_APLICA: Readonly<Record<AssuntoPlataforma, readonly VerboPlataforma[]>> = {
  auditoria: ['criar', 'editar', 'inativar'],
  empresas: [],
  integracao: ['criar', 'inativar'],
  notificacoes: ['inativar'], // publicar = criar (SDK: plataforma.notificacao.publicar); retirar = inativar não tem caixa na tela
  usuarios_plataforma: [],
  usuarios_clientes: [],
};
export const verboSeAplica = (assunto: AssuntoPlataforma, verbo: VerboPlataforma): boolean => !NAO_SE_APLICA[assunto].includes(verbo);

/** Linha da matriz: um assunto da lista fechada ou "Perfis" (só o Master, fora da matriz). */
export type LinhaMatriz = { tipo: 'assunto'; assunto: AssuntoPlataforma; rotulo: string } | { tipo: 'perfis'; rotulo: string };

/** Em ordem alfabética (pt-BR), com "Perfis" no meio, como o menu. */
export const LINHAS_MATRIZ: readonly LinhaMatriz[] = [
  ...ASSUNTOS_PLATAFORMA.map((assunto): LinhaMatriz => ({ tipo: 'assunto', assunto, rotulo: ROTULO_ASSUNTO_PLATAFORMA[assunto] })),
  { tipo: 'perfis', rotulo: 'Perfis' } as LinhaMatriz,
].sort((a, b) => compararTexto(a.rotulo, b.rotulo));

/**
 * Par fixo (checkbox desligado, sem edição): os travados da API (D3, o Analista nunca cria, edita ou inativa conta da plataforma) e o "ver" dos
 * usuários da plataforma, que fica sempre ligado para a equipe não perder a própria tela (decisão da simulação).
 */
export function parFixo(perfil: PerfilPlataformaMatriz, assunto: AssuntoPlataforma, verbo: VerboPlataforma): boolean {
  if (assunto === 'usuarios_plataforma' && verbo === 'ver') return true;
  return perfil.travados.some((t) => t.assunto === assunto && t.verbo === verbo);
}
/** O assunto tem algum par fixo (o selo "Fixo" na linha). */
export const assuntoComFixo = (perfil: PerfilPlataformaMatriz, assunto: AssuntoPlataforma): boolean => VERBOS_PLATAFORMA.some((v) => parFixo(perfil, assunto, v));

/** Só os pares que mudaram (o `PUT /perfis` é parcial); sem mudança, `null`. Pares fixos e que não se aplicam nunca entram. */
export function diferencaMatriz(perfil: PerfilPlataformaMatriz, nova: MatrizPermissoesPlataforma): EditarPerfilPlataformaEntrada | null {
  const permissoes: Record<string, Record<string, boolean>> = {};
  for (const a of ASSUNTOS_PLATAFORMA) {
    for (const v of VERBOS_PLATAFORMA) {
      if (!verboSeAplica(a, v) || parFixo(perfil, a, v)) continue;
      if (nova[a][v] !== perfil.permissoes[a][v]) (permissoes[a] ??= {})[v] = nova[a][v];
    }
  }
  return Object.keys(permissoes).length === 0 ? null : ({ perfil: perfil.perfil, permissoes } as EditarPerfilPlataformaEntrada);
}

export const rotuloPerfilMatriz = (perfil: PerfilPlataformaMatriz): string => ROTULO_PERFIL_PLATAFORMA[perfil.perfil];
