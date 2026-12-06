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
| `herdr-vis snapshot <id\|arquivo\|->` | Desenha sem terminal e imprime a tela em texto (`--size 100x30`; `--full` para a página inteira). |
| `herdr-vis check <id\|arquivo\|->` | Só valida. |
| `herdr-vis ls` | As visualizações salvas e quais estão abertas. |
| `herdr-vis path <id>` | O arquivo da spec: edite e salve, e o painel recarrega. |
| `herdr-vis close <id> [--rm]` | Fecha o painel (`--rm` apaga também a spec). |
| `herdr-vis render <id\|arquivo>` | O painel em si, no terminal atual. |
| `herdr-vis schema` | A referência completa da spec, escrita para agentes. |

No painel:
- `q` ou `Esc` fecha;
- `r` recarrega;
- quando a página passa da altura da tela, ela rola com as setas, `j`/`k`, PgUp/PgDn,
  espaço, Home/End e a roda do mouse. A rolagem é suave e tem uma barra de posição.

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

Os blocos são `heading`, `stats`, `bar`, `line`, `sparkline`, `progress`, `table`, `kv`,
`tree`, `timeline`, `heatmap` e `markdown`. O layout é uma lista de linhas, e cada linha lista
os blocos lado a lado.

Para contar uma história, como numa pequena apresentação, há três recursos:
- `heading` abre uma seção com título e contexto;
- qualquer bloco aceita `description`, uma frase embaixo do título;
- `border: false` deixa o bloco solto na página, como prosa.

O exemplo `examples/atividade-git.py` usa os três.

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
- **Painel fixo ou página.** Quando tudo cabe, os blocos dividem a tela, e os gráficos de
  linha ganham um pouco da sobra. Quando não cabe, cada bloco fica com a altura que pede. A
  página inteira é desenhada fora da tela e uma janela rola por ela, movida por uma mola
  (`createSpring` do tui).
- **Recarga ao vivo.** O renderer observa a pasta das specs e recarrega quando o arquivo muda.
  Se a spec nova quebrar, a última versão válida continua na tela, com o erro no rodapé.
- **Código novo, painel novo.** Um painel registra a versão do código com que subiu. Se o
  herdr-vis mudar, o próximo `show` reabre o painel no lugar.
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
- Um bloco com `height` fixa e conteúdo maior rola sozinho quando a tela inteira cabe. Na
  página que rola, ele é cortado com `… +N linhas`.
- Os blocos não se atualizam sozinhos. Para dados novos, rode `show` de novo ou edite o
  arquivo.
