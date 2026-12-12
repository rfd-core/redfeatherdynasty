(() => {
  'use strict';

  const DISPATCH_ENDPOINT = '/api/agents/dispatch';
  const LOGS_ENDPOINT = '/api/agents/logs';
  const POLL_INTERVAL_MS = 10000;

  let operatorSessionToken = '';
  let selectedAgent = 'cos';
  let autoPollEnabled = true;
  let pollTimerId = null;

  const sessionForm = document.getElementById('sessionForm');
  const operatorTokenInput = document.getElementById('operatorTokenInput');
  const clearSessionBtn = document.getElementById('clearSessionBtn');
  const sessionStateBadge = document.getElementById('sessionStateBadge');

  const agentSelector = document.getElementById('agentSelector');
  const selectedAgentLabel = document.getElementById('selectedAgentLabel');
  const dispatchForm = document.getElementById('dispatchForm');
  const taskInput = document.getElementById('taskInput');
  const contextInput = document.getElementById('contextInput');
  const allowHandoffsInput = document.getElementById('allowHandoffsInput');
  const dispatchSubmitBtn = document.getElementById('dispatchSubmitBtn');
  const dispatchStatus = document.getElementById('dispatchStatus');

  const filterAgentSelect = document.getElementById('filterAgentSelect');
  const filterStatusSelect = document.getElementById('filterStatusSelect');
  const refreshLogsBtn = document.getElementById('refreshLogsBtn');
  const toggleAutoPollBtn = document.getElementById('toggleAutoPollBtn');
  const logsMeta = document.getElementById('logsMeta');
  const logsContainer = document.getElementById('logsContainer');

  function setStatus(message, kind) {
    if (!dispatchStatus) return;
    dispatchStatus.textContent = message;
    dispatchStatus.className = `status-banner visible ${kind || ''}`.trim();
  }

  function clearStatus() {
    if (!dispatchStatus) return;
    dispatchStatus.textContent = '';
    dispatchStatus.className = 'status-banner';
  }

  function updateSessionBadge() {
    if (!sessionStateBadge) return;
    if (operatorSessionToken) {
      sessionStateBadge.textContent = 'Session Active (Memory)';
      sessionStateBadge.classList.add('active');
    } else {
      sessionStateBadge.textContent = 'Session Locked';
      sessionStateBadge.classList.remove('active');
    }
  }

  function stopPolling() {
    if (pollTimerId !== null) {
      window.clearInterval(pollTimerId);
      pollTimerId = null;
    }
  }

  function startPolling() {
    stopPolling();
    if (!autoPollEnabled || !operatorSessionToken) return;
    pollTimerId = window.setInterval(() => {
      void fetchLogs({ silent: true });
    }, POLL_INTERVAL_MS);
  }

  function formatTimestamp(isoString) {
    if (!isoString) return '—';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return String(isoString);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function renderEmptyLogs(message) {
    if (!logsContainer) return;
    logsContainer.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = message;
    logsContainer.appendChild(empty);
  }

  function renderLogs(logs) {
    if (!logsContainer) return;
    logsContainer.replaceChildren();

    if (!Array.isArray(logs) || logs.length === 0) {
      renderEmptyLogs('No agent bus task logs matched the active filter.');
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const entry of logs) {
      const status = typeof entry.status === 'string' ? entry.status : 'unknown';
      const item = document.createElement('article');
      item.className = `log-item status-${status.replace(/[^a-z0-9_-]/gi, '')}`;

      const metaRow = document.createElement('div');
      metaRow.className = 'log-meta';

      const tagsWrap = document.createElement('div');
      tagsWrap.className = 'log-tags';

      const agentTag = document.createElement('span');
      agentTag.className = 'tag';
      const src = entry.source_agent ? `${entry.source_agent} -> ` : '';
      agentTag.textContent = `${src}${entry.target_agent || 'unknown'}`;
      tagsWrap.appendChild(agentTag);

      const statusTag = document.createElement('span');
      statusTag.className = `tag tag-status ${status.replace(/[^a-z0-9_-]/gi, '')}`;
      statusTag.textContent = status;
      tagsWrap.appendChild(statusTag);

      const depthTag = document.createElement('span');
      depthTag.className = 'tag';
      depthTag.textContent = `depth ${typeof entry.depth === 'number' ? entry.depth : 0}/3`;
      tagsWrap.appendChild(depthTag);

      if (entry.handoff_target) {
        const handoffTag = document.createElement('span');
        handoffTag.className = 'tag';
        handoffTag.textContent = `handoff -> ${entry.handoff_target}`;
        tagsWrap.appendChild(handoffTag);
      }

      const timeSpan = document.createElement('span');
      timeSpan.className = 'muted mono';
      const taskIdShort = typeof entry.id === 'string' ? entry.id.slice(0, 12) : '';
      timeSpan.textContent = `${taskIdShort ? `${taskIdShort} · ` : ''}${formatTimestamp(entry.created_at)}`;

      metaRow.appendChild(tagsWrap);
      metaRow.appendChild(timeSpan);
      item.appendChild(metaRow);

      const taskEl = document.createElement('div');
      taskEl.className = 'log-task';
      taskEl.textContent = typeof entry.task === 'string' ? entry.task : '';
      item.appendChild(taskEl);

      const outputText =
        typeof entry.error === 'string' && entry.error.trim()
          ? `ERROR: ${entry.error.trim()}`
          : typeof entry.result === 'string' && entry.result.trim()
            ? entry.result.trim()
            : '';

      if (outputText) {
        const resultPre = document.createElement('pre');
        resultPre.className = 'log-result';
        resultPre.textContent = outputText;
        item.appendChild(resultPre);
      }

      fragment.appendChild(item);
    }

    logsContainer.appendChild(fragment);
  }

  async function fetchLogs(options = {}) {
    if (!operatorSessionToken) {
      if (!options.silent) {
        renderEmptyLogs('Unlock your operator session above to stream live task logs.');
      }
      return;
    }

    const params = new URLSearchParams({ limit: '50' });
    const agentFilter = filterAgentSelect ? filterAgentSelect.value.trim() : '';
    const statusFilter = filterStatusSelect ? filterStatusSelect.value.trim() : '';
    if (agentFilter) params.set('agent', agentFilter);
    if (statusFilter) params.set('status', statusFilter);

    if (refreshLogsBtn && !options.silent) {
      refreshLogsBtn.disabled = true;
    }

    try {
      const res = await fetch(`${LOGS_ENDPOINT}?${params.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${operatorSessionToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });

      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));

      if (!res.ok || !data.ok) {
        const errMsg = data.error || data.detail || `Failed to load logs (HTTP ${res.status})`;
        if (logsMeta) logsMeta.textContent = `Sync error: ${errMsg}`;
        if (res.status === 401 || res.status === 403) {
          stopPolling();
        }
        if (!options.silent) {
          renderEmptyLogs(errMsg);
        }
        return;
      }

      const logs = Array.isArray(data.logs) ? data.logs : [];
      renderLogs(logs);
      if (logsMeta) {
        logsMeta.textContent = `SQLite agent_bus.db · ${logs.length} record(s) · Synced ${formatTimestamp(
          new Date().toISOString()
        )}`;
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Network error loading logs.';
      if (logsMeta) logsMeta.textContent = `Sync offline: ${errMsg}`;
      if (!options.silent) {
        renderEmptyLogs(errMsg);
      }
    } finally {
      if (refreshLogsBtn) {
        refreshLogsBtn.disabled = false;
      }
    }
  }

  async function handleDispatchSubmit(event) {
    event.preventDefault();
    clearStatus();

    if (!operatorSessionToken) {
      setStatus('Unlock your operator session token first before dispatching tasks.', 'err');
      return;
    }

    const task = taskInput ? taskInput.value.trim() : '';
    if (!task) {
      setStatus('Enter a task directive before dispatching.', 'err');
      return;
    }

    let parsedContext = {};
    const rawContext = contextInput ? contextInput.value.trim() : '';
    if (rawContext) {
      try {
        const candidate = JSON.parse(rawContext);
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
          throw new Error('Context must be a JSON object.');
        }
        parsedContext = candidate;
      } catch (err) {
        setStatus(
          `Invalid JSON context: ${err instanceof Error ? err.message : 'parse error'}`,
          'err'
        );
        return;
      }
    }

    if (dispatchSubmitBtn) {
      dispatchSubmitBtn.disabled = true;
      dispatchSubmitBtn.textContent = 'Dispatching...';
    }

    try {
      const res = await fetch(DISPATCH_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${operatorSessionToken}`,
        },
        body: JSON.stringify({
          target_agent: selectedAgent,
          task,
          context: parsedContext,
          allow_handoffs: allowHandoffsInput ? Boolean(allowHandoffsInput.checked) : true,
        }),
      });

      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));

      if (!res.ok || !data.ok) {
        throw new Error(data.error || data.detail || `Dispatch failed (HTTP ${res.status}).`);
      }

      const taskId = data.task_id || data.root_task_id || 'queued';
      const chainCount = Array.isArray(data.chain) ? data.chain.length : 1;
      setStatus(
        `Dispatched to ${selectedAgent.toUpperCase()} (${taskId}) · ${chainCount} bus step(s) logged.`,
        'ok'
      );

      if (taskInput) taskInput.value = '';
      await fetchLogs();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Unable to dispatch task.', 'err');
    } finally {
      if (dispatchSubmitBtn) {
        dispatchSubmitBtn.disabled = false;
        dispatchSubmitBtn.textContent = 'Dispatch Directive';
      }
    }
  }

  if (sessionForm) {
    sessionForm.addEventListener('submit', (event) => {
      event.preventDefault();
      clearStatus();
      const entered = operatorTokenInput ? operatorTokenInput.value.trim() : '';
      if (!entered) {
        setStatus('Paste a valid operator session token to unlock the console.', 'err');
        return;
      }
      operatorSessionToken = entered;
      if (operatorTokenInput) operatorTokenInput.value = '';
      updateSessionBadge();
      startPolling();
      void fetchLogs();
    });
  }

  if (clearSessionBtn) {
    clearSessionBtn.addEventListener('click', () => {
      operatorSessionToken = '';
      if (operatorTokenInput) operatorTokenInput.value = '';
      stopPolling();
      updateSessionBadge();
      clearStatus();
      if (logsMeta) logsMeta.textContent = 'SQLite agent_bus.db · Session locked';
      renderEmptyLogs('Session locked. Enter your operator session token to reconnect.');
    });
  }

  if (agentSelector) {
    agentSelector.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('.agent-card') : null;
      if (!target) return;
      const agentCode = target.getAttribute('data-agent');
      if (!agentCode) return;

      selectedAgent = agentCode;
      const cards = agentSelector.querySelectorAll('.agent-card');
      for (const card of cards) {
        card.setAttribute('aria-pressed', card === target ? 'true' : 'false');
      }
      if (selectedAgentLabel) {
        selectedAgentLabel.textContent = `Target: ${selectedAgent}`;
      }
    });
  }

  if (dispatchForm) {
    dispatchForm.addEventListener('submit', (event) => {
      void handleDispatchSubmit(event);
    });
  }

  if (refreshLogsBtn) {
    refreshLogsBtn.addEventListener('click', () => {
      void fetchLogs();
    });
  }

  if (filterAgentSelect) {
    filterAgentSelect.addEventListener('change', () => {
      void fetchLogs();
    });
  }

  if (filterStatusSelect) {
    filterStatusSelect.addEventListener('change', () => {
      void fetchLogs();
    });
  }

  if (toggleAutoPollBtn) {
    toggleAutoPollBtn.addEventListener('click', () => {
      autoPollEnabled = !autoPollEnabled;
      toggleAutoPollBtn.setAttribute('aria-pressed', autoPollEnabled ? 'true' : 'false');
      toggleAutoPollBtn.textContent = autoPollEnabled ? 'Auto: ON' : 'Auto: OFF';
      if (autoPollEnabled) {
        startPolling();
      } else {
        stopPolling();
      }
    });
  }

  updateSessionBadge();
})();
