import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { FormularioParametros } from '@/components/parametros/formulario-parametros';
import { NOMES_MODULOS } from '@/lib/nomes-modulos';
import { PERFIL_DOS_PARAMETROS, secaoDeParametros } from '@/lib/parametros';
import { blocoDoModulo } from '@/lib/parametros-bloco';
import { TEXTO_BLOQUEIO, TEXTO_EM_MONTAGEM } from '@/lib/parametros-textos';
import { DESCRITORES_PARAMETROS, descritoresDaSecao } from '@/lib/parametros-descritor';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';

type Props = { params: Promise<{ secao: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const secao = secaoDeParametros((await params).secao);
  return secao ? { title: secao.rotulo } : {};
}

/**
 * Parâmetros > <seção> (T-0152, SIM-MENU): os painéis dos módulos donos que têm descritor registrado (`lib/parametros-descritor`), lado a lado na grade
 * de 12 colunas, com Descartar · Salvar no rodapé da página. Seção sem descritor continua com a faixa "em montagem" (nada de botão morto). Seção
 * desconhecida ou perfil que não administra a empresa: 404. A API revalida perfil, tenant e licença em toda rota.
 */
export default async function Parametros({ params }: Props) {
  const secao = secaoDeParametros((await params).secao);
  const { eu } = await contexto();
  if (!secao || eu.usuario.perfil !== PERFIL_DOS_PARAMETROS) notFound();
  const descritores = descritoresDaSecao(secao.slug, DESCRITORES_PARAMETROS);
  if (descritores.length === 0) {
    return (
      <>
        <h1>{secao.rotulo}</h1>
        {eu.modulos.some((m) => m.id === secao.modulo) ? (
          <p className="faixa-aviso" role="status">{TEXTO_EM_MONTAGEM}</p>
        ) : (
          <p className="faixa-aviso" role="status">{TEXTO_BLOQUEIO(NOMES_MODULOS[secao.modulo])}</p>
        )}
      </>
    );
  }
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value ?? '';
  const blocos = await Promise.all(descritores.map((d) => blocoDoModulo(d, eu, acesso)));
  return (
    <>
      <h1>{secao.rotulo}</h1>
      <FormularioParametros blocos={blocos} />
    </>
  );
}
