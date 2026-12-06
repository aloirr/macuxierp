# ADR 0031 — SUFRAMA Completo: ZFM, ALC, Amazônia Ocidental, Desoneração de ICMS/PIS/COFINS/IPI e Rastreamento PIN-e

- **Data:** 06/12/2026 (Manaus, UTC−4)
- **Status:** Aceito (Fase 3 · `T-0227`)
- **Frente:** Fase 3 — Motor Fiscal SUFRAMA & Reforma Tributária (`T-0227`)
- **Relacionadas:** ADR 0002 (emissor NF-e, centavos inteiros e arredondamento), ADR 0027 (API REST Central `/v1/...`), ADR 0032 (crédito presumido IBS/CBS na ZFM/ALC), `RN-CORE-03`, `RN-FIS-01`, `RN-FIS-02`, `RN-FIS-07`, `RN-FAT-02`

## Contexto

Empresas atacadistas e distribuidoras com sede ou destino na **Zona Franca de Manaus (ZFM)**, nas **Áreas de Livre Comércio (ALC)** e na **Amazônia Ocidental** operam sob um conjunto específico de benefícios fiscais administrados pela **SUFRAMA** (Superintendência da Zona Franca de Manaus) e pelos Convênios CONFAZ:

- **ICMS:** isenção com desoneração obrigatória nas remessas interestaduais de mercadorias nacionais destinadas à ZFM e ALC (Convênio ICMS 65/88, Convênio ICMS 52/92, Convênio ICMS 49/94 e Convênio ICMS 36/97), exigindo destaque de `vICMSDeson`, `motDesICMS = 7` (SUFRAMA) e dedução obrigatória no valor da NF-e (`indDeduzDeson = 1`, conforme NT 2023.004 / Manual de Orientação do Contribuinte NF-e 4.00).
- **PIS/COFINS:** alíquota zero (`CST 06`) nas vendas destinadas ao consumo ou industrialização na ZFM e ALC (Lei nº 10.996/2004 art. 2º, Lei nº 11.945/2009 art. 11-A), frequentemente acompanhada de repasse comercial do benefício no valor faturado ao adquirente.
- **IPI:** suspensão/isenção nas remessas à ZFM, ALC e Amazônia Ocidental (Decreto nº 7.212/2010 — RIPI, art. 81 e art. 107 e seguintes), utilizando `CST 52` (saída isenta) ou `CST 55` (saída com suspensão) e códigos de enquadramento legal específicos (`cEnq`: `131` ZFM, `136` ALC, `135` Amazônia Ocidental).
- **Controle de Ingresso (PIN-e / Vistoria SUFRAMA):** após a autorização da NF-e na SEFAZ, o ingresso físico e fiscal da mercadoria exige geração do Protocolo de Ingresso de Mercadoria Nacional (**PIN-e**, 9 dígitos), confirmação pelo destinatário, vistoria eletrônica/física e internalização na SUFRAMA. Sem a internalização comprovada, o fisco de origem pode glosar a isenção e cobrar o ICMS desonerado.

Até a Fase 2 (`T-0224`, `RN-PED-12`), o Macuxi ERP suportava apenas o percentual de desconto SUFRAMA na simulação comercial de pedido. Faltavam o validador oficial da inscrição SUFRAMA (ISUF), o mapa de municípios elegíveis (ZFM/ALC/Amazônia Ocidental), o motor puro de desoneração fiscal (`vICMSDeson`, `motDesICMS = 7`, PIS/COFINS CST 06, IPI Art. 81 RIPI), a emissão das tags `<ISUF>` e `<ICMS40><vICMSDeson><motDesICMS><indDeduzDeson>` no XML da NF-e e a persistência do rastreamento PIN-e no banco sem violar a imutabilidade fiscal (`RN-FAT-02`).

## Decisão

### 1. Abrangência Geográfica Oficial (Códigos IBGE — `RN-FIS-07`)

O motor fiscal classifica o destino da operação de forma determinística pelo código IBGE de 7 dígitos (`municipio_ibge`) e pela UF:

| Área Incentivada | Municípios (Código IBGE) | `cEnq` IPI padrão |
|---|---|---|
| **ZFM** (Zona Franca de Manaus — AM) | Manaus (`1302603`), Rio Preto da Eva (`1303569`), Presidente Figueiredo (`1303536`) | `131` |
| **ALC** (Áreas de Livre Comércio) | Tabatinga/AM (`1304062`), Boa Vista/RR (`1400100`), Bonfim/RR (`1400159`), Macapá/AP (`1600303`), Santana/AP (`1600600`), Guajará-Mirim/RO (`1100106`), Brasileia/AC (`1200104`), Epitaciolândia/AC (`1200252`), Cruzeiro do Sul/AC (`1200203`) | `136` |
| **Amazônia Ocidental** (demais municípios) | Demais municípios de `AM`, `AC`, `RO` e `RR` (art. 1º § 4º do DL 291/1967) | `135` |

