#!/usr/bin/env python3
"""Exemplo real: atividade git dos repositórios de uma pasta nos últimos 30 dias, como spec do herdr-vis.

Uso: python3 examples/atividade-git.py [~/Projects] | herdr-vis show commits-30d -
"""
import json, subprocess, os, datetime, collections, sys
root = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else "~/Projects")
since = datetime.date.today() - datetime.timedelta(days=29)
days = [since + datetime.timedelta(days=i) for i in range(30)]
per_repo = {}; daily = collections.Counter(); heat = [[0]*24 for _ in range(7)]
recent = []; per_repo_daily = {}
for name in sorted(os.listdir(root)):
    path = os.path.join(root, name)
    if not os.path.isdir(os.path.join(path, ".git")): continue
    out = subprocess.run(["git", "-C", path, "log", "--all", f"--since={since.isoformat()}", "--no-merges",
        "--pretty=format:@%H|%aI|%s", "--shortstat"], capture_output=True, text=True).stdout
    commits = []; cur = None
    for line in out.splitlines():
        if line.startswith("@"):
            h, date, subj = line[1:].split("|", 2)
            cur = {"date": datetime.datetime.fromisoformat(date), "subject": subj, "add": 0, "del": 0}
            commits.append(cur)
        elif line.strip() and cur:
            for part in line.split(","):
                part = part.strip()
                if "insertion" in part: cur["add"] = int(part.split()[0])
                if "deletion" in part: cur["del"] = int(part.split()[0])
    if not commits: continue
    per_repo[name] = commits
    c = collections.Counter(x["date"].date() for x in commits)
    per_repo_daily[name] = [c[d] for d in days]
    for x in commits:
        daily[x["date"].date()] += 1
        heat[x["date"].weekday()][x["date"].hour] += 1
        recent.append((x["date"], name, x["subject"]))
total = sum(len(v) for v in per_repo.values())
active_days = sum(1 for d in days if daily[d])
streak = best = 0
for d in days:
    streak = streak + 1 if daily[d] else 0; best = max(best, streak)
adds = sum(x["add"] for v in per_repo.values() for x in v); dels = sum(x["del"] for v in per_repo.values() for x in v)
ranked = sorted(per_repo.items(), key=lambda kv: -len(kv[1]))
recent.sort(reverse=True)
spec = {
  "title": f"Atividade git em {sys.argv[1] if len(sys.argv) > 1 else '~/Projects'}",
  "subtitle": f"últimos 30 dias · {since:%d/%m} a {days[-1]:%d/%m}",
  "layout": [["kpis"], ["ritmo", "repos"], ["horas", "recentes"], ["tabela"]],
  "blocks": [
    {"id": "kpis", "type": "stats", "items": [
      {"label": "Commits", "value": str(total), "spark": [daily[d] for d in days]},
      {"label": "Projetos ativos", "value": str(len(per_repo))},
      {"label": "Dias com commit", "value": f"{active_days}/30", "hint": f"maior sequência: {best} dias"},
      {"label": "Linhas", "value": f"+{adds:,}".replace(",", "."), "delta": f"-{dels:,}".replace(",", ".")}]},
    {"id": "ritmo", "type": "line", "title": "Commits por dia", "width": 2,
     "labels": [f"{d:%d/%m}" for d in days], "series": [{"name": "commits", "values": [daily[d] for d in days]}], "min": 0},
    {"id": "repos", "type": "bar", "title": "Por projeto", "items": [[k, len(v)] for k, v in ranked[:10]]},
    {"id": "horas", "type": "heatmap", "title": "Quando (dia × hora)", "width": 2,
     "rows": ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"], "columns": [f"{h}h" for h in range(24)], "values": heat},
    {"id": "recentes", "type": "timeline", "title": "Últimos commits",
     "items": [{"time": f"{d:%d/%m %H:%M}", "title": s[:60], "detail": r} for d, r, s in recent[:6]]},
    {"id": "tabela", "type": "table", "title": "Detalhe por projeto",
     "columns": ["projeto", "commits", "+linhas", "-linhas", "último"],
     "rows": [[k, len(v), sum(x["add"] for x in v), sum(x["del"] for x in v), max(x["date"] for x in v).strftime("%d/%m")] for k, v in ranked]},
  ]}
json.dump(spec, sys.stdout, ensure_ascii=False, indent=1)
