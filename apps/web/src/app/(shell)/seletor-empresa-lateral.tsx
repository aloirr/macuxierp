'use client';
import { codigoDaEmpresa, type ResumoEmpresaPlataforma } from '@macuxierp/platform-sdk';
import { Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useId, useMemo, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { definirEmpresaAtivaAcao } from '@/lib/acoes-cliente';
import { resultadoErro } from '@/lib/resultado-acao';

export interface EmpresaCaixaLateral {
  id?: string;
  slug?: string;
  nome: string;
  codigo?: string | null;
}

const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase('pt-BR');

/**
 * Caixinha da empresa na barra lateral esquerda (logo abaixo do logo Macuxi, v0.3.46):
 * - 0 ou 1 empresa (ou BKO Lote 1): caixa estática `[NOME DA EMPRESA / CÓDIGO]`, sem seta e sem modal.
 * - 2+ empresas (Plataforma): botão clicável `[NOME DA EMPRESA / CÓDIGO ⌄]` que abre o modal pesquisável `Trocar empresa`.
 */
export function SeletorEmpresaLateral({
  atual,
  empresas,
  aoSelecionar = definirEmpresaAtivaAcao,
}: {
  atual: EmpresaCaixaLateral;
  empresas?: readonly ResumoEmpresaPlataforma[];
  aoSelecionar?: (empresaId: string) => Promise<{ ok: boolean; erro?: string }>;
}) {
  const router = useRouter();
  const caminho = usePathname();
  const idBusca = useId();
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  const lista = empresas ?? [];
  const clicavel = lista.length > 1;
  const codigoExibido = atual.codigo ?? (atual.slug ? codigoDaEmpresa(atual.slug) ?? atual.slug.toUpperCase() : null);

  const filtradas = useMemo(() => {
    const termo = normalizar(busca);
    if (!termo) return lista;
    return lista.filter((e) => {
      const cod = e.codigo ?? codigoDaEmpresa(e.slug) ?? e.slug.toUpperCase();
      return normalizar(e.nome).includes(termo) || normalizar(cod).includes(termo);
    });
  }, [busca, lista]);

  const fechar = () => {
    setAberto(false);
    setBusca('');
    limpar();
  };

  const escolher = (empresa: ResumoEmpresaPlataforma) => {
    if (empresa.id === atual.id) return fechar();
    limpar();
    iniciar(async () => {
      const r = await aoSelecionar(empresa.id);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível trocar a empresa agora.'));
      fechar();
      if (/^\/plataforma\/empresas\/[0-9a-f-]{36}(?:\/|$)/i.test(caminho)) {
        router.push(`/plataforma/empresas/${empresa.id}`);
      } else {
        router.refresh();
      }
    });
  };

  const miolo = (
    <>
      <span className="seletor-empresa-texto">
        <span className="seletor-empresa-nome" title={atual.nome}>
          {atual.nome}
        </span>
        {codigoExibido && <span className="seletor-empresa-codigo">{codigoExibido}</span>}
      </span>
      {clicavel && (
        <span className="seletor-empresa-seta" aria-hidden="true">
          ⌄
        </span>
      )}
    </>
  );

  if (!clicavel) {
    return <div className="seletor-empresa-lateral">{miolo}</div>;
  }

  const dialogo = aberto ? (
    <Dialogo
      titulo="Trocar empresa"
      tamanho="media"
      aoFechar={fechar}
      rodape={
        <div className="barra-acoes">
          <button type="button" className="mx-botao-secundario" onClick={fechar}>
            Fechar
          </button>
        </div>
      }
    >
      <div className="formulario seletor-empresa-form">
        <label className="campo campo-largo" htmlFor={idBusca}>
          <span>Buscar empresa ou código</span>
          <input
            id={idBusca}
            type="search"
            value={busca}
            placeholder="Digite o nome ou código..."
            autoComplete="off"
            onChange={(ev) => setBusca(ev.target.value)}
          />
        </label>
      </div>
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      {filtradas.length === 0 ? (
        <p className="apoio">Nenhuma empresa encontrada. Limpe a busca.</p>
      ) : (
        <ul className="lista-empresas-modal" aria-label="Empresas">
          {filtradas.map((e) => {
            const ehAtual = e.id === atual.id;
            const cod = e.codigo ?? codigoDaEmpresa(e.slug) ?? e.slug.toUpperCase();
            return (
              <li key={e.id}>
                <button
                  type="button"
                  className={`item-empresa-modal${ehAtual ? ' item-empresa-atual' : ''}`}
                  aria-current={ehAtual ? 'true' : undefined}
                  disabled={pendente}
                  onClick={() => escolher(e)}
                >
                  <span className="item-empresa-nome">{e.nome}</span>
                  <span className="item-empresa-meta">
                    <span className="item-empresa-codigo">{cod}</span>
                    {e.situacao === 'suspenso' && <span className="selo selo-aviso">Suspensa</span>}
                    {ehAtual && <span className="selo selo-ativo">Atual</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialogo>
  ) : null;

  return (
    <>
      <button
        type="button"
        className="seletor-empresa-lateral seletor-empresa-clicavel"
        aria-haspopup="dialog"
        aria-expanded={aberto}
        aria-label={`Trocar empresa: ${atual.nome}${codigoExibido ? `, código ${codigoExibido}` : ''}`}
        onClick={() => {
          window.dispatchEvent(new Event('macuxi:fechar-menu'));
          limpar();
          setBusca('');
          setAberto(true);
        }}
      >
        {miolo}
      </button>
      {dialogo && (typeof document !== 'undefined' ? createPortal(dialogo, document.body) : dialogo)}
    </>
  );
}
