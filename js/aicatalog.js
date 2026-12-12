/**
 * TranscriptAll — Catálogo de IAs para resumos, análises e documentos.
 *
 * Lista classificada de modelos de texto (chamáveis direto do navegador)
 * para gerar resumos, pontos-chave, listas de ações e atas a partir da
 * transcrição. As opções grátis vêm primeiro; depois, modelos muito
 * baratos (centavos por milhão de tokens) e o Google Gemini.
 *
 * Os IDs dos modelos vêm do catálogo do OpenCode (tools.opencode.models,
 * dez/2026) e das docs dos provedores. Só entram provedores que o
 * navegador consegue acessar (CORS testado): OpenRouter e Google AI Studio.
 * (NVIDIA NIM, Cloudflare e Groq bloqueiam chamadas do navegador.)
 *
 * Chaves: uma chave gratuita do OpenRouter libera todos os modelos
 * OpenRouter da lista; o Gemini reaproveita a chave do AI Studio já
 * usada na transcrição.
 */

/** Provedores chamáveis do navegador. */
export const PROVIDERS = {
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    keyHint: 'sk-or-…',
    storageKey: 'transcriptall.ai-key.openrouter',
    keyHelp:
      'Chave <strong>grátis</strong>: crie em ' +
      '<a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a> ' +
      '(login com GitHub ou Google). Uma chave só já libera todos os modelos OpenRouter da lista — ' +
      'os modelos “grátis” não consomem créditos.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google AI Studio',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    keyUrl: 'https://aistudio.google.com/apikeys',
    keyHint: 'AIza…',
    storageKey: 'transcriptall.gemini-key',
    keyHelp:
      'Reaproveita a <strong>mesma chave gratuita</strong> do AI Studio usada na transcrição ' +
      '(passo 2). Crie em ' +
      '<a href="https://aistudio.google.com/apikeys" target="_blank" rel="noopener">aistudio.google.com/apikeys</a>.',
  },
};

/** Grupos da lista (nesta ordem no seletor). */
export const AI_GROUPS = [
  { key: 'free', label: 'Grátis · melhor avaliação para resumos e documentos' },
  { key: 'cheap', label: 'Muito baratas · centavos por uso' },
  { key: 'gemini', label: 'Google Gemini · chave do AI Studio (grátis no plano free)' },
  { key: 'opencode', label: 'OpenCode · grátis apenas dentro do app OpenCode' },
];

/** Modelo usado quando o usuário ainda não escolheu. */
export const DEFAULT_AI_MODEL = 'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free';

/**
 * Modelos da lista.
 *  - id:     valor da <option> (provedor/modelo);
 *  - group:  chave do grupo; rank: ordem dentro do grupo;
 *  - tag:    preço resumido ('grátis', 'US$ …');
 *  - note:   por que está na lista (exibido no hint).
 * Modelos com disabled: true são informativos (só funcionam no app OpenCode).
 */
