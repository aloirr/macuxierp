import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { EuResposta, Perfil } from '@macuxierp/platform-sdk';
import type { OpcaoCampo } from '@macuxierp/platform-sdk/parametros-tela';
import { TEXTO_ERRO_LEITURA } from './parametros-textos';
import { ApiIndisponivel, DadosInvalidos, NaoAutenticado, SemPermissao, buscarRegistro, textoSemPermissao } from './api';
import { opcoesDaFonte } from './descritor/opcoes-servidor';
import { NOMES_MODULOS } from './nomes-modulos';
import { caminhoDosParametros, valoresParaTela, type BlocoParametros, type DescritorParametros } from './parametros-descritor';
import { ROTA_SENHA, TrocarSenhaPendente } from './troca-pendente';

/** `GET /v1/<módulo>/parametros/<seção>` (ADR 0026): `valores` com o padrão já aplicado e `padroes` com os campos sem valor gravado. */
const RespostaParametros = z.object({ valores: z.record(z.string(), z.unknown()), padroes: z.array(z.string()).default([]) });

async function carregarOpcoesSeguras(fonte: string, acesso: string, perfil: Perfil): Promise<readonly OpcaoCampo[]> {
  try {
    return await opcoesDaFonte(fonte, acesso, perfil);
  } catch (e) {
    if (e instanceof NaoAutenticado) redirect('/sessao/renovar');
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    return [];
  }
}

/**
 * Um bloco por módulo dono (só servidor): sem licença é só o aviso; com licença, lê a seção e as opções dinâmicas (`opcoesDe` / filiais).
 * 404 = a API do módulo ainda não tem a rota (só o título dos painéis, sem campo). Sessão vencida e senha provisória resolvem com redirect.
 */
export async function blocoDoModulo(
  d: DescritorParametros,
  eu: Pick<EuResposta, 'modulos'> & { usuario?: Pick<EuResposta['usuario'], 'perfil'> },
  acesso: string,
): Promise<BlocoParametros> {
  const base = { modulo: d.modulo, nome: NOMES_MODULOS[d.modulo], secao: d.secao, paineis: d.paineis };
  if (!eu.modulos.some((m) => m.id === d.modulo)) return { ...base, situacao: 'bloqueado' };
  const perfil: Perfil = eu.usuario?.perfil ?? 'administrador';
  try {
    const r = await buscarRegistro(caminhoDosParametros(d.modulo, d.secao), RespostaParametros, acesso, `parâmetros ${d.modulo}/${d.secao}`);
    if (r === null) return { ...base, situacao: 'sem-rota' };
    const campos = d.paineis.flatMap((p) => p.campos);
    const fontes = campos.filter((c) => Boolean(c.opcoesDe));
    const precisaFiliais = campos.some((c) => c.tipo === 'tabela-por-filial');
    const [paresOpcoes, filiais] = await Promise.all([
      Promise.all(fontes.map(async (c) => [c.chave, await carregarOpcoesSeguras(c.opcoesDe!, acesso, perfil)] as const)),
      precisaFiliais ? carregarOpcoesSeguras('/v1/cadastros/filiais', acesso, perfil) : Promise.resolve([]),
    ]);
    const opcoesDinamicas = paresOpcoes.length > 0 ? Object.fromEntries(paresOpcoes) : undefined;
    const nomesFiliais = filiais.length > 0 ? Object.fromEntries(filiais.map((f) => [f.valor, f.rotulo])) : undefined;
    return {
      ...base,
      situacao: 'ok',
      valores: valoresParaTela(campos, r.valores),
      ...(opcoesDinamicas ? { opcoesDinamicas } : {}),
      ...(nomesFiliais ? { nomesFiliais } : {}),
    };
  } catch (e) {
    if (e instanceof SemPermissao) return { ...base, situacao: 'erro', mensagem: textoSemPermissao(e, 'Seu perfil não pode ver estes parâmetros.') };
    if (e instanceof NaoAutenticado) redirect('/sessao/renovar');
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof ApiIndisponivel || e instanceof DadosInvalidos) return { ...base, situacao: 'erro', mensagem: TEXTO_ERRO_LEITURA };
    throw e;
  }
}
