[English](README.md) | [简体中文](README.zh-CN.md) | **Español** | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# readme-polyglot

Mantén tu README sincronizado en 7 o más idiomas: una CLI y una GitHub Action que vuelven a traducir solo las secciones que cambiaste, con cualquier LLM, sin dejar nunca que el modelo toque tus bloques de código.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

La imagen es la salida real de `node dist/cli.js` sobre [examples/sample/README.md](examples/sample/README.md). El modelo que aparece es el servidor simulado local de la suite de pruebas, así que ninguna petición salió de la máquina. Puedes regenerarla con `bun run demo`.

## Inicio rápido

Necesitas Node.js 20 o posterior. Los idiomas de destino por defecto son `zh-CN,es,de,fr,it,pt-BR`; cámbialos con `--to`.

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

Haz commit de los nuevos archivos `README.<lang>.md` y de `readme-polyglot.lock.json`. La próxima vez solo se envían las secciones que cambiaste. Añade `--dry-run` para ver qué se enviaría, y cuántos caracteres, sin llamar a ningún modelo.

Otros proveedores funcionan igual:

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

Cuando `README.md` cambia en `main`, la Action vuelve a traducir las secciones modificadas y abre un pull request (o actualiza el que ya está abierto) desde la rama `readme-polyglot/main`.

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

Dos ajustes en tu repositorio: añade el secret `LLM_API_KEY` y activa Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

| Input | Valor por defecto | Significado |
| --- | --- | --- |
| `mode` | `pr` | `pr` abre o actualiza un pull request; `check` falla si falta una traducción o está desactualizada (sin llamadas al modelo) |
| `languages` | del archivo de configuración | Idiomas de destino, p. ej. `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai` (cualquier API compatible con OpenAI), `anthropic` o `gemini` |
| `model` | del archivo de configuración | Nombre del modelo |
| `base-url` | el del proveedor | URL base de la API, p. ej. OpenRouter o un servidor propio |
| `api-key` | ninguno | Clave del LLM; pásala como secret |
| `files` | `README.md` | Archivos de origen, separados por comas |
| `github-token` | `github.token` | Token para la API de GitHub |

Más ejemplos, incluido un workflow que solo comprueba para repositorios que traducen en local: [examples/](examples/).

## Funcionalidades

- **Incremental.** Cada sección entre dos encabezados tiene su hash. Solo las secciones nuevas o modificadas van al modelo; mover o borrar una sección no cuesta nada.
- **Bloques de código intactos.** El front matter, el código delimitado e indentado, el código en línea, las URL, los destinos de enlaces, las imágenes, los badges, el HTML, las definiciones de referencias, las notas al pie, las alertas de GitHub, las fórmulas matemáticas y los shortcodes de emoji se sustituyen por marcadores antes de enviar el texto, y se comprueban byte a byte cuando vuelve.
- **Respuestas verificadas.** Cada marcador debe volver exactamente una vez, con los mismos encabezados y filas de tabla. Una respuesta incorrecta se reintenta indicando el motivo; una sección que sigue fallando conserva el texto original y queda marcada como desactualizada.
- **Cualquier LLM.** Cualquier API compatible con OpenAI (OpenAI, OpenRouter, DeepSeek, Groq, un servidor local de Ollama, llama.cpp, LM Studio o vLLM), Anthropic o Gemini. Las claves se leen solo de variables de entorno.
- **Glosario.** Los nombres de producto y términos que indiques se mantienen tal cual.
- **Barra de idiomas.** La línea `**English** | [简体中文](README.zh-CN.md) | …` se inserta y se mantiene actualizada en cada archivo.
- **Las tablas de contenido siguen funcionando.** Un encabezado enlazado como `[Install](#install)` recibe en cada traducción un ancla con el nombre original.
- **Tus cambios se respetan.** Corrige una traducción a mano y se conserva hasta que cambie la sección en inglés, siempre que los encabezados sigan coincidiendo (si no, `check` falla). Puedes incorporar traducciones existentes con `--adopt`.
- **Comprobación en CI.** `check` sale con código 1 si falta una traducción o está desactualizada, sin llamar a ningún modelo.
- **Windows como plataforma de primera.** Los checkouts con CRLF y LF dan el mismo hash; la CI ejecuta las pruebas en Windows y Linux.
- **Ligero.** Un solo archivo JavaScript, cero dependencias, sin telemetría.

