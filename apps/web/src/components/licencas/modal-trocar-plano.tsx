'use client';
import {
  conferirTrocaDePlano,
  valorAnual,
  valorMensal,
  type CicloAssinatura,
  type FichaAssinatura,
  type Plano,
  type TrocarPlanoEntrada,
} from '@macuxierp/platform-sdk';
import { Dialogo } from '@macuxierp/ui';
import { useState, useTransition } from 'react';
import { alterarAssinaturaBkoAcao, trocarPlanoAcao } from '@/lib/acoes-cliente';
import { formatarReaisCentavos, ROTULO_ADICIONAL_COMERCIAL } from './modelo-licencas';

export function formatarReaisLicenca(centavos: number): string {
  return formatarReaisCentavos(centavos);
}

/**
 * Modal real de troca/definição de plano da empresa (catálogo `plataforma.plano`, ADR 0022).
 * Funciona tanto no Superadmin (`empresaId` informado) quanto no BKO (`empresaId` omitido).
 * Zero preços hardcoded, zero menção a marca externa, botões juntos no rodapé do diálogo.
 */
export function ModalTrocarPlano({
  empresaId,
  assinatura,
  planos,
  aoSalvar,
  aoFechar,
}: {
  empresaId?: string;
  assinatura: FichaAssinatura | null;
  planos: readonly Plano[];
  aoSalvar: (atualizada: FichaAssinatura) => void;
  aoFechar: () => void;
}) {
  const [planoId, setPlanoId] = useState(() => assinatura?.plano.id ?? planos[0]?.id ?? '');
  const [ciclo, setCiclo] = useState<CicloAssinatura>(() => assinatura?.ciclo ?? 'mensal');
  const [adicionais, setAdicionais] = useState<Record<string, number>>(() => assinatura?.adicionais ?? {});
  const [vendedoresMovel, setVendedoresMovel] = useState<string>(() =>
    assinatura?.vendedores_fdv !== null && assinatura?.vendedores_fdv !== undefined ? String(assinatura.vendedores_fdv) : '',
  );
  const [erroModal, setErroModal] = useState('');
  const [pendente, iniciar] = useTransition();

  const planoEscolhido = planos.find((p) => p.id === planoId) ?? planos[0] ?? null;
  if (!planoEscolhido) return null;

  const conferenciaTroca = assinatura
    ? conferirTrocaDePlano(planoEscolhido, adicionais, {
        usuarios_em_uso: assinatura.usuarios.em_uso,
        filiais_emissoras_em_uso: assinatura.filiais_emissoras.em_uso,
      })
    : { ok: true as const };

  const qtdVendedores = vendedoresMovel.trim() === '' ? 0 : Math.max(0, Number.parseInt(vendedoresMovel, 10) || 0);
  const previaMensal = valorMensal(planoEscolhido, adicionais, qtdVendedores);
  const previaAnual = valorAnual(planoEscolhido, adicionais, qtdVendedores);

  const salvarTroca = () => {
    setErroModal('');
    iniciar(async () => {
      const limpos = Object.fromEntries(
        Object.entries(adicionais).filter(([, qtd]) => Number.isInteger(qtd) && qtd > 0),
      );
      const entrada: TrocarPlanoEntrada = {
        plano_id: planoEscolhido.id,
        ciclo,
        adicionais: limpos,
        vendedores_fdv: planoEscolhido.modalidade === 'combo_fdv' ? qtdVendedores : null,
      };
      const r = empresaId ? await trocarPlanoAcao(empresaId, entrada) : await alterarAssinaturaBkoAcao(entrada);
      if (!r.ok) {
        setErroModal(r.erro || 'Não foi possível trocar o plano.');
        return;
      }
      aoSalvar(r.valor);
    });
  };

  return (
    <Dialogo
      titulo={assinatura ? 'Trocar plano da empresa' : 'Definir plano da empresa'}
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes">
          <button
            type="button"
            className="mx-botao"
            disabled={pendente || !conferenciaTroca.ok}
            onClick={salvarTroca}
          >
            {pendente ? 'Salvando…' : 'Confirmar troca'}
          </button>
          <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={aoFechar}>
            Cancelar
          </button>
        </div>
      }
    >
      {erroModal && (
        <p className="erro" role="alert">
          {erroModal}
        </p>
      )}
      <div className="formulario">
        <label className="campo">
          <span>Plano</span>
          <select
            value={planoEscolhido.id}
            disabled={pendente}
            onChange={(e) => {
              setPlanoId(e.target.value);
              setAdicionais({});
              setErroModal('');
            }}
          >
            {planos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome} — {p.cobranca ? `${formatarReaisLicenca(p.preco_mensal_centavos)}/mês` : 'Sem cobrança'}
              </option>
            ))}
          </select>
        </label>
        <label className="campo campo-curto">
          <span>Ciclo</span>
          <select value={ciclo} disabled={pendente} onChange={(e) => setCiclo(e.target.value as CicloAssinatura)}>
            <option value="mensal">Mensal</option>
            <option value="anual">Anual ({planoEscolhido.meses_gratis_anual} meses grátis)</option>
          </select>
        </label>

        {planoEscolhido.modalidade === 'combo_fdv' && (
          <label className="campo campo-curto">
            <span>Usuários móveis ativos</span>
            <input
              type="number"
              min={0}
              value={vendedoresMovel}
              disabled={pendente}
              onChange={(e) => setVendedoresMovel(e.target.value)}
            />
          </label>
        )}

        {planoEscolhido.adicionais.length > 0 && (
          <fieldset className="campo">
            <legend>Adicionais disponíveis</legend>
            {planoEscolhido.adicionais.map((a) => (
              <label key={a.codigo} className="campo campo-curto">
                <span>
                  {ROTULO_ADICIONAL_COMERCIAL[a.codigo] ?? a.codigo} ({formatarReaisLicenca(a.preco_unitario_centavos)}/mês)
                </span>
                <input
                  type="number"
                  min={0}
                  max={a.codigo === 'integracao_fdv' ? 99 : 999}
                  value={adicionais[a.codigo] ?? 0}
                  disabled={pendente}
                  onChange={(e) => {
                    const n = Math.max(0, Number.parseInt(e.target.value, 10) || 0);
                    setAdicionais((prev) => ({ ...prev, [a.codigo]: n }));
                  }}
                />
              </label>
            ))}
          </fieldset>
        )}

        <p className="apoio">
          Valor estimado:{' '}
          <strong>
            {planoEscolhido.cobranca
              ? `${formatarReaisLicenca(previaMensal)}/mês · ${formatarReaisLicenca(previaAnual)}/ano`
              : 'R$ 0,00 (sem cobrança)'}
          </strong>
        </p>

        {!conferenciaTroca.ok && (
          <p className="erro" role="alert">
            O plano escolhido não comporta o uso atual da empresa (
            {conferenciaTroca.itens
              .map((i) => `${i.item === 'usuarios' ? 'Usuários' : 'Filiais emissoras'}: ${i.em_uso} em uso, limite ${i.contratado}`)
              .join('; ')}
            ). Adicione extras ou escolha outro plano.
          </p>
        )}
      </div>
    </Dialogo>
  );
}
