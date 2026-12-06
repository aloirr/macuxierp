'use client';
import { TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import { BarraRodapeAtualizar } from '@/components/botao-atualizar';
import { SELO_SEM_CONECTOR, colunasStatusFdv, textoAlertaFalha, type LinhaStatusFdv, type VistaStatusFdv } from '@/lib/integracao-fdv';
import { BotaoLog } from './log';

/** Status da Integração FDV no BKO (T-0056) e Log por cadastro (T-0086, D-4): a tela só lê; o "Ações ▾" da linha abre o Log do cadastro e o rodapé traz o botão padrão Atualizar. Credencial e ações de escrita são do /config. */
export function VistaIntegracaoFdv({ vista, podeVerLog = false, fuso = 'America/Manaus' }: { vista: VistaStatusFdv; podeVerLog?: boolean; fuso?: string }) {
  const colunas: ColunaTabela<LinhaStatusFdv>[] = colunasStatusFdv<LinhaStatusFdv>();
  if (podeVerLog) colunas.push({ id: 'log', titulo: 'Ações', celula: (l) => <BotaoLog entidade={l.entidade} fuso={fuso} /> });
  // RD-2394: sem conector, o mesmo fato não se repete em 10 linhas "Desligado — —"; fica uma frase só, como selo, com Atualizar no rodapé fixo.
  if (vista.semConector) {
    return (
      <>
        <p role="status" data-testid="sinal"><span className="selo selo-aviso">{SELO_SEM_CONECTOR}</span></p>
        <BarraRodapeAtualizar />
      </>
    );
  }
  return (
    <div>
      <p className={`faixa-sinal faixa-sinal-${vista.sinal.tom}`} role="status" data-testid="sinal">
        {vista.sinal.texto}
      </p>
      {vista.comFalha > 0 && <p className="faixa-aviso" role="status" data-testid="alerta-falha">{textoAlertaFalha(vista.comFalha)}</p>}
      <section className="secao-espacada" aria-labelledby="h-ent">
        <h2 id="h-ent">Cadastros sincronizados via integração</h2>
        {/* Cartão como nas listas: no celular a coluna Cadastro fica fixa (a regra única do globals.css). */}
        <div className="cartao-tabela">
          <div className="tabela-rolavel com-sinal-rolagem tabela-fdv tabela-fdv-bko cabeca-acoes-so-leitor">
            <TabelaDensa colunas={colunas} linhas={vista.linhas} chaveLinha={(l) => l.entidade} textoVazio="Nenhum cadastro configurado ainda." legenda="Situação do envio por cadastro" />
          </div>
        </div>
      </section>
      <BarraRodapeAtualizar />
    </div>
  );
}
