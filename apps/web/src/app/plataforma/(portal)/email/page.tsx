import type { StatusSmtp } from '@macuxierp/platform-sdk';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, lerPainelEmail, lerStatusSmtp, listarUsuariosElegiveisEmail } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TelaEmailPlataforma } from './tela-email';

export const metadata: Metadata = { title: 'E-mail' };

const STATUS_SMTP_PADRAO: StatusSmtp = {
  status: 'pendente',
  escopo: 'produto',
  tem_senha: false,
};

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>E-mail</h1>
      <p className="erro" role="alert">
        Não foi possível carregar o painel de e-mail corporativo.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › E-mail (Frente E, ADR 0029 + T-0238 + T-0242):
 * Tela unificada com 4 abas: Contas e caixas, Domínio e DNS, Servidor SMTP e Entregas.
 * Exclusiva do Master (`superadmin`) ou permissão `plataforma.email` / `plataforma.smtp.ver`.
 */
export default async function EmailPlataformaPagina({
  searchParams,
}: {
  searchParams?: Promise<{ aba?: string | string[] }>;
} = {}) {
  const token = await exigirTokenConfig();
  const params = searchParams ? await searchParams : undefined;
  const abaParam = Array.isArray(params?.aba) ? params.aba[0] : params?.aba;
  let dados: Awaited<ReturnType<typeof carregar>>;
  try {
    dados = await carregar(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    return <Falha e={e} />;
  }
  if (dados === null) redirect(ROTA_ACESSO);
  return (
    <TelaEmailPlataforma
      painelInicial={dados.painel}
      usuariosElegiveisInicial={dados.usuariosElegiveis}
      statusSmtpInicial={dados.statusSmtp}
      abaInicial={abaParam}
    />
  );
}

/** `null` = sem permissão de Master / `plataforma.email` / `plataforma.smtp.ver`. */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  const permissoes: readonly string[] | undefined = eu.permissoes;
  const permitido =
    eu.superadmin.perfil === 'superadmin' ||
    permissoes?.includes('plataforma.email') === true ||
    permissoes?.includes('plataforma.smtp.ver') === true;
  if (!permitido) return null;
  const [painel, elegiveisRes, statusSmtp] = await Promise.all([
    lerPainelEmail(token),
    listarUsuariosElegiveisEmail(token).catch(() => ({ usuarios: [] })),
    lerStatusSmtp(token).catch(() => STATUS_SMTP_PADRAO),
  ]);
  return { painel, usuariosElegiveis: elegiveisRes.usuarios, statusSmtp };
}
