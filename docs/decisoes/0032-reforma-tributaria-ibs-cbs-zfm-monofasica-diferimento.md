# ADR 0032 — Reforma Tributária IBS/CBS: Crédito Presumido ZFM/ALC (`gIBSCredPres`/`gCBSCredPres`), Monofásica (`gIBSCBSMono`) e Diferimento (`gDif`)

- **Data:** 06/12/2026 (Manaus, UTC−4)
- **Status:** Aceito (Fase 3 · `T-0228`)
- **Frente:** Fase 3 — Motor Fiscal SUFRAMA & Reforma Tributária (`T-0228`)
- **Relacionadas:** ADR 0002 (emissor NF-e e arredondamento), ADR 0031 (SUFRAMA / ZFM / ALC), `RN-FIS-03`, `RN-FIS-08`

## Contexto

O motor fiscal do Macuxi ERP (`modules/fiscal/domain/ibs-cbs.ts`) e o emissor de NF-e (`packages/nfe-emissor`) já implementam a base da **NT 2025.002-RTC** (PL_010g) para a fase inicial de 2026: tributação regular (`CST 000/010`), redução de alíquota (`CST 011/200` com `gRed`), isenção/imunidade/suspensão sem valor (`CST 400/410/550`) e Imposto Seletivo (`gIS`), seguindo estritamente o arredondamento **meio-para-par (ABNT NBR 5891)** igual à Calculadora RTC da Receita Federal (`RN-FIS-03`).

Entretanto, três regimes essenciais da **Lei Complementar nº 214/2025** e da **NT 2025.002-RTC** (já presentes no XSD oficial `packages/nfe-sefaz/schemas/PL_010g/DFeTiposBasicos_v1.00.xsd`) ainda precisavam ser cobertos no domínio puro, no banco de regras e na geração de XML da NF-e:

1. **Crédito Presumido IBS/CBS na Zona Franca de Manaus e ALC (`gCredPresOper` → `gIBSCredPres` / `gCBSCredPres`):** arts. 442 a 469 da LC 214/2025, essenciais para manter o diferencial competitivo da ZFM/ALC na transição do ICMS para o IBS/CBS;
2. **Tributação Monofásica ad rem (`gIBSCBSMono`, `CST 620`):** combustíveis, lubrificantes e demais bens sujeitos à incidência monofásica por unidade de medida prevista na LC 214/2025;
3. **Diferimento (`gDif`, `CST 510` e `515`):** operações com diferimento parcial ou total de IBS (UF/Município) e CBS, com destaque explícito do percentual diferido (`pDif`), valor diferido (`vDif`) e saldo efetivamente devido (`vIBSUF`/`vIBSMun`/`vCBS`).

## Decisão

### 1. Invariantes de Aritmética e Arredondamento (`RN-FIS-03` e `RN-FIS-08`)

- **Zero ponto flutuante (`float`/`numeric`):** todos os valores monetários trafegam em **centavos inteiros (`bigint` / `number` inteiro seguro)**;
- **Arredondamento RTC:** todos os cálculos de IBS, CBS, crédito presumido, monofasia e diferimento utilizam o modo **`meio_para_par`** (ABNT NBR 5891 / `HALF_EVEN`, constante `MODO_RTC` de `modules/fiscal/domain/ibs-cbs.ts`), garantindo paridade com a Calculadora RTC da RFB;
- **Escalas:**
  - Percentuais de crédito presumido e diferimento nas regras e funções puras: **pontos-base (`0..10000`)**, onde `10000 = 100,00%` (ex.: `7500` = `75,00%`, `3333` = `33,33%`); na serialização para o leiaute NF-e (`TDec_0302_04RTC`, 4 casas decimais), multiplicam-se exatamente por `100` (`7500` bps → `750000` escala 4 → `"75.0000"`).
  - Alíquotas **ad rem** monofásicas (`ad_rem_ibs_escala4`, `ad_rem_cbs_escala4`): **décimos de milésimo de real por unidade tributável (`×10^4`)**, idêntico a `valor_unidade_is` (`R$ 1,2500/L = 12500`);
  - Quantidades monofásicas (`q_bc_mono_escala4`): inteiros em **escala 4 (`×10^4`)**, onde `10000 = 1,0000` unidade.

