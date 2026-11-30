[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | **Italiano** | [Português](README.pt-BR.md)

# readme-polyglot

Mantieni il tuo README sincronizzato in 7+ lingue: una CLI e una GitHub Action che ritraducono solo le sezioni che hai modificato, con qualsiasi LLM, senza mai lasciare che il modello tocchi i tuoi blocchi di codice.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

L'immagine è l'output reale di `node dist/cli.js` su [examples/sample/README.md](examples/sample/README.md). Il modello che vedi è il mock server locale della test suite, quindi nessuna richiesta è uscita dalla macchina. Rigenerala con `bun run demo`.

## Avvio rapido

Ti serve Node.js 20 o superiore. Le lingue di destinazione predefinite sono `zh-CN,es,de,fr,it,pt-BR`; cambiale con `--to`.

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

Fai il commit dei nuovi file `README.<lang>.md` e di `readme-polyglot.lock.json`. La volta successiva vengono inviate solo le sezioni che hai modificato. Aggiungi `--dry-run` per vedere cosa verrebbe inviato, e quanti caratteri, senza chiamare un modello.

Gli altri provider funzionano allo stesso modo:

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

Quando `README.md` cambia su `main`, l'Action ritraduce le sezioni modificate e apre una pull request (o aggiorna quella già aperta) dal branch `readme-polyglot/main`.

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
      - uses: vladtarrow/readme-polyglot@v0.1.1
        with:
          model: gpt-4.1-mini
          api-key: ${{ secrets.LLM_API_KEY }}
```

Due impostazioni nel tuo repository: aggiungi il secret `LLM_API_KEY` e attiva Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

| Input | Predefinito | Significato |
| --- | --- | --- |
| `mode` | `pr` | `pr` apre o aggiorna una pull request; `check` fallisce se una traduzione manca o non è aggiornata (nessuna chiamata al modello) |
| `languages` | dal file di configurazione | Lingue di destinazione, ad es. `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai` (qualsiasi API compatibile con OpenAI), `anthropic` o `gemini` |
| `model` | dal file di configurazione | Nome del modello |
| `base-url` | predefinito del provider | URL base dell'API, ad es. OpenRouter o un server self-hosted |
| `api-key` | nessuno | Chiave dell'LLM; passa un secret |
| `files` | `README.md` | File sorgente, separati da virgole |
| `github-token` | `github.token` | Token per la GitHub API |

Altri esempi, tra cui un workflow di solo controllo per i repository che traducono in locale: [examples/](examples/).

## Funzionalità

- **Incrementale.** Per ogni sezione tra due intestazioni viene calcolato un hash. Al modello vanno solo le sezioni nuove o modificate; spostare o eliminare una sezione non costa nulla.
- **Blocchi di codice intatti.** Front matter, codice delimitato e indentato, codice inline, URL, target dei link, immagini, badge, HTML, definizioni di riferimento, note a piè di pagina, GitHub alert, formule matematiche e shortcode emoji vengono sostituiti da segnaposto prima dell'invio del testo e verificati byte per byte al ritorno.
- **Risposte verificate.** Ogni segnaposto deve tornare esattamente una volta, con le stesse intestazioni e le stesse righe di tabella. Una risposta errata viene ritentata indicando il motivo; una sezione che continua a fallire mantiene il testo sorgente e resta marcata come non aggiornata.
- **Qualsiasi LLM.** Qualsiasi API compatibile con OpenAI (OpenAI, OpenRouter, DeepSeek, Groq, un server locale Ollama, llama.cpp, LM Studio o vLLM), Anthropic o Gemini. Le chiavi arrivano solo dalle variabili d'ambiente.
- **Glossario.** I nomi di prodotto e i termini che elenchi restano esattamente come li hai scritti.
- **Barra delle lingue.** La riga `**English** | [简体中文](README.zh-CN.md) | …` viene inserita e tenuta aggiornata in ogni file.
- **Gli indici continuano a funzionare.** Un'intestazione linkata come `[Install](#install)` riceve, in ogni traduzione, un'ancora con il nome originale.
- **Le tue modifiche restano.** Se correggi a mano una traduzione, viene mantenuta finché la sezione inglese non cambia, purché i titoli continuino a corrispondere (altrimenti `check` fallisce). Le traduzioni esistenti si possono prendere in carico con `--adopt`.
- **Controllo in CI.** `check` esce con 1 quando una traduzione manca o non è aggiornata, senza chiamare un modello.
- **Windows come piattaforma di prima classe.** I checkout con CRLF e con LF producono lo stesso hash; la CI esegue i test su Windows e Linux.
- **Leggero.** Un solo file JavaScript, zero dipendenze, nessuna telemetria.

## Come funziona

1. `README.md` viene diviso a ogni intestazione (da `#` a `######`) fuori dai blocchi di codice. Ogni sezione riceve un hash SHA-256 del suo testo (i fine riga e la barra delle lingue non contano).
2. `readme-polyglot.lock.json` contiene solo hash: per ogni lingua, l'hash di ogni sezione sorgente da cui è stata fatta la traduzione e di ogni sezione tradotta così come è stata scritta.
3. Per ogni lingua, le sezioni il cui hash è nel lockfile riutilizzano la traduzione esistente. Le altre vengono inviate al modello, in blocchi fino a 6.000 caratteri.
4. Prima dell'invio, tutto ciò che non deve cambiare diventa un segnaposto:

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. La risposta viene accettata solo se ogni segnaposto compare esattamente una volta, intestazioni e righe di tabella corrispondono e il testo ripristinato contiene esattamente il codice, i link e il markup della sorgente. Altrimenti il modello riceve il motivo e un altro tentativo (2 nuovi tentativi per impostazione predefinita).
6. Vengono scritti le traduzioni, le barre delle lingue e il lockfile. Nell'Action finiscono in una pull request.

Il lockfile è piccolo e si legge bene nei diff. Un estratto dall'esecuzione della demo qui sopra:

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

Le impostazioni possono stare in `.readme-polyglot.json`; i flag da riga di comando hanno la precedenza:

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

Esegui `readme-polyglot --help` per vedere tutte le opzioni.

## Confronto con le alternative

Questi strumenti fanno bene il loro lavoro; la tabella parla di adeguatezza, non di classifica. I conteggi delle stelle sono del 2026-11-30.

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| Scopo | Tenere `README.<lang>.md` sincronizzato con `README.md` | Tradurre Markdown, notebook e testo nelle immagini in tutto un repository | Piattaforma di localizzazione con engine, glossari e revisori AI; CLI per 18 formati di file | Tradurre file quando qualcuno commenta `/gpt-translate` | Generare un README dal tuo codice |
| Dopo una modifica, ritraduce | Solo le sezioni modificate | L'intero file modificato (secondo il suo README) | Non confrontato qui | I file indicati nel commento | Non è un traduttore |
| Modelli | Qualsiasi API compatibile con OpenAI, inclusi i server locali; Anthropic; Gemini | Azure OpenAI, OpenAI, Anthropic | Modelli configurati negli engine ospitati da Lingo.dev | OpenAI, Azure, Anthropic, Gemini, Groq, Mistral e altri | OpenAI, Anthropic, Gemini, Ollama o una modalità offline |
| Si esegue come | Un file JS: CLI e GitHub Action | Pacchetto Python: CLI, Action, server MCP, container | CLI, GitHub App e API (account Lingo.dev) | GitHub Action | CLI Python |
| Output | `README.<lang>.md` accanto alla sorgente, con una barra delle lingue | Un albero `translations/<lang>/` con i link riscritti | Secondo la sua configurazione | Il percorso che indichi | `README.md` |
| Stelle | nuovo | 674 | 5.396 | 250 | 3.016 |

Scegli Co-op Translator per grandi repository in stile corso con notebook e immagini, Lingo.dev per la localizzazione di prodotto gestita da un team, readme-ai per scrivere il primo README, e readme-polyglot per tenere un README e le sue traduzioni affiancati ed economici da aggiornare.

## FAQ

**Il mio README viene inviato da qualche parte?**
Solo all'endpoint del modello che configuri, e solo le sezioni da tradurre, con codice, link e markup sostituiti da segnaposto. Con un server locale non esce nulla dalla tua macchina. Non c'è telemetria.

**Dove finisce la mia API key?**
Viene letta da una variabile d'ambiente e inviata solo come header della richiesta a quell'endpoint. Non esiste un flag da riga di comando per le chiavi, quindi non finiscono nella cronologia della shell. L'Action maschera la chiave nei log. Vedi [SECURITY.md](SECURITY.md).

**Il modello può rompere il mio codice o i miei link?**
Non li vede mai come testo. Se una risposta elimina, modifica o aggiunge un segnaposto, un link, HTML o codice, viene rifiutata e ritentata. Una sezione che continua a fallire mantiene il testo inglese, l'esecuzione termina con codice 1 e `check` la segnala finché non viene corretta. Può però collegare un link esistente a parole diverse, quindi rileggi il testo prima del merge.

**Quanto sono buone le traduzioni?**
Dipende dal modello che scegli. readme-polyglot controlla la struttura, non la formulazione, e non garantisce nulla sulla qualità della traduzione. Rivedi la pull request; le tue correzioni vengono mantenute.

**Quanto costa?**
Vengono inviate solo le sezioni nuove e modificate. `--dry-run` stampa il numero di caratteri per lingua prima di qualsiasi richiesta.

**Funziona con Ollama, llama.cpp o LM Studio?**
Espongono API compatibili con OpenAI, che è proprio ciò che parla il provider `openai`. La test suite gira contro un mock di quell'API; sulla macchina di build non c'era nessun modello locale, quindi questa configurazione non è stata provata con un vero server locale. Usa `--concurrency 1` e abbassa `--max-chars` se la finestra di contesto del modello è piccola.

**I README tradotti portano più utenti?**
C'è una correlazione, non una prova. Su 27 repository AI analizzati il 2026-11-29 (posizioni degli stargazer da OSS Insight), la quota mediana della Cina tra gli stargazer che indicano una posizione era del 44,1% per gli 11 il cui README rimanda a una versione cinese, e del 23,5% per i 16 senza.

**Ho già delle traduzioni. Verranno sovrascritte?**
No. I file non tracciati vengono saltati finché non decidi tu: `--adopt` li mantiene così come sono (devono avere le stesse intestazioni della sorgente), `--overwrite` li traduce di nuovo.

**Perché la mia CI non parte sulla pull request di traduzione?**
GitHub non avvia i workflow per le pull request create con il `GITHUB_TOKEN` predefinito. Se ti serve, passa un personal access token o un token di una GitHub App ad `actions/checkout` (`token:`) e a questa Action (`github-token:`).

**Quali sono i limiti?**
Le sezioni vengono divise solo alle intestazioni con `#`; le intestazioni sottolineate (setext) non iniziano una sezione. Front matter, valori degli attributi HTML e testo alternativo delle immagini non vengono tradotti. Le traduzioni vengono scritte accanto al file sorgente (`README.de.md`), non in una cartella separata. Una sola lingua sorgente per file.

## Contribuire

Le segnalazioni di bug con un piccolo esempio Markdown che rompe qualcosa sono molto gradite. Vedi [CONTRIBUTING.md](CONTRIBUTING.md) per il setup (`bun install`, `bun test`) e le regole.

## Licenza

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Ringraziamenti

- [Co-op Translator](https://github.com/Azure/co-op-translator) di Microsoft, per l'idea di trattare le traduzioni come file versionati, tracciati tramite gli hash della sorgente.
- [github-slugger](https://github.com/Flet/github-slugger), di cui le ancore delle intestazioni seguono le regole.
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev), [gpt-translate](https://github.com/3ru/gpt-translate) e [readme-ai](https://github.com/eli64s/readme-ai), che hanno mostrato quante persone vogliono documentazione multilingue.
- Dati sulle stelle nelle FAQ: [OSS Insight](https://ossinsight.io).
