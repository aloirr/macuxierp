import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TelaLicencas } from '@/components/licencas/tela-licencas';
import {
  definirEmpresaAtivaPlataforma,
  lerAssinaturaPlataforma,
  lerEmpresa,
  listarPlanosPlataforma,
  listarUsuarios,
} from '@/lib/config/api';
import { lerApoio } from '@/lib/config/empresa';
import { ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { MANIFESTOS } from '@/lib/manifestos';
import { UUID_COMPLETO } from '@/lib/uuid';

export const metadata: Metadata = { title: 'Licenças' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Empresa › Licenças no portal do Superadmin (`/plataforma/licencas`):
 * - Lê a empresa ativa da caixinha lateral (`eu.empresa_ativa`); `?empresa=<uuid>` persiste em `ultima_empresa_id` e redireciona.
 * - Compartilha o mesmo componente `TelaLicencas` em Tabela Padrão Modelo 1 com o BKO (`/empresa/licencas`).
 */
export default async function LicencasPlataforma({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const pedida = um(sp.empresa);
  const token = await exigirTokenConfig();
  const eu = await exigirPermissaoConfig('plataforma.empresas', token);

  if (pedida) {
    if (!UUID_COMPLETO.test(pedida)) {
      return (
        <>
          <h1>Licenças</h1>
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </>
      );
    }
    try {
      await definirEmpresaAtivaPlataforma(token, pedida);
    } catch (e) {
      if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
      return (
        <>
          <h1>Licenças</h1>
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </>
      );
    }
    redirect('/plataforma/licencas');
  }

  const escolhida = eu.empresa_ativa?.id ?? '';
  if (!escolhida) {
    return (
      <>
        <h1>Licenças</h1>
        <p className="apoio">Selecione uma empresa em Empresas para gerenciar as licenças.</p>
        <div className="rodape-pagina">
          <Link className="mx-botao-secundario" href="/plataforma">
            Ir para Empresas
          </Link>
        </div>
      </>
    );
  }

  const ler = async <T,>(f: () => Promise<T>) => {
    const r = await lerApoio(f);
    if (r.naoAutenticado) redirect(ROTA_ENCERRAR);
    return r;
  };

  const empresa = (await ler(() => lerEmpresa(token, escolhida))).valor;
  if (!empresa) {
    return (
      <>
        <h1>Licenças</h1>
        <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
      </>
    );
  }

  const planosAtivos = eu.planos_ativos === true;
  const [usuariosLidos, assinaturaLida, planosLidos] = await Promise.all([
    ler(() => listarUsuarios(token, escolhida)),
    planosAtivos ? ler(() => lerAssinaturaPlataforma(token, escolhida)) : Promise.resolve({ valor: null }),
    planosAtivos ? ler(() => listarPlanosPlataforma(token)) : Promise.resolve({ valor: [] }),
  ]);

  const deps = MANIFESTOS.map((m) => ({ id: m.id, depende: m.depende }));

  return (
    <TelaLicencas
      modo="plataforma"
      empresaId={empresa.id}
      empresaNome={empresa.nome}
      empresaCodigo={empresa.codigo}
      fuso={empresa.fuso}
      editavel={empresa.situacao !== 'encerrado'}
      modulosSalvos={empresa.modulos}
      usuarios={usuariosLidos.valor?.itens ?? null}
      deps={deps}
      planosAtivos={planosAtivos}
      assinatura={assinaturaLida.valor ?? null}
      planos={planosLidos.valor ?? []}
    />
  );
}
