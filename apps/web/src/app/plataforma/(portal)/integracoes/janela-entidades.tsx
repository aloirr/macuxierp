'use client';
import { Dialogo, MenuAcoes, TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { SeloTom } from '@/components/selo-tom';
import { INTERVALO_RELEITURA_MS, acoesDaEntidade, haEnviando, textoAtualizadoAs, type LinhaEntidade } from '@/lib/config/integracao-tela';

/**
 * Janela "Entidades" de uma integração (T-0166): Entidade, Situação, Última carga, Lotes, Registros ("aceitos de total"), Com erro e
 * Ações ▾. Sem frase repetida por linha (só o motivo do Envio parado, sob o nome); "Enviando…" é selo. O rodapé tem uma barra só:
 * Fechar, ↻ Atualizar e "Atualizado às hh:mm". Enquanto houver "Enviando…" a janela relê sozinha a cada 15 s (o `router.refresh`
 * traz as linhas novas pelas props; a janela não fecha).
 */
export function JanelaEntidades({ titulo, linhas, fuso, operar, podeZerar, licenciado = true, bloqueado = false, aoAcionar, aoFechar, retorno }: {
  titulo: string;
  linhas: readonly LinhaEntidade[];
  fuso: string;
  /** IN3: o Administrador faz tudo; o Analista só vê, baixa a documentação, atualiza e testa. */
  operar: boolean;
  podeZerar: boolean;
  licenciado?: boolean;
  bloqueado?: boolean;
  aoAcionar: (chave: string, linha: LinhaEntidade) => void;
  aoFechar: () => void;
  /** Resultado da última ação, logo abaixo da tabela. */
  retorno?: ReactNode;
}) {
  const router = useRouter();
  const [lendo, iniciar] = useTransition();
  const [lidoEm, setLidoEm] = useState(() => new Date());
  const reler = () => iniciar(() => router.refresh());
  const releitura = useRef(reler);
  releitura.current = reler;

  // "Atualizado às": a hora em que as linhas novas chegaram (cada props novo é uma leitura nova).
  useEffect(() => setLidoEm(new Date()), [linhas]);
  const enviando = haEnviando(linhas);
  useEffect(() => {
    if (!enviando) return;
    const t = setInterval(() => releitura.current(), INTERVALO_RELEITURA_MS);
    return () => clearInterval(t);
  }, [enviando]);

  const colunas: ColunaTabela<LinhaEntidade>[] = [
    {
      id: 'entidade',
      titulo: 'Entidade',
      celula: (l) => (
        <span>
          {l.rotulo}
          {l.motivo && <span className="falha-sob-nome">{l.motivo}</span>}
        </span>
      ),
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      tipo: 'status',
      celula: (l) => {
        if (l.situacao.tom === 'sucesso') {
          return <span className="situacao-ativa-texto">{l.situacao.texto}</span>;
        }
        return <SeloTom tom={l.situacao.tom}>{l.situacao.texto}</SeloTom>;
      },
    },
    { id: 'ultimaCarga', titulo: 'Última carga', tipo: 'data', celula: (l) => l.ultimaCarga },
    { id: 'lotes', titulo: 'Lotes', tipo: 'numero', celula: (l) => l.lotes },
    { id: 'registros', titulo: 'Registros', tipo: 'numero', celula: (l) => l.registros },
    { id: 'comErro', titulo: 'Com erro', tipo: 'numero', celula: (l) => l.comErro },
    {
      id: 'acoes',
      titulo: 'Ações',
      celula: (l) => {
        const itens = acoesDaEntidade(l, { operar, podeZerar, licenciado, bloqueado });
        if (itens.length === 0) return null;
        return <MenuAcoes rotuloLinha={l.rotulo} acoes={itens.map((i) => ({ ...i, aoAcionar: () => aoAcionar(i.chave, l) }))} />;
      },
    },
  ];

  return (
    <Dialogo
      titulo={titulo}
      tamanho="grande"
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes">
          <button type="button" className="mx-botao" onClick={aoFechar}>Fechar</button>
          <button type="button" className="mx-botao-secundario" disabled={lendo} onClick={reler}>↻ Atualizar</button>
          <span className="apoio" data-testid="atualizado-as" aria-live="polite">{textoAtualizadoAs(lidoEm, fuso)}</span>
        </div>
      }
    >
      <div className="tabela-rolavel com-sinal-rolagem tabela-dados tabela-entidades legenda-so-leitor">
        <TabelaDensa colunas={colunas} linhas={[...linhas]} chaveLinha={(l) => l.id} textoVazio="Nenhuma entidade." legenda={titulo} />
      </div>
      {retorno}
    </Dialogo>
  );
}