## Cómo funciona

1. `README.md` se divide en cada encabezado (`#` a `######`) fuera de los bloques de código. Cada sección recibe un hash SHA-256 de su texto (los finales de línea y la barra de idiomas no cuentan).
2. `readme-polyglot.lock.json` guarda solo hashes: por idioma, el hash de cada sección de origen a partir de la que se hizo la traducción y el de cada sección traducida tal como se escribió.
3. Para cada idioma, las secciones cuyo hash está en el lockfile reutilizan la traducción existente. El resto se envía al modelo en fragmentos de hasta 6.000 caracteres.
4. Antes de enviar, todo lo que no debe cambiar se convierte en un marcador:

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. La respuesta solo se acepta si cada marcador aparece exactamente una vez, los encabezados y las filas de tabla coinciden, y el texto restaurado contiene exactamente el código, los enlaces y el marcado del original. Si no, el modelo recibe el motivo y otro intento (2 reintentos por defecto).
6. Se escriben las traducciones, las barras de idiomas y el lockfile. En la Action, todo va a un pull request.

El lockfile es pequeño y fácil de revisar en un diff. Un fragmento de la ejecución de la demo anterior:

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

La configuración puede ir en `.readme-polyglot.json`; los flags de la línea de comandos tienen prioridad:

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

Ejecuta `readme-polyglot --help` para ver todas las opciones.

## Comparación con alternativas

Estas herramientas hacen bien lo que hacen; la tabla trata de encaje, no de ranking. Las estrellas son del 2026-11-30.

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| Función | Mantener `README.<lang>.md` sincronizado con `README.md` | Traducir Markdown, notebooks y texto de imágenes en todo un repositorio | Plataforma de localización con motores, glosarios y revisores con IA; CLI para 18 formatos de archivo | Traducir archivos cuando alguien comenta `/gpt-translate` | Generar un README a partir de tu código |
| Tras una edición, vuelve a traducir | Solo las secciones modificadas | Todo el archivo modificado (según su README) | No comparado aquí | Los archivos indicados en el comentario | No es un traductor |
| Modelos | Cualquier API compatible con OpenAI, incluidos servidores locales; Anthropic; Gemini | Azure OpenAI, OpenAI, Anthropic | Modelos configurados en motores alojados por Lingo.dev | OpenAI, Azure, Anthropic, Gemini, Groq, Mistral y más | OpenAI, Anthropic, Gemini, Ollama o un modo sin conexión |
| Se ejecuta como | Un archivo JS: CLI y GitHub Action | Paquete de Python: CLI, Action, servidor MCP, contenedor | CLI, GitHub App y API (cuenta de Lingo.dev) | GitHub Action | CLI de Python |
| Salida | `README.<lang>.md` junto al original, con barra de idiomas | Un árbol `translations/<lang>/` con enlaces reescritos | Según su configuración | La ruta que indiques | `README.md` |
| Estrellas | nuevo | 674 | 5.396 | 250 | 3.016 |

Elige Co-op Translator para repositorios grandes tipo curso con notebooks e imágenes, Lingo.dev para la localización de un producto llevada por un equipo, readme-ai para escribir el primer README, y readme-polyglot para mantener un README y sus traducciones lado a lado y baratas de actualizar.

## Preguntas frecuentes

**¿Se envía mi README a algún sitio?**
Solo al endpoint del modelo que configures, y solo las secciones que necesitan traducción, con el código, los enlaces y el marcado sustituidos por marcadores. Con un servidor local, nada sale de tu máquina. No hay telemetría.

