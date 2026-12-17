import { redirect } from 'next/navigation';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig } from '@/lib/config/sessao';
import { UUID_COMPLETO } from '@/lib/uuid';

/**
 * Rota legada `/plataforma/empresas/[id]` (Fase ERP-1D):
 * ativa a empresa no contexto do Superadmin via Route Handler (`/plataforma/sessao/empresa/[id]`, que persiste
 * `empresa_ativa` e emite `mx_acesso`) e redireciona para a tela canônica do BKO (`/empresa/dados-cadastrais`,
 * ou `/empresa/integracao?aba=api` para links antigos `?aba=integracao|dados|cargas`).
 */
export default async function Empresa({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ criada?: string; aba?: string }>;
}) {
  const { id } = await params;
  const { criada, aba } = await searchParams;
  const token = await exigirTokenConfig();
  await exigirPermissaoConfig('plataforma.empresas', token);
  if (!UUID_COMPLETO.test(id)) redirect('/plataforma');

  const destino =
    aba === 'usuarios'
      ? '/acesso/usuarios'
      : aba === 'filiais'
        ? '/cadastros/filiais'
        : aba === 'integracao' || aba === 'dados' || aba === 'cargas'
          ? '/empresa/integracao?aba=api'
          : criada === '1'
            ? '/empresa/dados-cadastrais?criada=1'
            : '/empresa/dados-cadastrais';

  redirect(`/plataforma/sessao/empresa/${encodeURIComponent(id)}?destino=${encodeURIComponent(destino)}`);
}
