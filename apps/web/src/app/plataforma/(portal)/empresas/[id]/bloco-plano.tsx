'use client';
import {
  conferirTrocaDePlano,
  valorAnual,
  valorMensal,
  type CicloAssinatura,
  type FichaAssinatura,
  type Plano,
} from '@macuxierp/platform-sdk';
import { Chip, Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { trocarPlanoAcao } from '@/lib/acoes-cliente';
import { NOMES_MODULOS } from '@/lib/nomes-modulos';
import { resultadoSucesso } from '@/lib/resultado-acao';

interface Props {
  empresaId: string;
  assinatura: FichaAssinatura | null;
  planos: Plano[];
  editavel?: boolean;
}

const ROTULO_ADICIONAL: Readonly<Record<string, string>> = {
  usuario_extra: 'Usuário adicional',
  filial_extra: 'Filial emissora adicional',
  integracao_fdv: 'Integração (API REST)',
};

export function formatarReais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function textoMedidor(emUso: number, contratado: number | null): string {
  return contratado === null ? `${emUso} · Ilimitado` : `${emUso} de ${contratado}`;
}

function tomMedidor(emUso: number, contratado: number | null): 'sucesso' | 'aviso' | 'erro' | 'neutro' {
  if (contratado === null) return 'neutro';
  if (emUso >= contratado) return 'erro';
  if (emUso / Math.max(1, contratado) >= 0.8) return 'aviso';
  return 'sucesso';
}

/**
 * Bloco "Plano e licenças" da aba Empresa no `/plataforma` (T-0054, ADR 0022 §6.1; Regras 11 e 12).
 * - Zero preços hardcoded: todo o catálogo vem de `planos` (banco `plataforma.plano`).
 * - Todos os botões ficam juntos na barra do rodapé do bloco (e no rodapé do diálogo).
 */
export function BlocoPlano({ empresaId, assinatura, planos, editavel = true }: Props) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [planoId, setPlanoId] = useState(() => assinatura?.plano.id ?? planos[0]?.id ?? '');
  const [ciclo, setCiclo] = useState<CicloAssinatura>(() => assinatura?.ciclo ?? 'mensal');
  const [adicionais, setAdicionais] = useState<Record<string, number>>(() => assinatura?.adicionais ?? {});
  const [vendedoresFdv, setVendedoresFdv] = useState<string>(() =>
    assinatura?.vendedores_fdv !== null && assinatura?.vendedores_fdv !== undefined ? String(assinatura.vendedores_fdv) : '',
  );
  const [erroModal, setErroModal] = useState('');
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [pendente, iniciar] = useTransition();

  const planoEscolhido = planos.find((p) => p.id === planoId) ?? planos[0] ?? null;

  const abrirModal = () => {
    limpar();
    setErroModal('');
    setPlanoId(assinatura?.plano.id ?? planos[0]?.id ?? '');
    setCiclo(assinatura?.ciclo ?? 'mensal');
    setAdicionais(assinatura?.adicionais ?? {});
    setVendedoresFdv(
      assinatura?.vendedores_fdv !== null && assinatura?.vendedores_fdv !== undefined ? String(assinatura.vendedores_fdv) : '',
    );
    setAberto(true);
  };

  const conferenciaTroca =
    planoEscolhido && assinatura
      ? conferirTrocaDePlano(planoEscolhido, adicionais, {
          usuarios_em_uso: assinatura.usuarios.em_uso,
          filiais_emissoras_em_uso: assinatura.filiais_emissoras.em_uso,
        })
      : { ok: true as const };

  const qtdVendedores = vendedoresFdv.trim() === '' ? 0 : Math.max(0, Number.parseInt(vendedoresFdv, 10) || 0);
  const previaMensal = planoEscolhido ? valorMensal(planoEscolhido, adicionais, qtdVendedores) : 0;
  const previaAnual = planoEscolhido ? valorAnual(planoEscolhido, adicionais, qtdVendedores) : 0;

  const salvarTroca = () => {
    if (!planoEscolhido) return;
    setErroModal('');
    iniciar(async () => {
      const limpos = Object.fromEntries(
        Object.entries(adicionais).filter(([, qtd]) => Number.isInteger(qtd) && qtd > 0),
      );
      const r = await trocarPlanoAcao(empresaId, {
        plano_id: planoEscolhido.id,
        ciclo,
        adicionais: limpos,
        vendedores_fdv: planoEscolhido.modalidade === 'combo_fdv' ? qtdVendedores : null,
      });
      if (!r.ok) {
        setErroModal(r.erro || 'Não foi possível trocar o plano.');
        return;
      }
      setAberto(false);
      mostrar(resultadoSucesso(`Plano atualizado para ${r.valor.plano.nome}.`));
      router.refresh();
    });
  };

  return (
    <section className="bloco bloco-largo bloco-plano" aria-labelledby="h-plano">
      <div className="cabecalho-bloco">
        <h2 id="h-plano">Plano e licenças</h2>
        {assinatura && (
          <Chip tom={assinatura.teste_vencido ? 'erro' : assinatura.plano.cobranca ? 'sucesso' : 'neutro'}>
            {assinatura.teste_vencido
              ? 'Teste vencido'
              : assinatura.teste_ate && !assinatura.paga
                ? `Teste até ${assinatura.teste_ate}`
                : assinatura.plano.cobranca
                  ? assinatura.ciclo === 'anual'
                    ? 'Anual'
                    : 'Mensal'
                  : 'Sem cobrança'}
          </Chip>
        )}
      </div>

      {assinatura ? (
        <div className="grade-metricas-plano">
          <div className="metrica-plano">
            <span className="rotulo-campo">Plano atual</span>
            <strong>{assinatura.plano.nome}</strong>
            <span className="apoio">
              {assinatura.plano.cobranca
                ? `${formatarReais(assinatura.valor_mensal_centavos)}/mês · ${formatarReais(assinatura.valor_anual_centavos)}/ano`
                : 'Uso interno / Piloto (R$ 0,00)'}
            </span>
          </div>
          <div className="metrica-plano">
            <span className="rotulo-campo">Usuários ativos</span>
            <strong>{textoMedidor(assinatura.usuarios.em_uso, assinatura.usuarios.contratado)}</strong>
            <Chip tom={tomMedidor(assinatura.usuarios.em_uso, assinatura.usuarios.contratado)}>
              {assinatura.usuarios.contratado === null
                ? 'Sem teto'
                : assinatura.usuarios.em_uso >= assinatura.usuarios.contratado
                  ? 'Limite atingido'
                  : 'Dentro do plano'}
            </Chip>
          </div>
          <div className="metrica-plano">
            <span className="rotulo-campo">Filiais emissoras</span>
            <strong>{textoMedidor(assinatura.filiais_emissoras.em_uso, assinatura.filiais_emissoras.contratado)}</strong>
            <Chip tom={tomMedidor(assinatura.filiais_emissoras.em_uso, assinatura.filiais_emissoras.contratado)}>
              {assinatura.filiais_emissoras.contratado === null
                ? 'Sem teto'
                : assinatura.filiais_emissoras.em_uso >= assinatura.filiais_emissoras.contratado
                  ? 'Limite atingido'
                  : 'Dentro do plano'}
            </Chip>
          </div>
          <div className="metrica-plano">
            <span className="rotulo-campo">Módulos do plano</span>
            <span>{assinatura.modulos_do_plano.map((m) => NOMES_MODULOS[m] ?? m).join(', ')}</span>
          </div>
        </div>
      ) : (
        <p className="apoio">Esta empresa ainda não possui assinatura vinculada.</p>
      )}

      <div className="barra-acoes barra-bloco">
        <button
          type="button"
          className="mx-botao-secundario"
          disabled={!editavel || pendente || planos.length === 0}
          onClick={abrirModal}
        >
          {assinatura ? 'Trocar plano' : 'Definir plano'}
        </button>
      </div>
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

      {aberto && planoEscolhido && (
        <Dialogo
          titulo={assinatura ? 'Trocar plano da empresa' : 'Definir plano da empresa'}
          aoFechar={() => setAberto(false)}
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
              <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => setAberto(false)}>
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
                    {p.nome} — {p.cobranca ? `${formatarReais(p.preco_mensal_centavos)}/mês` : 'Sem cobrança'}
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
                <span>Usuários móveis / força de vendas</span>
                <input
                  type="number"
                  min={0}
                  value={vendedoresFdv}
                  disabled={pendente}
                  onChange={(e) => setVendedoresFdv(e.target.value)}
                />
              </label>
            )}

            {planoEscolhido.adicionais.length > 0 && (
              <fieldset className="campo">
                <legend>Adicionais disponíveis</legend>
                {planoEscolhido.adicionais.map((a) => (
                  <label key={a.codigo} className="campo campo-curto">
                    <span>
                      {ROTULO_ADICIONAL[a.codigo] ?? a.codigo} ({formatarReais(a.preco_unitario_centavos)}/mês)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={a.codigo === 'integracao_fdv' ? 1 : 999}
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
                  ? `${formatarReais(previaMensal)}/mês · ${formatarReais(previaAnual)}/ano`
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
      )}
    </section>
  );
}
