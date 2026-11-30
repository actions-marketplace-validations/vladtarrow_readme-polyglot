[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | **Français** | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# readme-polyglot

Gardez votre README synchronisé dans 7+ langues : une CLI et une GitHub Action qui ne retraduisent que les sections que vous avez modifiées, avec n'importe quel LLM, sans jamais laisser le modèle toucher à vos blocs de code.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

L'image est une vraie sortie de `node dist/cli.js` sur [examples/sample/README.md](examples/sample/README.md). Le modèle utilisé est le serveur mock local de la suite de tests : aucune requête n'a quitté la machine. Régénérez-la avec `bun run demo`.

## Démarrage rapide

Il vous faut Node.js 20 ou plus récent. Les langues cibles par défaut sont `zh-CN,es,de,fr,it,pt-BR` ; changez-les avec `--to`.

Windows PowerShell :

```powershell
$env:OPENAI_API_KEY = "sk-..."
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

macOS / Linux :

```bash
export OPENAI_API_KEY=sk-...
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

Commitez les nouveaux fichiers `README.<lang>.md` et `readme-polyglot.lock.json`. La fois suivante, seules les sections modifiées sont envoyées. Ajoutez `--dry-run` pour voir ce qui serait envoyé, et combien de caractères, sans appeler de modèle.

Les autres fournisseurs fonctionnent de la même façon :

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

Quand `README.md` change sur `main`, l'Action retraduit les sections modifiées et ouvre une pull request (ou met à jour celle déjà ouverte) depuis la branche `readme-polyglot/main`.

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

Deux réglages à faire dans votre dépôt : ajoutez le secret `LLM_API_KEY`, et activez Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

| Entrée | Défaut | Signification |
| --- | --- | --- |
| `mode` | `pr` | `pr` ouvre ou met à jour une pull request ; `check` échoue si une traduction manque ou est obsolète (aucun appel au modèle) |
| `languages` | depuis le fichier de configuration | Langues cibles, p. ex. `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai` (toute API compatible OpenAI), `anthropic` ou `gemini` |
| `model` | depuis le fichier de configuration | Nom du modèle |
| `base-url` | valeur par défaut du fournisseur | URL de base de l'API, p. ex. OpenRouter ou un serveur auto-hébergé |
| `api-key` | aucune | Clé du LLM ; passez un secret |
| `files` | `README.md` | Fichiers source, séparés par des virgules |
| `github-token` | `github.token` | Token pour l'API GitHub |

D'autres exemples, dont un workflow de vérification seule pour les dépôts qui traduisent en local : [examples/](examples/).

## Fonctionnalités

- **Incrémental.** Chaque section entre deux titres est hachée. Seules les sections nouvelles ou modifiées partent au modèle ; déplacer ou supprimer une section ne coûte rien.
- **Blocs de code intacts.** Le front matter, le code délimité ou indenté, le code inline, les URL, les cibles de liens, les images, les badges, le HTML, les définitions de références, les notes de bas de page, les alertes GitHub, les formules mathématiques et les shortcodes d'emoji sont remplacés par des placeholders avant l'envoi du texte, puis vérifiés octet par octet au retour.
- **Réponses vérifiées.** Chaque placeholder doit revenir exactement une fois, avec les mêmes titres et les mêmes lignes de tableau. Une réponse incorrecte est relancée avec la raison du rejet ; une section qui continue d'échouer garde le texte source et reste marquée comme obsolète.
- **N'importe quel LLM.** Toute API compatible OpenAI (OpenAI, OpenRouter, DeepSeek, Groq, un serveur local Ollama, llama.cpp, LM Studio ou vLLM), Anthropic ou Gemini. Les clés proviennent uniquement de variables d'environnement.
- **Glossaire.** Les noms de produits et les termes que vous listez restent exactement tels quels.
- **Barre de langues.** La ligne `**English** | [简体中文](README.zh-CN.md) | …` est insérée et tenue à jour dans chaque fichier.
- **Les tables des matières continuent de fonctionner.** Un titre lié comme `[Install](#install)` reçoit dans chaque traduction une ancre portant le nom d'origine.
- **Vos modifications restent.** Corrigez une traduction à la main : elle est conservée jusqu'à ce que la section anglaise change, tant que les titres correspondent (sinon `check` échoue). Les traductions existantes peuvent être reprises avec `--adopt`.
- **Vérification en CI.** `check` se termine avec le code 1 si une traduction manque ou est obsolète, sans appeler de modèle.
- **Windows pris en charge à part entière.** Les checkouts CRLF et LF donnent le même hash ; la CI exécute les tests sous Windows et Linux.
- **Léger.** Un seul fichier JavaScript, zéro dépendance, aucune télémétrie.

## Fonctionnement

1. `README.md` est découpé à chaque titre (`#` à `######`) hors des blocs de code. Chaque section reçoit un hash SHA-256 de son texte (les fins de ligne et la barre de langues ne comptent pas).
2. `readme-polyglot.lock.json` ne stocke que des hashs : pour chaque langue, le hash de chaque section source dont la traduction est issue, et celui de chaque section traduite telle qu'elle a été écrite.
3. Pour chaque langue, les sections dont le hash figure dans le lockfile réutilisent la traduction existante. Les autres sont envoyées au modèle, par lots de 6 000 caractères au maximum.
4. Avant l'envoi, tout ce qui ne doit pas changer devient un placeholder :

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. La réponse n'est acceptée que si chaque placeholder apparaît exactement une fois, si les titres et les lignes de tableau correspondent, et si le texte restauré contient exactement le code, les liens et le balisage de la source. Sinon, le modèle reçoit la raison et une nouvelle tentative (2 nouvelles tentatives par défaut).
6. Les traductions, les barres de langues et le lockfile sont écrits. Dans l'Action, ils partent dans une pull request.

Le lockfile est petit et se prête bien aux diffs. Voici un extrait de l'exécution de démo ci-dessus :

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

Les réglages peuvent se trouver dans `.readme-polyglot.json` ; les options de la ligne de commande ont la priorité sur eux :

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

Lancez `readme-polyglot --help` pour voir toutes les options.

## Comparaison avec les alternatives

Ces outils font bien ce qu'ils font ; le tableau parle d'adéquation, pas de classement. Nombre d'étoiles relevé le 2026-11-30.

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| Rôle | Garder `README.<lang>.md` synchronisé avec `README.md` | Traduire le Markdown, les notebooks et le texte des images dans tout un dépôt | Plateforme de localisation avec moteurs, glossaires et relecteurs IA ; CLI pour 18 formats de fichiers | Traduire des fichiers quand quelqu'un commente `/gpt-translate` | Générer un README à partir de votre code |
| Après une modification, retraduit | Uniquement les sections modifiées | Tout le fichier modifié (d'après son README) | Non comparé ici | Les fichiers cités dans le commentaire | Pas un outil de traduction |
| Modèles | Toute API compatible OpenAI, y compris les serveurs locaux ; Anthropic ; Gemini | Azure OpenAI, OpenAI, Anthropic | Modèles configurés dans des moteurs hébergés par Lingo.dev | OpenAI, Azure, Anthropic, Gemini, Groq, Mistral et d'autres | OpenAI, Anthropic, Gemini, Ollama, ou un mode hors ligne |
| Se présente comme | Un seul fichier JS : CLI et GitHub Action | Paquet Python : CLI, Action, serveur MCP, conteneur | CLI, GitHub App et API (compte Lingo.dev) | GitHub Action | CLI Python |
| Sortie | `README.<lang>.md` à côté de la source, avec une barre de langues | Une arborescence `translations/<lang>/` avec des liens réécrits | Selon sa configuration | Le chemin que vous indiquez | `README.md` |
| Étoiles | nouveau | 674 | 5 396 | 250 | 3 016 |

Choisissez Co-op Translator pour les gros dépôts de type cours avec notebooks et images, Lingo.dev pour une localisation produit gérée par une équipe, readme-ai pour écrire votre premier README, et readme-polyglot pour garder un README et ses traductions côte à côte, avec des mises à jour peu coûteuses.

## FAQ

**Mon README est-il envoyé quelque part ?**
Uniquement à l'endpoint du modèle que vous configurez, et seulement les sections à traduire, avec le code, les liens et le balisage remplacés par des placeholders. Avec un serveur local, rien ne quitte votre machine. Il n'y a aucune télémétrie.

**Où va ma clé d'API ?**
Elle est lue depuis une variable d'environnement et envoyée uniquement dans un en-tête de requête vers cet endpoint. Il n'existe pas d'option de ligne de commande pour les clés, elles ne se retrouvent donc pas dans l'historique du shell. L'Action masque la clé dans les logs. Voir [SECURITY.md](SECURITY.md).

**Le modèle peut-il casser mon code ou mes liens ?**
Il ne les voit jamais sous forme de texte. Si une réponse supprime, modifie ou ajoute un placeholder, un lien, du HTML ou du code, elle est rejetée et relancée. Une section qui continue d'échouer garde le texte anglais, l'exécution se termine avec le code 1, et `check` la signale jusqu'à ce qu'elle soit corrigée. Il peut toutefois attacher un lien existant à d'autres mots : relisez le texte avant de fusionner.

**Quelle est la qualité des traductions ?**
Cela dépend du modèle que vous choisissez. readme-polyglot vérifie la structure, pas la formulation, et ne promet rien quant à la qualité de la traduction. Relisez la pull request ; vos corrections sont conservées.

**Combien ça coûte ?**
Seules les sections nouvelles et modifiées sont envoyées. `--dry-run` affiche le nombre de caractères par langue avant toute requête.

**Est-ce que ça marche avec Ollama, llama.cpp ou LM Studio ?**
Ils exposent des API compatibles OpenAI, et c'est justement ce que parle le fournisseur `openai`. La suite de tests tourne contre un mock de cette API ; aucun modèle local n'était disponible sur la machine de build, cette configuration n'a donc pas été essayée avec un vrai serveur local. Utilisez `--concurrency 1`, et baissez `--max-chars` si la fenêtre de contexte du modèle est petite.

**Les README traduits attirent-ils plus d'utilisateurs ?**
Il y a une corrélation, pas une preuve. Sur 27 dépôts d'IA analysés le 2026-11-29 (localisation des stargazers d'après OSS Insight), la part médiane de la Chine parmi les stargazers qui indiquent une localisation était de 44,1 % pour les 11 dont le README renvoie vers une version chinoise, et de 23,5 % pour les 16 qui n'en ont pas.

**J'ai déjà des traductions. Vont-elles être écrasées ?**
Non. Les fichiers non suivis sont ignorés jusqu'à ce que vous choisissiez : `--adopt` les garde tels quels (ils doivent avoir les mêmes titres que la source), `--overwrite` les retraduit.

**Pourquoi ma CI ne se lance-t-elle pas sur la pull request de traduction ?**
GitHub ne démarre pas de workflows pour les pull requests créées avec le `GITHUB_TOKEN` par défaut. Si vous en avez besoin, passez un personal access token ou un token de GitHub App à `actions/checkout` (`token:`) et à cette Action (`github-token:`).

**Quelles sont les limites ?**
Les sections ne sont découpées qu'aux titres `#` ; les titres soulignés (setext) ne démarrent pas de section. Le front matter, les valeurs d'attributs HTML et le texte alternatif des images ne sont pas traduits. Les traductions sont écrites à côté du fichier source (`README.de.md`), pas dans un dossier séparé. Une seule langue source par fichier.

## Contribuer

Les rapports de bug accompagnés d'un petit exemple Markdown qui pose problème sont les bienvenus. Consultez [CONTRIBUTING.md](CONTRIBUTING.md) pour la mise en place (`bun install`, `bun test`) et les règles.

## Licence

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Remerciements

- [Co-op Translator](https://github.com/Azure/co-op-translator) de Microsoft, pour l'idée de traiter les traductions comme des fichiers versionnés suivis par des hashs de la source.
- [github-slugger](https://github.com/Flet/github-slugger), dont les ancres des titres suivent les règles.
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev), [gpt-translate](https://github.com/3ru/gpt-translate) et [readme-ai](https://github.com/eli64s/readme-ai), qui ont montré combien de gens veulent une documentation multilingue.
- Données d'étoiles de la FAQ : [OSS Insight](https://ossinsight.io).
