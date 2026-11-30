import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { contexto } from '@/lib/sessao';
import { NOMES_MODULOS } from '@/lib/nomes-modulos';
import { PERFIL_DOS_PARAMETROS, secaoDeParametros } from '@/lib/parametros';

type Props = { params: Promise<{ secao: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const secao = secaoDeParametros((await params).secao);
  return secao ? { title: secao.rotulo } : {};
}

/**
 * Parâmetros > <seção> (T-0152): casca da etapa de navegação. O conteúdo (painéis na grade de 12 colunas, Descartar e Salvar no rodapé)
 * entra na etapa seguinte, com a API de parâmetros do módulo dono. Seção desconhecida ou perfil que não administra a empresa: 404.
 * Módulo sem licença (abriu pela URL, o menu nem mostra): faixa de bloqueio (RN-CORE-02).
 */
export default async function Parametros({ params }: Props) {
  const secao = secaoDeParametros((await params).secao);
  const { eu } = await contexto();
  if (!secao || eu.usuario.perfil !== PERFIL_DOS_PARAMETROS) notFound();
  const licenciado = eu.modulos.some((m) => m.id === secao.modulo);
  return (
    <>
      <h1>{secao.rotulo}</h1>
      {licenciado ? (
        <p className="faixa-aviso" role="status">Em montagem: os parâmetros desta seção chegam na próxima versão.</p>
      ) : (
        <p className="faixa-aviso" role="status">O módulo {NOMES_MODULOS[secao.modulo]} não está licenciado para esta empresa. Para contratar, fale com a Macuxi.</p>
      )}
    </>
  );
}
