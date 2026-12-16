'use client';
import { Dialogo, DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type AcaoMenu, type ColunaTabela } from '@macuxierp/ui';
import { PLATAFORMAS_PROGRAMA, UrlHttpsPrograma, type PlataformaPrograma, type ProgramaRepositorio } from '@macuxierp/platform-sdk';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { ROTULO_NOVO } from '@/lib/descritor/cadastro';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { criarProgramaAcao, editarProgramaAcao, excluirProgramaAcao } from './acoes';

interface EstadoFormulario {
  id: string | null;
  nome: string;
  descricao: string;
  plataforma: PlataformaPrograma;
  versao: string;
  url_download: string;
}

const VAZIO: EstadoFormulario = {
  id: null,
  nome: '',
  descricao: '',
  plataforma: 'Windows',
  versao: '',
  url_download: '',
};

const FORM_ID = 'form-programa-repositorio';
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Plataforma › Repositórios de programas (REP aprovado, 03/12/2026; prints 06..08):
 * lista de programas paralelos (ex.: Simulador Macuxi em Python) com busca, botão Baixar
 * (URL HTTPS pública validada), menu Ações ▾ (Editar / Excluir) e rodapé único com "+ Novo".
 */
export function ListaProgramas({
  programas,
  podeGerir,
}: {
  programas: readonly ProgramaRepositorio[];
  podeGerir: boolean;
}) {
  const router = useRouter();
  const chaves = useRef(new ChavesIdempotencia());
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [pendente, iniciar] = useTransition();
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState<EstadoFormulario | null>(null);
  const [original, setOriginal] = useState(VAZIO);
  const [chaveSlot, setChaveSlot] = useState('novo');
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [camposErro, setCamposErro] = useState<Record<string, string>>({});
  const [excluindo, setExcluindo] = useState<ProgramaRepositorio | null>(null);

  const filtrados = useMemo(() => {
    const t = norm(busca.trim());
    if (!t) return [...programas];
    return programas.filter((p) => norm(`${p.nome} ${p.descricao} ${p.plataforma} ${p.versao}`).includes(t));
  }, [programas, busca]);

  const abrirNovo = () => {
    limpar();
    setErroForm(null);
    setCamposErro({});
    const slot = 'novo';
    chaves.current.aposResposta(slot, { ok: true });
    setChaveSlot(slot);
    setOriginal(VAZIO);
    setForm({ ...VAZIO });
  };

  const abrirEditar = (p: ProgramaRepositorio) => {
    limpar();
    setErroForm(null);
    setCamposErro({});
    const slot = `editar:${p.id}`;
    chaves.current.aposResposta(slot, { ok: true });
    setChaveSlot(slot);
    const inicio = {
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      plataforma: p.plataforma,
      versao: p.versao,
      url_download: p.url_download,
    };
    setOriginal(inicio);
    setForm(inicio);
  };

  const fecharForm = () => {
    setForm(null);
    setErroForm(null);
    setCamposErro({});
  };

  const salvar = () => {
    if (!form) return;
    setErroForm(null);
    setCamposErro({});
    const payload = {
      nome: form.nome.trim(),
      descricao: form.descricao.trim(),
      plataforma: form.plataforma,
      versao: form.versao.trim(),
      url_download: form.url_download.trim(),
    };
    const ehEdicao = form.id !== null;
    const idAlvo = form.id;
    const slot = chaveSlot;
    const chave = chaves.current.de(slot);
    iniciar(async () => {
      const r = ehEdicao && idAlvo
        ? await editarProgramaAcao(idAlvo, payload, chave)
        : await criarProgramaAcao(payload, chave);
      chaves.current.aposResposta(slot, r);
      if (!r.ok) {
        setErroForm(r.erro || 'Não foi possível salvar o programa. Confira os campos.');
        setCamposErro(r.campos ?? {});
        return;
      }
      fecharForm();
      mostrar(resultadoSucesso(ehEdicao ? 'Programa atualizado.' : 'Programa adicionado.'));
      router.refresh();
    });
  };

  const confirmarExcluir = (p: ProgramaRepositorio) => {
    setExcluindo(null);
    limpar();
    iniciar(async () => {
      const r = await excluirProgramaAcao(p.id);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível excluir o programa.'));
      mostrar(resultadoSucesso('Programa excluído.'));
      router.refresh();
    });
  };

  const acoesLinha = (p: ProgramaRepositorio): AcaoMenu[] => [
    { chave: 'editar', rotulo: 'Editar', desabilitado: pendente, aoAcionar: () => abrirEditar(p) },
    { chave: 'excluir', rotulo: 'Excluir', perigo: true, desabilitado: pendente, aoAcionar: () => { limpar(); setExcluindo(p); } },
  ];

  const colunas: ColunaTabela<ProgramaRepositorio>[] = [
    {
      id: 'nome',
      titulo: 'Programa',
      celula: (p) => (
        <>
          <strong>{p.nome}</strong>
          <small className="programa-meta-mobile">
            {p.plataforma}{p.versao ? ` · ${p.versao}` : ''}
          </small>
        </>
      ),
    },
    { id: 'descricao', titulo: 'Descrição', celula: (p) => p.descricao || '—' },
    { id: 'plataforma', titulo: 'Plataforma', celula: (p) => p.plataforma },
    { id: 'versao', titulo: 'Versão', celula: (p) => p.versao || '—' },
    {
      id: 'acoes',
      titulo: 'Ações',
      celula: (p) => {
        const parsed = UrlHttpsPrograma.safeParse(p.url_download);
        const urlSegura = parsed.success ? parsed.data : null;
        if (!urlSegura && !podeGerir) return null;
        return (
          <MenuAcoes
            rotuloLinha={p.nome}
            principal={
              urlSegura
                ? {
                    rotulo: 'Baixar',
                    aoAcionar: () => {
                      window.open(urlSegura, '_blank', 'noopener,noreferrer');
                    },
                  }
                : undefined
            }
            acoes={podeGerir ? acoesLinha(p) : []}
          />
        );
      },
    },
  ];

  return (
    <>
      <div className="titulo-lista">
        <h1>Repositórios de programas</h1>
        <div className="busca-lista">
          <input
            type="search"
            aria-label="Buscar programa"
            placeholder="Buscar programa..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
      </div>
      <div className="cartao-tabela">
        <div className="tabela-rolavel tabela-programas com-sinal-rolagem legenda-so-leitor acoes-direita cabeca-acoes-so-leitor">
          <TabelaDensa
            colunas={colunas}
            linhas={filtrados}
            chaveLinha={(p) => p.id}
            textoVazio={busca.trim() ? 'Nenhum programa encontrado para esta busca.' : 'Nenhum programa cadastrado.'}
            legenda="Repositórios de programas da plataforma"
          />
        </div>
      </div>
      <div className="barra-acoes barra-rodape-lista">
        {podeGerir && (
          <button type="button" className="mx-botao" onClick={abrirNovo}>
            {ROTULO_NOVO}
          </button>
        )}
        <BotaoAtualizar desabilitado={pendente} />
        <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      </div>
      {form && (
        <Dialogo
          tamanho="media"
          titulo={form.id ? 'Editar programa · ' + original.nome : 'Novo programa'}
          aoFechar={fecharForm}
          alterado={(Object.keys(original) as (keyof EstadoFormulario)[]).some((k) => form[k] !== original[k])}
          rodape={({ pedirFechar }) => (
            <>
              <button type="submit" form={FORM_ID} className="mx-botao" disabled={pendente}>
                {pendente ? 'Salvando…' : 'Salvar'}
              </button>
              <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={pedirFechar}>
                Cancelar
              </button>
            </>
          )}
        >
          <form
            id={FORM_ID}
            noValidate
            className="formulario"
            onSubmit={(e) => { e.preventDefault(); salvar(); }}
          >
            <label className="campo campo-col-8" htmlFor="prog-nome">
              <span>Nome</span>
              <input
                id="prog-nome"
                type="text"
                maxLength={120}
                placeholder="Ex.: Simulador de entrada"
                value={form.nome}
                onChange={(e) => setForm({ ...form, nome: e.target.value })}
                aria-invalid={camposErro.nome ? true : undefined}
                aria-describedby={camposErro.nome ? 'erro-prog-nome' : undefined}
              />
              {camposErro.nome && <span id="erro-prog-nome" className="erro-campo">{camposErro.nome}</span>}
            </label>
            <label className="campo campo-col-4" htmlFor="prog-versao">
              <span>Versão</span>
              <input
                id="prog-versao"
                type="text"
                maxLength={40}
                placeholder="Ex.: v1.0.7"
                value={form.versao}
                onChange={(e) => setForm({ ...form, versao: e.target.value })}
                aria-invalid={camposErro.versao ? true : undefined}
                aria-describedby={camposErro.versao ? 'erro-prog-versao' : undefined}
              />
              {camposErro.versao && <span id="erro-prog-versao" className="erro-campo">{camposErro.versao}</span>}
            </label>
            <label className="campo campo-col-8" htmlFor="prog-desc">
              <span>Descrição</span>
              <input
                id="prog-desc"
                type="text"
                maxLength={300}
                placeholder="Finalidade do programa"
                value={form.descricao}
                onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                aria-invalid={camposErro.descricao ? true : undefined}
                aria-describedby={camposErro.descricao ? 'erro-prog-desc' : undefined}
              />
              {camposErro.descricao && <span id="erro-prog-desc" className="erro-campo">{camposErro.descricao}</span>}
            </label>
            <label className="campo campo-col-4" htmlFor="prog-plat">
              <span>Plataforma</span>
              <select
                id="prog-plat"
                value={form.plataforma}
                onChange={(e) => setForm({ ...form, plataforma: e.target.value as PlataformaPrograma })}
                aria-invalid={camposErro.plataforma ? true : undefined}
                aria-describedby={camposErro.plataforma ? 'erro-prog-plat' : undefined}
              >
                {PLATAFORMAS_PROGRAMA.map((pl) => (
                  <option key={pl} value={pl}>{pl}</option>
                ))}
              </select>
              {camposErro.plataforma && <span id="erro-prog-plat" className="erro-campo">{camposErro.plataforma}</span>}
            </label>
            <label className="campo campo-col-12" htmlFor="prog-url">
              <span>Link de download ou acesso</span>
              <input
                id="prog-url"
                type="url"
                maxLength={500}
                placeholder="https://..."
                value={form.url_download}
                onChange={(e) => setForm({ ...form, url_download: e.target.value })}
                aria-invalid={camposErro.url_download ? true : undefined}
                aria-describedby={camposErro.url_download ? 'erro-prog-url' : undefined}
              />
              {camposErro.url_download && <span id="erro-prog-url" className="erro-campo">{camposErro.url_download}</span>}
            </label>
            {erroForm && (
              <p className="erro" role="alert">
                {erroForm}
              </p>
            )}
          </form>
        </Dialogo>
      )}
      {excluindo && (
        <DialogoMotivo
          titulo={`Excluir ${excluindo.nome}?`}
          aviso="O programa sairá da lista de downloads da plataforma."
          semTexto
          destrutivo
          rotuloConfirmar="Excluir programa"
          rotuloFechar="Cancelar"
          aoConfirmar={() => confirmarExcluir(excluindo)}
          aoCancelar={() => setExcluindo(null)}
        />
      )}
    </>
  );
}
