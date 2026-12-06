'use client';
import { TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import { formatarDataHora, FUSO_PADRAO, type AuditoriaEquipe } from '@macuxierp/platform-sdk';
import { BarraRodapeAtualizar } from '@/components/botao-atualizar';
import { textoAcaoAuditoria } from '@/lib/config/acesso';

type Evento = AuditoriaEquipe['eventos'][number];

/** Conta sem nome na lista (já removida do cadastro): só o início do identificador, nunca dado pessoal. */
const quem = (nomes: Readonly<Record<string, string>>, id: string | null): string => (id === null ? 'Sistema' : (nomes[id] ?? `Conta ${id.slice(0, 8)}`));

/**
 * Auditoria da equipe (T-0140-B, simulação aprovada): até 100 eventos recentes na largura toda e botão padrão Atualizar no rodapé fixo.
 * Horário no fuso de Manaus; ator e alvo pelo nome da lista (ou o início do identificador); nunca e-mail, senha nem token.
 */
export function TabelaAuditoria({ eventos, nomes }: { eventos: Evento[]; nomes: Readonly<Record<string, string>> }) {
  const colunas: ColunaTabela<Evento>[] = [
    { id: 'quando', titulo: 'Quando', celula: (e) => <span className="sem-quebra">{formatarDataHora(e.ocorrido_em, FUSO_PADRAO)}</span> },
    { id: 'quem', titulo: 'Quem', celula: (e) => quem(nomes, e.ator_id) },
    { id: 'acao', titulo: 'Ação', celula: (e) => textoAcaoAuditoria(e) },
    { id: 'alvo', titulo: 'Alvo', celula: (e) => quem(nomes, e.alvo_id) },
  ];
  return (
    <>
      <div className="titulo-lista">
        <h1>Auditoria{eventos.length > 0 && <> <span className="contagem">· {eventos.length}</span></>}</h1>
      </div>
      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
          <TabelaDensa colunas={colunas} linhas={eventos} chaveLinha={(e) => e.id} textoVazio="Nenhum evento registrado." legenda="Eventos da equipe" />
        </div>
      </div>
      <BarraRodapeAtualizar />
    </>
  );
}
