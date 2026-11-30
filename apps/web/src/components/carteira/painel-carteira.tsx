'use client';
/**
 * Aba "Carteira" da janela do usuário vendedor (T-0151, ADR 0025; simulação, seção 15 e tela 9): clientes com busca e seleção, faixa "6 de 14", selo só na
 * exceção (Bloqueado, Inativo) e o Histórico; a barra do rodapé da janela traz Transferir selecionados · Acrescentar cliente · Retirar selecionados, todos
 * juntos (regra 12). A carteira grava pela própria ação (sem Salvar). Transferir abre o formulário na própria aba (janela sobre janela não existe).
 * Leituras e escritas passam pelo `ler` e `escrever` do shell (só as declaradas em `lib/telas/core.ts`); a API revalida equipe, perfil e licença (RN-CAD-21, RN-CORE-47).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RegiaoErros } from '@macuxierp/ui';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import {
  CarteiraResumo, LEITURA_CLIENTES, PaginaClientes, PaginaDaCarteira, PaginaDoHistoricoCarteira, caminhoAcrescentar, caminhoDaCarteira, caminhoDoHistoricoDaCarteira,
  caminhoDoResumoDaCarteira, caminhoRetirar, consulta, contagemDaCarteira, textoDoErroDaCarteira, type ClienteDaCarteira, type MovimentoDaCarteira,
} from '@/lib/telas/transferir-carteira';
import { escrever, ler } from '@/lib/acoes-cliente';
import { novaChave } from '@/lib/telas/comum';
import { FormularioTransferirCarteira } from './transferir-carteira';

const TEXTO = Object.freeze({
  buscar: 'Buscar cliente…',
  nenhum: 'Nenhum selecionado',
  vazia: 'Este vendedor não tem clientes na carteira.',
  semBusca: 'Nenhum cliente com esta busca.',
  maisClientes: 'Mostrar mais clientes',
  transferir: 'Transferir selecionados',
  acrescentar: 'Acrescentar cliente',
  retirar: 'Retirar selecionados',
  confirmarAcrescentar: 'Acrescentar',
  cancelar: 'Cancelar',
  historico: 'Histórico',
  semHistorico: 'Sem movimentos na carteira.',
});

/** "Recebeu de X", "Passou para Y" (movimento do histórico); cadastro e carga entram sem origem. */
export function textoDoMovimento(m: MovimentoDaCarteira): string {
  switch (m.movimento) {
    case 'transferir': return m.de ? `Recebeu de ${m.de.nome}` : m.para ? `Passou para ${m.para.nome}` : 'Transferência';
    case 'acrescentar': return 'Clientes acrescentados';
    case 'retirar': return 'Clientes retirados';
    default: return 'Cliente cadastrado na carteira';
  }
}

type Modo = 'lista' | 'transferir' | 'acrescentar';

