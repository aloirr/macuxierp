import type { Metadata } from 'next';
import { PaginaDoModulo, metadataDaPagina } from './pagina-do-modulo';

type Props = { params: Promise<{ modulo: string; pagina: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const rotaDe = async (params: Props['params']) => {
  const { modulo, pagina } = await params;
  return `/${[modulo, ...pagina].join('/')}`;
};

export const generateMetadata = async ({ params }: Pick<Props, 'params'>): Promise<Metadata> => metadataDaPagina(await rotaDe(params));

/** Telas dos módulos em `/<modulo>/<...pagina>` (a rota vem das páginas que o módulo declara). Módulo sem licença ou perfil sem acesso: 404. */
export default async function Pagina({ params, searchParams }: Props) {
  return <PaginaDoModulo rotaPublica={await rotaDe(params)} searchParams={searchParams} />;
}
