'use client';
import {
  CATEGORIAS_SUPORTE_TECNICO,
  EMAIL_SUPORTE_TECNICO,
  URL_BIBLIOTECA_OFICIAL,
  type SuporteChamadoEntrada,
} from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio } from '@macuxierp/ui';
import Link from 'next/link';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { enviarChamadoSuporteAcao, type ResultadoChamadoSuporte } from '@/app/(shell)/suporte/acoes';

export interface TelaSuporteProps {
  usuarioNome: string;
  usuarioEmail: string;
  empresaNome: string;
  perfil: string;
  sistemaPadrao?: 'ERP' | 'FDV' | 'Biblioteca' | 'E-mail';
  hrefVoltar?: string;
  acaoEnviar?: (entrada: SuporteChamadoEntrada) => Promise<ResultadoChamadoSuporte>;
}

const ROTULOS_URGENCIA: ReadonlyArray<{ valor: 'baixa' | 'normal' | 'alta' | 'critica'; rotulo: string }> = [
  { valor: 'baixa', rotulo: 'Baixa' },
  { valor: 'normal', rotulo: 'Normal' },
  { valor: 'alta', rotulo: 'Alta' },
  { valor: 'critica', rotulo: 'Crítica' },
];

/**
 * Formulário oficial de Suporte Técnico (T-0239 — Paridade 1:1 com T-0251 no FDV).
 * - MENOS É MAIS: grade de 12 colunas totalmente preenchida antes de descer.
 * - Botões sempre embaixo e juntos: barra única fixa no rodapé da página.
 * - Dados cadastrais preenchidos automaticamente conforme login e empresa ativa.
 */
