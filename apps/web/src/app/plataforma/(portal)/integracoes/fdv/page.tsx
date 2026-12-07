import { redirect } from 'next/navigation';
import { UUID_COMPLETO } from '@/lib/uuid';

/** A tela do FDV foi unificada em Empresa › Integração (`/empresa/integracao?aba=api`, Fase ERP-1D): o endereço antigo (e o `?empresa=`) segue para ela. */
export default async function IntegracaoFdvAntiga({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const e = Array.isArray(sp.empresa) ? sp.empresa[0] : sp.empresa;
  const destino = '/empresa/integracao?aba=api';
  redirect(
    e && UUID_COMPLETO.test(e)
      ? `/plataforma/sessao/empresa/${encodeURIComponent(e)}?destino=${encodeURIComponent(destino)}`
      : destino,
  );
}
