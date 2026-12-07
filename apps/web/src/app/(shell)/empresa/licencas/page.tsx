import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { Licenca } from '@macuxierp/core/contracts';
import {
  FichaAssinaturaSchema,
  ListaPlanosSchema,
  type FichaAssinatura,
  type ModuloId,
  type Plano,
} from '@macuxierp/platform-sdk';
import { montarLinhasBko } from '@/components/licencas/modelo-licencas';
import { TelaLicencas } from '@/components/licencas/tela-licencas';
import { getValidado } from '@/lib/api';
import { lerAssinaturaPlataforma, lerEmpresa, listarPlanosPlataforma, listarUsuarios } from '@/lib/config/api';
import { lerApoio } from '@/lib/config/empresa';
import { mostraEmpresas } from '@/lib/config/menu-config';
import { ROTA_ENCERRAR } from '@/lib/config/sessao';
import { lerSessaoPlataformaOpcional } from '@/lib/config/sessao-opcional';
import { MANIFESTOS } from '@/lib/manifestos';
import { COOKIE_ACESSO, contexto, temRefreshBko } from '@/lib/sessao';

export const metadata: Metadata = { title: 'Licenças' };

async function lerLicencasBko(): Promise<Map<ModuloId, { ativo: boolean; validoAte: string | null }> | null> {
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return null;
  try {
    const r = await getValidado('/v1/core/licencas', z.object({ itens: z.array(Licenca) }), acesso, 'licencas', true);
    return new Map(r.itens.map((l) => [l.modulo, { ativo: l.ativo, validoAte: l.valido_ate }]));
  } catch {
    return null;
  }
}

async function assinaturaAtual(): Promise<FichaAssinatura | null> {
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return null;
  try {
    const r = await getValidado('/v1/core/assinatura', z.object({ assinatura: FichaAssinaturaSchema.nullable() }), acesso, 'assinatura', true);
    return r.assinatura;
  } catch {
    return null;
  }
}

async function listarPlanosBko(): Promise<Plano[]> {
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return [];
  try {
    const r = await getValidado('/v1/core/planos', ListaPlanosSchema, acesso, 'planos', true);
    return r.planos;
  } catch {
    return [];
  }
}

/**
 * Empresa › Licenças unificada (`/empresa/licencas`, Fase ERP-1D):
 * - Com sessão de plataforma e permissão `plataforma.empresas`: renderiza `TelaLicencas` em `modo="plataforma"`
 *   (habilitando módulos, isenção e ações de superadmin para a empresa ativa);
 * - Para usuário comum do BKO: renderiza `TelaLicencas` em `modo="bko"`.
 */
export default async function Licencas() {
  const plat = await lerSessaoPlataformaOpcional();
  const podePlataformaEmpresas = Boolean(plat && mostraEmpresas(plat.eu.permissoes));

  if (podePlataformaEmpresas && plat) {
    let escolhida = plat.eu.empresa_ativa?.id ?? '';
    if (!escolhida && (await temRefreshBko())) {
      escolhida = (await contexto()).eu.empresa.id;
    }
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

    const empresa = (await ler(() => lerEmpresa(plat.token, escolhida))).valor;
    if (!empresa) {
      return (
        <>
          <h1>Licenças</h1>
          <p className="erro" role="alert">Não foi possível abrir a empresa escolhida.</p>
        </>
      );
    }

    const planosAtivos = plat.eu.planos_ativos === true;
    const [usuariosLidos, assinaturaLida, planosLidos] = await Promise.all([
      ler(() => listarUsuarios(plat.token, escolhida)),
      planosAtivos ? ler(() => lerAssinaturaPlataforma(plat.token, escolhida)) : Promise.resolve({ valor: null }),
      planosAtivos ? ler(() => listarPlanosPlataforma(plat.token)) : Promise.resolve({ valor: [] }),
    ]);

    const deps = MANIFESTOS.map((m) => ({ id: m.id, depende: m.depende }));

    return (
      <TelaLicencas
        key={empresa.id}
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

  const { eu } = await contexto();
  const [lidas, assinatura, planos] = await Promise.all([lerLicencasBko(), assinaturaAtual(), listarPlanosBko()]);
  const vigentes = new Set<ModuloId>(eu.modulos.map((m) => m.id));
  const entradas = MANIFESTOS.filter((m) => m.id !== 'core').flatMap((m) => {
    const l = lidas ? lidas.get(m.id) : vigentes.has(m.id) ? { ativo: true, validoAte: undefined } : undefined;
    return l ? [{ modulo: m.id, ativo: l.ativo, validoAte: l.validoAte }] : [];
  });
  const linhas = montarLinhasBko({ licencas: entradas, assinatura });
  const modulosAtivos = entradas.filter((e) => e.ativo).map((e) => e.modulo);
  const podeGerir = eu.usuario?.perfil === 'administrador';

  return (
    <TelaLicencas
      key={eu.empresa.id}
      modo="bko"
      fuso={eu.empresa.fuso}
      linhas={linhas}
      assinatura={assinatura}
      planos={planos}
      modulosAtivos={modulosAtivos}
      podeVerUsuarios={podeGerir}
      editavel={podeGerir}
    />
  );
}
