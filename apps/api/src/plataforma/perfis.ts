/**
 * Tela Perfis do `/config` (T-0165; ADR 0012 §1-C §2; RN-CORE-55): só o Master vê e edita a matriz de Administrador e
 * Analista. Pelas funções da 0110 (banco-dados), que exigem o Master (MXS13), recusam o par travado (D3, 23514
 * `par_travado`) e gravam a auditoria `plataforma.perfil.editar` só dos pares mudados, na mesma transação:
 * - `perfis_ler() → (perfil, assunto, verbo, permitido, travado)`, as 48 linhas na ordem da tela;
 * - `perfis_editar(perfil, permissoes jsonb, request_id) → jsonb` (a matriz vigente do perfil), parcial.
 * A matriz vale no pedido seguinte de qualquer sessão (lida com a sessão, `superadmin_sessao_por_token`).
 */
import {
  CAMINHOS_PERFIS_PLATAFORMA,
  definirPluginPlataforma,
  definirRotaPlataforma,
  EditarPerfilPlataformaEntrada,
  montarMatrizPlataforma,
  PERFIS_PLATAFORMA_DA_TELA,
  PerfilPlataformaMatriz,
  PerfisPlataformaResposta,
  PREFIXO_PLATAFORMA,
  type AssuntoPlataforma,
  type ParPermissaoPlataforma,
  type PerfilPlataformaDaTela,
  type PluginPlataforma,
  type VerboPlataforma,
} from '@macuxierp/platform-sdk';
import { noContrato } from './equipe';

/** Linha da `perfis_ler()` da 0110. */
interface LinhaPerfil {
  perfil: string;
  assunto: AssuntoPlataforma;
  verbo: VerboPlataforma;
  permitido: boolean;
  travado: boolean;
}

const noStore = <T>(corpo: T) => ({ status: 200, corpo, cabecalhos: { 'cache-control': 'no-store' } });

/** As linhas de um perfil viram a matriz completa e os pares travados (par sem linha = desligado, como no banco). */
export function perfilDasLinhas(perfil: PerfilPlataformaDaTela, linhas: readonly LinhaPerfil[]) {
  const doPerfil = linhas.filter((l) => l.perfil === perfil);
  const vale = (par: ParPermissaoPlataforma) => doPerfil.some((l) => l.assunto === par.assunto && l.verbo === par.verbo && l.permitido);
  const travados = doPerfil.filter((l) => l.travado).map(({ assunto, verbo }) => ({ assunto, verbo }));
  return { perfil, permissoes: montarMatrizPlataforma(vale), travados };
}

export function pluginPerfisPlataforma(): PluginPlataforma {
  const C = CAMINHOS_PERFIS_PLATAFORMA;
  const SQL_LER = 'SELECT perfil, assunto, verbo, permitido, travado FROM plataforma.perfis_ler()';
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.ler,
      acao: 'plataforma.perfil.ver',
      async executar(c) {
        const linhas = await c.tx.consultar<LinhaPerfil>(SQL_LER);
        const corpo = { perfis: PERFIS_PLATAFORMA_DA_TELA.map((p) => perfilDasLinhas(p, linhas)) };
        return noStore(noContrato(`GET ${PREFIXO_PLATAFORMA}${C.ler}`, PerfisPlataformaResposta, corpo));
      },
    }),
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.editar,
      acao: 'plataforma.perfil.editar',
      idempotencia: 'obrigatoria',
      corpo: EditarPerfilPlataformaEntrada,
      async executar(c, { corpo }) {
        await c.tx.consultar('SELECT plataforma.perfis_editar($1, $2::jsonb, $3)', [corpo.perfil, JSON.stringify(corpo.permissoes), c.request_id]);
        // Relê pela mesma função da tela: a matriz e os travados do perfil, como o GET.
        const linhas = await c.tx.consultar<LinhaPerfil>(SQL_LER);
        // Sem no-store: a matriz não é segredo nem dado pessoal, e o reenvio da mesma Idempotency-Key repete a resposta.
        return { status: 200, corpo: noContrato(`PUT ${PREFIXO_PLATAFORMA}${C.editar}`, PerfilPlataformaMatriz, perfilDasLinhas(corpo.perfil, linhas)) };
      },
    }),
  ]);
}