export function TelaSuporte({
  usuarioNome,
  usuarioEmail,
  empresaNome,
  perfil,
  sistemaPadrao = 'ERP',
  hrefVoltar = '/',
  acaoEnviar = enviarChamadoSuporteAcao,
}: TelaSuporteProps) {
  const [sistema, setSistema] = useState<'ERP' | 'FDV' | 'Biblioteca' | 'E-mail'>(sistemaPadrao);
  const [categoria, setCategoria] = useState<string>(CATEGORIAS_SUPORTE_TECNICO[0]);
  const [urgencia, setUrgencia] = useState<'baixa' | 'normal' | 'alta' | 'critica'>('normal');
  const [assunto, setAssunto] = useState('');
  const [descricao, setDescricao] = useState('');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<{ protocolo: string; email_destino: string; status_envio: string } | null>(null);
  const [pendente, iniciarTransicao] = useTransition();

  const refAssunto = useRef<HTMLInputElement>(null);
  const refDescricao = useRef<HTMLTextAreaElement>(null);

  function limparFormulario() {
    setSistema(sistemaPadrao);
    setCategoria(CATEGORIAS_SUPORTE_TECNICO[0]);
    setUrgencia('normal');
    setAssunto('');
    setDescricao('');
    setErros({});
    setErroGeral(null);
    setSucesso(null);
  }

  function aoEnviar(ev: FormEvent) {
    ev.preventDefault();
    setErroGeral(null);
    setSucesso(null);

    const novosErros: Record<string, string> = {};
    if (assunto.trim().length < 3) novosErros.assunto = 'Informe o assunto (mínimo 3 caracteres).';
    if (descricao.trim().length < 10) novosErros.descricao = 'Descreva o ocorrido com pelo menos 10 caracteres.';

    if (Object.keys(novosErros).length > 0) {
      setErros(novosErros);
      if (novosErros.assunto) refAssunto.current?.focus();
      else if (novosErros.descricao) refDescricao.current?.focus();
      return;
    }

    setErros({});
    const payload: SuporteChamadoEntrada = {
      sistema,
      categoria,
      urgencia,
      assunto: assunto.trim(),
      descricao: descricao.trim(),
      usuario_nome: usuarioNome,
      ...(usuarioEmail ? { usuario_email: usuarioEmail } : {}),
      empresa_nome: empresaNome,
      perfil,
    };

    iniciarTransicao(async () => {
      const res = await acaoEnviar(payload);
      if (!res.ok) {
        setErroGeral(res.erro);
        if (res.campos) setErros(res.campos);
        return;
      }
      setSucesso({
        protocolo: res.protocolo,
        email_destino: res.email_destino,
        status_envio: res.status_envio,
      });
      setAssunto('');
      setDescricao('');
    });
  }

  return (
    <div className="tela-suporte" data-testid="tela-suporte">
      <section className="bloco suporte-resumo" aria-label="Dados cadastrais do solicitante">
        <h2 className="janela-titulo-bloco">Solicitante</h2>
        <dl className="dados suporte-grade-solicitante">
          <div>
            <dt>Nome</dt>
            <dd>{usuarioNome}</dd>
          </div>
          <div>
            <dt>E-mail</dt>
            <dd>{usuarioEmail || '—'}</dd>
          </div>
          <div>
            <dt>Empresa</dt>
            <dd>{empresaNome || 'Plataforma Macuxi'}</dd>
          </div>
          <div>
            <dt>Perfil</dt>
            <dd>{perfil}</dd>
          </div>
        </dl>
      </section>

      {erroGeral && (
        <div role="alert" className="erro">
          {erroGeral}
        </div>
      )}

      {sucesso && (
        <div role="status" className="suporte-protocolo" data-testid="suporte-sucesso">
          <strong>Chamado registrado — Protocolo {sucesso.protocolo}</strong>
          <p>
            Enviado para <strong>{sucesso.email_destino}</strong>. Nossa equipe responderá para{' '}
            <strong>{usuarioEmail || usuarioNome}</strong>.
          </p>
        </div>
      )}

      <form id="form-suporte-tecnico" className="bloco formulario" onSubmit={aoEnviar} noValidate aria-busy={pendente}>
        <div className="campo campo-col-4">
          <label htmlFor="suporte-sistema">Sistema</label>
          <select
            id="suporte-sistema"
            name="sistema"
            value={sistema}
            disabled={pendente}
            onChange={(e) => setSistema(e.target.value as 'ERP' | 'FDV' | 'Biblioteca' | 'E-mail')}
          >
            <option value="ERP">Macuxi ERP</option>
            <option value="FDV">Macuxi FDV</option>
            <option value="E-mail">E-mail corporativo</option>
            <option value="Biblioteca">Biblioteca de Conhecimento</option>
          </select>
        </div>

        <div className="campo campo-col-4">
          <label htmlFor="suporte-categoria">Categoria</label>
          <select
            id="suporte-categoria"
            name="categoria"
            value={categoria}
            disabled={pendente}
            onChange={(e) => setCategoria(e.target.value)}
          >
            {CATEGORIAS_SUPORTE_TECNICO.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="campo campo-col-4">
          <label htmlFor="suporte-urgencia">Urgência</label>
          <select
            id="suporte-urgencia"
            name="urgencia"
            value={urgencia}
            disabled={pendente}
            onChange={(e) => setUrgencia(e.target.value as 'baixa' | 'normal' | 'alta' | 'critica')}
          >
            {ROTULOS_URGENCIA.map((u) => (
              <option key={u.valor} value={u.valor}>
                {u.rotulo}
              </option>
            ))}
          </select>
        </div>

        <div className="campo campo-col-12">
          <label htmlFor="suporte-assunto">
            Assunto<AsteriscoObrigatorio />
          </label>
          <input
            ref={refAssunto}
            id="suporte-assunto"
            name="assunto"
            type="text"
            maxLength={160}
            required
            aria-required="true"
            disabled={pendente}
            value={assunto}
            aria-invalid={Boolean(erros.assunto)}
            aria-describedby={erros.assunto ? 'erro-suporte-assunto' : undefined}
            placeholder="Resumo direto da dúvida ou problema"
            onChange={(e) => {
              setAssunto(e.target.value);
              if (erros.assunto) setErros((prev) => ({ ...prev, assunto: '' }));
            }}
          />
          {erros.assunto && (
            <span id="erro-suporte-assunto" className="erro-campo" role="alert">
              {erros.assunto}
            </span>
          )}
        </div>

        <div className="campo campo-col-12">
          <label htmlFor="suporte-descricao">
            Descrição do problema ou dúvida<AsteriscoObrigatorio />
          </label>
          <textarea
            ref={refDescricao}
            id="suporte-descricao"
            name="descricao"
            rows={5}
            maxLength={4000}
            required
            aria-required="true"
            disabled={pendente}
            value={descricao}
            aria-invalid={Boolean(erros.descricao)}
            aria-describedby={erros.descricao ? 'erro-suporte-descricao' : undefined}
            placeholder={`Informe a tela, o que tentou fazer e a mensagem exibida. O chamado é enviado para ${EMAIL_SUPORTE_TECNICO}.`}
            onChange={(e) => {
              setDescricao(e.target.value);
              if (erros.descricao) setErros((prev) => ({ ...prev, descricao: '' }));
            }}
          />
          {erros.descricao && (
            <span id="erro-suporte-descricao" className="erro-campo" role="alert">
              {erros.descricao}
            </span>
          )}
        </div>
      </form>

      <div className="rodape-pagina" role="region" aria-label="Ações da página">
        <button type="submit" form="form-suporte-tecnico" className="mx-botao" disabled={pendente}>
          {pendente ? 'Enviando…' : 'Enviar chamado'}
        </button>
        <a
          className="mx-botao-secundario"
          href={URL_BIBLIOTECA_OFICIAL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Biblioteca de Conhecimento
        </a>
        <button type="button" className="mx-botao-secundario botao-direita" disabled={pendente} onClick={limparFormulario}>
          Limpar
        </button>
        <Link className="mx-botao-secundario" href={hrefVoltar}>
          Voltar
        </Link>
      </div>
    </div>
  );
}
