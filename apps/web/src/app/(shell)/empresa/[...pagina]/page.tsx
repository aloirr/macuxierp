import type { Metadata } from 'next';
import { PaginaDoModulo, metadataDaPagina } from '../../[modulo]/[...pagina]/pagina-do-modulo';

type Props = { params: Promise<{ pagina: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const rotaDe = async (params: Props['params']) => `/empresa/${(await params).pagina.join('/')}`;

export const generateMetadata = async ({ params }: Pick<Props, 'params'>): Promise<Metadata> => metadataDaPagina(await rotaDe(params));

/**
 * Empresa (T-0152): Dados cadastrais e Integração são telas dos módulos (core e integração FDV) servidas aqui (`lib/rotas-bko`);
 * Licenças é a página ao lado. Rota fora da tabela, módulo sem licença ou perfil sem acesso: 404.
 */
export default async function Pagina({ params, searchParams }: Props) {
  return <PaginaDoModulo rotaPublica={await rotaDe(params)} searchParams={searchParams} />;
}
