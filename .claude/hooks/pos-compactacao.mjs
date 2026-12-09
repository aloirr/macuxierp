#!/usr/bin/env node
/**
 * Hook SessionStart (matcher: "compact") — Macuxi ERP (aloirr/macuxierp).
 * Reinjeção obrigatória das Regras Fixas do Alexandre após compactação de contexto.
 * Node puro, sem rede, execução imediata, sempre exit 0.
 */

const RESUMO = [
  '=== REGRAS FIXAS DO ALEXANDRE (PÓS-COMPACTAÇÃO · MACUXI ERP) ===',
  '- Comando único: 1 Gerente de Projetos para ERP e FDV (PO extinto em 06/12/2026). Decisões ao Alexandre sempre acumuladas ao final com contexto (1-2 linhas), recomendação clara e bloco ```txt copiar/colar.',
  '- MENOS É MAIS ("Enxuto e confortável"): preencher 100% na horizontal em 12 colunas antes de descer, campos curtos em poucas colunas, última linha de cartões esticando sem sobra lateral e tokens padrão do packages/ui (1366/1920/390 px).',
  '- Botões sempre embaixo e juntos: barra única no rodapé de cada bloco e barra fixa no rodapé da página (principal à esquerda, secundários/destrutivos à direita); fora dela, só busca, filtros e links/Ações ▾ de linha.',
  '- Inclusão/edição sempre em Popup sobre a origem (preservando busca, filtros, empresa, seleção, página, rolagem e foco; <= 640 px folha cheia com cabeçalho Azul noite e ← Voltar 44 px).',
  '- Paridade 1:1 entre Macuxi ERP e Macuxi FDV em todas as superfícies equivalentes.',
  '- Zero redundância e Marca: uma informação em um só lugar, zero jargão/bastidor, só SVGs oficiais com área de proteção e zero nomes comerciais de marcas de terceiros em tela.',
  '- Regra global de senha: mínimo 8 caracteres, com letras e caractere especial, para todas as senhas e perfis (incluindo Superadmin).',
  '- Engenharia: Graphify antes de ler código; Sem Docker nos agentes; Caminho 2 offline sem GitHub na VM macuxi (pacotes .tar.gz no S3 privado + túnel macuxi-aws-lightsail); 1 PR por dono (.coord/donos.json).',
  '- Atualização automática permanente: toda mudança relevante atualiza imediatamente *-recados, .coord/quadro.md e docs/status/ESTADO-CODEX.md.',
  '',
  'AÇÃO OBRIGATÓRIA IMEDIATA APÓS COMPACTAR (antes de prosseguir):',
  '1. Ler docs/status/ESTADO-CODEX.md',
  '2. Ler .coord/quadro.md',
  '3. Rodar: node scripts/coord.mjs caixa gerente-projetos',
  '===============================================================',
].join('\n');

process.stdout.write(`${RESUMO}\n`);
process.exit(0);
