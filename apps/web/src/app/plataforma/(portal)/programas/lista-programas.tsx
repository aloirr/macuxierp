'use client';
import { Dialogo, DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type AcaoMenu, type ColunaTabela } from '@macuxierp/ui';
import { PLATAFORMAS_PROGRAMA, UrlHttpsPrograma, type PlataformaPrograma, type ProgramaRepositorio } from '@macuxierp/platform-sdk';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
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

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function chaveIdem(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `prog-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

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
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [pendente, iniciar] = useTransition();
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState<EstadoFormulario | null>(null);
  const [chaveForm, setChaveForm] = useState('');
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
    setChaveForm(chaveIdem());
    setForm({ ...VAZIO });
  };

  const abrirEditar = (p: ProgramaRepositorio) => {
    limpar();
    setErroForm(null);
    setCamposErro({});
    setChaveForm(chaveIdem());
    setForm({
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      plataforma: p.plataforma,
      versao: p.versao,
      url_download: p.url_download,
    });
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
    iniciar(async () => {
      const r = ehEdicao && idAlvo
        ? await editarProgramaAcao(idAlvo, payload, chaveForm)
        : await criarProgramaAcao(payload, chaveForm);
      if (!r.ok) {
        setErroForm(r.erro || 'Não foi possível salvar o programa. Confira os campos.');
        setCamposErro(r.campos ?? {});
        if (r.chaveNova) setChaveForm(chaveIdem());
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
          <small className="equipe-sub">
            {p.plataforma}{p.versao ? ` · ${p.versao}` : ''}
            {p.descricao ? ` — ${p.descricao}` : ''}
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
        const urlSegura = UrlHttpsPrograma.safeParse(p.url_download).success ? p.url_download : null;
        return (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {urlSegura && (
              <a
                href={urlSegura}
                target="_blank"
                rel="noopener noreferrer"
                className="mx-botao-secundario"
                style={{ textDecoration: 'none' }}
                aria-label={`Baixar ${p.nome}`}
              >
                Baixar
              </a>
            )}
            {podeGerir && <MenuAcoes rotuloLinha={p.nome} acoes={acoesLinha(p)} />}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <div className="titulo-lista" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <h1>Repositórios de programas</h1>
        <input
          type="search"
          aria-label="Buscar programa"
          placeholder="Buscar programa..."
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          className="mx-campo-entrada"
          style={{ width: 'min(280px, 100%)' }}
        />
      </div>
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor acoes-direita cabeca-acoes-so-leitor">
          <TabelaDensa
            colunas={colunas}
            linhas={filtrados}
            chaveLinha={(p) => p.id}
            textoVazio={busca.trim() ? 'Nenhum programa encontrado para esta busca.' : 'Nenhum programa cadastrado.'}
            legenda="Repositórios de programas da plataforma"
          />
        </div>
      </div>
      {podeGerir && (
        <div className="barra-acoes barra-rodape-lista">
          <button type="button" className="mx-botao" onClick={abrirNovo}>
            {ROTULO_NOVO}
          </button>
        </div>
      )}
      {form && (
        <Dialogo
          titulo={form.id ? 'Editar programa' : 'Novo programa'}
          aoFechar={fecharForm}
          rodape={(
            <>
              <button type="button" className="mx-botao" disabled={pendente} onClick={salvar}>
                {pendente ? 'Salvando…' : 'Salvar'}
              </button>
              <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={fecharForm}>
                Cancelar
              </button>
            </>
          )}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 12 }}>
            <div style={{ gridColumn: 'span 8' }}>
              <label className="mx-rotulo" htmlFor="prog-nome">Nome</label>
              <input
                id="prog-nome"
                type="text"
                maxLength={120}
                placeholder="Ex.: Simulador de entrada"
                value={form.nome}
                onChange={(e) => setForm({ ...form, nome: e.target.value })}
                className="mx-campo-entrada"
              />
              {camposErro.nome && <p className="erro" style={{ margin: '4px 0 0' }}>{camposErro.nome}</p>}
            </div>
            <div style={{ gridColumn: 'span 4' }}>
              <label className="mx-rotulo" htmlFor="prog-versao">Versão</label>
              <input
                id="prog-versao"
                type="text"
                maxLength={40}
                placeholder="Ex.: v1.0.7"
                value={form.versao}
                onChange={(e) => setForm({ ...form, versao: e.target.value })}
                className="mx-campo-entrada"
              />
              {camposErro.versao && <p className="erro" style={{ margin: '4px 0 0' }}>{camposErro.versao}</p>}
            </div>
            <div style={{ gridColumn: 'span 8' }}>
              <label className="mx-rotulo" htmlFor="prog-desc">Descrição</label>
              <input
                id="prog-desc"
                type="text"
                maxLength={300}
                placeholder="Finalidade do programa"
                value={form.descricao}
                onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                className="mx-campo-entrada"
              />
              {camposErro.descricao && <p className="erro" style={{ margin: '4px 0 0' }}>{camposErro.descricao}</p>}
            </div>
            <div style={{ gridColumn: 'span 4' }}>
              <label className="mx-rotulo" htmlFor="prog-plat">Plataforma</label>
              <select
                id="prog-plat"
                value={form.plataforma}
                onChange={(e) => setForm({ ...form, plataforma: e.target.value as PlataformaPrograma })}
                className="mx-campo-entrada"
              >
                {PLATAFORMAS_PROGRAMA.map((pl) => (
                  <option key={pl} value={pl}>{pl}</option>
                ))}
              </select>
              {camposErro.plataforma && <p className="erro" style={{ margin: '4px 0 0' }}>{camposErro.plataforma}</p>}
            </div>
            <div style={{ gridColumn: 'span 12' }}>
              <label className="mx-rotulo" htmlFor="prog-url">Link de download ou acesso</label>
              <input
                id="prog-url"
                type="url"
                maxLength={500}
                placeholder="https://..."
                value={form.url_download}
                onChange={(e) => setForm({ ...form, url_download: e.target.value })}
                className="mx-campo-entrada"
              />
              {camposErro.url_download && <p className="erro" style={{ margin: '4px 0 0' }}>{camposErro.url_download}</p>}
            </div>
            {erroForm && (
              <p className="erro" role="alert" style={{ gridColumn: 'span 12', margin: 0 }}>
                {erroForm}
              </p>
            )}
          </div>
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
