import { redirect } from 'next/navigation';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig } from '@/lib/config/sessao';
import { UUID_COMPLETO } from '@/lib/uuid';

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Rota legada `/plataforma/licencas` (Fase ERP-1D):
 * redireciona para a tela canônica unificada `/empresa/licencas`; quando vier `?empresa=<uuid>`,
 * passa antes pelo Route Handler `/plataforma/sessao/empresa/[id]` para ativar a empresa e emitir `mx_acesso`.
 */
export default async function LicencasPlataforma({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const pedida = um(sp.empresa);
  const token = await exigirTokenConfig();
  await exigirPermissaoConfig('plataforma.empresas', token);

  const destino = '/empresa/licencas';
  if (pedida) {
    if (!UUID_COMPLETO.test(pedida)) {
      return (
        <>
          <h1>Licenças</h1>
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </>
      );
    }
    redirect(`/plataforma/sessao/empresa/${encodeURIComponent(pedida)}?destino=${encodeURIComponent(destino)}`);
  }

  redirect(destino);
}
