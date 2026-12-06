---
name: herdr-vis
description: >-
  Show data as a terminal visualization (KPIs, bar and line charts, tables,
  trees, timelines, heatmaps, progress, notes) in its own Herdr pane beside the
  agent, by writing a small JSON spec that `herdr-vis` renders live. Use when
  the user asks to see, show, visualize, chart, plot or compare something "in
  Herdr", "no herdr", "num painel", or says herdr-vis / show-me / mostra aqui,
  and when they ask to update, change or close a visualization already open
  (each one has an id).
---

# herdr-vis

Uma visualização é um JSON (a spec) que o `herdr-vis` desenha num painel do Herdr à direita
do agente. Você não escreve código de interface: só junta os dados e descreve os blocos.

## Fluxo

1. **Junte os dados** com as ferramentas de sempre (git, arquivos, comandos, APIs).
2. **Escreva a spec** num arquivo temporário ou direto no stdin.
3. **Mostre** com um id curto e descritivo (`bundle`, `testes-lentos`, `commits-dez`):

```bash
herdr-vis show bundle /tmp/bundle.json        # ou: ... | herdr-vis show bundle -
```

O stdin só é lido com `-` explícito.

A spec é validada antes de abrir. Se houver erro, nada abre, e a saída diz o caminho exato
(`blocks[2].items[0].value: esperava número`). A saída também traz o terminal do painel
(`hc read <t>` mostra a tela como o usuário a vê).

## Uma visualização por painel

- **Mudar uma visualização aberta:** edite o arquivo dela (`herdr-vis path <id>`) com a sua
  ferramenta de edição, ou rode `herdr-vis show <id>` com a spec nova. O painel recarrega na
  hora, sem abrir outro. Se o arquivo ficar inválido, o painel mantém a última versão boa e
  mostra o erro no rodapé.
- **Uma visualização nova** (outro assunto, ou o usuário quer duas lado a lado) ganha outro id.
- `herdr-vis ls` lista as visualizações e diz quais estão abertas.
- `herdr-vis show <id>` sem spec reabre uma salva.
- `herdr-vis close <id>` fecha (`--rm` apaga a spec também). O usuário fecha com `q`.

Quando o usuário se referir a "o gráfico", "a tabela de antes" ou "a visualização de
commits", descubra o id com `herdr-vis ls` e altere só aquela.

## A spec

```json
{
  "title": "Bundle por rota",
  "subtitle": "build de produção · 06/12",
  "layout": [["kpis"], ["trend", "top"], ["detalhe"]],
  "blocks": [
    { "id": "kpis", "type": "stats", "items": [
      { "label": "Total", "value": "412 KB", "delta": "+3%", "deltaTone": "bad" },
      { "label": "Rotas", "value": "18" } ] },
    { "id": "trend", "type": "line", "title": "Tamanho por build", "width": 2,
      "labels": ["b1", "b2", "b3", "b4"], "series": [{ "name": "KB", "values": [380, 395, 401, 412] }] },
    { "id": "top", "type": "bar", "title": "Maiores", "unit": "KB", "sort": "desc",
      "items": { "/": 120, "/admin": 88, "/login": 31 } },
    { "id": "detalhe", "type": "table", "title": "Chunks",
      "columns": ["chunk", "KB"], "rows": [["vendor", 210], ["admin", 88]] }
  ]
}
```

Tipos de bloco: `heading`, `stats`, `bar`, `line`, `sparkline`, `progress`, `table`, `kv`,
`tree`, `timeline`, `heatmap` e `markdown`. Qualquer bloco aceita `description` (contexto
curto embaixo do título) e `border: false` (solto na página). **Rode `herdr-vis schema` antes da primeira spec da
sessão**: ele traz os campos de cada tipo, as formas aceitas e o layout.

## Boas visualizações

- Para contar uma história (uma pequena apresentação), divida em seções com `heading`
  (título e uma frase de contexto) e ponha um `markdown` sem borda com a leitura dos
  números. Não precisa caber numa tela: o que passa da altura vira uma página que rola, e
  listas e tabelas longas aparecem inteiras.
- Responda à pergunta do usuário no topo: 1 a 4 números em `stats`, depois o gráfico que
  explica, depois o detalhe (`table`, `tree`, `markdown`).
- Escolha o bloco pelo dado:
  - comparação entre itens: `bar`;
  - evolução no tempo: `line`;
  - várias tendências pequenas: `sparkline`;
  - distribuição em duas dimensões: `heatmap`;
  - sequência de eventos: `timeline`;
  - hierarquia: `tree`.
- Rótulos curtos: o painel costuma ter de 80 a 120 colunas. Em `stats` com 4 itens, cada
  um tem uns 25 caracteres; `hint` e `delta` longos são cortados com reticências. Use `width` para dar mais
  espaço ao bloco principal da linha.
- `tone` destaca: `bad` e `warn` para problemas, `good` para o que está bem. Use pouco.
  Um bloco com `tone` vira um destaque (a borda pega a cor).
- Um `markdown` curto com a conclusão ("o que isso quer dizer") vale mais que mais um
  gráfico.
- Os dados ficam na spec: atualize os números rodando `show` de novo ou editando o arquivo.

## Conferir sem abrir

`herdr-vis snapshot <id|arquivo|-> --size 100x30` imprime a tela em texto (`--full`: a
página inteira, inclusive o que fica para rolar), e
`herdr-vis check <id|arquivo|->` só valida. Use o snapshot quando o layout for novo ou
denso, para ver se cabe antes de abrir o painel.
