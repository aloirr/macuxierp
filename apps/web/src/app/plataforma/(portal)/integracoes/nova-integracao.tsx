'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CAMINHO_OPENAPI_API_REST, URL_BASE_API_REST } from '@/lib/config/api-rest';
import { ModalChaveGerada, type DadosChaveUnica } from './modal-chave-gerada';
import { ModalNovaIntegracaoRest } from './modal-nova-integracao-rest';

/**
 * Botão "+ Nova integração" no rodapé da tela `Plataforma › Integração` (T-0168 Fase 4, Regra 12).
 * Sem campo "Sentido": abre diretamente `ModalNovaIntegracaoRest` e, após gerar, `ModalChaveGerada`.
 */
export function BotaoNovaIntegracao({
  empresaId,
}: {
  empresaId: string;
  /** Mantido opcional apenas para compatibilidade com chamadas legadas/testes. */
  moduloFdvLicenciado?: boolean;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [chaveUnica, setChaveUnica] = useState<DadosChaveUnica | null>(null);

  return (
    <>
      <div className="rodape-pagina" role="region" aria-label="Ações da página">
        <button type="button" className="mx-botao" onClick={() => setAberto(true)}>
          + Nova integração
        </button>
        <a
          href={CAMINHO_OPENAPI_API_REST}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-botao-secundario"
        >
          Documentação OpenAPI 3.1
        </a>
        <span className="rodape-pagina-nota">
          Base REST: <code className="mono-rest">{URL_BASE_API_REST}</code>
        </span>
      </div>

      {aberto && (
        <ModalNovaIntegracaoRest
          empresaId={empresaId}
          aoCriar={(criada) => {
            setAberto(false);
            setChaveUnica({
              tipo: 'credencial_criada',
              software: criada.nome,
              codigo: criada.conector_id,
              chave: criada.chave,
              escopos: criada.escopos,
            });
            router.refresh();
          }}
          aoFechar={() => setAberto(false)}
        />
      )}

      {chaveUnica && <ModalChaveGerada dados={chaveUnica} aoFechar={() => setChaveUnica(null)} />}
    </>
  );
}
