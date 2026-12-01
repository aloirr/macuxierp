'use client';
import { useActionState } from 'react';
import { ResultadoAcao } from '@macuxierp/ui';
import type { EstadoEntrarConfig } from '@/app/(shell)/entrar-config';
import { entrarConfigAction } from '@/lib/acoes-cliente';
import { resultadoErro } from '@/lib/resultado-acao';

export const TITULO_SESSAO_VENCIDA = 'Sessão da Plataforma vencida';
export const ROTULO_ENTRAR_DE_NOVO = 'Entrar de novo';

/** Parte visual pura (testável sem hook). O botão é do rodapé do bloco, o único da tela (regra 12). */
export function VisaoSessaoVencida({ acao, erro, pendente = false }: { acao?: (f: FormData) => void; erro?: string | undefined; pendente?: boolean }) {
  return (
    <form action={acao} role="alert">
      <h1>{TITULO_SESSAO_VENCIDA}</h1>
      <div className="bloco">
        <p>O acesso à Plataforma venceu. Sua sessão do ERP continua ativa: entre de novo para seguir.</p>
        {erro && <ResultadoAcao resultado={resultadoErro(erro)} />}
      </div>
      <input type="hidden" name="destino" value="empresas" />
      <div className="rodape-pagina">
        <button className="mx-botao" type="submit" disabled={pendente} aria-busy={pendente}>{ROTULO_ENTRAR_DE_NOVO}</button>
      </div>
    </form>
  );
}

/** Aviso na casca quando o token do portal venceu e a sessão do BKO segue viva (T-0159): "Entrar de novo" é POST (CSRF) e abre uma sessão nova do portal. */
export function SessaoVencida() {
  const [estado, acao, pendente] = useActionState<EstadoEntrarConfig, FormData>(entrarConfigAction, {});
  return <VisaoSessaoVencida acao={acao} erro={estado.erro} pendente={pendente} />;
}
