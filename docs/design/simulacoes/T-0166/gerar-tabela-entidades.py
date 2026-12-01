# Simulação T-0166: reescreve a tabela da janela Entidades (com seletor de Versão) e o fundo (menu novo).
# Uso: python3 gerar-tabela-entidades.py  (depois gerar-entidades-plataforma.py e os .mjs)
import re
def ler(a): return open(a,encoding='utf-8').read()
def gravar(a,t): open(a,'w',encoding='utf-8').write(t)
MENU='<div class="menu" role="menu"><div class="mx-acoes-item foco" role="menuitem">Baixar documentação (JSON modelo)</div><div class="mx-acoes-item" role="menuitem">Visualizar log</div><div class="mx-acoes-item" role="menuitem">Reprocessar</div><div class="mx-acoes-item" role="menuitem">Reenviar tudo</div><hr><div class="mx-acoes-item mx-acoes-perigo" role="menuitem">Desligar</div></div>'
SELO={'ok':'<span class="selo ok">Em dia</span>','er':'<span class="selo er">Com erro</span>','pa':'<span class="selo pa">⚠ Envio parado</span>','ap':'<span class="selo ap">↻ Enviando…</span>','neu':'<span class="selo neu">Desligado</span>'}
L=[('Clientes','v2','ok','','01/12 06:40','12','4.812 de 4.812','0'),
('Produtos','v2','er','','01/12 06:52','19','9.328 de 9.340','12'),
('Estoque','v1','ap','','01/12 06:55','8','8.100 de 9.340','0'),
('Tabelas de preço','v1','pa','Pausado: chave trocada','30/11 22:10','1','30 de 36','0'),
('Condições de pagamento','v1','neu','','28/11 18:03','1','14 de 14','0'),
('Filiais','v1','ok','','30/11 22:10','1','3 de 3','0'),
('Vendedores','v1','ok','','01/12 06:30','2','87 de 87','0'),
('Árvore do catálogo','v1','ok','','01/12 06:10','3','1.279 de 1.284','0')]
VS_MENU='<div class="menu vmenu" role="listbox" aria-label="Versões de Produtos"><div class="mx-acoes-item foco" role="option">v3</div><div class="mx-acoes-item" role="option" aria-selected="true">✓ v2 · em uso</div></div>'
def vsel(n,v,aberto=False,nova=None):
    rot=nova or v
    m=VS_MENU if aberto else ''
    return f'<span class="aco"><button class="vsel" aria-haspopup="listbox" aria-label="Versão de {n}">{rot} <span aria-hidden="true">▾</span></button>{m}</span>'
def tabela(menu,modo=None):
    r=''
    for n,v,s,mot,dt,lo,rg,er in L:
        nome=n+(f'<small class="mot">{mot}</small>' if mot else '')
        m=MENU if (menu and n=='Produtos') else ''
        vs=vsel(n,v)
        if n=='Produtos' and modo=='aberto': vs=vsel(n,v,True)
        if n=='Produtos' and modo=='escolhida':
            vs=vsel(n,v,False,'v3')+'<small class="uso">Em uso: v2</small>'
            nome=n+'<small class="mot">Teste a conexão na v3 antes de trocar.</small><button class="mx-botao-secundario gat tv">Testar na v3</button>'
        r+=f'<tr><td class="nome" data-r="Cadastro">{nome}</td><td data-r="Versão">{vs}</td><td data-r="Situação">{SELO[s]}</td><td data-r="Última carga">{dt}</td><td data-r="Lotes">{lo}</td><td data-r="Registros">{rg}</td><td data-r="Com erro">{er}</td><td class="col-ac" data-r="Ações"><span class="aco"><button class="mx-botao-secundario gat" aria-haspopup="menu">Ações ▾</button>{m}</span></td></tr>'
    return '<table class="resp e8"><thead><tr><th>Cadastro</th><th>Versão</th><th>Situação</th><th>Última carga</th><th>Lotes</th><th>Registros</th><th>Com erro</th><th class="col-ac">Ações</th></tr></thead><tbody>'+r+'</tbody></table>'
CSS='.selo.pa{background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto);border:1px solid var(--mx-cor-aviso-texto)}.mot{display:block;font-size:var(--mx-tamanho-micro);font-weight:400;color:var(--mx-cor-aviso-texto)}.vsel{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 12px;border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);background:var(--mx-cor-branco);font:inherit;font-size:var(--mx-tamanho-texto);color:var(--mx-cor-grafite);cursor:pointer}.menu.vmenu{right:auto;left:0}.uso{display:block;font-size:var(--mx-tamanho-micro);color:var(--mx-cor-texto-secundario)}.tv{margin-top:6px}table.resp td.nome .tv{display:inline-flex}\n'
EXTRA='@media (max-width:640px){table.resp.e8 tr{grid-template-columns:repeat(4,1fr)}table.resp.e8 td.nome{grid-column:1/4}table.resp.e8 td.col-ac{grid-column:4}table.resp.e8 td:nth-child(2){grid-column:1}table.resp.e8 td:nth-child(3){grid-column:2/5}table.resp.e8 td:nth-child(4){grid-column:1/3}table.resp.e8 td:nth-child(5){grid-column:3/5}table.resp.e8 td:nth-child(6){grid-column:1/4}table.resp.e8 td:nth-child(7){grid-column:4}}\n'
nova=ler('nova.html'); cn=nova.index('<div class="mx-janela-veu')
def monta(arq,corpo_tab):
    t=ler(arq); k=t.index('<div class="mx-janela-veu'); jan=t[k:]
    if corpo_tab is not None:
        jan=re.sub(r'<table class="resp[^"]*">.*?</table>',lambda m:corpo_tab,jan,flags=re.S)
        jan=jan.replace('Entidades · Sistema do cliente → ERP','Entidades · ERP → Macuxi FDV')
    novo=nova[:cn].replace('</style>',CSS+EXTRA+'</style>',1)
    return novo+jan
for arq,menu in (('entidades.html',True),('entidades-enviando.html',False)):
    gravar(arq,monta(arq,tabela(menu)))
gravar('chave-gerada.html',monta('chave-gerada.html',None))
# trocar versão: o seletor aberto e a v3 escolhida (a troca só liga depois do teste verde)
for nome,modo in (('trocar-versao','aberto'),('trocar-versao-testar','escolhida')):
    gravar(nome+'.html',monta('entidades-enviando.html',tabela(False,modo)))
