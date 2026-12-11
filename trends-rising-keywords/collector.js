const trendsChipSelector = '[aria-label="Select search query for commonly searched queries"] button[aria-label][aria-pressed]';
const risingTableSelector = 'table[aria-label="Rising searches"]';
const risingPaginationSelector = '[aria-live][aria-label^="Showing "]';

function risingCollectionError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

function describeRisingSearches() {
  const section = document.querySelector('#related-searches');
  const table = section?.querySelector(risingTableSelector);
  const pagination = table?.parentElement.parentElement.querySelector(risingPaginationSelector);
  const termChips = [...(section?.querySelectorAll(trendsChipSelector) ?? [])];
  const activeChip = termChips.find(chip => chip.getAttribute('aria-pressed') === 'true');
  const bounds = section?.getBoundingClientRect();
  return {
    page: location.pathname,
    readyState: document.readyState,
    sectionFound: Boolean(section),
    sectionInViewport: Boolean(bounds && bounds.bottom > 0 && bounds.top < window.innerHeight),
    termChips: termChips.length,
    selectedTerm: activeChip?.getAttribute('aria-label') ?? null,
    tableFound: Boolean(table),
    pagination: pagination?.getAttribute('aria-label') ?? null,
    tableRows: table?.rows.length ?? 0,
  };
}

async function collectRisingKeywords(signal, onKeywords, onError) {
  if (location.origin !== 'https://trends.google.com' || location.pathname !== '/explore') {
    throw risingCollectionError('EXPLORE_REQUIRED', 'Open the new Google Trends Explore page first.');
  }

  async function waitFor(read, code, message) {
    const deadline = Date.now() + 15000;
    do {
      signal.throwIfAborted();
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 80));
    } while (Date.now() < deadline);
    throw risingCollectionError(code, message);
  }

  function revealRelatedSearches(area) {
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
    const table = area?.querySelector(risingTableSelector);
    if (!table) return null;

    const container = table.parentElement.parentElement;
    const status = container.querySelector(risingPaginationSelector)?.getAttribute('aria-label');
    const pagination = status?.trim().match(/^Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)\s+rows?$/i)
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
    if (!button) throw risingCollectionError('PAGE_CONTROL_MISSING', `The ${direction} Rising searches page button is unavailable.`);
    button.click();
    return waitFor(() => {
      const updated = readCurrentPage();
      return updated && isExpected(updated) && updated;
    }, 'PAGE_TIMEOUT', `The ${direction} Rising searches page did not load.`);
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

    if (collected !== page.total) {
      throw risingCollectionError('ROW_COUNT_CHANGED', `Read ${collected} query rows, but Google Trends reports ${page.total}.`);
    }
  }

  const getSection = () => document.querySelector('#related-searches');
  const chips = () => [...(getSection()?.querySelectorAll(trendsChipSelector) ?? [])];
  const selectedChip = () => chips().find(chip => chip.getAttribute('aria-pressed') === 'true');
  const comparison = (new URLSearchParams(location.search).get('q') ?? '').includes(',');
  const revealedSections = new WeakSet();
  const restoreScroll = [];
  const findChip = term => chips().find(chip => chip.getAttribute('aria-label') === term);
  const keywords = new Set();
  const missing = [];
  let originalTerm;
  const diagnostics = () => ({ ...describeRisingSearches(), sectionReveals: restoreScroll.length });

  function readCurrentSection() {
    const section = getSection();
    const page = readPage(section);
    if (page) return page;

    // Explore can replace the entire section while resolving a comparison.
    if (section && !revealedSections.has(section) && section.getBoundingClientRect().height > 0) {
      revealedSections.add(section);
      restoreScroll.push(revealRelatedSearches(section));
    }
    return null;
  }

  function addRows(rows) {
    const previousCount = keywords.size;
    for (const row of rows) keywords.add(row.keyword);
    if (keywords.size > previousCount) onKeywords([...keywords]);
  }

  try {
    try {
      await waitFor(() => {
        const page = readCurrentSection();
        return (selectedChip() || (!comparison && !chips().length)) && page;
      }, 'RISING_TABLE_TIMEOUT', 'Google Trends did not finish loading the Rising searches table.');
    } catch (error) {
      signal.throwIfAborted();
      if (getSection()) throw error;
      if (document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) {
        throw risingCollectionError('SIGN_IN_REQUIRED', 'Sign in to Google Trends to collect Rising searches.');
      }
      throw risingCollectionError('SECTION_MISSING', 'The Associated searches section did not appear.');
    }

    originalTerm = selectedChip()?.getAttribute('aria-label');
    const terms = chips().map(chip => chip.getAttribute('aria-label'));
    for (const term of terms.length ? terms : [null]) {
      signal.throwIfAborted();
      try {
        const chip = term && await waitFor(() => findChip(term), 'TERM_CONTROL_MISSING', `The search term selector for ${term} did not appear.`);
        if (chip?.getAttribute('aria-pressed') === 'false') {
          chip.click();
          await new Promise(resolve => setTimeout(resolve, 80));
        }
        const readCurrentPage = () => {
          const page = readCurrentSection();
          if (term && findChip(term)?.getAttribute('aria-pressed') !== 'true') return null;
          return page;
        };
        const firstPage = await waitFor(readCurrentPage, 'TERM_TABLE_TIMEOUT', 'The Rising searches rows for this search did not load.');
        await collectTable(readCurrentPage, firstPage, addRows);
      } catch (error) {
        signal.throwIfAborted();
        missing.push(term ?? 'the current search');
        onError(error, term, diagnostics());
      }
    }
  } catch (error) {
    if (!signal.aborted) error.trendsState = diagnostics();
    throw error;
  } finally {
    if (!signal.aborted) {
      const originalChip = originalTerm && findChip(originalTerm);
      if (originalChip?.getAttribute('aria-pressed') === 'false') originalChip.click();
      for (const restore of restoreScroll.reverse()) restore();
    }
  }

  return { keywords: [...keywords], missing };
}
