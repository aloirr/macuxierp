# Simulação T-0166: reescreve a tabela da janela Entidades nos HTMLs. Uso: python3 gerar-tabela-entidades.py
import re
MENU='<div class="menu" role="menu"><div class="mx-acoes-item foco" role="menuitem">Baixar documentação (JSON modelo)</div><div class="mx-acoes-item" role="menuitem">Visualizar log</div><div class="mx-acoes-item" role="menuitem">Reprocessar</div><div class="mx-acoes-item" role="menuitem">Reenviar tudo</div><hr><div class="mx-acoes-item mx-acoes-perigo" role="menuitem">Desligar</div></div>'
SELO={'ok':'<span class="selo ok">Em dia</span>','er':'<span class="selo er">Com erro</span>','pa':'<span class="selo pa">⚠ Envio parado</span>','ap':'<span class="selo ap">↻ Enviando…</span>','neu':'<span class="selo neu">Desligado</span>'}
L=[('Clientes','ok','','01/12 06:40','12','4.812 de 4.812','0'),
('Produtos','er','','01/12 06:52','19','9.328 de 9.340','12'),
('Estoque','ap','','01/12 06:55','8','8.100 de 9.340','0'),
('Tabelas de preço','pa','Pausado: chave trocada','30/11 22:10','1','30 de 36','0'),
('Condições de pagamento','neu','','28/11 18:03','1','14 de 14','0'),
('Filiais','ok','','30/11 22:10','1','3 de 3','0'),
('Vendedores','ok','','01/12 06:30','2','87 de 87','0'),
('Árvore do catálogo','ok','','01/12 06:10','3','1.279 de 1.284','0')]
def tabela(menu):
    r=''
    for n,s,mot,dt,lo,rg,er in L:
        nome=n+(f'<small class="mot">{mot}</small>' if mot else '')
        m=MENU if (menu and n=='Produtos') else ''
        r+=f'<tr><td class="nome" data-r="Cadastro">{nome}</td><td data-r="Situação">{SELO[s]}</td><td data-r="Última carga">{dt}</td><td data-r="Lotes">{lo}</td><td data-r="Registros">{rg}</td><td data-r="Com erro">{er}</td><td class="col-ac" data-r="Ações"><span class="aco"><button class="mx-botao-secundario gat" aria-haspopup="menu">Ações ▾</button>{m}</span></td></tr>'
    return '<table class="resp"><thead><tr><th>Cadastro</th><th>Situação</th><th>Última carga</th><th>Lotes</th><th>Registros</th><th>Com erro</th><th class="col-ac">Ações</th></tr></thead><tbody>'+r+'</tbody></table>'
CSS='.selo.pa{background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto);border:1px solid var(--mx-cor-aviso-texto)}.mot{display:block;font-size:var(--mx-tamanho-micro);font-weight:400;color:var(--mx-cor-aviso-texto)}\n'
for arq,menu in (('entidades.html',True),('entidades-enviando.html',False)):
    t=open(arq,encoding='utf-8').read()
    t=re.sub(r'<table class="resp">.*?</table>',lambda m:tabela(menu),t,flags=re.S)
    t=t.replace('Entidades · Sistema do cliente → ERP','Entidades · ERP → Macuxi FDV')
    if '.selo.pa' not in t: t=t.replace('.selo.er{',CSS+'.selo.er{',1)
    open(arq,'w',encoding='utf-8').write(t)
# ajustes de simulação (altura da janela = conteúdo; cartão de 390 em 4 colunas)
EXTRA='.mx-janela-corpo.corpo-ent{flex:none;overflow:visible}.mx-janela.mx-janela-grande{max-height:none}@media (max-width:640px){.mx-janela.mx-janela-grande{height:auto;min-height:0}table.resp tr{grid-template-columns:repeat(4,1fr)}table.resp td.nome{grid-column:1/4}table.resp td.col-ac{grid-column:4}table.resp td:nth-child(2){grid-column:1/3}table.resp td:nth-child(3){grid-column:3/5}table.resp td:nth-child(5){grid-column:2/4}table.resp td:nth-child(6){grid-column:4}table.resp td:nth-child(4){grid-column:1}}\n'
for arq in ('entidades.html','entidades-enviando.html'):
    t=open(arq,encoding='utf-8').read()
    if 'corpo-ent{flex:none' not in t: t=t.replace('</style>',EXTRA+'</style>',1)
    open(arq,'w',encoding='utf-8').write(t)
