'use client';

import { useEffect, useRef, useState } from 'react';
import { ROTULOS_OLHO_SENHA } from '@macuxierp/platform-sdk';
import { campoBase, cor, espaco, texto } from './estilos.js';
import { avisoCopiado, TEXTOS_COPIA, type ObjetoCopia } from './textosCopia.js';

export interface CampoSegredoCopiavelProps {
  /** Liga o rótulo ao valor (`<id>-valor`). */
  id: string;
  /** Rótulo visível (ex.: "Chave de integração"). */
  rotulo: string;
  /** Define o aviso de sucesso: `chave` ("Chave copiada.") ou `senha` ("Senha copiada."). Padrão: `chave`. */
  objeto?: ObjetoCopia;
  /** Valor em claro, só no estado da tela (nunca em URL, storage ou log). `undefined` = ainda não buscado: mostra a máscara. */
  valor?: string;
  /** Controlado pela tela: `true` mostra o valor (se houver), `false` mostra a máscara. */
  visivel: boolean;
  /** Sem ele não há olho. A tela busca o valor (pedindo a senha de novo) antes de ligar `visivel`. */
  aoAlternar?: () => void;
  /**
   * Ação da tela que obtém o valor para copiar (ela pede a senha de novo e chama a API).
   * Devolve o valor, ou `null` se a pessoa desistiu (sem aviso). O componente não guarda o retorno.
   */
  obterValor: () => Promise<string | null>;
  /** `false`: chave antiga, sem cópia possível; no lugar do botão aparece "Troque uma vez para poder copiar depois.". Padrão `true`. */
  recuperavel?: boolean;
  desabilitado?: boolean;
}

export type ResultadoCopia = 'copiada' | 'falhou' | 'cancelada';

/** Pede o valor à tela e o escreve na área de transferência; não guarda nada. */
export async function executarCopia(
  obterValor: () => Promise<string | null>,
  escrever: (valor: string) => Promise<void>,
): Promise<ResultadoCopia> {
  try {
    const v = await obterValor();
    if (v === null) return 'cancelada';
    await escrever(v);
    return 'copiada';
  } catch {
    return 'falhou';
  }
}

export const MASCARA_SEGREDO = '•'.repeat(12);

/** Ícones Tabler IconEye e IconEyeOff (MIT), como no CampoSenha. */
const olho = (riscado: boolean) => (
  <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {riscado ? (
      <>
        <path d="M10.585 10.587a2 2 0 0 0 2.829 2.828" />
        <path d="M16.681 16.673a8.717 8.717 0 0 1 -4.681 1.327c-3.6 0 -6.6 -2 -9 -6c1.272 -2.12 2.712 -3.678 4.32 -4.674m2.86 -1.146a9.055 9.055 0 0 1 1.82 -.18c3.6 0 6.6 2 9 6c-.666 1.11 -1.379 2.067 -2.138 2.87" />
        <path d="M3 3l18 18" />
      </>
    ) : (
      <>
        <path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" />
        <path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6" />
      </>
    )}
  </svg>
);

/** Valor do segredo, mascarado ou em claro, com botão "Copiar"; ver docs/design/campo-segredo-copiavel/README.md. */
export function CampoSegredoCopiavel({ id, rotulo, objeto = 'chave', valor, visivel, aoAlternar, obterValor, recuperavel = true, desabilitado }: CampoSegredoCopiavelProps) {
  const [estado, setEstado] = useState<ResultadoCopia | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copiar() {
    clearTimeout(timer.current);
    setEstado(null);
    const r = await executarCopia(obterValor, (v) => navigator.clipboard.writeText(v));
    setEstado(r === 'cancelada' ? null : r);
    if (r === 'copiada') timer.current = setTimeout(() => setEstado(null), TEXTOS_COPIA.duracaoCopiadaMs);
  }

  const mostrando = visivel && valor !== undefined;
  const rotuloOlho = visivel ? ROTULOS_OLHO_SENHA.ocultar : ROTULOS_OLHO_SENHA.mostrar;
  const aviso = estado === 'copiada' ? avisoCopiado(objeto) : estado === 'falhou' ? TEXTOS_COPIA.falha : '';

  return (
    <div style={{ ...texto('texto') }}>
      <span id={`${id}-rotulo`} style={{ ...texto('rotulo-dado', 'rotulo-campo'), display: 'block', marginBottom: espaco.xs }}>{rotulo}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: espaco.sm }}>
        <output
          id={`${id}-valor`}
          aria-labelledby={`${id}-rotulo`}
          style={{
            ...campoBase,
            ...texto('texto'),
            flex: '1 1 auto',
            minWidth: 0,
            boxSizing: 'border-box',
            height: 'var(--mx-medida-altura-campo)',
            display: 'flex',
            alignItems: 'center',
            padding: `0 ${espaco.md}px`,
            background: cor('branco'),
            overflowWrap: 'anywhere',
            userSelect: 'all',
          }}
        >
          {mostrando ? valor : MASCARA_SEGREDO}
        </output>
        {aoAlternar && recuperavel && (
          <button type="button" className="mx-botao-secundario" onClick={aoAlternar} aria-label={rotuloOlho} title={rotuloOlho} disabled={desabilitado}>
            {olho(visivel)}
          </button>
        )}
        {recuperavel && (
          <button type="button" className="mx-botao-secundario" onClick={() => void copiar()} disabled={desabilitado}>
            {estado === 'copiada' ? TEXTOS_COPIA.copiada : TEXTOS_COPIA.copiar}
          </button>
        )}
      </div>
      {recuperavel ? (
        <p
          id={`${id}-aviso`}
          role="status"
          aria-live="polite"
          style={{ ...texto('micro'), color: estado === 'falhou' ? cor('erroTexto') : cor('textoSecundario'), margin: `${espaco.xs}px 0 0` }}
        >
          {aviso}
        </p>
      ) : (
        <p id={`${id}-nao-recuperavel`} style={{ ...texto('pequeno'), color: cor('textoSecundario'), margin: `${espaco.xs}px 0 0` }}>{TEXTOS_COPIA.naoRecuperavel}</p>
      )}
    </div>
  );
}
