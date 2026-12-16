'use client';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { EmailUsuario } from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio, ResultadoAcao, useResultado, type Resultado } from '@macuxierp/ui';
import { resultadoErro } from '@/lib/resultado-acao';
import { consultarEsqueciAction, pedirEsqueciAction } from '@/lib/acoes-cliente';
import {
  converterDataParaIso,
  mascararDataBr,
  TEXTOS_ESQUECI as T,
  type CampoEsqueci,
  type ConsultarEsqueci,
  type DadosEsqueci,
  type EnviarEsqueci,
  type ErrosEsqueci,
  type PassoEsqueci,
  type ResultadoEsqueci,
} from '@/lib/esqueci-resultado';
import { TEXTOS_LOGIN, validarCampos } from '@/lib/login-regras';

/** Botão com aparência de link ("Esqueci a senha" e "Voltar para entrar"). */
function BotaoLink({ texto, aoClicar, refBotao }: { texto: string; aoClicar?: (() => void) | undefined; refBotao?: Ref<HTMLButtonElement> }) {
  return <button type="button" className="link" ref={refBotao} onClick={aoClicar}>{texto}</button>;
}

export type EstadoEsqueci = {
  fase: 'form' | 'enviando' | 'confirmado';
  passo?: PassoEsqueci | undefined;
  emailAcesso?: string | undefined;
  emailMascarado?: string | null | undefined;
  possuiDataNascimento?: boolean | undefined;
  erros: ErrosEsqueci;
};

export function estadoDe(r: ResultadoEsqueci, anterior?: Partial<EstadoEsqueci>): EstadoEsqueci {
  const base = {
    passo: anterior?.passo ?? 'email',
    emailAcesso: anterior?.emailAcesso,
    emailMascarado: anterior?.emailMascarado,
    possuiDataNascimento: anterior?.possuiDataNascimento,
  };
  if (r.tipo === 'ok') return { ...base, fase: 'confirmado', erros: {} };
  if (r.tipo === 'campos') return { ...base, fase: 'form', erros: r.erros };
  return { ...base, fase: 'form', erros: {} };
}

/** Erro ou limite do envio: o texto vai para o ResultadoAcao abaixo do botão. */
export const retornoDe = (r: ResultadoEsqueci): Resultado | null => (r.tipo === 'erro' || r.tipo === 'limite' ? resultadoErro(r.texto) : null);

