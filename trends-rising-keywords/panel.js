(() => {
  const panelId = 'trends-rising-keywords-panel';
  if (document.getElementById(panelId)) return;

  const panel = document.createElement('aside');
  panel.id = panelId;
  panel.setAttribute('aria-labelledby', 'trends-rising-keywords-title');

  const title = document.createElement('h2');
  title.id = 'trends-rising-keywords-title';
  title.textContent = 'Rising keywords';

  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const text = document.createElement('textarea');
  text.readOnly = true;
  text.spellcheck = false;
  text.setAttribute('aria-label', 'Rising keywords, one per line');

  const actions = document.createElement('div');
  actions.className = 'trends-rising-keywords-actions';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Retry';
  retry.hidden = true;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy keywords';
  copy.className = 'trends-rising-keywords-copy';
  copy.disabled = true;
  actions.append(retry, copy);
  panel.append(title, status, text, actions);

  let comparisonUrl;
  let request;
  let scheduled;

  function renderKeywords(keywords) {
    text.value = keywords.join('\n');
    copy.disabled = !keywords.length;
  }

  async function collect(controller) {
    try {
      const result = await collectRisingKeywords(controller.signal, keywords => {
        if (controller.signal.aborted) return;
        renderKeywords(keywords);
        status.textContent = `Collecting Rising searches… ${keywords.length} found.`;
      });
      if (controller.signal.aborted) return;
      if (result.error) throw new Error(result.error);

      renderKeywords(result.keywords);
      const count = result.keywords.length;
      const countLabel = `${count} unique ${count === 1 ? 'keyword' : 'keywords'}`;
      retry.hidden = !result.missing.length;
      status.textContent = result.missing.length
        ? `${countLabel}. Could not read ${result.missing.join(', ')}.`
        : count ? `${countLabel} from Rising searches.` : 'Google Trends returned no rising keywords.';
    } catch (error) {
      if (controller.signal.aborted) return;
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  function startCollection(delay) {
    clearTimeout(scheduled);
    request?.abort();
    const controller = new AbortController();
    request = controller;
    text.value = '';
    copy.disabled = true;
    retry.hidden = true;
    status.textContent = 'Collecting Rising searches…';
    scheduled = setTimeout(() => void collect(controller), delay);
  }

  function syncPage() {
    const url = location.pathname === '/explore' ? location.pathname + location.search : null;
    if (url === comparisonUrl) return;

    const firstPageLoad = comparisonUrl === undefined;
    comparisonUrl = url;
    if (url) {
      if (!panel.isConnected) document.body.append(panel);
      startCollection(firstPageLoad ? 0 : 300);
    } else {
      clearTimeout(scheduled);
      request?.abort();
      panel.remove();
    }
  }

  copy.addEventListener('click', async () => {
    const value = text.value;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (text.value !== value) return;
      const count = value.split('\n').length;
      status.textContent = `Copied ${count} ${count === 1 ? 'keyword' : 'keywords'}.`;
    } catch {
      if (text.value !== value) return;
      text.focus();
      text.select();
      status.textContent = 'Keywords selected. Press Ctrl+C or ⌘C to copy.';
    }
  });
  retry.addEventListener('click', () => startCollection(0));

  window.navigation?.addEventListener('currententrychange', syncPage);
  window.addEventListener('popstate', syncPage);
  new MutationObserver(syncPage).observe(document.body, { childList: true, subtree: true });
  syncPage();
})();