export const AI_MODELS = [
  // ---------------------------------------------------------------- GRÁTIS
  {
    id: 'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
    provider: 'openrouter',
    model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra 550B',
    group: 'free',
    rank: 1,
    tag: 'grátis',
    note: 'Modelo de 550B da NVIDIA — o mais forte entre os gratuitos; excelente para resumos longos e documentos.',
  },
  {
    id: 'openrouter/google/gemma-4-31b-it:free',
    provider: 'openrouter',
    model: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B',
    group: 'free',
    rank: 2,
    tag: 'grátis',
    note: 'Modelo Gemma do Google — ótimo custo-benefício em português para resumo e análise.',
  },
  {
    id: 'openrouter/nvidia/nemotron-3.5-super-vl:free',
    provider: 'openrouter',
    model: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'Nemotron 3.5 Super VL',
    group: 'free',
    rank: 3,
    tag: 'grátis',
    note: 'Multimodal: entende imagens junto do texto (útil para documentos com prints e figuras).',
  },
  {
    id: 'openrouter/nvidia/nemotron-3.5-lightning:free',
    provider: 'openrouter',
    model: 'nvidia/nemotron-3.5-lightning:free',
    name: 'Nemotron 3.5 Lightning',
    group: 'free',
    rank: 4,
    tag: 'grátis',
    note: 'Muito rápido (30B) — bom para resumos rápidos com resposta em segundos.',
  },
  {
    id: 'openrouter/google/gemma-4-26b-a4b-it:free',
    provider: 'openrouter',
    model: 'google/gemma-4-26b-a4b-it:free',
    name: 'Gemma 4 26B A4B',
    group: 'free',
    rank: 5,
    tag: 'grátis',
    note: 'Gemma 4 menor e eficiente — resposta rápida com qualidade sólida.',
  },
  {
    id: 'openrouter/meta/muse-ember-1.1:free',
    provider: 'openrouter',
    model: 'meta/muse-ember-1.1:free',
    name: 'Muse Ember 1.1',
    group: 'free',
    rank: 6,
    tag: 'grátis',
    note: 'Modelo do catálogo do OpenCode, também gratuito no OpenRouter.',
  },
  {
    id: 'openrouter/recursive/flint-v1.1:free',
    provider: 'openrouter',
    model: 'recursive/flint-v1.1:free',
    name: 'Flint 1.1',
    group: 'free',
    rank: 7,
    tag: 'grátis',
    note: 'Modelo leve do catálogo do OpenCode, gratuito no OpenRouter.',
  },
  {
    id: 'openrouter/openrouter/free',
    provider: 'openrouter',
    model: 'openrouter/free',
    name: 'Free Models Router',
    group: 'free',
    rank: 8,
    tag: 'grátis',
    note: 'O próprio OpenRouter escolhe sozinho um modelo gratuito disponível na hora.',
  },
  {
    id: 'openrouter/liquid/lfm-3-1.7b:free',
    provider: 'openrouter',
    model: 'liquid/lfm-3-1.7b:free',
    name: 'LFM3 1.7B',
    group: 'free',
    rank: 9,
    tag: 'grátis',
    note: 'Bem leve e instantâneo — respostas simples; use para testes rápidos.',
  },

  // -------------------------------------------------------------- BARATAS
  {
    id: 'openrouter/z-ai/glm-4.7-flash',
    provider: 'openrouter',
    model: 'z-ai/glm-4.7-flash',
    name: 'GLM-4.7 Flash',
    group: 'cheap',
    rank: 1,
    tag: 'US$ 0,06/M tokens',
    note: 'GLM-4.7 Flash (Zhipu) — rápido e forte em português; custo praticamente simbólico.',
  },
  {
    id: 'openrouter/deepseek/deepseek-v4.1-flash',
    provider: 'openrouter',
    model: 'deepseek/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    group: 'cheap',
    rank: 2,
    tag: 'US$ 0,045/M tokens',
    note: 'DeepSeek Flash — excelente em raciocínio e texto corrido pelo menor preço da lista.',
  },
  {
    id: 'openrouter/z-ai/glm-5.3-flash',
    provider: 'openrouter',
    model: 'z-ai/glm-5.3-flash',
    name: 'GLM-5.3 Flash',
    group: 'cheap',
    rank: 3,
    tag: 'US$ 0,105/M tokens',
    note: 'GLM mais novo (5.3) — qualidade acima do 4.7 Flash ainda a centavos.',
  },
  {
    id: 'openrouter/deepseek/deepseek-v4-flash',
    provider: 'openrouter',
    model: 'deepseek/deepseek-v4-flash',
    name: 'DeepSeek V4 Flash',
    group: 'cheap',
    rank: 4,
    tag: 'US$ 0,09/M tokens',
    note: 'DeepSeek V4 Flash — equilíbrio entre custo e qualidade para documentos.',
  },

  // -------------------------------------------------------------- GEMINI
  {
    id: 'gemini/gemini-3.8-flash',
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    group: 'gemini',
    rank: 1,
    tag: 'grátis no plano free',
    note: 'Modelo estável da Google — equilíbrio entre qualidade e velocidade, com cota gratuita no AI Studio.',
  },
  {
    id: 'gemini/gemini-3.5-flash-lite',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    group: 'gemini',
    rank: 2,
    tag: 'grátis no plano free',
    note: 'O mais rápido dos Gemini — respostas rápidas com consumo mínimo de cota.',
  },

  // ------------------------------------------- OPENCODE (só no app deles)
  {
    id: 'opencode/deepseek-v4.1-flash-free',
    name: 'DeepSeek V4.1 Flash Free',
    group: 'opencode',
    rank: 1,
    disabled: true,
    note: 'Grátis no app do OpenCode; a API dele recusa outros clientes (HTTP 403) — use o DeepSeek do OpenRouter acima.',
  },
  {
    id: 'opencode/nemotron-3.5-lightning-free',
    name: 'Nemotron 3.5 Lightning Free',
    group: 'opencode',
    rank: 2,
    disabled: true,
    note: 'Grátis no app do OpenCode — equivalente gratuito no OpenRouter (Nemotron 3.5 Lightning).',
  },
  {
    id: 'opencode/mimo-v2.6-flash-free',
    name: 'MiMo V2.6 Flash Free',
    group: 'opencode',
    rank: 3,
    disabled: true,
    note: 'Modelo gratuito do catálogo do OpenCode, disponível apenas dentro do app deles.',
  },
  {
    id: 'opencode/muse-ember-1.1-free',
    name: 'Muse Ember 1.1 Free',
    group: 'opencode',
    rank: 4,
    disabled: true,
    note: 'Grátis no app do OpenCode — a mesma família está grátis no OpenRouter (Muse Ember 1.1).',
  },
];

/** Procura um modelo pelo id da <option>. */
export function findAiModel(id) {
  return AI_MODELS.find((m) => m.id === id) || null;
}
