# Campo de segredo copiável (T-0143)

Componente `CampoSegredoCopiavel` do `packages/ui`, para chaves de integração do ERP (decisão "K1 sim": botão "Copiar chave", só para administrador, com senha pedida de novo). Serve também ao FDV (T-0212). Sem dado real nos exemplos.

## API
`id` · `rotulo` · `objeto?: 'chave' | 'senha'` (padrão `chave`; define "Chave copiada." ou "Senha copiada.") · `valor?` (em claro, só no estado da tela) · `visivel` (controlado) · `aoAlternar?` (sem ele não há olho) · `obterValor: () => Promise<string | null>` (ação da tela: pede a senha de novo e busca; `null` = desistiu) · `recuperavel?` (padrão `true`) · `desabilitado?`.
O componente nunca guarda o valor: a cópia usa o retorno de `obterValor` e o descarta.

## Rótulo e nomes acessíveis
- Rótulo do campo: mesmo estilo dos outros campos do bloco, `rotuloDestaque` em caixa-alta ("CHAVE DE INTEGRAÇÃO"), como "CÓDIGO" e "REGISTROS POR LOTE".
- Botão: texto visível "Copiar"; `aria-label` derivado de `objeto`: "Copiar chave" ou "Copiar senha".
- Olho: `objeto='chave'` (padrão) usa "Mostrar chave"/"Ocultar chave"; `objeto='senha'` usa "Mostrar senha"/"Ocultar senha" (`ROTULOS_OLHO_SENHA`, só para senha).
- Assinatura: `objeto?: 'chave' | 'senha'` (`ObjetoCopia`), padrão `chave`.

## Estados
- **Mascarado** (padrão): 12 pontos. **Em claro**: só com `visivel` e `valor`.
- **Copiar**: botão secundário (`mx-botao-secundario`) vira "Copiada" por 2 s e volta.
- **Falha** (permissão negada, erro na busca): "Não foi possível copiar. Selecione o texto e copie." em `erro-texto`; o valor tem `user-select: all` para a pessoa copiar à mão.
- **Aviso**: `<p role="status" aria-live="polite">`, sempre montado; o leitor de tela lê "Chave copiada." ou o erro.
- **Chave antiga não recuperável** (`recuperavel={false}`): sem botões; texto "Troque uma vez para poder copiar depois." A tela oferece a troca.
- Senha não confirmada (`obterValor` devolve `null`): nada acontece, sem aviso.

## Textos
Catálogo único em `packages/ui/src/textosCopia.ts`: `TEXTOS_COPIA` (copiar, copiada, falha, naoRecuperavel, duração) e `avisoCopiado('senha' | 'chave')`. O diálogo de senha deve trocar o texto fixo por `avisoCopiado('senha')` e `TEXTOS_COPIA.falha` (recado ao dono do `apps/web`).

## Visual
Só tokens: altura `--mx-medida-altura-campo`, texto `--mx-tamanho-texto`, aviso `micro`, espaços `espaco.*`, `campoBase`. Pega sozinho a escala nova da T-0144. Botões juntos na mesma linha, à direita do valor (regra 12); na página, o bloco da chave tem uma barra só.