### 2. ZFM / ALC — Crédito Presumido (`gCredPresOper` / `gIBSCredPres` / `gCBSCredPres`)

Conforme `TTribNFe` e `TCredPresOper` do XSD `PL_010g` (`DFeTiposBasicos_v1.00.xsd:345-355` e `1375-1401`):

- **Base de cálculo (`vBCCredPres`):** base da operação (`vBC` do IBS/CBS ou `valorOperacao(item)` quando o item está sob CST sem valor como `400`/`410`, como ocorre nas remessas incentivadas à ZFM/ALC com alíquota zero e crédito presumido ao destinatário/remetente);
- **Código de classificação (`cCredPres`):** 2 dígitos numéricos (`^[0-9]{2}$`, tipo `TcCredPres` do XSD);
- **Cálculo puro (`calcularCreditoPresumidoZfmRtc`):**
  - `v_cred_pres_ibs = arredondarHalfEven(v_bc_cred_pres × p_cred_pres_ibs_bp ÷ 10000)`
  - `v_cred_pres_cbs = arredondarHalfEven(v_bc_cred_pres × p_cred_pres_cbs_bp ÷ 10000)`
  - Se `condicao_suspensiva = false` (padrão): emite `<vCredPres>` dentro de `<gIBSCredPres>` / `<gCBSCredPres>` e totaliza em `IBSCBSTot.gIBS.vCredPres` / `IBSCBSTot.gCBS.vCredPres`;
  - Se `condicao_suspensiva = true`: emite `<vCredPresCondSus>` e totaliza em `IBSCBSTot.gIBS.vCredPresCondSus` / `IBSCBSTot.gCBS.vCredPresCondSus`;
- **Estrutura XML no item (100% conforme `TTribNFe` / `PL_010g`):**
  ```xml
  <gCredPresOper>
    <vBCCredPres>1000.00</vBCCredPres>
    <cCredPres>01</cCredPres>
    <gIBSCredPres>
      <pCredPres>7.5000</pCredPres>
      <vCredPres>75.00</vCredPres>
    </gIBSCredPres>
    <gCBSCredPres>
      <pCredPres>10.0000</pCredPres>
      <vCredPres>100.00</vCredPres>
    </gCBSCredPres>
  </gCredPresOper>
  ```

### 3. Tributação Monofásica Ad Rem (`gIBSCBSMono` — `CST 620`)

Conforme `TTribNFe` (`choice` alternativa a `gIBSCBS`) e `TMonofasia` do XSD `PL_010g` (`DFeTiposBasicos_v1.00.xsd:323-327`, `1431-1723`):

- **Ativação:** `CST = '620'` (Tributação Monofásica) com `cClassTrib` iniciado em `'620'` e ao menos uma alíquota ad rem (`ad_rem_ibs_escala4` ou `ad_rem_cbs_escala4`);
- **Cálculo puro (`calcularMonofasiaIbsCbs`):**
  - Escala exata sem ponto flutuante: `q_escala4` (`×10^4`) × `ad_rem_escala4` (`×10^4` de real) = `×10^8` de real = `×10^6` de centavo;
  - `v_ibs_mono = divArredonda(BigInt(q_escala4) * BigInt(ad_rem_ibs_escala4), 1_000_000n, 'meio_para_par')`
  - `v_cbs_mono = divArredonda(BigInt(q_escala4) * BigInt(ad_rem_cbs_escala4), 1_000_000n, 'meio_para_par')`
- **Estrutura XML no item e totalização (`TIBSCBSMonoTot`):**
  ```xml
  <IBSCBS>
    <CST>620</CST>
    <cClassTrib>620001</cClassTrib>
    <gIBSCBSMono>
      <gIBSMonoAdRem>
        <gMonoPadrao>
          <qBCMono>10.0000</qBCMono>
          <adRemIBS>1.2500</adRemIBS>
          <vIBSMono>12.50</vIBSMono>
        </gMonoPadrao>
      </gIBSMonoAdRem>
      <gCBSMonoAdRem>
        <gMonoPadrao>
          <qBCMono>10.0000</qBCMono>
          <adRemCBS>0.7500</adRemCBS>
          <vCBSMono>7.50</vCBSMono>
        </gMonoPadrao>
      </gCBSMonoAdRem>
      <vTotIBSMonoItem>12.50</vTotIBSMonoItem>
      <vTotCBSMonoItem>7.50</vTotCBSMonoItem>
    </gIBSCBSMono>
  </IBSCBS>
  ```
  - No grupo `<IBSCBSTot>`, quando houver itens monofásicos, emite-se `<gMono>` com `vIBSMono`, `vCBSMono`, `vIBSMonoReten`, `vCBSMonoReten`, `vIBSMonoRet`, `vCBSMonoRet`.

