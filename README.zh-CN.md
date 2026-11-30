[English](README.md) | **简体中文** | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# readme-polyglot

让 README 的 7 种以上语言版本保持同步：一个 CLI 加一个 GitHub Action，只重新翻译你改过的章节，支持任意 LLM，而且绝不让模型碰你的代码块。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

上图是 `node dist/cli.js` 在 [examples/sample/README.md](examples/sample/README.md) 上的真实输出。图中的模型是测试套件里的本地 mock 服务器，所以没有任何请求离开本机。用 `bun run demo` 可以重新生成。

## 快速上手

需要 Node.js 20 或更高版本。默认目标语言为 `zh-CN,es,de,fr,it,pt-BR`，可以用 `--to` 修改。

Windows PowerShell：

```powershell
$env:OPENAI_API_KEY = "sk-..."
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

macOS / Linux：

```bash
export OPENAI_API_KEY=sk-...
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

提交新生成的 `README.<lang>.md` 文件和 `readme-polyglot.lock.json`。下次只会发送你改过的章节。加上 `--dry-run` 可以查看会发送哪些内容、共多少字符，而不调用模型。

其他 provider 的用法相同：

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

当 `main` 上的 `README.md` 发生变化时，Action 会重新翻译改动的章节，并从分支 `readme-polyglot/main` 发起一个 pull request（如果已有打开的 PR，则更新它）。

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

仓库里需要做两项设置：添加 secret `LLM_API_KEY`，并开启 Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests"。

| 输入 | 默认值 | 说明 |
| --- | --- | --- |
| `mode` | `pr` | `pr` 发起或更新 pull request；`check` 在译文缺失或过期时失败（不调用模型） |
| `languages` | 取自配置文件 | 目标语言，例如 `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai`（任意 OpenAI 兼容 API）、`anthropic` 或 `gemini` |
| `model` | 取自配置文件 | 模型名称 |
| `base-url` | provider 默认值 | API base URL，例如 OpenRouter 或自托管服务器 |
| `api-key` | 无 | LLM key，请传入 secret |
| `files` | `README.md` | 源文件，用逗号分隔 |
| `github-token` | `github.token` | 用于 GitHub API 的 token |

更多示例（包括给在本地翻译的仓库用的仅检查 workflow）：[examples/](examples/)。

## 功能特性

- **增量翻译。** 两个标题之间的每个章节都会计算哈希。只有新增或修改的章节才会发给模型；移动或删除章节不产生任何开销。
- **代码块原封不动。** Front matter、围栏代码和缩进代码、行内代码、URL、链接目标、图片、徽章、HTML、引用定义、脚注、GitHub alerts、数学公式和 emoji 短代码，在发送文本前都会被替换成占位符，返回时逐字节校验。
- **回答经过校验。** 每个占位符必须恰好返回一次，标题和表格行也必须一致。错误的回答会附上原因重试；反复失败的章节保留原文，并继续标记为过期。
- **支持任意 LLM。** 任意 OpenAI 兼容 API（OpenAI、OpenRouter、DeepSeek、Groq，或本地的 Ollama、llama.cpp、LM Studio、vLLM 服务器）、Anthropic 或 Gemini。Key 只从环境变量读取。
- **术语表。** 你列出的产品名和术语会原样保留。
- **语言栏。** 每个文件里都会插入 `**English** | [简体中文](README.zh-CN.md) | …` 这一行，并保持更新。
- **目录链接依然有效。** 被链接的标题（如 `[Install](#install)`）在每个译文中都会得到一个使用原名的锚点。
- **你的修改会保留。** 手动修正过的译文会一直保留，直到对应的英文章节发生变化，前提是标题仍然一致（否则 `check` 会失败）。已有的译文可以用 `--adopt` 接管。
- **CI 检查。** 译文缺失或过期时，`check` 以 1 退出，且不调用模型。
- **一等支持 Windows。** CRLF 和 LF 检出的哈希相同；CI 在 Windows 和 Linux 上运行测试。
- **小巧。** 单个 JavaScript 文件，零依赖，无遥测。

## 工作原理

1. `README.md` 在代码块之外的每个标题（`#` 到 `######`）处切分。每个章节按其文本计算 SHA-256 哈希（换行符和语言栏不计入）。
2. `readme-polyglot.lock.json` 只存储哈希：按语言记录译文所依据的每个源章节的哈希，以及写入时每个译文章节的哈希。
3. 对每种语言，哈希已在 lockfile 中的章节直接复用现有译文。其余章节按每块最多 6,000 字符分块发给模型。
4. 发送前，所有不能改动的内容都会变成占位符：

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. 只有当每个占位符恰好出现一次、标题和表格行一致，并且还原后的文本所含的代码、链接和标记与源文完全相同时，回答才会被接受。否则会把原因告诉模型，让它再试一次（默认重试 2 次）。
6. 写入译文、语言栏和 lockfile。在 Action 中，这些改动会进入一个 pull request。

lockfile 体积小，便于 diff。以下摘自上面的演示运行：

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

配置可以放在 `.readme-polyglot.json` 中，命令行参数会覆盖其中的设置：

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

运行 `readme-polyglot --help` 查看全部选项。

## 与同类工具对比

