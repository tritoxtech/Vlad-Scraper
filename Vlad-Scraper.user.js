// ==UserScript==
// @name         Tritox - Sales Pipeline All Accounts Export
// @namespace    https://tritoxtechnologies.com/
// @version      1.3.6
// @description  Collect New-stage leads, addresses and emails from selected Jordan Smith filters.
// @match        https://app.agencyzoom.com/referral/pipeline*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  if (window.top !== window.self) return;

  const REQUIRED_WORKFLOW_ID = '18913';
  const ACCOUNTS = [
    { filter: 'Jordan Smith 3',  account: 'Baburaj' },
    { filter: 'Jordan Smith 5',  account: 'Saravanan' },
    { filter: 'Jordan Smith 11', account: 'Swathi' },
    { filter: 'Jordan Smith 14', account: 'Jeevanandham' },
    { filter: 'Jordan Smith 16', account: 'Kaviyarasu' },
    { filter: 'Jordan Smith 17', account: 'Parthiparaj' }
  ];

  if (!location.pathname.startsWith('/referral/pipeline')) return;
  if (document.getElementById('tritox-sales-export-panel')) return;

  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function workflowIsCorrect() {
    return new URLSearchParams(location.search).get('workflowId') === REQUIRED_WORKFLOW_ID;
  }

  function getNewColumn() {
    const columns = [...document.querySelectorAll('.dd-column')];
    return columns.find((col) => clean(col.querySelector('.dd-header h2')?.textContent).toLowerCase() === 'new') || null;
  }

  function arrowAvailable(column, direction) {
    const arrow = column?.querySelector(`.dd-pagination a.${direction}.paging`);
    return !!arrow && !arrow.classList.contains('inactive') &&
      arrow.getAttribute('aria-disabled') !== 'true';
  }

  function pageInfo(column = getNewColumn()) {
    if (!column) return null;
    const text = clean(column.querySelector('.dd-pagination span')?.textContent);
    const m = text.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (m && Number(m[1]) > 0 && Number(m[2]) > 0)
      return { page: Number(m[1]), pages: Number(m[2]) };
    // AgencyZoom can omit pagination entirely for a single or empty page.
    if (!arrowAvailable(column, 'prev') && !arrowAvailable(column, 'next'))
      return { page: 1, pages: 1 };
    return null;
  }

  function cardRows(column = getNewColumn()) {
    if (!column) return [];
    return [...column.querySelectorAll('.dd-cards .dd-card')]
      .map((card) => {
        const name = clean(card.querySelector('a.customer')?.textContent);
        const id = clean(card.dataset.id || card.querySelector('a.customer')?.getAttribute('rel'));
        const href = card.querySelector('a.customer')?.getAttribute('href') || '';
        return { id, name, href };
      })
      .filter((x) => x.name);
  }

  function pageSignature(column = getNewColumn()) {
    if (!column) return '';
    const info = pageInfo(column);
    const ids = cardRows(column).map((x) => x.id || x.name).join('|');
    return `${info?.page ?? '?'}:${info?.pages ?? '?'}:${ids}`;
  }

  async function waitFor(condition, timeout = 30000, interval = 200, message = 'Timed out waiting for AgencyZoom.') {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (stopped) throw new Error('Stopped by user.');
      try {
        const value = condition();
        if (value) return value;
      } catch (_) {}
      await pause(interval);
    }
    throw new Error(message);
  }

  async function waitForFilterLoaded(filterName) {
    let signature = '', stableSince = Date.now();
    const started = Date.now();
    await waitFor(() => {
      if (clean(document.querySelector('#currentPipelineFilter .editing_filter_name')?.textContent) !== filterName) return false;
      const col = getNewColumn();
      if (!col || !pageInfo(col) || columnBusy(col)) {
        stableSince = Date.now(); return false;
      }
      const info = pageInfo(col);
      const countText = clean(col.querySelector('.dd-header-counter h4')?.textContent).replace(/,/g, '');
      const nonemptyStage = /^\d+$/.test(countText) && Number(countText) > 0;
      // An invalid inherited page must be allowed through so we can navigate back.
      // A valid page in a nonempty stage must load its cards before collection.
      if (info.page <= info.pages && nonemptyStage && !cardRows(col).length) {
        stableSince = Date.now(); return false;
      }
      const sig = pageSignature(col);
      if (sig !== signature) { signature = sig; stableSince = Date.now(); }
      // Identical cards (including two empty accounts) are valid after switching.
      return Date.now() - started >= 1800 && Date.now() - stableSince >= 1200;
    }, 30000, 200, `The New column did not finish loading for ${filterName}.`);
  }

  async function selectFilter(filterName) {
    const current = clean(document.querySelector('#currentPipelineFilter .editing_filter_name')?.textContent);
    if (current === filterName) {
      await waitForFilterLoaded(filterName);
      return;
    }

    const button = document.querySelector('#leadsDropdown');
    if (!button) throw new Error('Saved-filter dropdown was not found.');
    button.click();
    await pause(250);

    const items = [...document.querySelectorAll('#currentPipelineFilter a.saved-query-item')];
    const target = items.find((a) => clean(a.textContent) === filterName);
    if (!target) throw new Error(`Saved filter "${filterName}" was not found.`);

    target.click();
    await waitForFilterLoaded(filterName);
  }

  function columnBusy(col) {
    if (!col) return true;
    return col.getAttribute('aria-busy') === 'true' ||
      [...col.querySelectorAll('[aria-busy="true"], .loading-overlay, .spinner-border, .spinner-grow')]
        .some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  }

  async function clickPageArrow(direction, navigationOnly = false) {
    const col = getNewColumn();
    const before = pageInfo(col);
    if (!col || !before) throw Error('New column pagination was not found.');
    if (!arrowAvailable(col, direction)) return false;
    const filter = clean(document.querySelector('#currentPipelineFilter .editing_filter_name')?.textContent);
    const cardsKey = column => cardRows(column).map(row => row.id || row.name).join('|');
    const oldCards = cardsKey(col);
    const step = direction === 'next' ? 1 : -1;
    let clickedAt = Date.now(), retries = 0, stableKey = '', stableSince = Date.now();
    let sawChange = false;
    col.querySelector(`.dd-pagination a.${direction}.paging`).click();
    while (Date.now() - clickedAt < 60000) {
      if (stopped) throw Error('Stopped by user.');
      if (!workflowIsCorrect() || clean(document.querySelector('#currentPipelineFilter .editing_filter_name')?.textContent) !== filter)
        throw Error('Pipeline or filter changed during pagination. Restore it and click Resume.');
      const current = getNewColumn(), info = pageInfo(current);
      if (current && info) {
        const cards = cardsKey(current);
        const busy = columnBusy(current);
        if (info.page !== before.page || cards !== oldCards || busy) sawChange = true;
        // Never accept an accidental double page advance and silently skip leads.
        const expected = Math.max(1, Math.min(before.page + step, info.pages));
        if (!navigationOnly && (info.page > before.page + 1 || (direction === 'prev' && info.page < before.page - 1 && info.page !== info.pages)))
          throw Error('Pagination jumped more than one page. Rows retained; click Resume to return to the saved page.');
        const recoveryStep = navigationOnly && direction === 'prev' && info.page < before.page;
        const moved = recoveryStep || (info.page === expected && (info.page !== before.page || info.pages < before.pages));
        // Page labels can update before cards. Wait for the cards as well.
        if (moved && (navigationOnly || cards !== oldCards) && !busy) {
          const key = `${info.page}:${cards}`;
          if (key !== stableKey) { stableKey = key; stableSince = Date.now(); }
          if (Date.now() - stableSince >= 1200) return true;
        } else { stableKey = ''; stableSince = Date.now(); }
        // Retry only an unchanged, idle page, once. A page that has started
        // changing receives more time, not another click.
        if (!sawChange && !busy && retries === 0 && Date.now() - clickedAt >= 30000 &&
            info.page === before.page && cards === oldCards && arrowAvailable(current, direction)) {
          retries++;
          setStatus('Page click did not take effect. Retrying once; collected rows are safe…');
          current.querySelector(`.dd-pagination a.${direction}.paging`).click();
        }
      }
      await pause(200);
    }
    throw Error('New-stage page did not settle after 60 seconds. Rows retained; click Resume to retry from the saved page.');
  }

  async function scrapeCurrentFilter(accountCfg, globalMap) {
    await selectFilter(accountCfg.filter);
    if (!checkpoint.scan) {
      const initial = pageInfo();
      if (!initial) throw Error('Could not read the current page.');
      checkpoint.scan = {
        page: 1, phase: 0, steps: 0, local: new Map(),
        directions: ['next']
      };
    }
    const scan = checkpoint.scan;
    // A stopped pagination request may have completed. Restore the checkpoint
    // page before resuming; previously completed contacts are never fetched again.
    let seekSteps = 0;
    while (true) {
      if (stopped) throw Error('Stopped by user.');
      const info = pageInfo();
      if (!info) throw Error('Could not read pagination while resuming.');
      const target = Math.min(scan.page, info.pages);
      if (info.page === target) break;
      setStatus(`${accountCfg.filter}: moving to ${scan.local.size ? 'saved page ' + target : 'page 1 before collection'} (${info.page}/${info.pages})…`);
      if (++seekSteps > 1000 || !await clickPageArrow(info.page < target ? 'next' : 'prev', true))
        throw Error('Could not return to the saved page. Keep this pipeline open and try Resume.');
    }
    // Navigation can pass blank inherited pages (for example 6/4 -> 5/4).
    // Before reading anything, require the destination's cards to finish loading.
    await waitForFilterLoaded(accountCfg.filter);
    // Include unfinished contacts even if a lead has since left the visible page.
    await enrichContacts([...scan.local.values()].filter(row => row.contactState === 'pending'), accountCfg.account + ' · resuming');
    for (; scan.phase < scan.directions.length; scan.phase++) {
      const direction = scan.directions[scan.phase];
      while (true) {
        if (stopped) throw Error('Stopped by user.');
        const col = await waitFor(() => getNewColumn(), 20000, 200, 'New column disappeared.');
        const info = pageInfo(col);
        if (!info) throw Error('Could not read pagination.');
        scan.page = info.page;
        const newLeads = [];
        cardRows(col).forEach((lead, index) => {
          const key = lead.id ? `${accountCfg.filter}:${lead.id}` : `${accountCfg.filter}:name:${lead.name}`;
          if (!scan.local.has(key)) {
            const row = {...lead, account:accountCfg.account, page:info.page, index, contactState:'pending'};
            scan.local.set(key, row);
            globalMap.set(key, row);
            newLeads.push(row);
          }
        });
        refreshExport();
        await enrichContacts(newLeads, `${accountCfg.account} · page ${info.page}/${info.pages}`);
        if (stopped) throw Error('Stopped by user.');
        if (!arrowAvailable(getNewColumn(), direction)) break;
        if (++scan.steps > 1000) throw Error('Page navigation limit reached.');
        if (!await clickPageArrow(direction)) break;
      }
    }
    return scan.local.size;
  }


  function readContact(doc) {
    const email = doc.querySelector('#customerreferral-email');
    const street = doc.querySelector('#customerreferral-address1');
    if (!email || !street) return null;
    const value = (selector) => clean(doc.querySelector(selector)?.value);
    const state = doc.querySelector('select#state');
    const stateText = state && state.value ? clean(state.selectedOptions?.[0]?.textContent || state.value) : '';
    const line2Label = [...doc.querySelectorAll('label')].find(el =>
      /^street address\s*2$/i.test(clean(el.textContent)));
    const line2 = line2Label?.htmlFor ? clean(doc.getElementById(line2Label.htmlFor)?.value) : '';
    return {
      email: clean(email.value),
      address: [clean(street.value), line2, value('#customerreferral-city'), stateText,
        value('#customerreferral-zip')].filter(Boolean).join(', ')
    };
  }

  function detailURL(lead) {
    let id = clean(lead.id);
    if (!/^\d+$/.test(id) && lead.href) {
      const link = new URL(lead.href, location.origin);
      if (link.origin === location.origin) id = link.searchParams.get('id') || '';
    }
    if (!/^\d+$/.test(id)) throw new Error('No numeric lead ID on card.');
    const url = new URL('/referral/detail-tab', location.origin);
    url.searchParams.set('id', id);
    return url.href;
  }

  async function loadContact(lead) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const stopPoll = setInterval(() => { if (stopped) controller.abort(); }, 150);
    try {
      const response = await fetch(detailURL(lead), {
        method: 'GET', credentials: 'same-origin', signal: controller.signal,
        headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'text/html' }
      });
      if (!response.ok) throw new Error(`Detail request returned HTTP ${response.status}.`);
      const contact = readContact(new DOMParser().parseFromString(await response.text(), 'text/html'));
      if (!contact) throw new Error('Detail response did not contain address/email fields.');
      return contact;
    } catch (err) {
      if (stopped) throw new Error('Stopped by user.');
      if (err.name === 'AbortError') throw new Error('Detail request timed out after 10 seconds.');
      throw err;
    } finally { clearTimeout(timer); clearInterval(stopPoll); }
  }

  async function enrichContacts(leads, label = '') {
    for (let offset = 0; offset < leads.length; offset += 3) {
      if (stopped) throw new Error('Stopped by user.');
      const batch = leads.slice(offset, offset + 3);
      setStatus(`${label}: reading contacts ${Math.min(offset + 3, leads.length)}/${leads.length} on this page · ${detailIssues.length} failures…`);
      const results = await Promise.all(batch.map(async lead => {
        if (detailsDisabled) {
          lead.address = ''; lead.email = '';
          lead.contactState = stopped ? 'pending' : 'failed';
          detailIssues.push(`${lead.account} | ${lead.name}: detail lookup skipped after repeated failures.`);
          return false;
        }
        try {
          const key = detailURL(lead);
          if (!contactCache.has(key)) contactCache.set(key, loadContact(lead));
          Object.assign(lead, await contactCache.get(key));
          lead.contactState = 'complete';
          return true;
        } catch (err) {
          try { contactCache.delete(detailURL(lead)); } catch (_) {}
          if (stopped) { lead.contactState = 'pending'; return false; }
          lead.address = ''; lead.email = '';
          lead.contactState = stopped ? 'pending' : 'failed';
          detailIssues.push(`${lead.account} | ${lead.name} | ID ${lead.id || 'unknown'}: ${err.message}`);
          return false;
        }
      }));
      refreshExport();
      if (stopped) throw new Error('Stopped by user.');
      for (const ok of results) consecutiveFailures = ok ? 0 : consecutiveFailures + 1;
      // Do not wait through hundreds of failures if the session/endpoint is unavailable.
      if (consecutiveFailures >= 6) detailsDisabled = true;
      $('#tx-issues').textContent = detailIssues.join('\n');
      $('#tx-issues').style.display = detailIssues.length ? 'block' : 'none';
    }
  }

  // Prevent contact values from becoming spreadsheet formulas when pasted/imported.
  const sheetCell = value => /^[=+@-]/.test(String(value)) ? "'" + value : value;

  const launcher = document.createElement('button');
  launcher.id = 'tritox-sales-export-launcher';
  launcher.type = 'button';
  launcher.textContent = 'Collect Leads';
  launcher.style.cssText = 'position:fixed;left:335px;top:18px;z-index:2147483647;border:0;border-radius:8px;padding:10px 16px;background:#245be0;color:#fff;font:bold 14px Arial;cursor:pointer;box-shadow:0 2px 8px #0002';
  document.body.appendChild(launcher);

  const panel = document.createElement('section');
  panel.id = 'tritox-sales-export-panel';
  panel.style.cssText = 'display:none;position:fixed;right:16px;top:75px;width:390px;max-height:86vh;overflow:auto;z-index:2147483647;background:#fff;color:#172b4d;border:2px solid #245be0;border-radius:12px;padding:16px;box-shadow:0 6px 30px #0004;font:14px/1.45 Arial';
  panel.innerHTML = `
    <div style="font-weight:700;font-size:16px;margin-bottom:8px">Tritox · Sales Pipeline Export 1.3.6</div>
    <div style="font-size:12px;color:#596b86;margin-bottom:12px">Workflow 18913 · New stage only</div>
    <label>Account to collect<br><select id="tx-account-select" style="width:100%;padding:8px;margin:4px 0 12px">
      <option value="all">All Accounts</option>
      ${ACCOUNTS.map(cfg => `<option value="${cfg.filter}">${cfg.filter} — ${cfg.account}</option>`).join('')}
    </select></label>
    <label>Date for Sheet A<br><input id="tx-date" type="date" style="width:100%;padding:7px;box-sizing:border-box;margin-top:4px"></label>
    <div style="margin:12px 0;padding:10px;background:#f3f6fc;border-radius:8px;font-size:12px">
      Jordan Smith 3 → Baburaj<br>
      Jordan Smith 5 → Saravanan<br>
      Jordan Smith 11 → Swathi<br>
      Jordan Smith 14 → Jeevanandham<br>
      Jordan Smith 16 → Kaviyarasu<br>
      Jordan Smith 17 → Parthiparaj
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button id="tx-start" type="button">Collect Leads</button>
      <button id="tx-resume" type="button" disabled>Resume</button>
      <button id="tx-stop" type="button" disabled>Stop</button>
      <button id="tx-close" type="button">Close</button>
    </div>
    <p id="tx-status" style="min-height:42px;color:#245be0">Ready.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button id="tx-copy" type="button" disabled>Copy for Sheet</button>
      <button id="tx-csv" type="button" disabled>Download CSV</button>
    </div>
    <p id="tx-progress" style="font-size:12px;color:#596b86"></p>
    <pre id="tx-issues" style="display:none;white-space:pre-wrap;max-height:160px;overflow:auto;color:#a23420;font-size:11px"></pre>
    <textarea id="tx-output" readonly rows="5" style="display:none;width:100%;box-sizing:border-box;margin-top:10px"></textarea>
    <small style="display:block;margin-top:10px;color:#596b86">Output is 14 columns: A = Date, D = Lead, K = Account, L = Address, M = Email, N = Lead ID. Missing values stay blank. Detail failures appear below.</small>
  `;
  document.body.appendChild(panel);

  launcher.onclick = () => {
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  };

  const $ = (s) => panel.querySelector(s);
  const today = new Date();
  $('#tx-date').value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  let running = false;
  let stopped = false;
  let exportRows = [];
  let collected = new Map();
  let runDate = '';
  let checkpoint = null;
  let detailIssues = [];
  let contactCache = new Map();
  let consecutiveFailures = 0;
  let detailsDisabled = false;

  function exportLeadId(lead) {
    try { return new URL(detailURL(lead)).searchParams.get('id') || ''; }
    catch (_) { return ''; }
  }

  function refreshExport() {
    const order = new Map(ACCOUNTS.map((cfg, i) => [cfg.account, i]));
    exportRows = [...collected.values()]
      .sort((a,b) => order.get(a.account) - order.get(b.account) || a.page - b.page || a.index - b.index)
      .map(lead => [runDate, '', '', lead.name, '', '', '', '', '', '', lead.account,
        lead.address || '', lead.email || '', exportLeadId(lead)].map(sheetCell));
    $('#tx-copy').disabled = !exportRows.length;
    $('#tx-csv').disabled = !exportRows.length;
    const pending = [...collected.values()].filter(lead => lead.contactState === 'pending').length;
    $('#tx-progress').textContent = `${exportRows.length} captured rows available. ${pending} contact lookups unfinished; those fields may be blank. Copy includes all captured rows each time.`;
    $('#tx-issues').textContent = detailIssues.join('\n');
    $('#tx-issues').style.display = detailIssues.length ? 'block' : 'none';
  }

  function setStatus(text) {
    $('#tx-status').textContent = text;
  }

  $('#tx-close').onclick = () => { panel.style.display = 'none'; };
  $('#tx-stop').onclick = () => { stopped = true; setStatus('Stopping…'); };

  function selectedAccounts(value) {
    return value === 'all' ? ACCOUNTS.slice() : ACCOUNTS.filter(cfg => cfg.filter === value);
  }

  async function runCollection(resume) {
    if (running) return;
    if (!workflowIsCorrect()) { setStatus('Open Sales Pipeline workflowId=18913 first.'); return; }
    if (resume && !checkpoint) return;
    if (resume) $('#tx-account-select').value = checkpoint.selection;
    if (!resume) {
      const selection = $('#tx-account-select').value;
      const accounts = selectedAccounts(selection);
      if (!accounts.length) { setStatus('Choose an account first.'); return; }
      if (!$('#tx-date').value) { setStatus('Choose the sheet date first.'); return; }
      if (collected.size && !confirm('Start a new run and clear the collected rows? Copy or download them first if needed.')) return;
      collected = new Map(); exportRows = []; detailIssues = [];
      contactCache.clear(); consecutiveFailures = 0; detailsDisabled = false;
      const [y,m,d] = $('#tx-date').value.split('-');
      runDate = `${m}/${d}/${y}`;
      checkpoint = { index:0, scan:null, summaries:[], accounts, selection };
    }
    running = true; stopped = false;
    $('#tx-account-select').disabled = true;
    $('#tx-date').disabled = true;
    $('#tx-start').disabled = true;
    $('#tx-resume').disabled = true;
    $('#tx-stop').disabled = false;
    $('#tx-output').style.display = 'none';
    refreshExport();
    try {
      while (checkpoint.index < checkpoint.accounts.length) {
        if (stopped) throw Error('Stopped by user.');
        const cfg = checkpoint.accounts[checkpoint.index];
        setStatus(`${resume ? 'Resuming' : 'Collecting'} ${cfg.filter}…`);
        const count = await scrapeCurrentFilter(cfg, collected);
        checkpoint.summaries.push(`${cfg.account}: ${count}`);
        checkpoint.index++;
        checkpoint.scan = null;
      }
      refreshExport();
      setStatus(`Complete: ${exportRows.length} rows ready. ${checkpoint.summaries.join(' · ')}`);
      checkpoint = null;
    } catch (err) {
      refreshExport();
      setStatus(`Stopped: ${err.message} ${exportRows.length} rows retained. Click Resume to continue, or copy/download now.`);
    } finally {
      running = false;
      $('#tx-account-select').disabled = false;
      refreshExport();
      $('#tx-date').disabled = !!checkpoint;
      $('#tx-start').disabled = false;
      $('#tx-stop').disabled = true;
      $('#tx-resume').disabled = !checkpoint;
    }
  }
  $('#tx-start').onclick = () => runCollection(false);
  $('#tx-resume').onclick = () => runCollection(true);

  $('#tx-copy').onclick = async () => {
    refreshExport();
    const copiedCount = exportRows.length;
    const text = exportRows.map((row) => row.join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`Copied ${copiedCount} rows. Paste into column A of an empty row.`);
    } catch (_) {
      const out = $('#tx-output');
      out.value = text;
      out.style.display = 'block';
      out.focus();
      out.select();
      setStatus('Output selected. Press Ctrl+C, then paste into column A.');
    }
  };

  $('#tx-csv').onclick = () => {
    refreshExport();
    const headers = ['Date', '', '', 'Lead', '', '', '', '', '', '', 'Account', 'Address', 'Email', 'Lead ID'];
    const csv = [headers, ...exportRows]
      .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tritox-Sales-Pipeline-${$('#tx-date').value}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
})();
