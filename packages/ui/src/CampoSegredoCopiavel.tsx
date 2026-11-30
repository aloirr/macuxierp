'use client';

import { useEffect, useRef, useState } from 'react';
import { ROTULOS_OLHO_SENHA } from '@macuxierp/platform-sdk';
import { IconeOlho } from './IconeOlho.js';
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

/** Nome acessível do botão "Copiar" (texto visível não muda): "Copiar chave" ou "Copiar senha". */
export const rotuloAcessivelCopiar = (objeto: ObjetoCopia): string => `${TEXTOS_COPIA.copiar} ${objeto}`;

/** Nome acessível do olho: "Mostrar/Ocultar chave"; para senha, o catálogo único do SDK. */
export function rotulosOlho(objeto: ObjetoCopia, visivel: boolean): string {
  if (objeto === 'senha') return visivel ? ROTULOS_OLHO_SENHA.ocultar : ROTULOS_OLHO_SENHA.mostrar;
  return `${visivel ? 'Ocultar' : 'Mostrar'} ${objeto}`;
}

export const MASCARA_SEGREDO = '•'.repeat(12);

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
  const rotuloOlho = rotulosOlho(objeto, visivel);
  const rotuloCopiar = rotuloAcessivelCopiar(objeto);
  const aviso = estado === 'copiada' ? avisoCopiado(objeto) : estado === 'falhou' ? TEXTOS_COPIA.falha : '';

  return (
    <div style={{ ...texto('texto') }}>
      <span id={`${id}-rotulo`} style={{ ...texto('rotulo-dado', 'rotulo-dado'), color: cor('rotuloDestaque'), textTransform: 'uppercase', letterSpacing: 'var(--mx-letras-caixa-alta)', display: 'block', marginBottom: espaco.xs }}>{rotulo}</span>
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
            <IconeOlho riscado={visivel} />
          </button>
        )}
        {recuperavel && (
          <button type="button" className="mx-botao-secundario" onClick={() => void copiar()} aria-label={rotuloCopiar} disabled={desabilitado}>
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
