# Changelog

Todas as mudanças notáveis do TranscriptAll. O versionamento segue
[SemVer](https://semver.org/lang/pt-BR/): `MAIOR.MENOR.CORREÇÃO`.

A extensão do Chrome usa a mesma versão do repositório
(`package.json` → `extension/manifest.json` → ZIP do Release), e cada versão
vira uma tag `vX.Y.Z` que dispara o [workflow do GitHub Actions](.github/workflows/release.yml),
o qual valida a versão, empacota e publica o Release com o
`TranscriptAll-X.Y.Z.zip` e as notas extraídas deste arquivo.

## [1.2.0] — 2026-12-12

### Adicionado

- **Barra lateral de comandos** fixa à esquerda (vira barra inferior no celular),
  no estilo de apps de produtividade:
  - **Transcrição** — rola até o passo 3 (iniciar/pausar) com destaque visual;
  - **Gravações** — menu com *⏺ Gravar vídeo da chamada* (ativa a opção e leva
    ao painel) e *📁 Carregar áudio gravado* (abre o seletor de arquivo);
  - **Insights** — menu com atalhos para 📝 Resumo executivo, 🧭 Analítico ·
    governança, ❓ Sugestão de perguntas e 🌐 Análise do tema (disparam a tarefa
    no passo 4);
  - **Ajustes** — botão de engrenagem que abre o modal de **Configurações gerais**;
  - destaque automático do item ativo conforme a rolagem (IntersectionObserver).
- **🌐 Análise do tema** como nova tarefa de IA no passo 4: contexto, argumentos e
  posições, evidências citadas, divergências e conclusões vs. pendências.
- **Configurações gerais** (modal): idioma da reunião (agora persistido em
  `transcriptall.lang`), gravar vídeo por padrão e formato do vídeo (sincronizados
  com o passo 3), apagar chaves e preferências salvas, e *Sobre* com a versão
  lida do manifest.

## [1.1.1] — 2026-12-12

### Adicionado

- **Workflow do GitHub Actions** (`.github/workflows/release.yml`): ao enviar uma
  tag `vX.Y.Z`, o Actions valida a versão (`package.json`, `extension/manifest.json`
  e entrada no CHANGELOG), empacota a extensão, extrai as notas do CHANGELOG e
  cria o Release com o `TranscriptAll-X.Y.Z.zip` — sem passos manuais.

## [1.1.0] — 2026-12-12

### Adicionado

- **Modelos Gemini Live (streaming via WebSocket)** no seletor de transcrição:
  `Gemini Transcribe Live 1` (padrão do grupo, sem cota diária no plano free) e
  `Gemini 3.5 Transcribe Live` — cliente próprio em `js/gemini-live.js`
  (setup → blocos de PCM de 100 ms → `audioStreamEnd` → transcript final).
- **Gemini 3.8 Flash** como modelo de transcrição (rota `generateContent` com o
  áudio embutido).
- **Análise crítica de governança e controles** (Passo 4 · IA): insights de
  auditoria interna — o que ficou claro, lacunas, sinais de risco, controles
  ausentes/frágeis e tensões, cada um citando o trecho que o sustenta.
- **Perguntas de auditoria interna** (Passo 4 · IA): 12–15 perguntas de
  aprofundamento em quatro eixos — mapeamento de processos, riscos, controles e
  governança — com justificativa ligada à conversa.
- Aviso amigável ao colar chave do OpenRouter (`sk-or-…`) no painel Gemini.
- Diagnóstico detalhado em caso de timeout na Live API (setup, blocos,
  mensagens recebidas, RMS do áudio) no próprio erro e no console
  (`[TranscriptAll][live]`).

### Corrigido

- **CORS na transcrição Gemini**: header `Api-Revision` fora do
  `Access-Control-Allow-Headers` do Google derrubava o preflight
  (`TypeError: Failed to fetch` / "Sem conexão").
- **Status "nuvem (Google)" após voltar ao Whisper** com pipe reutilizado
  (`pipeDevice` agora é salvo e reativado).
- **Gravação MP4**: codec `avc1` → `avc3`, eliminando o erro
  *"codec description is not supposed to change during the entire recording"*
  na página de erros da extensão quando a captura muda de resolução.
- **Live API**: envio do áudio com espaçamento (≈5× o tempo real) em vez de
  rajada; acúmulo dos segmentos finais (modo VERBATIM) em vez de sobrescrever;
  fechamento normal do servidor (1000/1001) resolve com o texto em vez de
  gerar erro; timer de carência de 1,5 s para `turnComplete` que não chega;
  prazo dinâmico (20 s + 2× a duração, teto 120 s) em vez de 30 s fixos;
  erros em formato `google.rpc` de topo tratados.

## [1.0.0] — 2026-12-12

Versão inicial.

- Transcrição ao vivo de reuniões (Google Meet, Teams, Zoom) e de arquivo
  gravado, com **Whisper local** (WebGPU/WASM, sem custo, sem nuvem) e
  opção **Gemini na nuvem** (3.5 Transcribe) com chave gratuita do AI Studio.
- VAD por energia com pré-rolagem e hangover; fila FIFO; latência média.
- Passo 4 com IA de texto (OpenRouter grátis / Gemini): resumo executivo,
  pontos-chave, ações e tarefas, ata — e pedido personalizado.
- Gravação da chamada em MP4/WebM baixada ao parar.
- Exportação em .txt, .srt, .vtt e .json; cópia e limpeza.
- Extensão do Chrome MV3 (CSP estrita, instalação manual via Release) e
  servidor local `node server.js`.
- Correções de estabilidade: eliminação de `blob:` do CSP (WASM importado
  direto) e README com links do repo público.

[1.2.0]: https://github.com/rloborj/TranscriptAll-App/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/rloborj/TranscriptAll-App/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/rloborj/TranscriptAll-App/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/rloborj/TranscriptAll-App/releases/tag/v1.0.0
