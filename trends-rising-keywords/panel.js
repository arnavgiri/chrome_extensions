(() => {
  const panelId = 'trends-rising-keywords-panel';
  const version = chrome.runtime.getManifest().version;
  const existingPanel = document.getElementById(panelId);
  const existingVersion = existingPanel?.getAttribute('data-extension-version');
  if (existingVersion?.localeCompare(version, 'en', { numeric: true }) >= 0) return;
  existingPanel?.remove();

  const panel = document.createElement('aside');
  panel.id = panelId;
  panel.setAttribute('aria-labelledby', 'trends-rising-keywords-title');
  panel.setAttribute('data-extension-version', version);

  const title = document.createElement('h2');
  title.id = 'trends-rising-keywords-title';
  title.textContent = `Rising keywords · v${version}`;

  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const details = document.createElement('pre');
  details.className = 'trends-rising-keywords-errors';
  details.hidden = true;
  details.setAttribute('aria-label', 'Collection errors');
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
  panel.append(title, status, text, details, actions);

  let comparisonUrl;
  let request;
  let scheduled;
  const logPrefix = `[Trends Rising Keywords v${version}]`;

  function reportError(error, term, state = error.trendsState ?? describeRisingSearches()) {
    const heading = `${error.name}${term ? ` (${term})` : ''}: ${error.message}`;
    console.error(logPrefix, heading, state, error);
    const lines = Object.entries(state).map(([key, value]) => `${key}: ${value ?? '—'}`);
    details.textContent += `${details.textContent ? '\n\n' : ''}${heading}\n${lines.join('\n')}`;
    details.hidden = false;
  }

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
      }, (error, term, state) => {
        if (!controller.signal.aborted) reportError(error, term, state);
      });
      if (controller.signal.aborted) return;

      renderKeywords(result.keywords);
      const count = result.keywords.length;
      const countLabel = `${count} unique ${count === 1 ? 'keyword' : 'keywords'}`;
      retry.hidden = !result.missing.length;
      status.textContent = result.missing.length
        ? `${countLabel}. Could not read ${result.missing.join(', ')}.`
        : count ? `${countLabel} from Rising searches.` : 'Google Trends returned no rising keywords.';
      console.info(logPrefix, status.textContent);
    } catch (error) {
      if (controller.signal.aborted) return;
      reportError(error);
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
    details.textContent = '';
    details.hidden = true;
    copy.disabled = true;
    retry.hidden = true;
    status.textContent = 'Collecting Rising searches…';
    console.info(logPrefix, status.textContent);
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
    } catch (error) {
      if (text.value !== value) return;
      console.error(logPrefix, 'Clipboard write failed.', error);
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
