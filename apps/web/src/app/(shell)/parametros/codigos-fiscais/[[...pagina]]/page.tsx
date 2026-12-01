import type { Metadata } from 'next';
import { PaginaDoModulo, metadataDaPagina } from '../../../[modulo]/[...pagina]/pagina-do-modulo';

type Props = { params: Promise<{ pagina?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const rotaDe = async (params: Props['params']) => `/parametros/codigos-fiscais${((await params).pagina ?? []).map((p) => `/${p}`).join('')}`;

export const generateMetadata = async ({ params }: Pick<Props, 'params'>): Promise<Metadata> => metadataDaPagina(await rotaDe(params));

/**
 * Parâmetros › Códigos fiscais (TST-0014): NCM, CEST, CFOP e IBGE, só leitura. A tela é a "Tabelas oficiais" do módulo cadastros, servida aqui (`lib/rotas-bko`);
 * a rota antiga `/cadastros/oficiais` redireciona em 308. Rota ao lado de `/parametros/[secao]` (a mais específica vale). Sem a licença do cadastros ou sem `cadastros.ver`: 404.
 */
export default async function Pagina({ params, searchParams }: Props) {
  return <PaginaDoModulo rotaPublica={await rotaDe(params)} searchParams={searchParams} />;
}
