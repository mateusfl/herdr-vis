# herdr-vis

Visualizações no terminal para agentes, cada uma num painel do **Herdr**. O agente junta os
dados, escreve uma spec JSON curta e roda `herdr-vis show <id>`. O painel abre ao lado,
desenhado com o [tui](https://github.com/vercel-labs/tui) (Vercel Labs), e recarrega
sempre que a spec muda.

É a peça que falta para os agentes de CLI (Claude Code, Codex, Gemini) mostrarem o que as
GUIs dos providers mostram: gráficos, tabelas e números, sem sair do terminal.

```console
$ python3 examples/atividade-git.py ~/Projects | herdr-vis show commits-30d -
✓ spec salva: ~/.local/share/herdr-vis/commits-30d.json
✓ painel vis-commits-30d aberto à direita (t10s)
  para mudar: edite ~/.local/share/herdr-vis/commits-30d.json ou rode show de novo
  para conferir a tela: hc read t10s
```

## Instalação

```bash
./install.sh
```

Precisa do [Bun](https://bun.sh). O instalador:
- instala o `tui`, a única dependência de runtime;
- liga a CLI em `~/.local/bin/herdr-vis`;
- registra a skill em `~/.agents/skills/herdr-vis` e, para os agentes que existirem, em
  `~/.claude/skills`, `~/.codex/skills` e `~/.gemini/skills`.

Tudo aponta para este checkout: um `git pull` atualiza a instalação. `./uninstall.sh`
desfaz.

## Comandos

| Comando | O que faz |
| --- | --- |
| `herdr-vis show <id> [arquivo\|-]` | Valida, salva e abre o painel `vis-<id>` à direita. Com o mesmo id, atualiza o painel aberto. Sem spec, reabre uma salva. `--place down`, `--no-open`. |
| `herdr-vis snapshot <id\|arquivo\|->` | Desenha sem terminal e imprime a tela em texto (`--size 100x30`). |
| `herdr-vis check <id\|arquivo\|->` | Só valida. |
| `herdr-vis ls` | As visualizações salvas e quais estão abertas. |
| `herdr-vis path <id>` | O arquivo da spec: edite e salve, e o painel recarrega. |
| `herdr-vis close <id> [--rm]` | Fecha o painel (`--rm` apaga também a spec). |
| `herdr-vis render <id\|arquivo>` | O painel em si, no terminal atual. |
| `herdr-vis schema` | A referência completa da spec, escrita para agentes. |

No painel:
- `q` ou `Esc` fecha;
- `r` recarrega;
- as setas e a roda do mouse rolam o bloco sob o cursor;
- `j`/`k` rolam a tela quando nem tudo cabe.

## A spec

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

Os blocos são `stats`, `bar`, `line`, `sparkline`, `progress`, `table`, `kv`, `tree`,
`timeline`, `heatmap` e `markdown`. O layout é uma lista de linhas, e cada linha lista os blocos
lado a lado.

A validação aceita as formas que um agente costuma escrever: pares, objetos e mapas. Quando
algo está errado, ela aponta o caminho exato, por exemplo
`blocks[2].items[0].value: esperava número`. `examples/catalogo.json` mostra todos os blocos.

## Como funciona

- **Sem projeto por visualização.** A visualização é só dados. O renderer é um processo Bun
  que importa o tui (1 MB, sem dependências) direto do TypeScript, sem build, e sobe em uns
  50 ms.
- **Um painel por visualização.** Com o Herdr aberto, `show` pede ao app um terminal novo à
  direita (`herdr-app do terminal.open`), e o app o cria já no tamanho do painel. O painel
  recebe o nome `vis-<id>`.
- **Registro do painel.** Ao subir, o renderer registra o seu terminal do hc
  (`HC_TERMINAL_ID`) em `~/.local/share/herdr-vis/.run/<id>.json`. É por esse registro que um
  `show` seguinte sabe que o painel já está aberto: aí ele só reescreve a spec.
- **Recarga ao vivo.** O renderer observa a pasta das specs e recarrega quando o arquivo muda.
  Se a spec nova quebrar, a última versão válida continua na tela, com o erro no rodapé.
- **Sem o Herdr aberto,** o terminal sobe pelo `hc` (`hc attach vis-<id>` o mostra), ou roda
  com `herdr-vis render <id>` em qualquer terminal.

As specs ficam em `$HERDR_VIS_HOME` ou em `~/.local/share/herdr-vis`.

## Desenvolvimento

```bash
bun run check     # typecheck, Biome e testes
herdr-vis snapshot examples/catalogo.json --size 110x48
```

## Notas e limites da v1

- Logo que abre, o painel pode aparecer cortado por cerca de 1 s, enquanto o Herdr ajusta o
  tamanho do terminal. Depois ele se redesenha sozinho.
- O tui não tem API pública para mover o foco. O primeiro bloco que rola fica com as setas, e
  um clique escolhe outro.
- Os blocos não se atualizam sozinhos. Para dados novos, rode `show` de novo ou edite o
  arquivo.
