# TranscriptAll

Transcrição **em tempo real** de reuniões no **Google Meet**, **Microsoft Teams** e **Zoom**, com **IA 100% gratuita**: por padrão o modelo Whisper roda localmente no navegador (WebGPU), sem API key, sem custo e **sem enviar o áudio para lugar nenhum** — e, opcionalmente, você pode usar o **Gemini 3.5 Transcribe** ou o **Gemini 3.8 Flash** na nuvem com uma chave gratuita do Google AI Studio.

📄 **Código-fonte:** [github.com/rloborj/TranscriptAll-App](https://github.com/rloborj/TranscriptAll-App) · ⬇️ **Extensão do Chrome:** [Releases](https://github.com/rloborj/TranscriptAll-App/releases)

## Como funciona

1. Um servidor local (Node.js) entrega o app em `http://localhost:8787`.
2. Você compartilha a aba do Meet (áudio da aba) ou a tela/janela do Teams/Zoom (áudio do sistema).
3. O áudio é capturado, cortado em trechos por um detector de voz (VAD) e transcrito **ao vivo** com Whisper no seu próprio computador (WebGPU, com fallback para WASM).
4. O texto aparece com marcação de tempo por trecho; você pode pausar, copiar ou exportar em TXT, SRT, VTT ou JSON.

## Requisitos

- **Node.js 18+** (apenas para servir os arquivos — o app não tem dependências de runtime).
  Quem instalar como **extensão do Chrome** não precisa do Node.
- **Google Chrome** ou **Microsoft Edge** recentes (Chromium com WebGPU)
- Internet **apenas na primeira execução** (download do modelo); depois ele fica em cache
- Windows 10/11 para regenerar a amostra de teste (usa a SAPI de voz do Windows)

## Uso rápido

```powershell
node server.js      # ou: npm start
```

O navegador abre automaticamente em `http://localhost:8787`. Aguarde o status **"Pronto · Whisper Base · WebGPU"**.

### Google Meet

1. Selecione **Google Meet — áudio da aba do navegador** (padrão).
2. Clique em **● Iniciar transcrição** e, no diálogo do Chrome, escolha **a aba do Meet** com **"Compartilhar áudio da aba"** marcado.
3. Pronto: tudo o que é reproduzido na aba (sua voz e a dos participantes) é transcrito ao vivo.

### Microsoft Teams / Zoom (app desktop)

1. Selecione **Teams / Zoom — áudio do sistema (app desktop)**.
2. Clique em **● Iniciar transcrição** e compartilhe **a tela ou a janela** do app marcando **"Compartilhar áudio do sistema"** (Chrome/Edge no Windows).
3. O áudio do aplicativo desktop é capturado e transcrito ao vivo.

> **Dica:** se o Teams/Zoom estiver aberto **no navegador** (versão web), use a opção **Google Meet (áudio da aba)** e compartilhe a aba com áudio.

### Demonstração sem reunião

Clique em **▶ Testar com exemplo**: transcreve uma amostra local de ~21 s em português, sem precisar compartilhar nada.

### Transcrever um áudio gravado

Clique em **📁 Carregar áudio gravado…** e escolha um arquivo de reunião já gravado
(`.wav`, `.mp3`, `.m4a`, `.ogg`, `.webm`, `.aac`, `.flac`):

1. O arquivo é decodificado localmente (estéreo é convertido para mono em 16 kHz).
   Se o decodificador rápido do navegador recusar um `.m4a`/`.mp4` (variações como
   HE-AAC ou MP4 fragmentado), o app tenta sozinho o decodificador WebCodecs —
   a transcrição segue sem precisar converter o arquivo.
2. A barra de progresso mostra o andamento (`% do áudio` + `trechos na fila`);
   o processamento respeita a fila da IA para não perder trechos.
3. Ao terminar, a sessão fecha sozinha e o texto fica pronto na área de transcrição.
4. Use **Copiar** ou **Exportar → Texto com horários (.txt)** para salvar.

Dicas:

- A **Pausar** fica indisponível durante a transcrição de arquivo (pausar descartaria parte do áudio);
  o botão **■ Parar transcrição** interrompe o processamento quando você quiser.
- Arquivos muito longos ocupam memória proporcional à duração (máximo aceito: 400 MB).
- Se aparecer "Não foi possível decodificar o áudio", o arquivo deve estar corrompido
  ou em formato exótico — converta para `.wav` ou `.mp3` e tente novamente.
- A velocidade depende da GPU: em placas modernas um arquivo de 1 h leva alguns minutos;
  em integradas antigas pode levar bem mais.

## Extensão do Chrome (sem servidor local)

O app pode ser instalado como extensão do Chrome: clica no ícone e ele abre em uma
aba, **sem precisar do `node server.js`**. A extensão não pede nenhuma permissão.

### Instalar

1. Baixe o ZIP da última versão em
   [github.com/rloborj/TranscriptAll-App/releases](https://github.com/rloborj/TranscriptAll-App/releases).
2. Extraia o ZIP (gera a pasta `TranscriptAll-x.y.z`).
3. Abra `chrome://extensions`, ative o **Modo programador** (canto superior direito).
4. Clique em **Carregar descompactado** e selecione a pasta extraída.
5. Clique no ícone do TranscriptAll na barra de ferramentas — o app abre em uma aba.

### Atualizar

1. Baixe o ZIP da nova versão no mesmo link e extraia em uma pasta nova.
2. Em `chrome://extensions`, clique em **Atualizar** na extensão (ou remova a antiga
   e repita o *Carregar descompactado* com a pasta nova).

### Detalhes técnicos

- A extensão usa as mesmas páginas/arquivos do app (`index.html`, `css/`, `js/`,
  `vendor/`, `assets/`) empacotados por `npm run package:ext` → `dist/` + ZIP do Release.
- **CSP da extensão** (idêntica à tag `<meta>` do `index.html`, testada de ponta a ponta):
  `script-src 'self' 'wasm-unsafe-eval'` — dispensa scripts inline (por isso o
  projeto não usa import map) e libera o WebAssembly; o factory WASM do ONNX
  Runtime é importado direto do arquivo (o `vendor.ps1` remove o wrap em Blob,
  que a extensão proíbe no CSP).
- A captura de tela/áudio usa `getDisplayMedia()` — a mesma API oficial recomendada
  pela documentação do Chrome para extensões; o diálogo de compartilhamento do
  navegador aparece normalmente.

## Gemini na nuvem (opcional)

Além dos modelos Whisper locais, o seletor de modelo oferece quatro modelos
Gemini na nuvem, todos com a mesma chave gratuita do AI Studio:

- **Gemini Transcribe Live 1** *(padrão)* — transcrição **em streaming** pela
  Live API (WebSocket): sem cota diária de requisições no plano free, transcripts
  parciais + finais, 88 idiomas. Sessões de até 10 minutos (o app abre uma por
  trecho de fala);
- **Gemini 3.5 Transcribe Live** — mesma ideia, geração anterior (o Google
  recomenda migrar para o Live 1);
- **Gemini 3.5 Transcribe** — modelo dedicado de STT (REST), com detecção
  automática de idioma, pontuação e tratamento de ruído;
- **Gemini 3.8 Flash** — modelo geral multimodal, usado também para transcrever
  (o áudio vai embutido na requisição).

Todos rodam **na nuvem do Google** e são indicados para quem quer transcrição
sem depender da GPU do PC. Os modelos Live transcrevem via WebSocket (uma
conexão por trecho); os demais usam chamadas REST.

### Como ativar

1. Crie uma chave de API **grátis** em
   [aistudio.google.com/apikeys](https://aistudio.google.com/apikeys) (login com qualquer conta Google).
2. No app, escolha um modelo Gemini no seletor (o **Gemini Transcribe Live 1**
   vem marcado como padrão).
3. Cole a chave no painel que aparece e clique em **Salvar** — o app valida a chave na hora.
4. Pronto: use ao vivo, a demonstração ou carregue um áudio gravado normalmente.

### Sobre assinaturas e custos

- Os **modelos Gemini são gratuitos ("free of charge") no plano free da API** —
  com uma chave gratuita você já pode usá-los à vontade dentro dos limites do plano.
- **Cotas no plano free (hoje):** os modelos Live (streaming) **não têm limite
  de requisições por dia** (RPM/RPD "não definidos"), apenas 50.000 tokens/min;
  os modelos REST por trecho têm limite diário de requisições (ex.: 300/dia no
  `gemini-transcribe-1`). Por isso o **Live 1 é o padrão**: reuniões longas não
  esgotam a cota.
- **Assinaturas consumidoras do Google** (Google AI Plus / Google AI Pro) **não são
  necessárias** e não fornecem cota de API: a API Gemini usa chave do AI Studio com
  seu próprio plano gratuito/pago. Quem quiser limites maiores pode ativar a cobrança
  (billing) no AI Studio e sobe de tier automaticamente.
- Em reuniões muito longas o plano gratuito pode atingir o **limite de requisições
  por minuto (429)**: o app espera e **tenta novamente sozinho** (5 s, 10 s, 20 s);
  se persistir, avisa na tela e você pode continuar depois.
- Cada trecho de falas (~segundos) vira 1 requisição; o custo no plano pago é de
  ~US$ 0,003 por minuto de áudio — no plano free, R$ 0,00.

### Privacidade no modo Gemini

Com o Whisper, **nada sai do seu computador**. Com o Gemini, **os trechos de áudio
vão direto do navegador para o Google** (sem passar pelo servidor local), usando a
sua chave — é a mesma troca de privacidade de qualquer ferramenta de transcrição em
nuvem. A chave fica salva apenas no `localStorage` deste navegador.

## Gravar o vídeo da chamada (opcional)

No passo 3, marque **⏺ Gravar vídeo da chamada** antes de iniciar: a reunião é gravada
junto com a transcrição (vídeo + áudio da aba/tela compartilhada) e o arquivo é
**baixado automaticamente quando você para** — nome `transcriptall-video-<data>.<ext>`.

### Formatos (o app testa o que o seu navegador suporta)

| Formato | Qualidade | Compatibilidade |
|---|---|---|
| **MP4 · H.264 + AAC** *(recomendado)* | boa | abre em qualquer player, celular, editor e no PowerPoint/WhatsApp |
| **WebM · VP9 + Opus** | melhor por MB | navegadores e editores modernos (DaVinci Resolve, LosslessCut etc.) |
| **WebM · VP8 + Opus** | um pouco menor | máxima compatibilidade com editores antigos |

- O **recomendado** (MP4, quando suportado) vem pré-selecionado; formatos não suportados
  aparecem desabilitados na lista.
- A gravação **pausa e retoma junto com o botão Pausar**, e o cronômetro aparece na
  pílula `gravando 00:00` no topo.
- Para vídeo fluido (30 fps), compartilhe a **aba ou a janela/tela com vídeo** — se a
  captura não tiver vídeo, o app avisa e a gravação é ignorada (a transcrição segue).
- A opção fica lembrada no navegador (chave `transcriptall.record-video`).

## Resumos e análises com IA (passo 4)

O passo 4 gera **resumos, pontos-chave, listas de ações e atas** a partir da transcrição,
com um modelo de texto à sua escolha. A lista vem **classificada** — grátis primeiro,
depois modelos muito baratos, depois o Gemini:

- **Grátis (OpenRouter):** Nemotron 3 Ultra 550B, Gemma 4 31B/26B, Nemotron 3.5
  Lightning/Super VL, Muse Ember, Flint, LFM3 e o *Free Models Router* (o próprio
  OpenRouter escolhe um modelo gratuito).
- **Muito baratas (centavos por uso):** GLM-4.7 Flash, GLM-5.3 Flash, DeepSeek V4/V4.1 Flash.
- **Google Gemini:** Gemini 3.8 Flash e 3.5 Flash-Lite — reaproveitam a chave gratuita
  do AI Studio usada na transcrição (passo 2).
- **OpenCode:** os modelos `*-free` do app OpenCode aparecem na lista como informativos
  (desabilitados) — a API deles recusa clientes externos (HTTP 403).

### Como ativar

1. Escolha a IA no seletor do passo 4.
2. Para **OpenRouter**: crie uma chave **grátis** em
   [openrouter.ai/keys](https://openrouter.ai/keys) (login com GitHub/Google) e clique em
   **Salvar** — o app valida a chave na hora. Uma chave só libera todos os modelos OpenRouter.
3. Para **Gemini**: use a mesma chave do AI Studio do passo 2.
4. Clique em **📝 Resumo executivo**, **🔎 Pontos-chave**, **✅ Ações e tarefas**,
   **📄 Documento (ata)**, **🧭 Análise crítica · governança**,
   **❓ Perguntas · auditoria interna** ou **🌐 Análise do tema** — ou escreva seu
   próprio pedido e clique em **✨ Gerar**. Os atalhos **📝 Resumo**, **🧭 Analítico**,
   **❓ Perguntas** e **🌐 Análise do tema** também estão na **barra lateral esquerda**
   (Insights).

A **🧭 Análise crítica** devolve insights no estilo de auditoria interna: o que ficou
claro, lacunas e pontos cegos, sinais de risco (operação, conformidade, fraude),
controles ausentes ou frágeis e tensões/contradições — cada item citando o trecho da
fala que o sustenta. A **❓ Perguntas sugeridas** monta 12–15 perguntas de
aprofundamento em quatro eixos (mapeamento de processos, riscos, controles e
governança), com a justificativa de cada uma ligada ao que foi discutido — útil para
entrevistas de mapeamento de processos, avaliação de riscos e testes de controle.
A **🌐 Análise do tema** destrincha o assunto central da conversa: contexto,
argumentos e posições, evidências citadas, divergências e conclusões vs. pendências.

O resultado abre abaixo da transcrição, com **Copiar**, **Cancelar** (durante a geração)
e **Fechar**. As chaves ficam apenas no `localStorage` deste navegador; as requisições
vão direto do navegador para o provedor (OpenRouter ou Google), sem passar pelo servidor
local. Em caso de erro, o app explica em português (chave inválida, limite 429 atingido,
modelo indisponível etc.).

## Recursos

- **Barra lateral de comandos** (fixa à esquerda; vira barra inferior no celular):
  atalhos para **Transcrição**, **Gravações** (gravar vídeo / carregar áudio),
  **Insights de IA** (resumo, analítico, perguntas, análise do tema) e o botão de
  **engrenagem** das **Configurações gerais** (idioma, formato padrão de vídeo,
  apagar dados e sobre)
- Transcrição ao vivo com marcação de tempo por trecho
- **Carregar áudio gravado** (wav, mp3, m4a, ogg, webm, aac, flac) e transcrever de uma vez, com barra de progresso
- **Pausar / Retomar** a captura (ao vivo/demonstração)
- **Gravar o vídeo da chamada** em MP4 ou WebM, com download automático ao parar
- **Resumos, pontos-chave, listas de ações, atas, análises de governança, perguntas de auditoria e análise do tema** com IA (modelos grátis e baratos via OpenRouter, ou Gemini)
- Modelos Whisper: **Tiny (~80 MB)**, **Base (~150 MB, recomendado)** e **Small (~500 MB)**
- **Gemini Transcribe Live 1**, **Gemini 3.5 Transcribe Live**, **Gemini 3.5
  Transcribe** ou **Gemini 3.8 Flash** na nuvem (opcional, chave gratuita do AI Studio)
- Idiomas: Português (padrão), English, Español, Français ou detecção automática
- **Copiar** a transcrição inteira
- **Exportar** em `.txt`, `.srt`, `.vtt` ou `.json`
- **Limpar** a transcrição
- Estatísticas: duração, número de trechos e latência média
- Processamento **100% local** com Whisper — ou nuvem opcional com Gemini, à sua escolha

## Requisitos de áudio por plataforma

| Plataforma | Opção no app | O que compartilhar |
|---|---|---|
| Google Meet (navegador) | Google Meet | Aba do Meet + "Compartilhar áudio da aba" |
| Teams (app desktop) | Teams / Zoom | Tela/janela + "Compartilhar áudio do sistema" |
| Teams (web, no navegador) | Google Meet | Aba do Teams + áudio da aba |
| Zoom (app desktop) | Teams / Zoom | Tela/janela + "Compartilhar áudio do sistema" |

## Estrutura do projeto

```
TranscriptAll/
├── index.html              # Página única (import map do onnxruntime)
├── server.js               # Servidor estático local (porta 8787)
├── package.json            # Scripts e dependências de desenvolvimento
├── css/styles.css          # Estilos
├── extension/
│   ├── manifest.json       # Manifesto MV3 da extensão do Chrome (CSP + ícones)
│   ├── background.js       # Service worker: ícone → abre o app em uma aba
│   └── icons/              # Ícones PNG (16/48/128)
├── js/
│   ├── main.js             # Orquestrador da UI
│   ├── capture.js          # getDisplayMedia (aba × sistema) + AudioContext 16 kHz
│   ├── worklet.js          # AudioWorklet: blocos de 1600 amostras
│   ├── vad.js              # Detector de voz (VAD) e segmentação de trechos
│   ├── transcriber.js      # Fila e backend de transcrição (Whisper local ou Gemini)
│   ├── gemini.js           # Cliente da API Gemini (chave do AI Studio, WAV/base64, erros)
│   ├── aicatalog.js        # Catálogo classificado de IAs para resumos (OpenRouter/Gemini/OpenCode)
│   ├── llm.js              # Cliente de IA de texto (chat/completions + generateContent, erros PT-BR)
│   ├── recorder.js         # Gravação do vídeo da chamada (MediaRecorder, formatos detectados)
│   ├── transcript.js       # Armazenamento do texto e exportações
│   ├── audiofile.js        # Áudio gravado: decodificação e alimentação com controle de fila
│   ├── m4adecoder.js       # Plano B de decodificação: MP4/M4A via WebCodecs (demuxer próprio)
│   └── demo.js             # Demonstração com a amostra local
├── vendor/                 # Bibliotecas locais (transformers.js + onnxruntime)
├── assets/sample-16k.wav   # Amostra de teste (pt-BR, ~21 s)
└── tools/
    ├── vendor.ps1              # Regenera vendor/  → npm run vendor
    ├── gen-sample.ps1          # Regenera a amostra → npm run sample
    └── package-extension.ps1   # Monta a extensão   → npm run package:ext
```

## Comandos

| Comando | O que faz |
|---|---|
| `npm start` | Sobe o servidor em `http://localhost:8787` |
| `npm run vendor` | Regenera `vendor/` a partir das devDependencies |
| `npm run sample` | Regenera `assets/sample-16k.wav` (SAPI do Windows) |
| `npm run package:ext` | Monta a extensão em `dist/extension/` + `dist/TranscriptAll-<versão>.zip` |

### Publicar uma versão

1. Atualize a versão em `package.json` **e** `extension/manifest.json` (e o
   `package-lock.json` só nas duas linhas da raiz) e adicione a entrada
   `## [x.y.z]` no `CHANGELOG.md`.
2. Commit em `main` e envie a tag — o
   [GitHub Actions](.github/workflows/release.yml) valida a versão nos três
   arquivos, empacota, extrai as notas do CHANGELOG e cria o Release com o ZIP:

   ```bash
   git tag vX.Y.Z
   git push origin main vX.Y.Z
   ```

## Como funciona por baixo (pipeline)

```
getDisplayMedia → AudioContext (16 kHz) → AudioWorklet (1600 amostras/bloco)
   → VAD por energia (pré-rolagem 240 ms · confirmação 260 ms · hangover 600 ms)
   → fila FIFO → [Whisper local (mel-spectrogram → encoder → decoder)
                  ou Gemini na nuvem (Live 1 / 3.5 Live: PCM 16 kHz → WebSocket da
                  Live API · 3.5 Transcribe: WAV → base64 → Interactions API ·
                  3.8 Flash: WAV → base64 → generateContent)] → UI
```

- **Modelos Live**: cada trecho abre uma sessão WebSocket, envia o PCM em blocos
  de 100 ms e espera o transcript final (limite da API: 10 min por sessão).

- **WebGPU** com precisão `fp16` quando a GPU suporta `shader-f16`; caso contrário `fp32`; sem WebGPU, fallback **WASM**.
- O modelo Whisper é baixado do Hugging Face e fica em **cache** (Cache API) — depois da primeira vez, funciona offline.
- No modo Gemini, cada trecho é convertido em WAV 16-bit/16 kHz, enviado em base64 para
  `generativelanguage.googleapis.com/v1beta/interactions` e o texto volta na mesma requisição
  (retentativa automática em `429`).

## Privacidade

Com o **Whisper** (padrão), o áudio **nunca sai do seu computador**: a transcrição acontece
inteiramente no navegador. Não há servidores, contas, chaves de API nem limites de uso.

Com o **Gemini** (opcional), apenas os trechos de fala vão do navegador para o Google,
autenticados pela sua chave do AI Studio — a chave fica no `localStorage` deste navegador
e você pode apagá-la a qualquer momento (limpe os dados do site).

Nos **resumos com IA** (passo 4), apenas o **texto da transcrição** é enviado ao
provedor escolhido (OpenRouter ou Google), direto do navegador — a chave correspondente
também fica só no `localStorage`. O **vídeo gravado** da chamada fica inteiramente no
seu computador (é baixado como arquivo local, nada sobe para a internet).

## Licenças

- **TranscriptAll**: MIT (ver `package.json`)
- **transformers.js** (`@huggingface/transformers`): Apache-2.0 — `vendor/transformers/LICENSE`
- **onnxruntime-web / onnxruntime-common**: MIT
- **Modelos Whisper** (`Xenova/whisper-*`): MIT

## Limitações

- O áudio do sistema exige **Chrome/Edge no Windows**; Firefox não suporta captura de áudio ao compartilhar tela e não tem WebGPU (fica bem mais lento no modo WASM).
- A latência da transcrição depende da GPU: em placas modernas costuma ficar perto de 1 s por trecho; em integradas antigas (ex.: Intel de gerações antigas) pode chegar a ~5–10 s.
- Trechos muito curtos ou falas interrompidas podem ser cortados nas pausas — comportamento esperado do VAD.
