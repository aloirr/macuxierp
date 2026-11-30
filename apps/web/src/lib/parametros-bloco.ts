import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { EuResposta } from '@macuxierp/platform-sdk';
import { TEXTO_ERRO_LEITURA } from './parametros-textos';
import { ApiIndisponivel, DadosInvalidos, NaoAutenticado, SemPermissao, buscarRegistro, textoSemPermissao } from './api';
import { NOMES_MODULOS } from './nomes-modulos';
import { caminhoDosParametros, valoresParaTela, type BlocoParametros, type DescritorParametros } from './parametros-descritor';
import { ROTA_SENHA, TrocarSenhaPendente } from './troca-pendente';

/** `GET /v1/<módulo>/parametros/<seção>` (ADR 0026): `valores` com o padrão já aplicado e `padroes` com os campos sem valor gravado. */
const RespostaParametros = z.object({ valores: z.record(z.string(), z.unknown()), padroes: z.array(z.string()).default([]) });

/**
 * Um bloco por módulo dono (só servidor): sem licença é só o aviso; com licença, lê a seção. 404 = a API do módulo ainda não tem a rota (só o título dos
 * painéis, sem campo). Sessão vencida e senha provisória resolvem com redirect; sem permissão e API fora do ar viram texto fixo, sem dado do registro.
 */
export async function blocoDoModulo(d: DescritorParametros, eu: Pick<EuResposta, 'modulos'>, acesso: string): Promise<BlocoParametros> {
  const base = { modulo: d.modulo, nome: NOMES_MODULOS[d.modulo], secao: d.secao, paineis: d.paineis };
  if (!eu.modulos.some((m) => m.id === d.modulo)) return { ...base, situacao: 'bloqueado' };
  try {
    const r = await buscarRegistro(caminhoDosParametros(d.modulo, d.secao), RespostaParametros, acesso, `parâmetros ${d.modulo}/${d.secao}`);
    if (r === null) return { ...base, situacao: 'sem-rota' };
    return { ...base, situacao: 'ok', valores: valoresParaTela(d.paineis.flatMap((p) => p.campos), r.valores) };
  } catch (e) {
    if (e instanceof SemPermissao) return { ...base, situacao: 'erro', mensagem: textoSemPermissao(e, 'Seu perfil não pode ver estes parâmetros.') };
    if (e instanceof NaoAutenticado) redirect('/sessao/renovar');
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof ApiIndisponivel || e instanceof DadosInvalidos) return { ...base, situacao: 'erro', mensagem: TEXTO_ERRO_LEITURA };
    throw e;
  }
}
