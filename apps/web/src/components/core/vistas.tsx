import type { Empresa, FichaReceitaPlanaMascarada, SituacaoTrocaCnpj } from '@macuxierp/core/contracts';
import type { fichaEmpresa, quadroEmpresaFiscal } from '@macuxierp/core/web';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { PainelEmpresa } from '@/app/plataforma/(portal)/empresas/[id]/painel';
import { SeloSituacao } from '@/app/plataforma/(portal)/selo-situacao';
import { Selo } from '@/components/descritor/ui-cliente';
import { FormularioEmpresaBko } from './formulario-empresa';

/**
 * Quadros do core: empresa (editável quando permitido pela permissão `core.empresa.editar` ou Ficha completa da Receita
 * para operadores com `plataforma.empresas`, Fase ERP-1D) e ambiente fiscal (T-0088, T-0125, Onda 2).
 * O ambiente fiscal NÃO tem botão de troca: produção só pela rota da T-0030 (RN-CORE-08).
 */

export interface DadosEmpresaPlataformaVista {
  empresa: EmpresaPlataforma;
  ficha: FichaReceitaPlanaMascarada | null;
  cnpj: SituacaoTrocaCnpj | null;
  chaveSituacao: string;
  criada?: boolean;
}

export function VistaAmbienteFiscal({ quadro }: { quadro: Pick<ReturnType<typeof quadroEmpresaFiscal>, 'filiais' | 'texto_homologacao'> }) {
  return (
    <section aria-label="Empresa e ambiente fiscal">
      {quadro.filiais.length === 0 ? (
        <p className="apoio">Nenhuma filial configurada.</p>
      ) : (
        <div className="tabela-rolavel">
          <table>
            <thead><tr><th scope="col">Filial</th><th scope="col">Ambiente</th></tr></thead>
            <tbody>
              {quadro.filiais.map((f) => (
                <tr key={f.filial_id}>
                  <th scope="row">{f.filial}</th>
                  <td>
                    {f.ambiente === 'producao' ? (
                      <span className="situacao-ativa-texto">{f.rotulo}</span>
                    ) : (
                      <Selo selo={{ texto: f.rotulo, tom: 'aviso' }} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {quadro.texto_homologacao && <p className="apoio" data-texto-homologacao>{quadro.texto_homologacao}</p>}
    </section>
  );
}

/**
 * Empresa › Dados cadastrais (T-0125, RF-CORE-01, Fase ERP-1D):
 * - Com sessão de plataforma e permissão `plataforma.empresas` (`plataforma`): renderiza a Ficha completa da Receita,
 *   os controles exclusivos de plataforma (Trocar CNPJ, Suspender/Reativar empresa) e o Ambiente fiscal abaixo (sem duplicar Usuários).
 * - Para usuário comum do BKO: ficha do core em 12 colunas (editável com `core.empresa.editar`) + Ambiente fiscal na mesma página.
 */
export function VistaEmpresa({
  ficha,
  empresa,
  editavel = false,
  plataforma,
}: {
  ficha: ReturnType<typeof fichaEmpresa>;
  empresa?: Empresa;
  editavel?: boolean;
  plataforma?: DadosEmpresaPlataformaVista;
}) {
  if (plataforma) {
    return (
      <>
        {plataforma.empresa.situacao !== 'ativo' && (
          <div className="titulo-selo">
            <SeloSituacao situacao={plataforma.empresa.situacao} />
          </div>
        )}
        {plataforma.criada && (
          <p className="faixa-aviso" role="status">
            Empresa criada. Configure as licenças em Empresa › Licenças e crie o 1º administrador em Acesso › Usuários.
          </p>
        )}
        <PainelEmpresa
          empresa={plataforma.empresa}
          ficha={plataforma.ficha}
          cnpj={plataforma.cnpj}
          chaves={{ situacao: plataforma.chaveSituacao }}
          ambiente={
            <section className="secao-ficha" aria-labelledby="h-empresa-ambiente">
              <h2 id="h-empresa-ambiente" className="titulo-secao-ficha">Ambiente fiscal</h2>
              <div className="cartao-ficha bloco-leitura">
                <VistaAmbienteFiscal quadro={ficha.ambiente} />
              </div>
            </section>
          }
        />
      </>
    );
  }
  return (
    <div className="formulario">
      {ficha.blocos.map((b) => (
        <section key={b.id} className="cartao-ficha bloco-leitura" aria-labelledby={`h-empresa-${b.id}`}>
          <h2 id={`h-empresa-${b.id}`} className="titulo-cartao">{b.titulo}</h2>
          {b.id === 'dados' ? (
            editavel && empresa ? (
              <FormularioEmpresaBko empresa={empresa} />
            ) : (
              <dl className="formulario">
                {b.campos.map((c) => (
                  <div key={c.nome} className={`campo campo-col-${c.colunas}`}>
                    <dt>{c.rotulo}</dt>
                    <dd>{c.valor || '—'}</dd>
                  </div>
                ))}
              </dl>
            )
          ) : (
            <VistaAmbienteFiscal quadro={ficha.ambiente} />
          )}
        </section>
      ))}
    </div>
  );
}
