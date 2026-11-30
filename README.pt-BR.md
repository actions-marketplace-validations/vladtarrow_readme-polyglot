[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | **Português**

# readme-polyglot

Mantenha seu README em 7+ idiomas sincronizado: uma CLI e uma GitHub Action que retraduzem só as seções que você alterou, com qualquer LLM, sem deixar o modelo encostar nos seus blocos de código.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

A imagem é a saída real de `node dist/cli.js` em [examples/sample/README.md](examples/sample/README.md). O modelo usado nela é o servidor mock local da suíte de testes, então nenhuma requisição saiu da máquina. Para gerá-la de novo, rode `bun run demo`.

## Início rápido

Você precisa do Node.js 20 ou mais recente. Os idiomas de destino padrão são `zh-CN,es,de,fr,it,pt-BR`; altere-os com `--to`.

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

Faça commit dos novos arquivos `README.<lang>.md` e do `readme-polyglot.lock.json`. Na próxima vez, só as seções que você alterou são enviadas. Adicione `--dry-run` para ver o que seria enviado, e quantos caracteres, sem chamar nenhum modelo.

Outros provedores funcionam do mesmo jeito:

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

Quando o `README.md` muda na `main`, a Action retraduz as seções alteradas e abre um pull request (ou atualiza o que já estiver aberto) a partir da branch `readme-polyglot/main`.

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

Duas configurações no seu repositório: adicione o secret `LLM_API_KEY` e ative Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

| Input | Padrão | Significado |
| --- | --- | --- |
| `mode` | `pr` | `pr` abre ou atualiza um pull request; `check` falha quando uma tradução está faltando ou desatualizada (sem chamadas ao modelo) |
| `languages` | do arquivo de configuração | Idiomas de destino, por exemplo `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai` (qualquer API compatível com OpenAI), `anthropic` ou `gemini` |
| `model` | do arquivo de configuração | Nome do modelo |
| `base-url` | padrão do provedor | URL base da API, por exemplo OpenRouter ou um servidor self-hosted |
| `api-key` | nenhum | Chave do LLM; passe um secret |
| `files` | `README.md` | Arquivos de origem, separados por vírgula |
| `github-token` | `github.token` | Token para a API do GitHub |

Mais exemplos, incluindo um workflow só de verificação para repositórios que traduzem localmente: [examples/](examples/).

## Funcionalidades

- **Incremental.** Cada seção entre dois títulos recebe um hash. Só seções novas ou alteradas vão para o modelo; mover ou apagar uma seção não custa nada.
- **Blocos de código intactos.** Front matter, código cercado e indentado, código inline, URLs, destinos de links, imagens, badges, HTML, definições de referência, notas de rodapé, alertas do GitHub, fórmulas matemáticas e shortcodes de emoji são substituídos por placeholders antes de o texto ser enviado, e conferidos byte a byte quando ele volta.
- **Respostas verificadas.** Cada placeholder precisa voltar exatamente uma vez, com os mesmos títulos e as mesmas linhas de tabela. Uma resposta errada é tentada de novo com o motivo; uma seção que continua falhando mantém o texto original e segue marcada como desatualizada.
- **Qualquer LLM.** Qualquer API compatível com OpenAI (OpenAI, OpenRouter, DeepSeek, Groq, um servidor local Ollama, llama.cpp, LM Studio ou vLLM), Anthropic ou Gemini. As chaves vêm só de variáveis de ambiente.
- **Glossário.** Nomes de produtos e termos que você listar ficam exatamente como foram escritos.
- **Barra de idiomas.** A linha `**English** | [简体中文](README.zh-CN.md) | …` é inserida e mantida atualizada em todos os arquivos.
- **Sumários continuam funcionando.** Um título com link, como `[Install](#install)`, ganha em cada tradução uma âncora com o nome original.
- **Suas edições ficam.** Corrija uma tradução à mão e ela é mantida até a seção em inglês mudar, desde que os títulos continuem iguais (caso contrário, o `check` falha). Traduções existentes podem ser assumidas com `--adopt`.
- **Verificação no CI.** `check` sai com código 1 quando uma tradução está faltando ou desatualizada, sem chamar nenhum modelo.
- **Windows de primeira classe.** Checkouts com CRLF e LF geram o mesmo hash; a CI roda os testes no Windows e no Linux.
- **Pequeno.** Um único arquivo JavaScript, zero dependências, sem telemetria.

## Como funciona

1. O `README.md` é dividido em cada título (`#` a `######`) fora dos blocos de código. Cada seção recebe um hash SHA-256 do seu texto (quebras de linha e a barra de idiomas não contam).
2. O `readme-polyglot.lock.json` guarda só hashes: por idioma, o hash de cada seção de origem a partir da qual a tradução foi feita, e de cada seção traduzida como foi escrita.
3. Para cada idioma, as seções cujo hash está no lockfile reaproveitam a tradução existente. O resto é enviado ao modelo, em blocos de até 6.000 caracteres.
4. Antes do envio, tudo o que não pode mudar vira um placeholder:

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. A resposta só é aceita se cada placeholder aparecer exatamente uma vez, os títulos e as linhas de tabela baterem e o texto restaurado contiver exatamente o código, os links e a marcação da origem. Caso contrário, o modelo recebe o motivo e mais uma tentativa (2 novas tentativas por padrão).
6. As traduções, as barras de idiomas e o lockfile são gravados. Na Action, eles vão para um pull request.

O lockfile é pequeno e fácil de revisar em diffs. Um trecho da execução de demonstração acima:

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

As configurações podem ficar em `.readme-polyglot.json`; as flags de linha de comando têm precedência sobre elas:

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

Rode `readme-polyglot --help` para ver todas as opções.

## Comparação com alternativas

Essas ferramentas são boas no que fazem; a tabela é sobre adequação, não ranking. As contagens de estrelas são de 2026-11-30.

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| Função | Manter `README.<lang>.md` sincronizado com `README.md` | Traduzir Markdown, notebooks e texto em imagens em todo um repositório | Plataforma de localização com engines, glossários e revisores de IA; CLI para 18 formatos de arquivo | Traduzir arquivos quando alguém comenta `/gpt-translate` | Gerar um README a partir do seu código |
| Depois de uma edição, retraduz | Só as seções alteradas | O arquivo alterado inteiro (segundo o README dele) | Não comparado aqui | Os arquivos citados no comentário | Não é um tradutor |
| Modelos | Qualquer API compatível com OpenAI, incluindo servidores locais; Anthropic; Gemini | Azure OpenAI, OpenAI, Anthropic | Modelos configurados em engines hospedadas pela Lingo.dev | OpenAI, Azure, Anthropic, Gemini, Groq, Mistral e outros | OpenAI, Anthropic, Gemini, Ollama ou um modo offline |
| Roda como | Um arquivo JS: CLI e GitHub Action | Pacote Python: CLI, Action, servidor MCP, container | CLI, GitHub App e API (conta na Lingo.dev) | GitHub Action | CLI em Python |
| Saída | `README.<lang>.md` ao lado da origem, com barra de idiomas | Uma árvore `translations/<lang>/` com links reescritos | Conforme a configuração | O caminho que você informar | `README.md` |
| Estrelas | novo | 674 | 5.396 | 250 | 3.016 |

Escolha o Co-op Translator para repositórios grandes no estilo de curso, com notebooks e imagens; a Lingo.dev para localização de produto conduzida por uma equipe; o readme-ai para escrever o primeiro README; e o readme-polyglot para manter um README e suas traduções lado a lado e baratas de atualizar.

## FAQ

**Meu README é enviado para algum lugar?**
Só para o endpoint de modelo que você configurar, e só as seções que precisam de tradução, com código, links e marcação substituídos por placeholders. Com um servidor local, nada sai da sua máquina. Não há telemetria.

**Para onde vai minha chave de API?**
Ela é lida de uma variável de ambiente e enviada só como header de requisição para esse endpoint. Não existe flag de linha de comando para chaves, então elas não vão parar no histórico do shell. A Action mascara a chave nos logs. Veja [SECURITY.md](SECURITY.md).

**O modelo pode quebrar meu código ou meus links?**
Ele nunca os vê como texto. Se uma resposta remover, alterar ou acrescentar um placeholder, um link, HTML ou código, ela é rejeitada e tentada de novo. Uma seção que continua falhando mantém o texto em inglês, a execução termina com código 1 e o `check` aponta o problema até ele ser corrigido. Ainda assim, ele pode ligar um link existente a outras palavras, então revise o texto antes do merge.

**Qual é a qualidade das traduções?**
Depende do modelo que você escolher. O readme-polyglot verifica a estrutura, não o texto, e não faz nenhuma promessa sobre a qualidade da tradução. Revise o pull request; suas correções são mantidas.

**Quanto custa?**
Só seções novas e alteradas são enviadas. `--dry-run` mostra o número de caracteres por idioma antes de qualquer requisição.

**Funciona com Ollama, llama.cpp ou LM Studio?**
Eles servem APIs compatíveis com OpenAI, que é o que o provedor `openai` fala. A suíte de testes roda contra um mock dessa API; não havia nenhum modelo local disponível na máquina de build, então essa configuração ainda não foi testada com um servidor local de verdade. Use `--concurrency 1` e diminua `--max-chars` se a janela de contexto do modelo for pequena.

**READMEs traduzidos trazem mais usuários?**
Existe uma correlação, não uma prova. Entre 27 repositórios de IA analisados em 2026-11-29 (localização dos stargazers segundo o OSS Insight), a mediana da participação da China entre os stargazers que informam localização foi de 44,1% nos 11 cujo README tem link para uma versão em chinês, e de 23,5% nos 16 sem esse link.

**Já tenho traduções. Elas vão ser sobrescritas?**
Não. Arquivos não rastreados são ignorados até você decidir: `--adopt` mantém os arquivos como estão (eles precisam ter os mesmos títulos da origem), `--overwrite` traduz tudo de novo.

**Por que meu CI não roda no pull request de tradução?**
O GitHub não inicia workflows para pull requests criados com o `GITHUB_TOKEN` padrão. Se você precisar disso, passe um personal access token ou um token de GitHub App para `actions/checkout` (`token:`) e para esta Action (`github-token:`).

**Quais são as limitações?**
As seções são divididas apenas em títulos com `#`; títulos sublinhados (setext) não iniciam uma seção. Front matter, valores de atributos HTML e texto alternativo de imagens não são traduzidos. As traduções são gravadas ao lado do arquivo de origem (`README.de.md`), não em uma pasta separada. Um idioma de origem por arquivo.

## Como contribuir

Relatos de bug com uma pequena amostra de Markdown que quebra são muito bem-vindos. Veja [CONTRIBUTING.md](CONTRIBUTING.md) para o setup (`bun install`, `bun test`) e as regras.

## Licença

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Créditos

- [Co-op Translator](https://github.com/Azure/co-op-translator), da Microsoft, pela ideia de tratar traduções como arquivos versionados e rastreados por hashes da origem.
- [github-slugger](https://github.com/Flet/github-slugger), cujas regras as âncoras dos títulos seguem.
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev), [gpt-translate](https://github.com/3ru/gpt-translate) e [readme-ai](https://github.com/eli64s/readme-ai), que mostraram quantas pessoas querem documentação multilíngue.
- Dados de estrelas no FAQ: [OSS Insight](https://ossinsight.io).
