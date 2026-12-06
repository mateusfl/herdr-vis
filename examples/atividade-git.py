#!/usr/bin/env python3
"""Exemplo real: a atividade git de uma pasta de repositórios nos últimos 30 dias, como uma
pequena apresentação no herdr-vis (seções com título e contexto, leitura em prosa, detalhe longo).

Uso: python3 examples/atividade-git.py [~/Projects] | herdr-vis show commits-30d -
"""

import collections
import datetime
import json
import os
import subprocess
import sys

DAYS = 30
WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]
WEEKDAYS_LONG = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"]

folder = sys.argv[1] if len(sys.argv) > 1 else "~/Projects"
root = os.path.expanduser(folder)
since = datetime.date.today() - datetime.timedelta(days=DAYS - 1)
days = [since + datetime.timedelta(days=i) for i in range(DAYS)]


def commits_of(path):
    """Os commits do período, sem merges, de todas as branches, com as linhas mudadas."""
    out = subprocess.run(
        ["git", "-C", path, "log", "--all", f"--since={since.isoformat()}", "--no-merges",
         "--pretty=format:@%aI|%s", "--shortstat"],
        capture_output=True, text=True,
    ).stdout
    commits, current = [], None
    for line in out.splitlines():
        if line.startswith("@"):
            date, subject = line[1:].split("|", 1)
            current = {"date": datetime.datetime.fromisoformat(date), "subject": subject, "add": 0, "del": 0}
            commits.append(current)
        elif line.strip() and current:
            for part in line.split(","):
                words = part.split()
                if "insertion" in part:
                    current["add"] = int(words[0])
                elif "deletion" in part:
                    current["del"] = int(words[0])
    return commits


repos = {}
for name in sorted(os.listdir(root)):
    path = os.path.join(root, name)
    if os.path.isdir(os.path.join(path, ".git")):
        commits = commits_of(path)
        if commits:
            repos[name] = commits

every = sorted(((c, name) for name, cs in repos.items() for c in cs), key=lambda item: item[0]["date"], reverse=True)
daily = collections.Counter(c["date"].date() for c, _ in every)
heat = [[0] * 24 for _ in range(7)]
for c, _ in every:
    heat[c["date"].weekday()][c["date"].hour] += 1

total = len(every)
ranked = sorted(repos.items(), key=lambda kv: -len(kv[1]))
active_days = sum(1 for d in days if daily[d])
streak = best = 0
for d in days:
    streak = streak + 1 if daily[d] else 0
    best = max(best, streak)
adds = sum(c["add"] for c, _ in every)
dels = sum(c["del"] for c, _ in every)
weeks = [(days[i], sum(daily[d] for d in days[i:i + 7])) for i in range(0, DAYS, 7)]
busiest_day = max(days, key=lambda d: daily[d])
by_weekday = [sum(row) for row in heat]
by_hour = [sum(heat[w][h] for w in range(7)) for h in range(24)]
peak_hour = max(range(24), key=lambda h: by_hour[h])
weekend = by_weekday[5] + by_weekday[6]
top_name, top_commits = ranked[0][0], len(ranked[0][1])


def fmt(n):
    return f"{n:,}".replace(",", ".")


reading = "\n".join([
    f"- **{top_name}** concentrou {round(100 * top_commits / total)}% dos commits ({top_commits} de {total}).",
    f"- O dia mais cheio foi **{busiest_day:%d/%m}** ({WEEKDAYS_LONG[busiest_day.weekday()]}), "
    f"com {daily[busiest_day]} commits.",
    f"- O horário mais produtivo é por volta das **{peak_hour}h**; "
    f"{round(100 * weekend / total)}% do trabalho caiu no fim de semana.",
    f"- Houve commit em {active_days} dos {DAYS} dias, e a maior sequência sem pausa foi de {best} dias.",
])

