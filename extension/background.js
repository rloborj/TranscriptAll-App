/**
 * TranscriptAll — service worker da extensão (MV3).
 *
 * Clicar no ícone abre o app em uma aba (reutiliza a aba já aberta, se houver).
 * Não requer nenhuma permissão no manifesto.
 */

const APP_PATH = 'index.html';

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL(APP_PATH);
  try {
    // Reutiliza a aba do app quando já está aberta (a consulta da própria
    // origem da extensão não exige permissão "tabs").
    const existing = await chrome.tabs.query({ url });
    const tab = existing[0];
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return;
    }
  } catch {
    /* segue e abre uma aba nova */
  }
  chrome.tabs.create({ url });
});