**Elegibilidade básica para desoneração de ICMS SUFRAMA:**
1. Destinatário **PJ** com inscrição SUFRAMA (`ISUF`) válida e status `suframa_ativo = true`;
2. Município de destino pertencente à ZFM, ALC ou Amazônia Ocidental conforme o benefício aplicável;
3. Operação **interestadual** (`uf_origem !== uf_destino`) — operações internas dentro da mesma UF não geram desoneração interestadual do Convênio 65/88;
4. Mercadoria nacional (`origem` diferente de `1`, `2`, `6`, `7`) para o benefício pleno do Convênio 65/88; mercadoria importada (`1`, `2`, `3`, `8`) sujeita à Resolução SF 13/2012 (4%) só desonera se expressamente previsto em regra cadastrada.

### 2. Validação da Inscrição SUFRAMA (ISUF — 8 ou 9 dígitos + Dígito Verificador)

A tag `<ISUF>` do XML da NF-e (`leiauteNFe_v4.00.xsd`, padrão `[0-9]{8,9}`) exige 8 ou 9 dígitos numéricos:

1. **Normalização:** remove pontuação/espaços (`\D`) mantendo apenas dígitos;
2. **Formato:** rejeita comprimento diferente de 8 ou 9 dígitos e sequências de dígitos todos iguais (ex.: `000000000`, `111111111`);
3. **Dígito Verificador (Módulo 11):**
   - Toma-se o corpo sem o último dígito (7 dígitos para ISUF de 8 dígitos; 8 dígitos para ISUF de 9 dígitos);
   - Multiplica-se cada dígito da direita para a esquerda pelos pesos `2, 3, 4, 5, 6, 7, 8, 9` (para 8 dígitos no corpo: pesos `2..9`; para 7 dígitos: pesos `2..8`);
   - `soma = Σ (digito_i × peso_i)`;
   - `resto = soma mod 11`;
   - `dv = (resto < 2) ? 0 : (11 - resto)`;
   - A inscrição é válida se e somente se o último dígito informado for igual a `dv`.

### 3. Cálculo Puro de Desoneração SUFRAMA (100% Inteiros `BigInt`, *Half-Up* `RN-CORE-03`)

Todos os valores trafegam e são calculados exclusivamente em **centavos inteiros (`bigint`)** e percentuais em **pontos-base (`0..10000`)** ou escala 4 (`0..1000000`), com arredondamento **meio para cima (*half-up*)**: `(2n * n + d) / (2n * d)`. ZERO ponto flutuante.

1. **Alíquota de desoneração de ICMS interestadual padrão (quando não sobrescrita pela regra fiscal):**
   - Origem em Sul/Sudeste exceto ES (`SP`, `RJ`, `MG`, `PR`, `SC`, `RS`): **7,00%** (`700` bps / `70000` escala 4);
   - Origem em Norte, Nordeste, Centro-Oeste e ES: **12,00%** (`1200` bps / `120000` escala 4);
   - Mercadoria com conteúdo de importação (Res. SF 13/2012, origens `1`, `2`, `3`, `8`): **4,00%** (`400` bps / `40000` escala 4).
2. **ICMS Desonerado (`vICMSDeson`):**
   - `base_centavos = valor_bruto_centavos + frete_centavos + seguro_centavos + outras_despesas_centavos - desconto_centavos`
   - `v_icms_deson_centavos = arredondarHalfUp(base_centavos × aliquota_icms_bp ÷ 10000)`
   - Emissão no grupo `<ICMS40>`: `<CST>40</CST>`, `<vICMSDeson>`, `<motDesICMS>7</motDesICMS>` e `<indDeduzDeson>1</indDeduzDeson>` (quando `ind_deduz_deson = true`, padrão SUFRAMA).
3. **PIS/COFINS na ZFM/ALC:**
   - Destaque na NF-e com `CST = '06'` (Operação Tributável a Alíquota Zero, `<PISNT>` / `<COFINSNT>`);
   - Quando a operação comercial prevê repasse do desconto de PIS/COFINS na fatura (ex.: `65` bps + `300` bps = `365` bps no cumulativo; ou `165` bps + `760` bps = `925` bps no não cumulativo), calcula-se separadamente:
     - `v_desconto_pis_centavos = arredondarHalfUp(base_centavos × aliquota_pis_bp ÷ 10000)`
     - `v_desconto_cofins_centavos = arredondarHalfUp(base_centavos × aliquota_cofins_bp ÷ 10000)`
