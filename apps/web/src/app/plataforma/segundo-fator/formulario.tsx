'use client';
import { RegiaoErros } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import {
  ativarTotpAcao,
  confirmarSegundoFatorAcao,
  iniciarCadastroTotpAcao,
} from '@/lib/acoes-cliente';

interface Props {
  modo: 'cadastrar' | 'verificar';
  cadastroInicial?: { segredo_base32: string; otpauth_uri: string } | null;
}

/** Formata a chave Base32 em grupos de 4 caracteres para digitação manual no autenticador. */
export function formatarChaveBase32(segredo: string): string {
  return segredo.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

/**
 * Formulário de segundo fator do `/plataforma` (T-0090, ADR 0012 §7-A; Regras 11 e 12).
 * - Modo `cadastrar`: exibe a chave Base32 + link `otpauth://` (sem e-mail), ativa com 6 dígitos e mostra 10 códigos de recuperação uma única vez.
 * - Modo `verificar`: pede código de 6 dígitos do autenticador ou alterna para código de recuperação.
 * - Todos os botões ficam juntos na barra do rodapé do bloco.
 */
export function FormularioSegundoFator({ modo, cadastroInicial = null }: Props) {
  const router = useRouter();
  const [cadastro, setCadastro] = useState(cadastroInicial);
  const [codigosRecuperacao, setCodigosRecuperacao] = useState<string[] | null>(null);
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);
  const [valor, setValor] = useState('');
  const [erro, setErro] = useState('');
  const [avisoCopia, setAvisoCopia] = useState('');
  const [pendente, iniciar] = useTransition();

  const copiarTexto = async (texto: string, rotulo: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setAvisoCopia(`${rotulo} copiado.`);
    } catch {
      setAvisoCopia('Não foi possível copiar automaticamente. Selecione e copie.');
    }
  };

  if (codigosRecuperacao) {
    return (
      <div className="formulario">
        <p className="faixa-aviso" role="status">
          Autenticador ativado. Guarde estes 10 códigos de recuperação em local seguro — eles não serão exibidos novamente.
        </p>
        <ol className="grade-recuperacao" aria-label="Códigos de recuperação">
          {codigosRecuperacao.map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          ))}
        </ol>
        {avisoCopia && (
          <p className="apoio" role="status">
            {avisoCopia}
          </p>
        )}
        <div className="barra-acoes barra-bloco">
          <button
            type="button"
            className="mx-botao"
            onClick={() => router.push('/plataforma')}
          >
            Já guardei, entrar
          </button>
          <button
            type="button"
            className="mx-botao-secundario"
            onClick={() => void copiarTexto(codigosRecuperacao.join('\n'), 'Códigos de recuperação')}
          >
            Copiar todos
          </button>
        </div>
      </div>
    );
  }

  if (modo === 'cadastrar') {
    const recarregarCadastro = () => {
      setErro('');
      iniciar(async () => {
        const r = await iniciarCadastroTotpAcao();
        if (!r.ok) {
          setErro(r.erro || 'Não foi possível iniciar o cadastro do autenticador.');
          return;
        }
        setCadastro(r.valor);
      });
    };

    const ativar = (ev: FormEvent<HTMLFormElement>) => {
      ev.preventDefault();
      setErro('');
      iniciar(async () => {
        const r = await ativarTotpAcao(valor);
        if (!r.ok) {
          setErro(r.erro || 'Código inválido. Confira no autenticador e tente de novo.');
          return;
        }
        setValor('');
        setCodigosRecuperacao(r.valor.codigos_recuperacao);
      });
    };

    return (
      <form method="post" onSubmit={ativar} className="formulario" noValidate>
        <RegiaoErros temErro={erro !== ''} />
        <p className="apoio">
          Adicione a conta no seu aplicativo autenticador (Google Authenticator, Authy, 1Password) usando a chave abaixo e digite o código de 6 dígitos para concluir.
        </p>
        {erro && <p className="erro" role="alert">{erro}</p>}
        {cadastro ? (
          <div className="bloco-chave-totp">
            <span className="rotulo-campo">Chave manual (Base32)</span>
            <p className="chave-totp-valor">
              <code>{formatarChaveBase32(cadastro.segredo_base32)}</code>
            </p>
            <p className="apoio">
              Emissor: <strong>Macuxi ERP</strong> · Tipo: TOTP (30 s, 6 dígitos) ·{' '}
              <a href={cadastro.otpauth_uri}>Abrir no autenticador</a>
            </p>
            {avisoCopia && (
              <p className="apoio" role="status">
                {avisoCopia}
              </p>
            )}
          </div>
        ) : (
          <p className="erro" role="alert">Não foi possível gerar a chave do autenticador agora.</p>
        )}
        <label className="campo campo-curto">
          <span>Código de 6 dígitos</span>
          <input
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={valor}
            onChange={(e) => setValor(e.target.value.replace(/\D/g, '').slice(0, 6))}
            disabled={pendente || !cadastro}
            required
          />
        </label>
        <div className="barra-acoes barra-bloco">
          <button type="submit" className="mx-botao" disabled={pendente || !cadastro || valor.length !== 6}>
            {pendente ? 'Ativando…' : 'Ativar autenticador'}
          </button>
          {cadastro ? (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={() => void copiarTexto(cadastro.segredo_base32, 'Chave')}
            >
              Copiar chave
            </button>
          ) : (
            <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={recarregarCadastro}>
              Tentar gerar novamente
            </button>
          )}
          <a className="mx-botao-secundario" href="/plataforma/sessao/encerrar">
            Sair
          </a>
        </div>
      </form>
    );
  }

  const confirmar = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setErro('');
    iniciar(async () => {
      const r = await confirmarSegundoFatorAcao({
        modo: usarRecuperacao ? 'recuperacao' : 'totp',
        valor,
      });
      if (!r.ok) setErro(r.erro || 'Código inválido. Tente novamente.');
    });
  };

  return (
    <form method="post" onSubmit={confirmar} className="formulario" noValidate>
      <RegiaoErros temErro={erro !== ''} />
      <p className="apoio">
        {usarRecuperacao
          ? 'Informe um dos códigos de recuperação gerados na ativação do autenticador (uso único).'
          : 'Digite o código de 6 dígitos exibido no seu aplicativo autenticador.'}
      </p>
      {erro && <p className="erro" role="alert">{erro}</p>}
      <label className="campo campo-medio">
        <span>{usarRecuperacao ? 'Código de recuperação' : 'Código de 6 dígitos'}</span>
        <input
          name={usarRecuperacao ? 'recuperacao' : 'codigo'}
          inputMode={usarRecuperacao ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          maxLength={usarRecuperacao ? 24 : 6}
          value={valor}
          onChange={(e) =>
            setValor(usarRecuperacao ? e.target.value.toUpperCase().slice(0, 24) : e.target.value.replace(/\D/g, '').slice(0, 6))
          }
          disabled={pendente}
          required
        />
      </label>
      <div className="barra-acoes barra-bloco">
        <button
          type="submit"
          className="mx-botao"
          disabled={pendente || (usarRecuperacao ? valor.trim().length < 8 : valor.length !== 6)}
        >
          {pendente ? 'Verificando…' : 'Confirmar'}
        </button>
        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente}
          onClick={() => {
            setUsarRecuperacao((atual) => !atual);
            setValor('');
            setErro('');
          }}
        >
          {usarRecuperacao ? 'Usar código de 6 dígitos' : 'Usar código de recuperação'}
        </button>
        <a className="mx-botao-secundario" href="/plataforma/sessao/encerrar">
          Sair
        </a>
      </div>
    </form>
  );
}
