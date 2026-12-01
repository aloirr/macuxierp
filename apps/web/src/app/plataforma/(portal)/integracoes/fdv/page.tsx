import { redirect } from 'next/navigation';
import { UUID_COMPLETO } from '@/lib/uuid';

/** A tela do FDV virou a tela única Plataforma › Integração (T-0166): o endereço antigo (e o `?empresa=`) segue para ela. */
export default async function IntegracaoFdvAntiga({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const e = Array.isArray(sp.empresa) ? sp.empresa[0] : sp.empresa;
  redirect(e && UUID_COMPLETO.test(e) ? `/plataforma/integracoes?empresa=${e}` : '/plataforma/integracoes');
}
