import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { JanelaCadastro } from '@/components/descritor/janela-cadastro';
import { euPlataforma, lerPerfis, listarEquipe } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO, ROTA_PERFIS } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { JanelaPerfil } from './janela-perfil';
import { ListaPerfis } from './lista-perfis';

export const metadata: Metadata = { title: 'Perfis' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const AVISOS = Object.freeze({ salvo: 'Perfil atualizado.' } as const);

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>Perfis</h1>
      <p className="erro">Não foi possível carregar os perfis.</p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma > Perfis (T-0165, RN-CORE-55): só o Master. Os outros perfis voltam a Usuários (a API também recusa, 403). A lista tem o Master em
 * "Somente leitura" e a edição da matriz abre em janela sobre ela (`?editar=administrador|consulta_equipe`). Os redirects ficam fora do try.
 */
export default async function Perfis({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await exigirTokenConfig();
  let dados: Awaited<ReturnType<typeof carregar>>;
  try {
    dados = await carregar(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    return <Falha e={e} />;
  }
  if (dados === null) redirect(ROTA_ACESSO);
  const [{ perfis }, { usuarios }] = dados;
  const quantos = Object.fromEntries(['superadmin', 'administrador', 'consulta_equipe'].map((p) => [p, usuarios.filter((u) => u.perfil === p).length]));
  const alvo = perfis.find((p) => p.perfil === um(sp.editar));
  const chave = um(sp.aviso) ?? '';
  const aviso = Object.hasOwn(AVISOS, chave) ? AVISOS[chave as keyof typeof AVISOS] : null;
  return (
    <>
      <ListaPerfis perfis={perfis} quantos={quantos} aviso={aviso} />
      {alvo && (
        <JanelaCadastro titulo={`Editar perfil: ${alvo.perfil === 'administrador' ? 'Administrador' : 'Analista'}`} tamanho="media" urlDaLista={ROTA_PERFIS} salvo="Perfil atualizado.">
          <JanelaPerfil key={alvo.perfil} perfil={alvo} />
        </JanelaCadastro>
      )}
    </>
  );
}

/** `null` = não é o Master (volta a Usuários). */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  if (eu.superadmin.perfil !== undefined && eu.superadmin.perfil !== 'superadmin') return null;
  return Promise.all([lerPerfis(token), listarEquipe(token)]);
}