/** Parte visual pura (testável sem DOM). Nunca guarda nem põe e-mail em URL ou storage. */
export function PainelEsqueciVisao({
  estado, valores = {}, aoEnviar, aoVoltar, aoVoltarEtapa, refs, resultado = null, chave = 0,
}: {
  /** Retorno do envio, de `useResultado()`. */
  resultado?: Resultado | null;
  chave?: number;
  estado: EstadoEsqueci;
  valores?: DadosEsqueci;
  aoEnviar?: (f: FormData) => void;
  aoVoltar?: () => void;
  aoVoltarEtapa?: () => void;
  refs?: { campo: (c: CampoEsqueci) => (el: HTMLInputElement | null) => void; texto: (el: HTMLParagraphElement | null) => void; };
}) {
  const passo: PassoEsqueci = estado.passo ?? 'email';
  const voltar = <BotaoLink texto={T.voltar} aoClicar={aoVoltar} />;
  if (estado.fase === 'confirmado') {
    return (
      <section aria-label={T.tituloPainel}>
        <p className="aviso-sucesso" role="status" tabIndex={-1} ref={refs?.texto}>{T.confirmacao}</p>
        {voltar}
      </section>
    );
  }
  const rotuloBotao =
    passo === 'email'
      ? T.botaoContinuar
      : passo === 'confirmar_email'
        ? T.botao
        : T.botaoCadastrar;

  return (
    <section aria-label={T.tituloPainel}>
      <form
        method="post"
        noValidate
        aria-busy={estado.fase === 'enviando'}
        onSubmit={(e) => { e.preventDefault(); aoEnviar?.(new FormData(e.currentTarget)); }}
      >
        {passo === 'email' && (
          <label className="campo">
            <span>{T.rotuloEmailAcesso}<AsteriscoObrigatorio /></span>
            <input
              name="email"
              type="email"
              required
              aria-required="true"
              defaultValue={valores.email}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={estado.erros.email ? true : undefined}
              aria-describedby={estado.erros.email ? 'esqueci-erro-email' : undefined}
              ref={refs?.campo('email')}
            />
            {estado.erros.email && <small className="erro-campo" id="esqueci-erro-email">{estado.erros.email}</small>}
          </label>
        )}

        {passo === 'confirmar_email' && (
          <>
            <p className="aviso" role="status">
              {estado.emailMascarado
                ? <>Confirme seu e-mail de recuperação <strong>{estado.emailMascarado}</strong> para receber a senha temporária.</>
                : 'Confirme seu e-mail de recuperação para receber a senha temporária.'}
            </p>
            <label className="campo">
              <span>{T.rotuloEmailRecuperacao}<AsteriscoObrigatorio /></span>
              <input
                name="email_recuperacao"
                type="email"
                required
                aria-required="true"
                defaultValue={valores.email_recuperacao}
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Digite o e-mail completo"
                aria-invalid={estado.erros.email_recuperacao ? true : undefined}
                aria-describedby={estado.erros.email_recuperacao ? 'esqueci-erro-email_recuperacao' : undefined}
                ref={refs?.campo('email_recuperacao')}
              />
              {estado.erros.email_recuperacao && (
                <small className="erro-campo" id="esqueci-erro-email_recuperacao">{estado.erros.email_recuperacao}</small>
              )}
            </label>
          </>
        )}

        {passo === 'cadastrar_recuperacao' && (
          <>
            <p className="aviso" role="status">
              Esta conta ainda não tem e-mail de recuperação. Confirme sua data de nascimento e informe um e-mail pessoal para receber a senha temporária.
            </p>
            <label className="campo">
              <span>{T.rotuloDataNascimento}<AsteriscoObrigatorio /></span>
              <input
                name="data_nascimento"
                type="text"
                inputMode="numeric"
                maxLength={10}
                required
                aria-required="true"
                defaultValue={valores.data_nascimento}
                placeholder="DD/MM/AAAA"
                onInput={(e) => { e.currentTarget.value = mascararDataBr(e.currentTarget.value); }}
                aria-invalid={estado.erros.data_nascimento ? true : undefined}
                aria-describedby={estado.erros.data_nascimento ? 'esqueci-erro-data_nascimento' : undefined}
                ref={refs?.campo('data_nascimento')}
              />
              {estado.erros.data_nascimento && (
                <small className="erro-campo" id="esqueci-erro-data_nascimento">{estado.erros.data_nascimento}</small>
              )}
            </label>
            <label className="campo">
              <span>{T.rotuloEmailPessoal}<AsteriscoObrigatorio /></span>
              <input
                name="email_recuperacao"
                type="email"
                required
                aria-required="true"
                defaultValue={valores.email_recuperacao}
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="nome@exemplo.com.br"
                aria-invalid={estado.erros.email_recuperacao ? true : undefined}
                aria-describedby={estado.erros.email_recuperacao ? 'esqueci-erro-email_recuperacao' : undefined}
                ref={refs?.campo('email_recuperacao')}
              />
              {estado.erros.email_recuperacao && (
                <small className="erro-campo" id="esqueci-erro-email_recuperacao">{estado.erros.email_recuperacao}</small>
              )}
            </label>
          </>
        )}

        <div className="acoes-do-login">
          <button className="mx-botao" type="submit" disabled={estado.fase === 'enviando'}>{rotuloBotao}</button>
          {passo !== 'email' && aoVoltarEtapa ? <BotaoLink texto={T.voltarEtapa} aoClicar={aoVoltarEtapa} /> : voltar}
        </div>
        {/* 36 A: o erro do envio fica logo abaixo do botão */}
        <ResultadoAcao resultado={resultado} chave={chave} />
      </form>
    </section>
  );
}

