---
name: herdr-vis
description: >-
  Show data in a Herdr pane with a compact TUI JSON view or a custom HTML artifact. Use TUI for KPIs,
  charts and tables; use HTML for SVG/Mermaid diagrams, infographics, mockups, Canvas/Chart.js, custom
  layouts or interactive Popouts. Also use it to update or close an existing view by id.
---

# herdr-vis

Use **TUI (JSON)** when the content is data first: KPIs, comparisons, tables, timelines, trees and short
summaries. Use **HTML** when the view needs custom composition: SVG or Mermaid diagrams, infographics,
mockups, Canvas/Chart.js, a bespoke layout or controls that should work in a browser window.

## Fluxo

1. Junte os dados com as ferramentas de sempre.
2. Escolha JSON ou HTML e salve em um arquivo ou envie pelo stdin.
3. Mostre com um id curto e descritivo:

```bash
herdr-vis show bundle /tmp/bundle.json
herdr-vis show arquitetura /tmp/arquitetura.html --interactive
# também funciona: cat /tmp/arquitetura.html | herdr-vis show arquitetura - --html
```

O stdin só é lido com `-` explícito. A extensão `.json`, `.html` ou `.htm` escolhe o formato; stdin e
arquivos sem extensão são identificados pelo primeiro caractere não branco (`{` ou `<`). Use `--html` ou
`--tui` para forçar o formato.

## Atualizar e fechar

- `herdr-vis path <id>` imprime o arquivo salvo; para HTML use `--html` quando o id ainda não existir.
- Edite e salve o arquivo para atualizar o painel. O Mod Pane HTML renderiza novos tiles; o Popout
  acompanha o arquivo com SSE e recarrega sozinho.
- `herdr-vis show <id>` renderiza novamente uma visualização salva. Com HTML aberto, a mesma janela recebe
  o estado novo; `--interactive` abre também o Popout.
- `herdr-vis ls` mostra id, tipo, estado e título.
- `herdr-vis close <id>` fecha o painel. `herdr-vis close <id> --rm` apaga os arquivos e os tiles HTML.

## TUI JSON

Escreva uma spec pequena e descreva dados com blocos existentes. Rode `herdr-vis schema` para ver os
campos e `herdr-vis check <arquivo.json>` antes de abrir uma spec nova. Tipos: `heading`, `stats`, `bar`,
`line`, `sparkline`, `progress`, `table`, `kv`, `tree`, `timeline`, `heatmap` e `markdown`.

```json
{
  "title": "Bundle por rota",
  "layout": [["kpis"], ["trend", "top"]],
  "blocks": [
    { "id": "kpis", "type": "stats", "items": [{ "label": "Total", "value": "412 KB" }] },
    { "id": "trend", "type": "line", "series": [{ "name": "KB", "values": [380, 395, 412] }] },
    { "id": "top", "type": "bar", "items": { "/": 120, "/admin": 88 } }
  ]
}
```

## Artefatos HTML

O arquivo HTML é salvo em `herdr-vis path <id> --html`. O painel nativo GPUI apresenta tiles PNG HiDPI
renderizados por Chromium headless. Para interação, use `herdr-vis popout <id>` ou `show --interactive`;
o Popout usa WebKitGTK 4.1 e SSE para acompanhar edições, com fallback Chromium `--app`.

O tema do Herdr injeta estas variáveis CSS: `--herdr-bg`, `--herdr-surface`, `--herdr-canvas`,
`--herdr-raised`, `--herdr-border`, `--herdr-fg`, `--herdr-muted`, `--herdr-dim`, `--herdr-accent`,
`--herdr-accent-fg`, `--herdr-good`, `--herdr-warn`, `--herdr-bad` e `--herdr-font`. Há também aliases
`--bg`, `--surface`, `--border`, `--fg`, `--muted` e `--accent`. Prefira essas variáveis para o artefato
acompanhar temas claros e escuros.

`herdr-vis check <id|arquivo.html> --width 860` executa a página e relata erros JavaScript, avisos,
requisições bloqueadas e overflow. `herdr-vis snapshot <id> --out /tmp/vis.png` gera uma imagem estática;
`--scale 2` dobra a resolução. `--offline` bloqueia rede no check, render, snapshot e Popout.

CDNs públicas são permitidas. `file://`, localhost e IPs privados são bloqueados; redirecionamentos e
resoluções DNS para redes privadas também são negados. Use `--offline` para modo isolado. Para garantir que
o HTML continue disponível sem rede, incorpore CSS, SVG e scripts no arquivo.

## Boas visualizações

- Responda à pergunta no topo; use poucos destaques e rótulos curtos.
- Use TUI para tabelas e métricas que o usuário pode ler rapidamente no terminal.
- Use HTML quando SVG, composição visual ou controles próprios tornarem a informação mais clara.
- Em HTML, teste larguras entre 680 e 1000 px; `check` mostra `overflowX` quando houver rolagem horizontal.
- Prefira exemplos autocontidos; use CDNs apenas quando a dependência externa trouxer valor claro.
