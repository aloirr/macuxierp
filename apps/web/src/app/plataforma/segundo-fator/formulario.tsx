'use client';
import { AsteriscoObrigatorio, RegiaoErros } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type FormEvent } from 'react';
import {
  ativarTotpAcao,
  confirmarSegundoFatorAcao,
  iniciarCadastroTotpAcao,
} from '@/lib/acoes-cliente';
import { gerarMatrizQr, gerarPathQr } from './qr-svg';

export interface CadastroTotpUi {
  chave_base32: string;
  otpauth_uri: string;
}

interface Props {
  modo: 'cadastrar' | 'verificar';
  cadastroInicial?: CadastroTotpUi | null;
  /** Quando `true` (dentro do portal `/plataforma/autenticador`), adapta barra do rodapé (Voltar e destino do portal). */
  emPortal?: boolean;
  rotaRetorno?: string;
  rotuloRetorno?: string;
  /** Prop opcional para testes determinísticos SSR da etapa pós-ativação (10 códigos). */
  codigosRecuperacaoInicial?: string[] | null;
}

/** Formata a chave Base32 em grupos de 4 caracteres para digitação manual no autenticador. */
export function formatarChaveBase32(segredo: string): string {
  return segredo.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

/**
 * Formulário de segundo fator do `/plataforma` (T-0090 / ERP-04, ADR 0012 §7-A; Regras 11 e 12).
 * - Modo `cadastrar`: exibe QR Code SVG 100% local + chave Base32 formatada + link `otpauth://` (sem e-mail), ativa com 6 dígitos e mostra 10 códigos de recuperação uma única vez.
 * - Modo `verificar`: pede código de 6 dígitos do autenticador ou alterna para código de recuperação.
 * - Todos os botões ficam juntos na barra do rodapé do bloco.
 */
export function FormularioSegundoFator({
  modo,
  cadastroInicial = null,
  emPortal = false,
  rotaRetorno = '/plataforma/banco-dados',
  rotuloRetorno = 'Ir para Banco de Dados',
  codigosRecuperacaoInicial = null,
}: Props) {
  const router = useRouter();
  const [cadastro, setCadastro] = useState<CadastroTotpUi | null>(cadastroInicial);
  const [codigosRecuperacao, setCodigosRecuperacao] = useState<string[] | null>(codigosRecuperacaoInicial);
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);
  const [valor, setValor] = useState('');
  const [erro, setErro] = useState('');
  const [avisoCopia, setAvisoCopia] = useState('');
  const [pendente, iniciar] = useTransition();

  const qrDados = useMemo(() => {
    if (!cadastro?.otpauth_uri) return null;
    try {
      const margem = 4;
      const { tamanho, modulos } = gerarMatrizQr(cadastro.otpauth_uri);
      return {
        view: tamanho + margem * 2,
        d: gerarPathQr(modulos, margem),
      };
    } catch {
      return null;
    }
  }, [cadastro?.otpauth_uri]);

  const copiarTexto = async (texto: string, rotulo: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setAvisoCopia(`${rotulo} copiado.`);
    } catch {
      setAvisoCopia('Não foi possível copiar automaticamente. Selecione e copie.');
    }
  };

  if (codigosRecuperacao) {
    const concluir = () => {
      router.push(emPortal ? rotaRetorno : '/');
      if (emPortal) router.refresh();
    };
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
          <button type="button" className="mx-botao" onClick={concluir}>
            {emPortal ? rotuloRetorno : 'Já guardei, entrar'}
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
          Escaneie o QR Code no seu aplicativo autenticador (Google Authenticator, Authy, 1Password) ou digite a chave manual abaixo e confirme com o código de 6 dígitos.
        </p>
        {erro && <p className="erro" role="alert">{erro}</p>}
        {cadastro ? (
          <div className="bloco-chave-totp totp-cadastro-grade">
            {qrDados && (
              <div className="totp-qr-caixa">
                <svg
                  className="totp-qr-svg"
                  role="img"
                  aria-label="QR Code do autenticador Macuxi ERP"
                  viewBox={`0 0 ${qrDados.view} ${qrDados.view}`}
                  width={168}
                  height={168}
                  shapeRendering="crispEdges"
                >
                  <rect width={qrDados.view} height={qrDados.view} fill="var(--mx-cor-branco, #FFFFFF)" />
                  <path d={qrDados.d} fill="var(--mx-cor-azul-noite, #1E3350)" />
                </svg>
              </div>
            )}
            <div className="totp-detalhes">
              <span className="rotulo-campo">Chave manual</span>
              <p className="chave-totp-valor">
                <code>{formatarChaveBase32(cadastro.chave_base32)}</code>
              </p>
              <p className="apoio">
                Emissor: <strong>Macuxi ERP</strong> · Código de 6 dígitos a cada 30 s ·{' '}
                <a href={cadastro.otpauth_uri}>Abrir no autenticador</a>
              </p>
              {avisoCopia && (
                <p className="apoio" role="status">
                  {avisoCopia}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="erro" role="alert">Não foi possível gerar a chave do autenticador agora.</p>
        )}
        <label className="campo campo-curto">
          <span>Código de 6 dígitos<AsteriscoObrigatorio /></span>
          <input
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={valor}
            onChange={(e) => setValor(e.target.value.replace(/\D/g, '').slice(0, 6))}
            disabled={pendente || !cadastro}
            required
            aria-required="true"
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
              onClick={() => void copiarTexto(cadastro.chave_base32, 'Chave')}
            >
              Copiar chave
            </button>
          ) : (
            <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={recarregarCadastro}>
              Tentar gerar novamente
            </button>
          )}
          <a className="mx-botao-secundario" href={emPortal ? rotaRetorno : '/plataforma/sessao/encerrar'}>
            {emPortal ? 'Voltar' : 'Sair'}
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
        <span>{usarRecuperacao ? 'Código de recuperação' : 'Código de 6 dígitos'}<AsteriscoObrigatorio /></span>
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
          aria-required="true"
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