export function EsqueciSenha({
  emailInicial,
  aoVoltar,
  consultar = consultarEsqueciAction,
  enviar = pedirEsqueciAction,
}: {
  emailInicial?: string | undefined;
  aoVoltar: () => void;
  consultar?: ConsultarEsqueci;
  enviar?: EnviarEsqueci;
}) {
  const [estado, setEstado] = useState<EstadoEsqueci>({ fase: 'form', passo: 'email', emailAcesso: emailInicial, erros: {} });
  const inputs = useRef<Partial<Record<CampoEsqueci, HTMLInputElement | null>>>({});
  const texto = useRef<HTMLParagraphElement | null>(null);
  const [resultado, chave, mostrar, limpar] = useResultado();
  const passo: PassoEsqueci = estado.passo ?? 'email';
  const valores: DadosEsqueci = { email: estado.emailAcesso ?? emailInicial };

  useEffect(() => {
    if (estado.fase === 'confirmado') {
      texto.current?.focus();
      return;
    }
    const ordem: CampoEsqueci[] =
      passo === 'email'
        ? ['email']
        : passo === 'confirmar_email'
          ? ['email_recuperacao']
          : ['data_nascimento', 'email_recuperacao'];
    const alvo = ordem.find((c) => estado.erros[c]) ?? ordem[0];
    if (alvo) inputs.current[alvo]?.focus();
  }, [estado.fase, passo, estado.erros, resultado]);

  async function aoEnviar(f: FormData) {
    limpar();
    if (passo === 'email') {
      const email = String(f.get('email') ?? '').trim().toLowerCase();
      const erros = validarCampos(['email'], { email });
      if (Object.keys(erros).length) return setEstado((prev) => ({ ...prev, fase: 'form', passo: 'email', erros }));
      setEstado((prev) => ({ ...prev, fase: 'enviando', emailAcesso: email, erros: {} }));
      const r = await consultar({ email }).catch(() => ({ tipo: 'erro' as const, texto: T.erroGenerico }));
      if (r.tipo === 'ok') {
        setEstado({
          fase: 'form',
          passo: r.modo,
          emailAcesso: email,
          emailMascarado: r.email_mascarado ?? null,
          possuiDataNascimento: r.possui_data_nascimento,
          erros: {},
        });
        return;
      }
      if (r.tipo === 'campos') {
        setEstado((prev) => ({ ...prev, fase: 'form', passo: 'email', erros: r.erros }));
        return;
      }
      mostrar(resultadoErro(r.texto));
      setEstado((prev) => ({ ...prev, fase: 'form', passo: 'email', erros: {} }));
      return;
    }

    const emailAcesso = (estado.emailAcesso ?? '').trim().toLowerCase();
    const emailRec = String(f.get('email_recuperacao') ?? '').trim().toLowerCase();
    const erros: ErrosEsqueci = {};

    if (!emailRec) {
      erros.email_recuperacao = T.erroEmailRecuperacao;
    } else if (!EmailUsuario.safeParse(emailRec).success) {
      erros.email_recuperacao = TEXTOS_LOGIN.emailInvalido;
    } else if (passo === 'cadastrar_recuperacao' && emailRec === emailAcesso) {
      erros.email_recuperacao = T.erroEmailPessoalIgual;
    }

    let dataIso: string | undefined;
    if (passo === 'cadastrar_recuperacao') {
      const br = String(f.get('data_nascimento') ?? '').trim();
      const iso = converterDataParaIso(br);
      if (!iso) erros.data_nascimento = T.erroDataInvalida;
      else dataIso = iso;
    }

    if (Object.keys(erros).length) {
      setEstado((prev) => ({ ...prev, fase: 'form', erros }));
      return;
    }

    setEstado((prev) => ({ ...prev, fase: 'enviando', erros: {} }));
    const r = await enviar({
      email: emailAcesso,
      email_recuperacao: emailRec,
      ...(dataIso ? { data_nascimento: dataIso } : {}),
    }).catch((): ResultadoEsqueci => ({ tipo: 'erro', texto: T.erroGenerico }));
    const retorno = retornoDe(r);
    if (retorno) mostrar(retorno);
    else limpar();
    setEstado(estadoDe(r, estado));
  }

  return (
    <PainelEsqueciVisao
      estado={estado}
      valores={valores}
      aoEnviar={(f) => void aoEnviar(f)}
      aoVoltar={aoVoltar}
      aoVoltarEtapa={() => {
        limpar();
        setEstado((prev) => ({ fase: 'form', passo: 'email', emailAcesso: prev.emailAcesso, erros: {} }));
      }}
      resultado={resultado}
      chave={chave}
      refs={{ campo: (c) => (el) => { inputs.current[c] = el; }, texto: (el) => { texto.current = el; } }}
    />
  );
}

/** Alterna entre o formulário de login e o painel; o link só existe se `disponivel` (a API diz que o e-mail da plataforma está configurado). */
export function ComEsqueciSenha({
  disponivel, ocultarLink = false, emailInicial, consultar, enviar, cabecalho, children,
}: {
  disponivel: boolean;
  /** Esconde o link "Esqueci a senha" (conta bloqueada: o botão "Recuperar a senha" já abre o painel). */
  ocultarLink?: boolean;
  /** E-mail já digitado no login: vai só por props (estado do cliente), nunca por URL ou storage. */
  emailInicial?: string;
  consultar?: ConsultarEsqueci;
  enviar?: EnviarEsqueci;
  /** Título único da tela (h1): recebe se o painel está aberto, para trocar "Acesse sua conta" por "Recuperar a senha". */
  cabecalho?: (painelAberto: boolean) => ReactNode;
  /** Função: recebe `abrir`, que abre o painel (usada pelo "Recuperar a senha" da conta bloqueada). */
  children: ReactNode | ((abrir: () => void, linkRecuperacao: ReactNode) => ReactNode);
}) {
  const [aberto, setAberto] = useState(false);
  const link = useRef<HTMLButtonElement | null>(null);
  const veioDoPainel = useRef(false);
  useEffect(() => {
    if (!aberto && veioDoPainel.current) link.current?.focus();
  }, [aberto]);
  if (aberto && disponivel) {
    return (
      <>
        {cabecalho?.(true)}
        <EsqueciSenha
          emailInicial={emailInicial}
          consultar={consultar}
          enviar={enviar}
          aoVoltar={() => { veioDoPainel.current = true; setAberto(false); }}
        />
      </>
    );
  }
  const linkRecuperacao = disponivel && !ocultarLink && <BotaoLink texto={T.titulo} aoClicar={() => setAberto(true)} refBotao={link} />;
  return (
    <>
      {cabecalho?.(false)}
      {typeof children === 'function' ? children(() => setAberto(true), linkRecuperacao) : <>{children}{linkRecuperacao}</>}
    </>
  );
}