### 4. Diferimento (`gDif` — `CST 510` e `CST 515`)

Conforme `TCIBS_NFe` e `TDif` do XSD `PL_010g` (`DFeTiposBasicos_v1.00.xsd:882-886`, `916-920`, `956-960`, `1038-1054`):

- **Ativação:**
  - `CST 510` (Diferimento integral ou parcial, sem redução de alíquota) — exige `p_dif_ibs_bp` e `p_dif_cbs_bp` (entre `0` e `10000`);
  - `CST 515` (Diferimento com redução de alíquota) — exige `p_red_ibs`, `p_red_cbs`, `p_dif_ibs_bp` e `p_dif_cbs_bp`;
- **Cálculo puro (`calcularDiferimentoRtc`):**
  - Primeiro calcula-se o tributo bruto da esfera após eventual redução (`gRed`):
    - `v_bruto = aplicarPercentual(v_bc, p_aliq_efet, 'meio_para_par')`
  - Em seguida aplica-se o percentual de diferimento em pontos-base (`p_dif_bp`, `0..10000`):
    - `v_dif_centavos = Number(divArredonda(BigInt(v_bruto) * BigInt(p_dif_bp), 10_000n, 'meio_para_par'))`
    - `v_dev_trib_centavos = v_bruto - v_dif_centavos`
  - **Invariante de fechamento contábil:** `v_dif_centavos + v_dev_trib_centavos === v_bruto` sempre, com zero perda de centavo;
  - Se `p_dif_bp === 10000` (100% diferido): `v_dif_centavos === v_bruto` e `v_dev_trib_centavos === 0`;
- **Ordem exata no XML (`TCIBS_NFe`):** `<pIBSUF>` → `<gDif><pDif>...</pDif><vDif>...</vDif></gDif>` → `<gRed>` (se `CST 515`) → `<vIBSUF>` (recebe `v_dev_trib_centavos`, o saldo devido!). O mesmo se aplica a `<gIBSMun>` e `<gCBS>`.
- **Totalização (`IBSCBSTot`):** `<gIBSUF><vDif>`, `<gIBSMun><vDif>` e `<gCBS><vDif>` somam os `v_dif_centavos` dos itens; `<vIBSUF>`, `<vIBSMun>`, `<vIBS>` e `<vCBS>` somam os saldos devidos (`v_dev_trib_centavos`).

### 5. Retrocompatibilidade Garantida

- Todos os CSTs já suportados (`000`, `010`, `011`, `200`, `400`, `410`, `550`) mantêm comportamento **100% idêntico** quando as colunas novas são nulas;
- CSTs ainda não implementados (`220`, `221`, `222`, `8xx`) continuam retornando `CODIGO_NAO_SUPORTADO` (fail-closed);
- Em `fiscal.regra_tributaria` e `fiscal.regra_base` (migração `0134`), todas as novas colunas são opcionais (`NULL` por padrão ou `DEFAULT false`), preservando 100% das regras existentes e a paridade de colunas da `0082`.

## Consequências

- **Positivas:**
  - Cobre os três regimes avançados prioritários da LC 214/2025 para distribuidoras da Região Norte/ZFM, combustíveis/lubrificantes (monofásico) e operações B2B com diferimento.
  - Validação estrita contra o XSD oficial `PL_010g` da SEFAZ no `packages/nfe-emissor` + `packages/nfe-sefaz`.
  - Determinismo total em centavos inteiros (`BigInt`) e arredondamento meio-para-par (`RN-FIS-03`).
- **Próximos passos (pós-Fase 3):**
  - Suporte a `gMonoReten` / `gMonoRet` (monofasia retida anteriormente em revendas de combustíveis) e `gCredPresIBSZFM` (subapuração mensal industrial art. 450 § 1º LC 214/2025) quando regulamentados os códigos definitivos da SEFAZ-AM.
