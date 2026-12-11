import type { CSSProperties } from 'react';
import { ROTULOS_OLHO_SENHA } from '@macuxierp/platform-sdk';
import { IconeOlho } from './IconeOlho.js';
import { campoBase, canto, cor, espaco, mensagemErro, texto } from './estilos.js';

export interface CampoSenhaProps {
  /** Obrigatório: liga o rótulo ao campo e dá o id do erro (`<id>-erro`). */
  id: string;
  /** Rótulo visível do campo (ex.: "Senha", "Senha nova"). */
  rotulo: string;
  /** Valor atual, só no estado do formulário (nunca em URL, storage ou log). */
  valor: string;
  aoMudar: (valor: string) => void;
  /** Controlado pela tela: `true` mostra a senha, `false` (comece assim) a oculta. */
  visivel: boolean;
  /** Troca `visivel`. Sem ele não há olho (ex.: "Repita a senha", que segue o `visivel` do "Senha nova"). */
  aoAlternar?: () => void;
  /** `entrada` (padrão, login e senha atual): `current-password`. `criacao` (senha nova): `new-password`. */
  finalidade?: 'entrada' | 'criacao';
  nome?: string;
  /** Erro de campo (MC-0015): borda vermelha e texto embaixo, lido pelo leitor de tela. */
  erro?: string | undefined;
  /** Id do elemento da tela que descreve o campo (ex.: a lista de regras da senha); entra no `aria-describedby`. */
  descrito?: string;
  /** Padrão: obrigatório. */
  obrigatorio?: boolean;
  desabilitado?: boolean;
}

/** Olho: quadrado da altura do campo (`alturaCampo`, 34 px) colado à direita, só ícone, sem fundo nem borda própria (hover e foco em `.mx-olho`, `botoes.css`). */
const botaoOlho: CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 0,
  width: 'var(--mx-medida-altura-campo)',
  height: 'var(--mx-medida-altura-campo)',
  /** MC-0204: a fonte do botão, e não a do navegador (13,33 px). */
  fontFamily: 'var(--mx-fonte-texto)',
  fontSize: 'var(--mx-tamanho-texto)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  border: 'none',
  borderRadius: canto,
  background: 'transparent',
  color: cor('textoSecundario'),
  cursor: 'pointer',
};

/** Campo de senha com olho à direita, controlado pela tela; ver docs/design/campo-senha/README.md. */
export function CampoSenha({ id, rotulo, valor, aoMudar, visivel, aoAlternar, finalidade = 'entrada', nome, erro, descrito, obrigatorio = true, desabilitado }: CampoSenhaProps) {
  const rotuloOlho = visivel ? ROTULOS_OLHO_SENHA.ocultar : ROTULOS_OLHO_SENHA.mostrar;
  const descricao = [descrito, erro ? `${id}-erro` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div style={{ ...texto('texto') }}>
      <label htmlFor={id} style={{ ...texto('rotulo-dado', 'rotulo-campo'), display: 'block', marginBottom: espaco.xs }}>
        {rotulo}
        {obrigatorio && <span className="mx-obrigatorio-ast" aria-hidden="true">*</span>}
      </label>
      <div style={{ position: 'relative' }}>
        <input
          id={id}
          name={nome}
          type={visivel ? 'text' : 'password'}
          value={valor}
          onChange={(e) => aoMudar(e.target.value)}
          autoComplete={finalidade === 'criacao' ? 'new-password' : 'current-password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required={obrigatorio}
          disabled={desabilitado}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descricao}
          style={{
            ...campoBase,
            ...texto('texto'),
            boxSizing: 'border-box',
            width: '100%',
            height: 'var(--mx-medida-altura-campo)',
            padding: `0 ${aoAlternar ? 40 : espaco.md}px 0 ${espaco.md}px`,
            background: obrigatorio && !desabilitado && !erro ? cor('campoObrigatorioFundo') : cor('branco'),
            ...(obrigatorio && !desabilitado && !erro ? { borderColor: cor('campoObrigatorioBorda') } : {}),
            ...(erro ? { borderColor: cor('erroTexto') } : {}),
          }}
        />
        {aoAlternar && (
          <button
            type="button"
            className="mx-olho"
            style={botaoOlho}
            onClick={aoAlternar}
            onMouseDown={(e) => e.preventDefault()}
            aria-label={rotuloOlho}
            title={rotuloOlho}
            disabled={desabilitado}
          >
            <IconeOlho riscado={visivel} />
          </button>
        )}
      </div>
      {erro && <span id={`${id}-erro`} role="alert" style={{ ...mensagemErro, fontSize: 'var(--mx-tamanho-micro)', marginTop: espaco.xs }}>{erro}</span>}
    </div>
  );
}
