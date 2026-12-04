'use client';
import { Dialogo, DialogoMotivo } from '@macuxierp/ui';
import { useEffect, useRef, useState } from 'react';
import { exemploCabecalhosRest, resumirEscoposApiRest } from '@/lib/config/api-rest';

export interface DadosChaveUnica {
  readonly tipo: 'credencial_criada' | 'credencial_rotacionada' | 'credencial_copiada' | 'webhook_segredo';
  readonly software: string;
  readonly codigo: string;
  readonly chave: string;
  readonly escopos?: readonly string[];
  readonly urlWebhook?: string;
}

/**
 * Modal pós-criação / rotação / fallback de cópia autenticada: exibe a chave da API (`mk_live_...`)
 * ou segredo de webhook (`whsec_...`) (640 px, `tamanho="media"`), com aviso RN-CORE-42, cabeçalhos
 * REST de exemplo, botão "Copiar chave" com feedback imediato ("Copiada!") e proteção ao fechar sem copiar.
 */
export function ModalChaveGerada({
  dados,
  aoFechar,
}: {
  dados: DadosChaveUnica;
  aoFechar: () => void;
}) {
  const [copiada, setCopiada] = useState<'sim' | 'falhou' | null>(null);
  const [confirmandoFechar, setConfirmandoFechar] = useState(false);
  const btnCopiar = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!confirmandoFechar) btnCopiar.current?.focus();
  }, [confirmandoFechar]);

  const ehWebhook = dados.tipo === 'webhook_segredo';
  const ehCopiada = dados.tipo === 'credencial_copiada';
  const titulo = ehWebhook
    ? 'Segredo do webhook gerado'
    : dados.tipo === 'credencial_rotacionada'
      ? 'Nova chave gerada'
      : ehCopiada
        ? 'Chave de acesso'
        : 'Chave gerada';

  const aviso = ehWebhook
    ? 'Copie este segredo agora. Ele não será exibido novamente. Em rotações, o segredo anterior continua válido por 24 h (janela dupla).'
    : ehCopiada
      ? 'O navegador bloqueou a cópia automática. Copie a chave abaixo manualmente; esta consulta autenticada (RN-CORE-42) ficou registrada em auditoria.'
      : 'Copie esta chave agora. Ela só é exibida uma única vez; cópias posteriores (RN-CORE-42) exigem sua senha e ficam em auditoria.';

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(dados.chave);
      setCopiada('sim');
    } catch {
      setCopiada('falhou');
    }
  };

  const tentarFechar = () => {
    if (copiada === 'sim' || ehCopiada) return aoFechar();
    setConfirmandoFechar(true);
  };

  return (
    <>
      <Dialogo
        titulo={titulo}
        tamanho="media"
        aviso={aviso}
        tomAviso="aviso"
        aoFechar={tentarFechar}
        rodape={
          <div className="barra-acoes">
            <button
              ref={btnCopiar}
              type="button"
              className="mx-botao"
              onClick={() => void copiar()}
            >
              {ehWebhook ? 'Copiar segredo' : 'Copiar chave'}
            </button>
            <button type="button" className="mx-botao-secundario" onClick={tentarFechar}>
              Fechar
            </button>
            <span className="status-rodape-rest" role="status" aria-live="polite">
              {copiada === 'sim'
                ? 'Copiada!'
                : copiada === 'falhou'
                  ? 'Não foi possível copiar automaticamente. Selecione e copie o código acima.'
                  : ''}
            </span>
          </div>
        }
      >
        <dl className="faixa-resumo-modal-rest">
          <div>
            <dt>Software</dt>
            <dd>
              <strong>{dados.software}</strong>
            </dd>
          </div>
          <div>
            <dt>Código</dt>
            <dd className="mono-rest">{dados.codigo}</dd>
          </div>
          <div>
            <dt>{ehWebhook ? 'Destino' : 'Escopos'}</dt>
            <dd className={ehWebhook ? 'mono-rest' : undefined}>
              {ehWebhook ? dados.urlWebhook ?? '—' : resumirEscoposApiRest(dados.escopos ?? [])}
            </dd>
          </div>
        </dl>

        <div className="campo">
          <span>{ehWebhook ? 'Segredo de assinatura (HMAC-SHA256)' : 'Chave de API'}</span>
          <code className="segredo" data-segredo style={{ wordBreak: 'break-all' }}>
            {dados.chave}
          </code>
        </div>

        {!ehWebhook && (
          <div className="campo">
            <span>Cabeçalhos nas chamadas REST</span>
            <pre className="exemplo-header-rest">{exemploCabecalhosRest(dados.codigo)}</pre>
          </div>
        )}
      </Dialogo>

      {confirmandoFechar && (
        <DialogoMotivo
          titulo={ehWebhook ? 'Fechar sem copiar o segredo?' : 'Fechar sem copiar a chave?'}
          aviso={
            ehWebhook
              ? 'O segredo não será exibido novamente. Se precisar depois, será necessário rotacioná-lo.'
              : 'Sem copiar agora, você precisará confirmar sua senha (RN-CORE-42) ou gerar uma nova chave.'
          }
          semTexto
          destrutivo
          rotuloConfirmar="Fechar sem copiar"
          rotuloFechar="Voltar"
          aoConfirmar={aoFechar}
          aoCancelar={() => setConfirmandoFechar(false)}
        />
      )}
    </>
  );
}
