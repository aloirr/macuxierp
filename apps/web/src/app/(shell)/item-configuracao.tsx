'use client';
import { useActionState } from 'react';
import { ResultadoAcao } from '@macuxierp/ui';
import { resultadoErro } from '@/lib/resultado-acao';
import { entrarConfigAction } from '@/lib/acoes-cliente';
import { CHAVES_DESTINO_PLATAFORMA, DESTINOS_PLATAFORMA } from '@/lib/plataforma-menu';
import type { EstadoEntrarConfig } from './entrar-config';

/** Rótulo do primeiro item do grupo Plataforma (time Macuxi, T-0152). */
export const ROTULO_CONFIGURACAO = DESTINOS_PLATAFORMA.empresas.rotulo;

/**
 * Parte visual pura: um botão por destino da Plataforma (POST com CSRF, nunca um link GET: a sessão do portal sai da sessão do BKO).
 * O formulário leva só a chave do destino; a ação a resolve numa lista fechada. A recusa (sem acesso) aparece uma vez, no fim do grupo.
 */
export function VisaoItemConfiguracao({ acao, erro, pendente = false }: { acao?: (f: FormData) => void; erro?: string | undefined; pendente?: boolean }) {
  return (
    <>
      {CHAVES_DESTINO_PLATAFORMA.map((chave) => (
        <li key={chave}>
          <form action={acao}>
            <input type="hidden" name="destino" value={chave} />
            <button className="item-menu" type="submit" disabled={pendente} aria-busy={pendente}>{DESTINOS_PLATAFORMA[chave].rotulo}</button>
          </form>
        </li>
      ))}
      {erro && <li><ResultadoAcao resultado={resultadoErro(erro)} /></li>}
    </>
  );
}

export function ItemConfiguracao() {
  const [estado, acao, pendente] = useActionState<EstadoEntrarConfig, FormData>(entrarConfigAction, {});
  return <VisaoItemConfiguracao acao={acao} erro={estado.erro} pendente={pendente} />;
}
