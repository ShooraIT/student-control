/* Нажатие на значок: на странице МЭШ СПО открыть панель, иначе — открыть МЭШ СПО. */
const SPO = 'https://school.mos.ru/spo/teacher/';
chrome.action.onClicked.addListener(async tab => {
  if (!tab.url || !tab.url.startsWith('https://school.mos.ru/spo/')) {
    await chrome.tabs.create({ url: SPO + 'study-process/journal' });
    return;
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['rules.js', 'core.js', 'panel.js'] });
  } catch (e) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Не удалось открыть панель: ' + e.message + '. Обновите страницу МЭШ.' });
  }
});
