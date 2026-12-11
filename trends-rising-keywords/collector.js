async function collectRisingKeywords(signal, onKeywords) {
  if (location.origin !== 'https://trends.google.com' || location.pathname !== '/explore') {
    return { error: 'Open the new Google Trends Explore page first.' };
  }

  const chipSelector = '[aria-label="Select search query for commonly searched queries"] button[aria-label][aria-pressed]';

  async function waitFor(read) {
    const deadline = Date.now() + 15000;
    do {
      signal.throwIfAborted();
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 80));
    } while (Date.now() < deadline);
    throw new Error('Google Trends did not finish loading the query rows.');
  }

  function revealRelatedSearches(area) {
    const { top, bottom } = area.getBoundingClientRect();
    if (top < window.innerHeight && bottom > 0) return;

    const positions = [];
    for (let parent = area.parentElement; parent; parent = parent.parentElement) {
      positions.push({ element: parent, left: parent.scrollLeft, top: parent.scrollTop });
    }

    // Explore initializes Associated searches only when the section enters the viewport.
    area.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const moved = positions.flatMap(position => {
      const { scrollLeft, scrollTop } = position.element;
      return scrollLeft === position.left && scrollTop === position.top
        ? []
        : [{ ...position, scrollLeft, scrollTop }];
    });

    return () => {
      for (const { element, left, top, scrollLeft, scrollTop } of moved) {
        if (element.scrollLeft === scrollLeft && element.scrollTop === scrollTop) {
          element.scrollTo({ left, top, behavior: 'instant' });
        }
      }
    };
  }

  function readPage(area) {
    const table = area.querySelector('table[aria-label="Rising searches"]');
    if (!table) return null;

    const container = table.parentElement.parentElement;
    const status = container.querySelector('[aria-live][aria-label^="Showing "]')?.getAttribute('aria-label');
    const pagination = status?.match(/^Showing (\d+) to (\d+) of (\d+) rows?$/)
      ?? container.innerText.match(/(\d+)\s*[–-]\s*(\d+)\s+of\s+(\d+)/);
    if (!pagination) return null;

    const [start, end, total] = pagination.slice(1).map(Number);
    const rows = [...table.rows].flatMap(row => {
      const [rankCell, queryCell] = row.cells;
      const rank = rankCell?.textContent.trim();
      const keyword = queryCell?.textContent.trim();
      return /^\d+$/.test(rank ?? '') && keyword ? [{ rank: Number(rank), keyword }] : [];
    });

    if (rows.length !== (total === 0 ? 0 : end - start + 1)) return null;
    if (rows.some((row, index) => row.rank !== start + index)) return null;
    return { start, end, total, rows, container };
  }

  async function changePage(readCurrentPage, page, direction, isExpected) {
    signal.throwIfAborted();
    const button = page.container.querySelector(`button[aria-label="Go to ${direction} page"]:enabled`);
    if (!button) throw new Error('A query page was unavailable.');
    button.click();
    return waitFor(() => {
      const updated = readCurrentPage();
      return updated && isExpected(updated) && updated;
    });
  }

  async function collectTable(readCurrentPage, page, addRows) {
    while (page.start > 1) {
      const previousStart = page.start;
      page = await changePage(readCurrentPage, page, 'previous', updated => updated.start < previousStart);
    }

    addRows(page.rows);
    let collected = page.rows.length;
    while (page.end < page.total) {
      page = await changePage(readCurrentPage, page, 'next', updated => updated.start === collected + 1);
      addRows(page.rows);
      collected += page.rows.length;
    }

    if (collected !== page.total) throw new Error('The total number of queries changed during collection.');
  }

  let area;
  try {
    area = await waitFor(() => document.querySelector('#related-searches'));
  } catch {
    signal.throwIfAborted();
    if (document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) {
      return { error: 'Sign in to Google Trends to collect Rising searches.' };
    }
    return { error: 'Associated searches did not load. Open a comparison and try again.' };
  }

  const chips = () => [...area.querySelectorAll(chipSelector)];
  const selectedChip = () => chips().find(chip => chip.getAttribute('aria-pressed') === 'true');
  const readyPage = () => (selectedChip() || !chips().length) && readPage(area);
  const restoreScroll = readyPage() ? undefined : revealRelatedSearches(area);
  const findChip = term => chips().find(chip => chip.getAttribute('aria-label') === term);
  const keywords = new Set();
  const missing = [];
  let originalTerm;

  function addRows(rows) {
    const previousCount = keywords.size;
    for (const row of rows) keywords.add(row.keyword);
    if (keywords.size > previousCount) onKeywords([...keywords]);
  }

  try {
    try {
      await waitFor(readyPage);
    } catch {
      signal.throwIfAborted();
      return { error: 'Rising searches did not load. Check that Associated searches is available, then retry.' };
    }

    originalTerm = selectedChip()?.getAttribute('aria-label');
    const terms = chips().map(chip => chip.getAttribute('aria-label'));
    for (const term of terms.length ? terms : [null]) {
      signal.throwIfAborted();
      try {
        const chip = term && findChip(term);
        if (chip?.getAttribute('aria-pressed') === 'false') {
          chip.click();
          await new Promise(resolve => setTimeout(resolve, 80));
        }
        const readCurrentPage = () => {
          if (term && findChip(term)?.getAttribute('aria-pressed') !== 'true') return null;
          return readPage(area);
        };
        const firstPage = await waitFor(readCurrentPage);
        await collectTable(readCurrentPage, firstPage, addRows);
      } catch {
        signal.throwIfAborted();
        missing.push(term ?? 'the current search');
      }
    }
  } finally {
    if (!signal.aborted) {
      const originalChip = originalTerm && findChip(originalTerm);
      if (originalChip?.getAttribute('aria-pressed') === 'false') originalChip.click();
      restoreScroll?.();
    }
  }

  return { keywords: [...keywords], missing };
}