export function PainelCarteira({ usuarioId, rodape, ativo, fuso }: { usuarioId: string; rodape: HTMLElement | null; ativo: boolean; fuso: string }) {
  const idBusca = useId();
  const [modo, setModo] = useState<Modo>('lista');
  const [busca, setBusca] = useState('');
  const [itens, setItens] = useState<readonly ClienteDaCarteira[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [resumo, setResumo] = useState<CarteiraResumo | null>(null);
  const [historico, setHistorico] = useState<readonly MovimentoDaCarteira[]>([]);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [versao, setVersao] = useState(0);
  const chave = useRef<EstadoChave | null>(null);

  // Lista, resumo ("6 de 14") e histórico; mudou a busca ou uma escrita concluiu (`versao`), lê de novo desde a primeira página.
  useEffect(() => {
    let vivo = true;
    const t = setTimeout(() => {
      void Promise.all([
        ler(`${caminhoDaCarteira(usuarioId)}${consulta({ busca, limite: 50 })}`),
        ler(`${caminhoDoResumoDaCarteira(usuarioId)}${consulta({ busca })}`),
        ler(`${caminhoDoHistoricoDaCarteira(usuarioId)}${consulta({ limite: 20 })}`),
      ]).then(([l, r, h]) => {
        if (!vivo) return;
        if (!l.ok) return setErro(l.mensagem);
        const pl = PaginaDaCarteira.safeParse(l.dados);
        const pr = r.ok ? CarteiraResumo.safeParse(r.dados) : null;
        const ph = h.ok ? PaginaDoHistoricoCarteira.safeParse(h.dados) : null;
        setItens(pl.success ? pl.data.itens : []);
        setCursor(pl.success ? (pl.data.proximo_cursor ?? null) : null);
        setResumo(pr?.success ? pr.data : null);
        setHistorico(ph?.success ? ph.data.itens : []);
        setMarcados(new Set());
      });
    }, busca === '' ? 0 : 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [usuarioId, busca, versao]);

  const maisClientes = useCallback(async () => {
    if (!cursor) return;
    const r = await ler(`${caminhoDaCarteira(usuarioId)}${consulta({ busca, limite: 50, cursor })}`);
    if (!r.ok) return setErro(r.mensagem);
    const p = PaginaDaCarteira.safeParse(r.dados);
    if (!p.success) return;
    setItens((x) => [...x, ...p.data.itens]);
    setCursor(p.data.proximo_cursor ?? null);
  }, [cursor, usuarioId, busca]);

  const ids = [...marcados];
  const todosMarcados = itens.length > 0 && itens.every((c) => marcados.has(c.id));
  const alternar = (id: string) => setMarcados((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const concluiu = (texto: string) => { setModo('lista'); setErro(null); setAviso(texto); setVersao((v) => v + 1); };

  async function retirar() {
    const corpo = { cliente_ids: ids };
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), corpo, novaChave);
    chave.current = estado;
    setOcupado(true);
    const r = await escrever({ metodo: 'POST', caminho: caminhoRetirar(usuarioId), corpo, idempotencia: estado.chave });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (!r.ok) return setErro(textoDoErroDaCarteira(r));
    concluiu(ids.length === 1 ? '1 cliente retirado.' : `${ids.length} clientes retirados.`);
  }

  const emLista = modo === 'lista';
  const contagem = resumo ? contagemDaCarteira(resumo, busca.trim() !== '') : '';
  const faixa = marcados.size > 0 ? `${marcados.size} selecionado${marcados.size === 1 ? '' : 's'}` : TEXTO.nenhum;
  // Uma barra só, no rodapé da janela, com os três botões juntos (regra 12); no celular quebra em duas linhas em vez de cortar o último.
  const barra = emLista ? (
    <div className="janela-barra">
      <button className="mx-botao-secundario" type="button" disabled={marcados.size === 0 || ocupado} onClick={() => { setErro(null); setModo('transferir'); }}>{TEXTO.transferir}</button>
      <button className="mx-botao-secundario" type="button" disabled={ocupado} onClick={() => { setErro(null); setModo('acrescentar'); }}>{TEXTO.acrescentar}</button>
      <button className="mx-botao-secundario" type="button" disabled={marcados.size === 0 || ocupado} onClick={() => void retirar()}>{TEXTO.retirar}</button>
    </div>
  ) : null;

  return (
    <div className="carteira">
      <RegiaoErros temErro={erro !== null} />
      {erro && <p className="erro" role="alert">{erro}</p>}
      {aviso && <p className="apoio" role="status">{aviso}</p>}
      {modo === 'transferir' && (
        <FormularioTransferirCarteira
          entrada={{ usuarioOrigemId: usuarioId, clienteIds: ids, aoConcluir: (r) => concluiu(r.quantidade === 1 ? '1 cliente transferido.' : `${r.quantidade} clientes transferidos.`) }}
          rodape={ativo ? rodape : null} aoCancelar={() => setModo('lista')}
        />
      )}
      {modo === 'acrescentar' && <AcrescentarClientes usuarioId={usuarioId} rodape={ativo ? rodape : null} aoCancelar={() => setModo('lista')} aoConcluir={(n) => concluiu(n === 1 ? '1 cliente acrescentado.' : `${n} clientes acrescentados.`)} />}
      {emLista && (
        <div className="janela-duas-colunas">
          <section className="janela-col-8" aria-label="Clientes">
            <label className="campo" htmlFor={idBusca}>
              <span className="so-leitor">Buscar cliente</span>
              <input id={idBusca} type="search" value={busca} maxLength={80} placeholder={TEXTO.buscar} onChange={(e) => setBusca(e.target.value)} />
            </label>
            <p className="faixa-selecao" aria-live="polite"><strong>{faixa}</strong>{contagem && <> · {contagem}</>}</p>
            <div className="tabela-rolavel">
              <table>
                <thead><tr><th scope="col" style={{ width: '2.5rem' }}><input type="checkbox" className="mx-checkbox" aria-label="Marcar todos" checked={todosMarcados} onChange={() => setMarcados(todosMarcados ? new Set() : new Set(itens.map((c) => c.id)))} /></th><th scope="col">Cliente</th></tr></thead>
                <tbody>
                  {itens.length === 0 && <tr><td colSpan={2}>{busca.trim() !== '' ? TEXTO.semBusca : TEXTO.vazia}</td></tr>}
                  {itens.map((c) => (
                    <tr key={c.id}>
                      <td><input type="checkbox" className="mx-checkbox" aria-label={`Marcar ${c.nome}`} checked={marcados.has(c.id)} onChange={() => alternar(c.id)} /></td>
                      <td>{c.nome}{c.bloqueado && <> <span className="selo selo-aviso">Bloqueado</span></>}{c.inativo && <> <span className="selo selo-inativo">Inativo</span></>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {cursor && <p><a href="#mais" onClick={(e) => { e.preventDefault(); void maisClientes(); }}>{TEXTO.maisClientes}</a></p>}
          </section>
          <section className="janela-col-4" aria-label={TEXTO.historico}>
            <h3 className="janela-titulo-bloco">{TEXTO.historico}</h3>
            <div className="tabela-rolavel">
              <table>
                <thead><tr><th scope="col">Quando</th><th scope="col">Movimento</th><th scope="col" style={{ textAlign: 'right' }}>Clientes</th></tr></thead>
                <tbody>
                  {historico.length === 0 && <tr><td colSpan={3}>{TEXTO.semHistorico}</td></tr>}
                  {historico.map((m) => <tr key={m.lote_id}><td>{formatarDataHora(m.ocorrido_em, fuso).slice(0, 10)}</td><td>{textoDoMovimento(m)}</td><td style={{ textAlign: 'right' }}>{m.quantidade}</td></tr>)}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {ativo && rodape && barra && createPortal(barra, rodape)}
    </div>
  );
}

/** "Acrescentar cliente": busca no cadastro, marca e confirma (POST /acrescentar). Os botões vão ao rodapé da janela. */
function AcrescentarClientes({ usuarioId, rodape, aoCancelar, aoConcluir }: { usuarioId: string; rodape: HTMLElement | null; aoCancelar: () => void; aoConcluir: (n: number) => void }) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const [itens, setItens] = useState<readonly { id: string; nome: string }[]>([]);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const chave = useRef<EstadoChave | null>(null);

  useEffect(() => {
    if (busca.trim().length < 2) { setItens([]); return; }
    let vivo = true;
    const t = setTimeout(() => {
      void ler(`${LEITURA_CLIENTES}${consulta({ busca, limite: 20 })}`).then((r) => {
        if (!vivo) return;
        if (!r.ok) return setErro(r.mensagem);
        const p = PaginaClientes.safeParse(r.dados);
        setItens(p.success ? p.data.itens.map((c) => ({ id: c.id, nome: c.nome_fantasia || c.razao_social || c.id })) : []);
      });
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [busca]);

  async function confirmar(ev: React.FormEvent) {
    ev.preventDefault();
    const ids = [...marcados];
    if (ids.length === 0) return setErro('Marque ao menos um cliente.');
    const corpo = { cliente_ids: ids };
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), corpo, novaChave);
    chave.current = estado;
    setOcupado(true);
    const r = await escrever({ metodo: 'POST', caminho: caminhoAcrescentar(usuarioId), corpo, idempotencia: estado.chave });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (!r.ok) return setErro(textoDoErroDaCarteira(r));
    aoConcluir(ids.length);
  }

  const barra = (
    <>
      <button className="mx-botao" type="submit" form={id} disabled={ocupado}>{ocupado ? 'Acrescentando…' : TEXTO.confirmarAcrescentar}</button>
      <button className="mx-botao-secundario" type="button" onClick={aoCancelar} disabled={ocupado}>{TEXTO.cancelar}</button>
    </>
  );
  return (
    <form id={id} className="formulario" onSubmit={(ev) => void confirmar(ev)} noValidate>
      <label className="campo campo-col-6" htmlFor={`${id}-busca`}>
        <span>Cliente</span>
        <input id={`${id}-busca`} type="search" value={busca} maxLength={80} placeholder="Buscar cliente do cadastro…" onChange={(e) => setBusca(e.target.value)} />
      </label>
      {erro && <p className="erro" role="alert" style={{ gridColumn: '1 / -1' }}>{erro}</p>}
      <div className="tabela-rolavel" style={{ gridColumn: '1 / -1' }}>
        <table>
          <thead><tr><th scope="col" style={{ width: '2.5rem' }} /><th scope="col">Cliente</th></tr></thead>
          <tbody>
            {itens.length === 0 && <tr><td colSpan={2}>{busca.trim().length < 2 ? 'Digite ao menos 2 letras para buscar.' : 'Nenhum cliente com esta busca.'}</td></tr>}
            {itens.map((c) => (
              <tr key={c.id}>
                <td><input type="checkbox" className="mx-checkbox" aria-label={`Marcar ${c.nome}`} checked={marcados.has(c.id)} onChange={() => setMarcados((x) => { const n = new Set(x); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} /></td>
                <td>{c.nome}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rodape ? createPortal(barra, rodape) : <div className="barra-acoes">{barra}</div>}
    </form>
  );
}
