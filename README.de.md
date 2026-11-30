[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | **Deutsch** | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# readme-polyglot

Halte dein README in 7+ Sprachen synchron: eine CLI und eine GitHub Action, die nur die geänderten Abschnitte neu übersetzen, mit jedem beliebigen LLM, und das Modell nie an deine Codeblöcke lassen.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

Das Bild zeigt echte Ausgabe von `node dist/cli.js` auf [examples/sample/README.md](examples/sample/README.md). Als Modell dient der lokale Mock-Server aus der Testsuite, es hat also keine Anfrage den Rechner verlassen. Neu erzeugen kannst du es mit `bun run demo`.

## Schnellstart

Du brauchst Node.js 20 oder neuer. Die Standard-Zielsprachen sind `zh-CN,es,de,fr,it,pt-BR`; mit `--to` änderst du sie.

Windows PowerShell:

```powershell
$env:OPENAI_API_KEY = "sk-..."
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

macOS / Linux:

```bash
export OPENAI_API_KEY=sk-...
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

Committe die neuen `README.<lang>.md`-Dateien und `readme-polyglot.lock.json`. Beim nächsten Mal werden nur die Abschnitte gesendet, die du geändert hast. Mit `--dry-run` siehst du, was gesendet würde und wie viele Zeichen das sind, ohne ein Modell aufzurufen.

Andere Anbieter funktionieren genauso:

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

Wenn sich `README.md` auf `main` ändert, übersetzt die Action die geänderten Abschnitte neu und öffnet einen Pull Request (oder aktualisiert den offenen) vom Branch `readme-polyglot/main`.

```yaml
# .github/workflows/translate-readme.yml
name: Translate README
on:
  push:
    branches: [main]
    paths: [README.md, .readme-polyglot.json]
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
jobs:
  translate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: vladtarrow/readme-polyglot@v0.1.0
        with:
          model: gpt-4.1-mini
          api-key: ${{ secrets.LLM_API_KEY }}
```

Zwei Einstellungen in deinem Repository: Lege das Secret `LLM_API_KEY` an und aktiviere Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

| Input | Standard | Bedeutung |
| --- | --- | --- |
| `mode` | `pr` | `pr` öffnet oder aktualisiert einen Pull Request; `check` schlägt fehl, wenn eine Übersetzung fehlt oder veraltet ist (ohne Modellaufrufe) |
| `languages` | aus der Konfigurationsdatei | Zielsprachen, z. B. `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai` (jede OpenAI-kompatible API), `anthropic` oder `gemini` |
| `model` | aus der Konfigurationsdatei | Modellname |
| `base-url` | Standard des Anbieters | Basis-URL der API, z. B. OpenRouter oder ein selbst gehosteter Server |
| `api-key` | keiner | LLM-Key; übergib ein Secret |
| `files` | `README.md` | Quelldateien, durch Kommas getrennt |
| `github-token` | `github.token` | Token für die GitHub API |

Weitere Beispiele, darunter ein reiner Check-Workflow für Repositories, die lokal übersetzen: [examples/](examples/).

## Features

- **Inkrementell.** Jeder Abschnitt zwischen zwei Überschriften wird gehasht. Nur neue oder geänderte Abschnitte gehen an das Modell; einen Abschnitt zu verschieben oder zu löschen kostet nichts.
- **Codeblöcke bleiben unangetastet.** Front Matter, umzäunter und eingerückter Code, Inline-Code, URLs, Linkziele, Bilder, Badges, HTML, Referenzdefinitionen, Fußnoten, GitHub Alerts, Mathe und Emoji-Shortcodes werden vor dem Senden durch Platzhalter ersetzt und bei der Rückkehr Byte für Byte geprüft.
- **Antworten werden geprüft.** Jeder Platzhalter muss genau einmal zurückkommen, mit denselben Überschriften und Tabellenzeilen. Eine falsche Antwort wird mit Angabe des Grundes erneut angefragt; ein Abschnitt, der immer wieder scheitert, behält den Quelltext und bleibt als veraltet markiert.
- **Jedes LLM.** Jede OpenAI-kompatible API (OpenAI, OpenRouter, DeepSeek, Groq, ein lokaler Ollama-, llama.cpp-, LM-Studio- oder vLLM-Server), Anthropic oder Gemini. Keys kommen ausschließlich aus Umgebungsvariablen.
- **Glossar.** Produktnamen und Begriffe, die du auflistest, bleiben genau so, wie sie geschrieben sind.
- **Sprachleiste.** Die Zeile `**English** | [简体中文](README.zh-CN.md) | …` wird in jede Datei eingefügt und aktuell gehalten.
- **Inhaltsverzeichnisse funktionieren weiter.** Eine verlinkte Überschrift wie `[Install](#install)` bekommt in jeder Übersetzung einen Anker mit dem ursprünglichen Namen.
- **Deine Änderungen bleiben.** Korrigierst du eine Übersetzung von Hand, bleibt sie erhalten, bis sich der englische Abschnitt ändert, solange die Überschriften übereinstimmen (sonst schlägt `check` fehl). Vorhandene Übersetzungen lassen sich mit `--adopt` übernehmen.
- **CI-Check.** `check` beendet sich mit 1, wenn eine Übersetzung fehlt oder veraltet ist, ohne ein Modell aufzurufen.
- **Windows als vollwertige Plattform.** CRLF- und LF-Checkouts ergeben denselben Hash; die CI testet unter Windows und Linux.
- **Klein.** Eine JavaScript-Datei, null Abhängigkeiten, keine Telemetrie.

## So funktioniert es

1. `README.md` wird an jeder Überschrift (`#` bis `######`) außerhalb von Codeblöcken aufgeteilt. Jeder Abschnitt bekommt einen SHA-256-Hash seines Textes (Zeilenenden und die Sprachleiste zählen nicht).
2. `readme-polyglot.lock.json` speichert nur Hashes: pro Sprache den Hash jedes Quellabschnitts, aus dem die Übersetzung entstanden ist, und jedes übersetzten Abschnitts in seiner geschriebenen Form.
3. Für jede Sprache verwenden Abschnitte, deren Hash im Lockfile steht, die vorhandene Übersetzung weiter. Der Rest geht an das Modell, in Blöcken von bis zu 6.000 Zeichen.
4. Vor dem Senden wird alles, was sich nicht ändern darf, zu einem Platzhalter:

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. Die Antwort wird nur akzeptiert, wenn jeder Platzhalter genau einmal vorkommt, Überschriften und Tabellenzeilen übereinstimmen und der wiederhergestellte Text exakt den Code, die Links und das Markup der Quelle enthält. Andernfalls bekommt das Modell den Grund und einen weiteren Versuch (standardmäßig 2 Wiederholungen).
6. Die Übersetzungen, die Sprachleisten und das Lockfile werden geschrieben. In der Action landen sie in einem Pull Request.

Das Lockfile ist klein und diff-freundlich. Ein Auszug aus dem Demo-Lauf oben:

```jsonc
{
  "lockfileVersion": 1,
  "files": {
    "README.md": {
      "de": {
        // one hash per section, first 3 of 6 shown
        "source": ["e3b0c44298fc1c14", "3c547dc13530f2c7", "2fa4283e6b03d599"],
        "target": ["e3b0c44298fc1c14", "4df52a275d290f4a", "f84792dbab74a57f"]
      }
    }
  }
}
```

Einstellungen können in `.readme-polyglot.json` liegen; Kommandozeilen-Flags überschreiben sie:

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

Führe `readme-polyglot --help` aus, um alle Optionen zu sehen.

## Vergleich mit Alternativen

Diese Tools sind gut in dem, was sie tun; in der Tabelle geht es darum, was wozu passt, nicht um eine Rangliste. Die Sternzahlen sind vom 2026-11-30.

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| Aufgabe | `README.<lang>.md` synchron mit `README.md` halten | Markdown, Notebooks und Bildtext in einem ganzen Repository übersetzen | Lokalisierungsplattform mit Engines, Glossaren und KI-Reviewern; CLI für 18 Dateiformate | Dateien übersetzen, wenn jemand `/gpt-translate` kommentiert | Ein README aus deinem Code generieren |
| Übersetzt nach einer Änderung neu | Nur geänderte Abschnitte | Die ganze geänderte Datei (laut eigenem README) | Hier nicht verglichen | Die im Kommentar genannten Dateien | Kein Übersetzer |
| Modelle | Jede OpenAI-kompatible API, auch lokale Server; Anthropic; Gemini | Azure OpenAI, OpenAI, Anthropic | Modelle, die in von Lingo.dev gehosteten Engines konfiguriert sind | OpenAI, Azure, Anthropic, Gemini, Groq, Mistral und weitere | OpenAI, Anthropic, Gemini, Ollama oder ein Offline-Modus |
| Läuft als | Eine JS-Datei: CLI und GitHub Action | Python-Paket: CLI, Action, MCP-Server, Container | CLI, GitHub App und API (Lingo.dev-Account) | GitHub Action | Python-CLI |
| Ausgabe | `README.<lang>.md` neben der Quelle, mit Sprachleiste | Ein `translations/<lang>/`-Baum mit umgeschriebenen Links | Je nach Konfiguration | Der Pfad, den du angibst | `README.md` |
| Sterne | neu | 674 | 5.396 | 250 | 3.016 |

Nimm Co-op Translator für große, kursartige Repositories mit Notebooks und Bildern, Lingo.dev für Produktlokalisierung, die ein Team betreibt, readme-ai, um das erste README zu schreiben, und readme-polyglot, um ein README und seine Übersetzungen nebeneinander und günstig aktuell zu halten.

## FAQ

**Wird mein README irgendwohin gesendet?**
Nur an den Modell-Endpoint, den du konfigurierst, und nur die Abschnitte, die übersetzt werden müssen, wobei Code, Links und Markup durch Platzhalter ersetzt sind. Mit einem lokalen Server verlässt nichts deinen Rechner. Es gibt keine Telemetrie.

**Wohin geht mein API-Key?**
Er wird aus einer Umgebungsvariable gelesen und nur als Request-Header an diesen Endpoint gesendet. Es gibt kein Kommandozeilen-Flag für Keys, sie landen also nicht in der Shell-History. Die Action maskiert den Key in Logs. Siehe [SECURITY.md](SECURITY.md).

**Kann das Modell meinen Code oder meine Links kaputt machen?**
Es sieht sie nie als Text. Wenn eine Antwort einen Platzhalter, einen Link, HTML oder Code weglässt, verändert oder hinzufügt, wird sie abgelehnt und erneut angefragt. Ein Abschnitt, der immer wieder scheitert, behält den englischen Text, der Lauf endet mit Code 1, und `check` meldet ihn, bis er behoben ist. Er kann einen vorhandenen Link aber an andere Wörter hängen; lies die Formulierungen deshalb vor dem Merge.

**Wie gut sind die Übersetzungen?**
Das hängt vom gewählten Modell ab. readme-polyglot prüft die Struktur, nicht die Formulierung, und macht keine Aussage zur Übersetzungsqualität. Schau dir den Pull Request an; deine Korrekturen bleiben erhalten.

**Was kostet es?**
Nur neue und geänderte Abschnitte werden gesendet. `--dry-run` gibt vor jeder Anfrage die Zeichenzahl pro Sprache aus.

**Funktioniert es mit Ollama, llama.cpp oder LM Studio?**
Sie stellen OpenAI-kompatible APIs bereit, und genau die spricht der Provider `openai`. Die Testsuite läuft gegen einen Mock dieser API; auf dem Build-Rechner war kein lokales Modell verfügbar, daher wurde dieses Setup noch nicht mit einem echten lokalen Server ausprobiert. Nutze `--concurrency 1` und senke `--max-chars`, wenn das Kontextfenster des Modells klein ist.

**Bringen übersetzte READMEs mehr Nutzer?**
Es gibt eine Korrelation, keinen Beweis. Unter 27 KI-Repositories, die am 2026-11-29 analysiert wurden (Stargazer-Standorte von OSS Insight), lag der Median-Anteil Chinas unter den Stargazern mit Standortangabe bei 44,1 % für die 11, deren README auf eine chinesische Version verlinkt, und bei 23,5 % für die 16 ohne.

**Ich habe schon Übersetzungen. Werden sie überschrieben?**
Nein. Nicht erfasste Dateien werden übersprungen, bis du dich entscheidest: `--adopt` behält sie so, wie sie sind (sie müssen dieselben Überschriften wie die Quelle haben), `--overwrite` übersetzt sie neu.

**Warum läuft mein CI nicht beim Übersetzungs-Pull-Request?**
GitHub startet keine Workflows für Pull Requests, die mit dem Standard-`GITHUB_TOKEN` erstellt wurden. Übergib einen Personal Access Token oder einen GitHub-App-Token an `actions/checkout` (`token:`) und an diese Action (`github-token:`), wenn du das brauchst.

**Wo liegen die Grenzen?**
Abschnitte werden nur an `#`-Überschriften getrennt; unterstrichene (Setext-)Überschriften beginnen keinen Abschnitt. Front Matter, Werte von HTML-Attributen und Alt-Text von Bildern werden nicht übersetzt. Übersetzungen werden neben die Quelldatei geschrieben (`README.de.md`), nicht in einen eigenen Ordner. Eine Quellsprache pro Datei.

## Mitwirken

Bug-Reports mit einem kleinen Markdown-Beispiel, das etwas kaputt macht, sind sehr willkommen. In [CONTRIBUTING.md](CONTRIBUTING.md) findest du Setup (`bun install`, `bun test`) und Regeln.

## Lizenz

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Danksagungen

- [Co-op Translator](https://github.com/Azure/co-op-translator) von Microsoft, für die Idee, Übersetzungen als versionierte Dateien zu behandeln, die über Quell-Hashes verfolgt werden.
- [github-slugger](https://github.com/Flet/github-slugger), dessen Regeln die Überschriften-Anker folgen.
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev), [gpt-translate](https://github.com/3ru/gpt-translate) und [readme-ai](https://github.com/eli64s/readme-ai), die gezeigt haben, wie viele Leute mehrsprachige Dokumentation wollen.
- Sterndaten in der FAQ: [OSS Insight](https://ossinsight.io).
