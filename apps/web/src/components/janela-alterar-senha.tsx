'use client';
import { useId, useState } from 'react';
import { Dialogo } from '@macuxierp/ui';
import { FormularioTrocaSenha, type EstadoTrocaSenha } from '@/components/formulario-troca-senha';
import { trocarSenhaAcao, trocarSenhaBkoAction } from '@/lib/acoes-cliente';

export interface PropsJanelaAlterarSenha {
  modo: 'bko' | 'plataforma';
  aoFechar: () => void;
  aoSucesso: (mensagem: string) => void;
  /** Injeção opcional para testes unitários. */
  acao?: (estado: EstadoTrocaSenha, dados: FormData) => Promise<EstadoTrocaSenha>;
}

/**
 * ERP-UI-08: Troca voluntária de senha em popup (`Dialogo tamanho="media"`, 640 px) sobre a tela atual (BKO e Plataforma).
 * - Preserva regras de complexidade (`RegrasSenha`), renovação de sessão sem `redirect`, foco preso e Tab circular.
 * - Guarda `alterado`: pede confirmação `"Descartar as alterações?"` ao fechar por `X`, `← Voltar`, `Esc` ou `Cancelar` com digitação.
 * - Ordem Regra F12 no rodapé: `Alterar senha` à esquerda, `Cancelar` ao lado.
 */
export function JanelaAlterarSenha({ modo, aoFechar, aoSucesso, acao }: PropsJanelaAlterarSenha) {
  const idForm = useId();
  const [alterado, setAlterado] = useState(false);
  const [estadoEnvio, setEstadoEnvio] = useState({ podeEnviar: false, pendente: false });
  const acaoEfetiva = acao ?? (modo === 'plataforma' ? trocarSenhaAcao : trocarSenhaBkoAction);

  return (
    <Dialogo
      titulo="Alterar senha"
      tamanho="media"
      alterado={alterado}
      aoFechar={aoFechar}
      rodape={({ pedirFechar }) => (
        <>
          <button
            className="mx-botao"
            type="submit"
            form={idForm}
            disabled={!estadoEnvio.podeEnviar || estadoEnvio.pendente}
          >
            {estadoEnvio.pendente ? 'Salvando…' : 'Alterar senha'}
          </button>
          <button
            className="mx-botao-secundario"
            type="button"
            disabled={estadoEnvio.pendente}
            onClick={pedirFechar}
          >
            Cancelar
          </button>
        </>
      )}
    >
      <FormularioTrocaSenha
        acao={acaoEfetiva}
        modoPopup
        idForm={idForm}
        rotuloAtual="Senha atual"
        rotuloBotao="Alterar senha"
        aoAlterar={setAlterado}
        aoMudarEstadoEnvio={setEstadoEnvio}
        aoSucesso={aoSucesso}
      />
    </Dialogo>
  );
}
