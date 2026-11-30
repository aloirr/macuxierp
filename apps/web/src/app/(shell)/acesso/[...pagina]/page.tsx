import type { Metadata } from 'next';
import { PaginaDoModulo, metadataDaPagina } from '../../[modulo]/[...pagina]/pagina-do-modulo';

type Props = { params: Promise<{ pagina: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const rotaDe = async (params: Props['params']) => `/acesso/${(await params).pagina.join('/')}`;

export const generateMetadata = async ({ params }: Pick<Props, 'params'>): Promise<Metadata> => metadataDaPagina(await rotaDe(params));

/** Acesso (T-0152): Usuários (com Perfis) e Auditoria são telas do core servidas aqui (`lib/rotas-bko`). Perfil sem a permissão: 404. */
export default async function Pagina({ params, searchParams }: Props) {
  return <PaginaDoModulo rotaPublica={await rotaDe(params)} searchParams={searchParams} />;
}