这些工具在各自领域都做得很好；这张表讲的是适用场景，不是排名。Star 数统计于 2026-11-30。

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| 定位 | 让 `README.<lang>.md` 与 `README.md` 保持同步 | 翻译整个仓库中的 Markdown、notebook 和图片文字 | 本地化平台，带引擎、术语表和 AI 审校；CLI 支持 18 种文件格式 | 有人评论 `/gpt-translate` 时翻译文件 | 根据你的代码生成 README |
| 修改后重新翻译的范围 | 仅改动的章节 | 整个改动过的文件（据其 README） | 此处未比较 | 评论中指定的文件 | 不是翻译工具 |
| 模型 | 任意 OpenAI 兼容 API，包括本地服务器；Anthropic；Gemini | Azure OpenAI、OpenAI、Anthropic | 在 Lingo.dev 托管的引擎中配置的模型 | OpenAI、Azure、Anthropic、Gemini、Groq、Mistral 等 | OpenAI、Anthropic、Gemini、Ollama，或离线模式 |
| 运行形式 | 单个 JS 文件：CLI 和 GitHub Action | Python 包：CLI、Action、MCP 服务器、容器 | CLI、GitHub App 和 API（需要 Lingo.dev 账号） | GitHub Action | Python CLI |
| 输出 | 源文件旁的 `README.<lang>.md`，带语言栏 | `translations/<lang>/` 目录树，链接会被改写 | 取决于其配置 | 你指定的路径 | `README.md` |
| Stars | 新项目 | 674 | 5,396 | 250 | 3,016 |

带 notebook 和图片的大型课程类仓库选 Co-op Translator；由团队负责的产品本地化选 Lingo.dev；要写第一份 README 选 readme-ai；想让 README 和各语言译文并排存放、低成本更新，就选 readme-polyglot。

## 常见问题

**我的 README 会被发到别处吗？**
只会发给你配置的模型端点，而且只发送需要翻译的章节，其中的代码、链接和标记都已替换为占位符。使用本地服务器时，没有任何内容离开你的机器。没有遥测。

**我的 API key 会去哪里？**
它从环境变量读取，只作为请求头发送到该端点。没有用来传 key 的命令行参数，所以 key 不会留在 shell 历史里。Action 会在日志中屏蔽 key。参见 [SECURITY.md](SECURITY.md)。

**模型会弄坏我的代码或链接吗？**
模型根本看不到它们的原文。如果回答丢失、修改或新增了占位符、链接、HTML 或代码，就会被拒绝并重试。反复失败的章节保留英文原文，本次运行以退出码 1 结束，`check` 会持续报告，直到问题修复。不过，它仍可能把已有的链接挂到别的文字上，合并前请检查译文。

**翻译质量如何？**
这取决于你选的模型。readme-polyglot 检查的是结构而不是措辞，不对翻译质量做任何承诺。请审阅 pull request；你的修改会被保留。

**要花多少钱？**
只发送新增和修改的章节。`--dry-run` 会在发出任何请求前打印每种语言的字符数。

**能配合 Ollama、llama.cpp 或 LM Studio 使用吗？**
它们提供 OpenAI 兼容 API，这正是 `openai` provider 使用的协议。测试套件是针对该 API 的 mock 运行的；构建机器上没有可用的本地模型，所以这套配置还没有在真实的本地服务器上试过。请使用 `--concurrency 1`，如果模型的上下文窗口较小，再调低 `--max-chars`。

**提供翻译版 README 能带来更多用户吗？**
有相关性，但算不上证明。在 2026-11-29 分析的 27 个 AI 仓库中（stargazer 位置数据来自 OSS Insight），在填写了位置的 stargazer 里，来自中国的比例中位数为：README 链接了中文版的 11 个仓库是 44.1%，没有中文版的 16 个仓库是 23.5%。

**我已经有译文了，会被覆盖吗？**
不会。未被跟踪的文件会先被跳过，直到你做出选择：`--adopt` 原样保留它们（它们的标题必须与源文件一致），`--overwrite` 重新翻译。

**为什么我的 CI 不在翻译 PR 上运行？**
对于用默认 `GITHUB_TOKEN` 创建的 pull request，GitHub 不会触发 workflow。如有需要，请把 personal access token 或 GitHub App token 传给 `actions/checkout`（`token:`）和本 Action（`github-token:`）。

**有哪些限制？**
章节只在 `#` 标题处切分；下划线式（setext）标题不会开启新章节。Front matter、HTML 属性值和图片 alt 文本不会被翻译。译文写在源文件旁边（`README.de.md`），而不是单独的文件夹里。每个文件只能有一种源语言。

## 参与贡献

非常欢迎附带出错的小段 Markdown 样例的 bug 报告。环境搭建（`bun install`、`bun test`）和规则见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## 致谢

- Microsoft 的 [Co-op Translator](https://github.com/Azure/co-op-translator)，提供了把译文当作版本化文件、用源文哈希跟踪的思路。
- [github-slugger](https://github.com/Flet/github-slugger)，标题锚点遵循它的规则。
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev)、[gpt-translate](https://github.com/3ru/gpt-translate) 和 [readme-ai](https://github.com/eli64s/readme-ai)，它们让人看到有多少人需要多语言文档。
- FAQ 中的 Star 数据：[OSS Insight](https://ossinsight.io)。