spec = {
    "title": f"Atividade git em {folder}",
    "subtitle": f"últimos {DAYS} dias · {since:%d/%m} a {days[-1]:%d/%m}",
    "layout": [
        "resumo", "kpis", "leitura",
        "ritmo-titulo", ["ritmo", "semanas"], "horas",
        "projetos-titulo", ["repos", "tendencias"], "tabela",
        "historico-titulo", "historico",
    ],
    "blocks": [
        {"id": "resumo", "type": "heading", "title": "Resumo",
         "text": f"Commits sem merge, de todas as branches, nos {len(repos)} repositórios de `{folder}` "
                 f"que tiveram atividade no período."},
        {"id": "kpis", "type": "stats", "items": [
            {"label": "Commits", "value": total, "spark": [daily[d] for d in days]},
            {"label": "Projetos ativos", "value": len(repos)},
            {"label": "Dias com commit", "value": f"{active_days}/{DAYS}", "hint": f"sequência: {best} dias"},
            {"label": "Linhas", "value": f"+{fmt(adds)}", "delta": f"-{fmt(dels)}"},
        ]},
        {"id": "leitura", "type": "markdown", "title": "O que isso diz", "border": False, "text": reading},

        {"id": "ritmo-titulo", "type": "heading", "title": "Ritmo",
         "text": "Como o volume se distribui no tempo: dia a dia, por semana e pelas horas da semana."},
        {"id": "ritmo", "type": "line", "title": "Commits por dia", "width": 2, "min": 0,
         "description": "Os picos são sessões longas num único projeto.",
         "labels": [f"{d:%d/%m}" for d in days], "series": [{"name": "commits", "values": [daily[d] for d in days]}]},
        {"id": "semanas", "type": "bar", "title": "Por semana",
         "description": "Semanas começando no dia indicado.",
         "items": [[f"{start:%d/%m}", count] for start, count in weeks]},
        {"id": "horas", "type": "heatmap", "title": "Dia da semana × hora",
         "description": "Cada célula soma os commits daquele dia da semana naquela hora.",
         "rows": WEEKDAYS, "columns": [f"{h}h" for h in range(24)], "values": heat},

        {"id": "projetos-titulo", "type": "heading", "title": "Projetos",
         "text": "Onde o tempo foi: volume, tendência diária e tamanho das mudanças em cada repositório."},
        {"id": "repos", "type": "bar", "title": "Commits por projeto", "sort": "desc",
         "items": [[name, len(cs)] for name, cs in ranked]},
        {"id": "tendencias", "type": "sparkline", "title": "Dia a dia",
         "description": "Últimos 30 dias, um traço por dia.",
         "items": [{"label": name, "values": [sum(1 for c in cs if c["date"].date() == d) for d in days],
                    "value": str(len(cs))} for name, cs in ranked]},
        {"id": "tabela", "type": "table", "title": "Detalhe por projeto",
         "description": "Linhas adicionadas e removidas somam todos os commits do período.",
         "columns": ["projeto", "commits", "+linhas", "-linhas", "primeiro", "último"],
         "rows": [[name, len(cs), sum(c["add"] for c in cs), sum(c["del"] for c in cs),
                   min(c["date"] for c in cs).strftime("%d/%m"), max(c["date"] for c in cs).strftime("%d/%m")]
                  for name, cs in ranked]},

        {"id": "historico-titulo", "type": "heading", "title": "Histórico",
         "text": f"Todos os {total} commits do período, do mais recente ao mais antigo."},
        {"id": "historico", "type": "timeline", "border": False,
         "items": [{"time": f"{c['date']:%d/%m %H:%M}", "title": c["subject"][:90],
                    "detail": f"{name} · +{c['add']} -{c['del']}",
                    "tone": "good" if c["subject"].startswith("feat") else
                            "warn" if c["subject"].startswith("fix") else "info"}
                   for c, name in every]},
    ],
}
json.dump(spec, sys.stdout, ensure_ascii=False, indent=1)