4. **IPI na ZFM/ALC/Amazônia Ocidental:**
   - Emissão em `<IPI><cEnq>131|136|135</cEnq><IPINT><CST>52|55</CST></IPINT></IPI>` (`vIPI = 0`), registrando informativamente `v_ipi_suspenso_centavos` para memória de cálculo e informações complementares da NF-e.
5. **Dedução no Valor Líquido da NF-e (`vNF`):**
   - Conforme Convênio ICMS 65/88 e NT 2023.004 (`indDeduzDeson = 1`):
     - `vNF = vProd - vDesc - vICMSDeson_deduzido + vST + vFCPST + vFrete + vSeg + vOutro + vIPI`
     - Quando houver desconto comercial adicional de PIS/COFINS SUFRAMA, este compõe `vDesc` do item (evitando dupla dedução no `vNF`).

### 4. Ciclo de Vida do PIN-e e Vistoria SUFRAMA

Estados válidos (`suframa_status` em `faturamento.nota`):
- `nao_aplicavel`: operação fora de ZFM/ALC ou sem benefício SUFRAMA;
- `pendente_pin`: NF-e autorizada com desoneração SUFRAMA aguardando geração do PIN-e;
- `pin_gerado`: PIN-e de 9 dígitos registrado na nota (`pin_suframa`), aguardando vistoria/ingresso;
- `vistoriado`: mercadoria vistoriada no posto SUFRAMA;
- `internalizado`: ingresso definitivo confirmado pela SUFRAMA (`suframa_validado_em` preenchido) — estado terminal de sucesso;
- `rejeitado`: PIN-e ou vistoria rejeitada pela SUFRAMA (permite correção/nova geração de PIN-e voltando para `pendente_pin` ou `pin_gerado`).

**Imutabilidade Fiscal (`RN-FAT-02`):**
- Os valores fiscais gravados na NF-e (`v_icms_deson_centavos`, `mot_des_icms`, `total_nota_centavos`, XML) permanecem **100% imutáveis** após `autorizada`.
- A migração `0134` libera no trigger `faturamento.nota_antes_alterar()` a atualização pós-autorização **exclusivamente** dos 3 campos de acompanhamento logístico/fiscal do ingresso SUFRAMA: `pin_suframa`, `suframa_status` e `suframa_validado_em`.

### 5. Modelo de Dados (Migração `0134`) e Emissor XML (`packages/nfe-emissor`)

- **`cadastros.cliente`:** `inscricao_suframa` (`text`, `^[0-9]{8,9}$`), `suframa_ativo` (`boolean NOT NULL DEFAULT false`, com `CHECK` exigindo `inscricao_suframa` preenchida se `true`), `suframa_validado_em` (`timestamptz`).
- **`faturamento.nota`:** `v_icms_deson_centavos` (`bigint NOT NULL DEFAULT 0`), `mot_des_icms` (`text`, coerente com `v_icms_deson_centavos > 0`), `pin_suframa` (`^[0-9]{9}$`), `suframa_status`, `suframa_validado_em` e índice `nota_suframa_status_idx`.
- **`fiscal.regra_tributaria` e `fiscal.regra_base`:** `suframa_desoneracao` (`boolean DEFAULT false`), `mot_des_icms` (`text`, restrito a `tributo = 'icms'`), `ind_deduz_deson` (`boolean DEFAULT true`).
- **XML NF-e (`packages/nfe-emissor`):** `<dest><ISUF>`, `<ICMS40><vICMSDeson><motDesICMS><indDeduzDeson>`, `<ICMSTot><vICMSDeson>` e dedução de `vICMSDeson` em `vItem`/`vNF` quando `indDeduzDeson = 1`, validado no XSD oficial `PL_010g`.

## Consequências

- **Positivas:**
  - Elimina risco de glosa fiscal na ZFM/ALC por ISUF inválido, ausência de `<ISUF>` ou falta de `motDesICMS = 7` / `vICMSDeson` / `indDeduzDeson = 1`.
  - Aritmética 100% em inteiros (`bigint` centavos, *half-up*) com paridade exata entre motor fiscal (`modules/fiscal/domain/suframa.ts`) e montador XML (`packages/nfe-emissor`).
  - Rastreamento do PIN-e pós-autorização sem enfraquecer nenhuma trava de imutabilidade fiscal da NF-e (`RN-FAT-02`).
  - 100% aditivo e retrocompatível para empresas que não operam com SUFRAMA.
- **Limitações / Fases futuras:**
  - A consulta online de regularidade cadastral no portal SUFRAMA (CADSUF/SINAL) e a transmissão automática de PIN-e via webservice ficam para integração externa futura; nesta fase o ERP fornece validação offline de DV, cálculo fiscal completo, geração XML XSD-compliant e persistência/transição do ciclo PIN-e.
