# herdr-vis

Visualizações para agentes de CLI, abertas ao lado do trabalho no **Herdr**. Use TUI com JSON
para dados e gráficos compactos; use HTML para diagramas SVG/Mermaid, infográficos, mockups,
Canvas/Chart.js e layouts ou interações próprias.

O modo HTML combina um Mod Pane GPUI nativo `vis-html`, que mostra tiles PNG HiDPI, com um
Popout interativo em WebKitGTK 4.1 (fallback Chromium `--app`). O agente pode abrir os dois
com `show --interactive`; ambos acompanham as alterações do arquivo.

```console
$ python3 examples/atividade-git.py ~/Projects | herdr-vis show commits-30d -
✓ spec salva: ~/.local/share/herdr-vis/commits-30d.json
✓ painel vis-commits-30d aberto à direita (t10s)
  para mudar: edite ~/.local/share/herdr-vis/commits-30d.json ou rode show de novo
  para conferir a tela: hc read t10s

$ herdr-vis show arquitetura examples/arquitetura-herdr-vis.html --interactive
✓ HTML salvo: ~/.local/share/herdr-vis/arquitetura.html
✓ HTML renderizado: "Arquitetura híbrida" (860x720)
✓ painel vis-arquitetura aberto à direita (pane-...)
✓ Popout interativo iniciado para arquitetura
```

## Instalação

```bash
./install.sh
```

Precisa do [Bun](https://bun.sh). O instalador:
- instala o `tui`, a dependência de runtime das visualizações TUI;
- liga a CLI em `~/.local/bin/herdr-vis` e registra a skill em `~/.agents/skills/herdr-vis`;
- liga o mod `vis-html` em `${HERDR_APP_HOME:-~/.config/herdr-app}/mods/vis-html` e o valida se `herdr-app` estiver disponível;
- informa se Chromium e Python com WebKit2 GTK 4.1 estão disponíveis para renderização e Popout.

Os links apontam para este checkout. `./uninstall.sh` remove os links instalados.

## Escolha do formato

| Use | Formato | Indicado para |
| --- | --- | --- |
| `tui` | JSON | KPIs, tabelas, barras, linhas, árvores, timelines e resumos concisos no terminal. |
| `html` | HTML | Diagramas SVG ou Mermaid, infográficos, mockups, Canvas/Chart.js, layouts customizados e interatividade no Popout. |

A CLI identifica o formato pela extensão `.json`, `.html` ou `.htm`; para stdin e arquivos sem extensão,
usa o primeiro caractere não branco (`{` para TUI, `<` para HTML). `--html` e `--tui` forçam o formato.

## Comandos

| Comando | O que faz |
| --- | --- |
| `herdr-vis show <id> [arquivo|-]` | Salva, renderiza e abre ou atualiza o painel. Aceita `--place right|down`, `--no-open`, `--html`, `--tui`, `--interactive`, `--offline` e `--width <px>`. |
| `herdr-vis check <id|arquivo|->` | Valida JSON ou executa HTML e lista erros, avisos, bloqueios e overflow. HTML aceita `--html`, `--offline`, `--width <px>`. |
| `herdr-vis snapshot <id|arquivo|->` | Imprime uma tela TUI (`--size 100x30`, `--full`) ou gera PNG HTML (`--out`, `--width`, `--scale`, `--offline`). |
| `herdr-vis popout <id|arquivo.html>` | Abre HTML interativo em WebKitGTK 4.1 ou Chromium `--app`; aceita `--offline`, `--width`, `--height`, `--devtools` e `--foreground`. O padrão inicia em background e retorna logo. |
| `herdr-vis ls` | Lista id, tipo, estado do painel e título. |
| `herdr-vis path <id> [--html]` | Imprime o arquivo salvo. Edite e salve para atualizar o painel e o Popout ao vivo. |
| `herdr-vis close <id> [--rm]` | Fecha o painel; `--rm` remove JSON/HTML, registro e tiles/estado HTML. |
| `herdr-vis render <id|arquivo>` | Abre uma visualização TUI no terminal atual. |
| `herdr-vis schema` | Referência da spec JSON e dos blocos TUI. |

Exemplos:

```bash
herdr-vis show resumo /tmp/resumo.json
cat /tmp/diagrama.html | herdr-vis show arquitetura - --html --interactive
herdr-vis check arquitetura --width 900
herdr-vis snapshot arquitetura --out /tmp/arquitetura.png --width 900 --scale 2
herdr-vis popout arquitetura --offline
herdr-vis path arquitetura --html
herdr-vis close arquitetura --rm
```

## HTML e tema do Herdr

O HTML recebe automaticamente cores, fonte, fundo e estilos base do tema ativo do Herdr. Use estas
variáveis para que o artefato se adapte aos temas claro e escuro:

- `--herdr-bg`, `--herdr-surface`, `--herdr-canvas`, `--herdr-raised`, `--herdr-border`;
- `--herdr-fg`, `--herdr-muted`, `--herdr-dim`, `--herdr-accent`, `--herdr-accent-fg`;
- `--herdr-good`, `--herdr-warn`, `--herdr-bad`, `--herdr-font`;
- aliases curtos: `--bg`, `--surface`, `--border`, `--fg`, `--muted`, `--accent`.

O render HTML usa Chromium headless para produzir os tiles. `show` grava `state.json` e as imagens antes
de abrir o Mod Pane, então o painel já encontra o artefato pronto. O Popout serve o HTML com SSE e
recarrega quando o arquivo muda. `--interactive` abre o Popout além do painel de tiles.

O sandbox permite CDNs públicas. Ele bloqueia `file://`, localhost, IPs privados e hosts que resolvem
para redes locais. `--offline` bloqueia todas as requisições de rede e aplica uma CSP restritiva. Para
um artefato totalmente portátil, inclua CSS, SVG e JavaScript no próprio arquivo.

## TUI JSON

```json
{
  "title": "Bundle por rota",
  "layout": [["kpis"], ["trend", "top"]],
  "blocks": [
    { "id": "kpis", "type": "stats", "items": [{ "label": "Total", "value": "412 KB", "delta": "+3%", "deltaTone": "bad" }] },
    { "id": "trend", "type": "line", "width": 2, "series": [{ "name": "KB", "values": [380, 395, 401, 412] }] },
    { "id": "top", "type": "bar", "unit": "KB", "sort": "desc", "items": { "/": 120, "/admin": 88 } }
  ]
}
```

Os blocos são `heading`, `stats`, `bar`, `line`, `sparkline`, `progress`, `table`, `kv`, `tree`,
`timeline`, `heatmap` e `markdown`. O layout é uma lista de linhas, e cada linha lista blocos lado a lado.
`examples/catalogo.json` mostra os tipos. A validação aponta o caminho exato do erro.

No painel TUI: `q` ou `Esc` fecha; `r` recarrega; setas, `j`/`k`, PgUp/PgDn, espaço, Home/End e a roda
rolam páginas longas.

## Desenvolvimento

```bash
bun run check
herdr-vis check examples/arquitetura-herdr-vis.html --width 860
```
