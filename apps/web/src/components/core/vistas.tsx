import type { Empresa } from '@macuxierp/core/contracts';
import type { fichaEmpresa, quadroEmpresaFiscal } from '@macuxierp/core/web';
import { Selo } from '@/components/descritor/ui-cliente';
import { FormularioEmpresaBko } from './formulario-empresa';

/**
 * Quadros do core: empresa (editável quando permitido pela permissão `core.empresa.editar`) e ambiente fiscal (T-0088, T-0125, Onda 2).
 * O ambiente fiscal NÃO tem botão de troca: produção só pela rota da T-0030 (RN-CORE-08).
 */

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
 * Empresa (T-0125, RF-CORE-01, Onda 2): a ficha do core em 12 colunas, editável quando `editavel && empresa`,
 * com o Ambiente fiscal como bloco da mesma página (regra 11). Sem botão de produção (RN-CORE-08).
 */
export function VistaEmpresa({
  ficha,
  empresa,
  editavel = false,
}: {
  ficha: ReturnType<typeof fichaEmpresa>;
  empresa?: Empresa;
  editavel?: boolean;
}) {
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