**¿Adónde va mi API key?**
Se lee de una variable de entorno y se envía solo como cabecera de la petición a ese endpoint. No hay ningún flag de línea de comandos para claves, así que no acaban en el historial de la shell. La Action enmascara la clave en los logs. Consulta [SECURITY.md](SECURITY.md).

**¿Puede el modelo romper mi código o mis enlaces?**
Nunca los ve como texto. Si una respuesta omite, cambia o añade un marcador, un enlace, HTML o código, se rechaza y se reintenta. Una sección que sigue fallando conserva el texto en inglés, la ejecución termina con código 1 y `check` lo informa hasta que se corrija. Aun así, puede asociar un enlace existente a otras palabras, así que revisa el texto antes de hacer merge.

**¿Qué tan buenas son las traducciones?**
Depende del modelo que elijas. readme-polyglot comprueba la estructura, no la redacción, y no promete nada sobre la calidad de la traducción. Revisa el pull request; tus correcciones se conservan.

**¿Cuánto cuesta?**
Solo se envían las secciones nuevas y modificadas. `--dry-run` muestra el número de caracteres por idioma antes de hacer ninguna petición.

**¿Funciona con Ollama, llama.cpp o LM Studio?**
Ofrecen APIs compatibles con OpenAI, que es lo que habla el proveedor `openai`. La suite de pruebas se ejecuta contra una simulación de esa API; no había ningún modelo local disponible en la máquina de compilación, así que esta configuración no se ha probado con un servidor local real. Usa `--concurrency 1` y baja `--max-chars` si la ventana de contexto del modelo es pequeña.

**¿Los README traducidos atraen más usuarios?**
Hay una correlación, no una prueba. Entre 27 repositorios de IA analizados el 2026-11-29 (ubicaciones de stargazers según OSS Insight), la mediana de la proporción de China entre los stargazers que indican ubicación fue del 44.1% en los 11 cuyo README enlaza una versión en chino, y del 23.5% en los 16 que no la tienen.

**Ya tengo traducciones. ¿Se van a sobrescribir?**
No. Los archivos sin seguimiento se omiten hasta que decidas: `--adopt` los conserva tal cual (deben tener los mismos encabezados que el original) y `--overwrite` los vuelve a traducir.

**¿Por qué mi CI no se ejecuta en el pull request de traducción?**
GitHub no lanza workflows para pull requests creados con el `GITHUB_TOKEN` por defecto. Si lo necesitas, pasa un personal access token o un token de GitHub App a `actions/checkout` (`token:`) y a esta Action (`github-token:`).

**¿Cuáles son los límites?**
Las secciones se dividen solo en encabezados con `#`; los encabezados subrayados (setext) no inician una sección. El front matter, los valores de atributos HTML y el texto alternativo de las imágenes no se traducen. Las traducciones se escriben junto al archivo de origen (`README.de.md`), no en una carpeta aparte. Un solo idioma de origen por archivo.

## Cómo contribuir

Los reportes de bugs con una pequeña muestra de Markdown que falle son muy bienvenidos. Consulta [CONTRIBUTING.md](CONTRIBUTING.md) para la configuración (`bun install`, `bun test`) y las normas.

## Licencia

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Créditos

- [Co-op Translator](https://github.com/Azure/co-op-translator) de Microsoft, por la idea de tratar las traducciones como archivos versionados y rastreados mediante hashes del original.
- [github-slugger](https://github.com/Flet/github-slugger), cuyas reglas siguen las anclas de los encabezados.
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev), [gpt-translate](https://github.com/3ru/gpt-translate) y [readme-ai](https://github.com/eli64s/readme-ai), que mostraron cuánta gente quiere documentación multilingüe.
- Datos de estrellas en las preguntas frecuentes: [OSS Insight](https://ossinsight.io).
