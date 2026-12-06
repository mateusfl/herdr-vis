/** O que `herdr-vis schema` imprime: a referência completa da spec, escrita para agentes. */
export const REFERENCE = `herdr-vis: referência da spec

A spec é um JSON:

  {
    "title": "Título no topo",            obrigatório na prática (padrão: herdr-vis)
    "subtitle": "contexto curto",          opcional
    "blocks": [ {bloco}, ... ],            obrigatório, pelo menos um
    "layout": [ ["a", "b"], "c" ]          opcional: cada item é uma linha da tela;
                                           uma lista põe blocos lado a lado
  }

Sem layout, cada bloco ocupa uma linha, na ordem. Blocos fora do layout vão para o fim.

Campos de todo bloco:
  id       texto único, usado no layout (padrão: <tipo>-<n>)
  type     um dos tipos abaixo
  title    vai na borda do bloco
  width    peso da largura na linha do layout (padrão 1; 2 = o dobro dos vizinhos)
  height   linhas totais com a borda (fixa a altura; sem ele, o bloco mede o conteúdo)
  tone     cor da borda, para destacar: ${"default good bad warn info accent muted"}
  description  uma ou duas frases de contexto, embaixo do título e antes do conteúdo
           (aceita Markdown inline: **negrito**, \`código\`)
  border   false tira a borda: o bloco fica solto na página, bom para prosa

Números em value de stats e kv e nas células de table saem no formato do locale
(62448 vira 62.448). Passe como texto ("2026") o que não deve ser formatado.

Tons (tone, deltaTone): default, good (verde), bad (vermelho), warn (amarelo),
info (azul), accent (magenta), muted (apagado). As cores vêm da paleta do terminal.

Itens com rótulo e valor aceitam três formas, à escolha:
  {"a": 1, "b": 2}   ou   [["a", 1], ["b", 2]]   ou   [{"label": "a", "value": 1}]

TIPOS

heading    Título de seção, sem borda, com uma régua até a margem e uma descrição opcional.
           É o que dá ritmo de apresentação: uma seção, o contexto, e os blocos dela.
           {"type": "heading", "title": "Ritmo", "text": "Como o volume se distribui no tempo."}

markdown   Texto livre: títulos, listas, tabelas, código, citações.
           {"type": "markdown", "text": "## Achados\\n- um\\n- dois"}

stats      Números em destaque, em blocos lado a lado (quebram a linha se faltar espaço).
           items: [{label, value, delta?, deltaTone?, tone?, spark?: [números], hint?}]
           delta começando com "-" fica vermelho, senão verde; deltaTone troca isso.
           {"type": "stats", "items": [{"label": "Bundle", "value": "412 KB", "delta": "+3%",
             "deltaTone": "bad", "spark": [380, 395, 400, 412]}]}

bar        Barras horizontais comparando valores.
           items: pares rótulo/valor (+ tone?, display? para o texto do valor)
           unit?: "KB" ou "%"   max?: o valor da barra cheia   sort?: "desc" | "asc"
           {"type": "bar", "unit": "KB", "sort": "desc", "items": {"/": 120, "/admin": 88}}

progress   Progresso de 0 a 1 por linha, com trilho.
           items: [{label, value, max?, display?, tone?}]; sem max, valor > 1 é porcentagem.
           {"type": "progress", "items": [{"label": "Testes", "value": 42, "max": 50}]}

line       Gráfico de linha em braille, com eixo. Cresce para ocupar a sobra da tela.
           series: [{name?, values: [números ou null], tone?}]   ou só values: [números]
           labels?: rótulos do eixo x (mostra os que couberem)   min?, max?, unit?
           {"type": "line", "labels": ["seg", "ter", "qua"],
             "series": [{"name": "p95", "values": [120, 180, 95]}]}

sparkline  Uma tendência por linha: rótulo, minigráfico e valor atual.
           items: [{label, values: [números], value?: texto, tone?}]   ou {"rótulo": [números]}
           {"type": "sparkline", "items": {"CPU": [12, 30, 22, 61], "RAM": [40, 42, 45, 44]}}

table      Tabela. Colunas numéricas alinham à direita sozinhas.
           columns: ["nome", {"label": "KB", "align": "right", "width": 8}]
           rows: [["a", "12"], ...]   ou linhas como objetos (as chaves viram as colunas)
           {"type": "table", "columns": ["arquivo", "linhas"], "rows": [["cli.ts", 120]]}

kv         Pares chave e valor, um por linha.
           items: {"branch": "main", "status": "limpo"}   ou [{key, value, tone?}]

tree       Árvore com guias.
           items: [{label, detail?, tone?, children?: [...]}]   ou um mapa:
           {"src/": {"cli.ts": "120 linhas", "blocks/": {"bar.ts": null}}}

timeline   Eventos em ordem, com marcador colorido.
           items: [{title, time?, detail?, tone?}]   ou só textos
           {"type": "timeline", "items": [{"time": "09:12", "title": "deploy", "tone": "good"}]}

heatmap    Grade de intensidade (ex.: commits por dia e hora). Zero vira "·".
           rows: rótulos das linhas   columns: rótulos das colunas
           values: uma lista de números por linha   max?   tone? (padrão good)
           {"type": "heatmap", "rows": ["seg", "ter"], "columns": ["0h", "1h", "2h"],
             "values": [[0, 2, 5], [1, 0, 3]]}

LAYOUT

  "layout": [ ["kpis"], ["trend", "top"], "details" ]
  Primeira linha: kpis; segunda: trend e top lado a lado; terceira: details.
  Use width nos blocos para mudar a proporção (ex.: trend com "width": 2).
  Quando tudo cabe na tela, é um painel fixo e os gráficos de linha crescem um pouco
  com a sobra. Quando não cabe, vira uma página: cada bloco com a altura que pede, e a
  página rola (setas, j/k, PgUp/PgDn, espaço, Home/End, roda do mouse). Pode escrever
  listas e tabelas longas: elas aparecem inteiras.

DICAS

- Comece com 1 a 3 números em stats, depois o gráfico principal, depois o detalhe.
- Rótulos curtos: o painel costuma ter 80 a 120 colunas.
- Para algo como uma apresentação: heading por seção, um markdown sem borda com a
  leitura dos números, e description curta nos blocos que precisam de contexto.
- herdr-vis snapshot <id> mostra a tela em texto antes de abrir o painel;
  com --full, a página inteira.
`
