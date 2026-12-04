(() => {
  const cardSelector = '.block_cnt > div.plurk.cboxAnchor[data-type="plurk"]';
  const pageSize = 100;
  const followingPageSize = 500;
  const directoryLifetime = 15 * 60 * 1000;
  const cacheLifetime = 24 * 60 * 60 * 1000;
  const maximumCardGap = 80;
  const friendsPath = '/Friends/getFriendsByOffset';
  const followingPath = '/Friends/getFollowingByOffset';
  const marked = new Set();
  let viewer;
  let tier = 'all';
  let pending;
  let pendingMode;
  let deferredMode;
  let retryAfter = 0;
  let friendList;
  let stale = false;
  let queued = false;
  let loadingIndicator;
  let groups = [];
  let groupsReady = false;
  let activeGroup;
  let activeMembers = new Set();
  let directory;
  let directoryRequest;
  let editing;
  let editingExisting = false;
  let saving = false;
  let draftMembers = new Map();
  let matches = [];
  let highlighted = -1;
  let composing = false;
  let resultsDismissed = true;

  const groupsKey = id => `ptf:groups:v1:${id}`;
  const directoryKey = id => `ptf:directory:v1:${id}`;

  const controls = document.createElement('details');
  controls.className = 'ptf-controls';
  const summary = document.createElement('summary');
  summary.className = 'ptf-summary';
  const summaryTitle = document.createElement('span');
  summaryTitle.className = 'ptf-summary-title';
  summaryTitle.textContent = '河道篩選';
  const testVersion = document.createElement('span');
  testVersion.className = 'ptf-test-version';
  testVersion.textContent = `測試版 v${chrome.runtime.getManifest().version}`;
  summaryTitle.append(' ', testVersion);
  const currentLabel = document.createElement('span');
  currentLabel.className = 'ptf-current-label';
  const currentMode = document.createElement('span');
  currentMode.className = 'ptf-current-mode';
  currentLabel.append('河道：', currentMode);
  const collapsedCount = document.createElement('span');
  collapsedCount.className = 'ptf-collapsed-count';
  summary.append(summaryTitle, currentLabel, collapsedCount);
  const panel = document.createElement('div');
  panel.className = 'ptf-panel';
  const segments = document.createElement('div');
  segments.className = 'ptf-segments';
  segments.setAttribute('role', 'group');
  segments.setAttribute('aria-label', '河道模式');
  const status = document.createElement('output');
  status.className = 'ptf-status';
  status.setAttribute('aria-live', 'polite');
  const notice = document.createElement('div');
  notice.className = 'ptf-notice';
  notice.setAttribute('role', 'status');
  const buttons = new Map();
  for (const [mode, title] of Object.entries({ all: '全部', friends: '好友', following: '追蹤' })) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.addEventListener('click', () => select(mode));
    segments.append(button);
    buttons.set(mode, button);
  }
  const custom = document.createElement('section');
  custom.className = 'ptf-custom';
  const customTitle = document.createElement('div');
  customTitle.textContent = '自訂篩選';
  const groupList = document.createElement('div');
  groupList.className = 'ptf-group-list';
  const addGroup = document.createElement('button');
  addGroup.type = 'button';
  addGroup.textContent = '＋ 新增清單';
  addGroup.disabled = true;
  addGroup.setAttribute('aria-expanded', 'false');
  const refresh = document.createElement('button');
  refresh.type = 'button';
  refresh.className = 'ptf-refresh';
  refresh.append(icon('M20 7v5h-5 M4 17v-5h5 M6 8a7 7 0 0 1 12-2l2 6 M4 12l2 6a7 7 0 0 0 12-2'), '更新好友與追蹤');
  refresh.hidden = true;
  const maintenance = document.createElement('div');
  maintenance.className = 'ptf-maintenance';
  const findOlder = document.createElement('button');
  findOlder.type = 'button';
  findOlder.className = 'ptf-find-older';
  findOlder.textContent = '找更早的噗';
  const olderStatus = document.createElement('output');
  olderStatus.setAttribute('aria-live', 'polite');
  findOlder.addEventListener('click', () => {
    if (document.dispatchEvent(new Event('ptf-find-older', { cancelable: true }))) {
      olderStatus.textContent = '目前無法從這個河道載入更早的噗。';
    }
  });
  document.addEventListener('ptf-older-status', event => {
    findOlder.disabled = event.detail.busy;
    olderStatus.textContent = event.detail.message;
  });
  const picker = document.createElement('form');
  picker.className = 'ptf-picker';
  picker.hidden = true;
  picker.id = 'ptf-group-editor';
  addGroup.setAttribute('aria-controls', picker.id);
  const pickerTitle = document.createElement('div');
  pickerTitle.className = 'ptf-picker-title';
  const groupName = document.createElement('input');
  groupName.placeholder = '清單名稱';
  groupName.setAttribute('aria-label', groupName.placeholder);
  groupName.required = true;
  groupName.maxLength = 60;
  const search = document.createElement('input');
  search.type = 'text';
  search.autocomplete = 'off';
  search.placeholder = '搜尋暱稱或帳號';
  search.setAttribute('aria-label', search.placeholder);
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('aria-expanded', 'false');
  const accountSearch = document.createElement('div');
  accountSearch.className = 'ptf-account-search';
  const accounts = document.createElement('div');
  accounts.id = 'ptf-account-results';
  accounts.className = 'ptf-account-results';
  accounts.setAttribute('role', 'listbox');
  accounts.setAttribute('aria-label', '可加入的帳號');
  accounts.hidden = true;
  search.setAttribute('aria-controls', accounts.id);
  const noResults = document.createElement('div');
  noResults.className = 'ptf-account-hint';
  noResults.textContent = '找不到符合的帳號';
  noResults.setAttribute('role', 'status');
  noResults.hidden = true;
  accountSearch.append(search, accounts, noResults);
  const memberTitle = document.createElement('div');
  memberTitle.setAttribute('aria-live', 'polite');
  const emptyMembers = document.createElement('div');
  emptyMembers.className = 'ptf-account-hint';
  emptyMembers.textContent = '尚未加入帳號';
  const members = document.createElement('ul');
  members.className = 'ptf-members';
  const save = document.createElement('button');
  save.type = 'submit';
  save.textContent = '儲存清單';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  const actions = document.createElement('div');
  actions.className = 'ptf-group-actions';
  actions.append(save, cancel);
  const pickerStatus = document.createElement('output');
  pickerStatus.setAttribute('aria-live', 'polite');
  const syncStatus = document.createElement('output');
  syncStatus.className = 'ptf-sync-status';
  syncStatus.setAttribute('aria-live', 'polite');
  picker.append(pickerTitle, groupName, accountSearch, memberTitle, emptyMembers, members, actions, pickerStatus);
  custom.append(customTitle, groupList, addGroup, picker);
  maintenance.append(findOlder, olderStatus, refresh, syncStatus, notice, status);
  panel.append(segments, custom, maintenance);
  controls.append(summary, panel);

  new ResizeObserver(() => {
    groupList.style.setProperty('--ptf-inline-editor-height', `${picker.offsetHeight + 6}px`);
  }).observe(picker);

  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', path);
    svg.append(line);
    return svg;
  }

  function closeResults() {
    resultsDismissed = true;
    accounts.hidden = true;
    noResults.hidden = true;
    search.setAttribute('aria-expanded', 'false');
    search.removeAttribute('aria-activedescendant');
    highlighted = -1;
  }

  function closePicker() {
    editing = undefined;
    editingExisting = false;
    composing = false;
    picker.hidden = true;
    custom.append(picker);
    addGroup.hidden = false;
    addGroup.setAttribute('aria-expanded', 'false');
    groupList.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
    closeResults();
  }

  function accountLabel(label) {
    const wrapper = document.createElement('span');
    wrapper.className = 'ptf-account-label';
    wrapper.title = label;
    const username = label.match(/(?:^|\s)(@\S+)$/);
    const primary = document.createElement('span');
    primary.textContent = (username ? label.slice(0, username.index).trimEnd() : label) || username?.[1].slice(1);
    wrapper.append(primary);
    if (username) {
      const handle = document.createElement('span');
      handle.textContent = username[1];
      wrapper.append(handle);
    }
    return wrapper;
  }

  function showAccounts() {
    const query = search.value.trim().replace(/^@/, '').toLowerCase();
    search.disabled = !directory;
    if (!query || resultsDismissed || !directory) {
      closeResults();
      return;
    }
    matches = directory.people.filter(({ id, label }) =>
      !draftMembers.has(id) && label.toLowerCase().includes(query));
    highlighted = -1;
    search.removeAttribute('aria-activedescendant');
    accounts.replaceChildren();
    matches.forEach(({ id, label }, index) => {
      const row = document.createElement('div');
      row.id = `ptf-account-option-${index}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.append(accountLabel(label), icon('M12 5v14 M5 12h14'));
      row.addEventListener('mousedown', event => event.preventDefault());
      row.addEventListener('click', () => addAccount(id));
      accounts.append(row);
    });
    accounts.scrollTop = 0;
    accounts.hidden = !matches.length;
    noResults.hidden = !!matches.length;
    search.setAttribute('aria-expanded', String(!accounts.hidden));
  }

  function addAccount(id) {
    const person = directory?.byId.get(id);
    if (!person || draftMembers.has(id)) return;
    const { label, following } = person;
    draftMembers.set(id, { id, label, source: following ? 'following' : 'friends' });
    search.value = '';
    closeResults();
    showEditor();
    search.focus();
  }

  function showMembers() {
    members.replaceChildren();
    memberTitle.textContent = `已加入 ${draftMembers.size} 個帳號`;
    emptyMembers.hidden = draftMembers.size > 0;
    for (const member of draftMembers.values()) {
      const row = document.createElement('li');
      const label = accountLabel(directory?.byId.get(member.id)?.label ?? member.label);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ptf-icon-button';
      remove.append(icon('m6 6 12 12 M18 6 6 18'));
      remove.title = `移除 ${member.label}`;
      remove.setAttribute('aria-label', `移除 ${member.label}`);
      remove.addEventListener('click', () => {
        draftMembers.delete(member.id);
        resultsDismissed = false;
        showEditor();
        search.focus();
      });
      row.append(label, remove);
      members.append(row);
    }
  }

  function showEditor() {
    showAccounts();
    showMembers();
    updateSave();
  }

  function updateSave() {
    save.disabled = saving || !directory || !groupName.value.trim();
  }

  function openEditor(group, row, edit) {
    if (saving) return;
    closePicker();
    editing = group?.id ?? crypto.randomUUID();
    editingExisting = !!group;
    pickerTitle.textContent = group ? '編輯清單' : '新增清單';
    draftMembers = new Map((group?.members ?? []).map(member => [member.id, member]));
    groupName.value = group?.name ?? '';
    search.value = '';
    pickerStatus.textContent = '';
    picker.hidden = false;
    if (row) {
      row.append(picker);
      edit.setAttribute('aria-expanded', 'true');
    } else {
      addGroup.after(picker);
      addGroup.hidden = true;
      addGroup.setAttribute('aria-expanded', 'true');
    }
    showEditor();
    groupName.focus();
    syncDirectory();
  }

  function showGroups() {
    const focused = picker.contains(document.activeElement) ? document.activeElement : undefined;
    groupList.replaceChildren();
    refresh.hidden = !groups.length && picker.hidden && !directoryRequest && !directory;
    for (const group of groups) {
      const row = document.createElement('div');
      row.className = 'ptf-group-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = group.name;
      button.title = group.name;
      button.className = 'ptf-group-name';
      button.setAttribute('aria-pressed', String(tier === 'custom' && activeGroup === group.id));
      button.addEventListener('click', () => {
        pending?.abort();
        pending = undefined;
        deferredMode = undefined;
        closePicker();
        activeGroup = group.id;
        tier = 'custom';
        stale = false;
        updateActiveMembers();
        render();
        groupList.querySelector('[aria-pressed="true"]')?.focus();
        syncDirectory();
      });
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'ptf-icon-button';
      edit.append(icon('m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4L4 16 M14 6l4 4'));
      edit.title = `編輯 ${group.name}`;
      edit.setAttribute('aria-label', edit.title);
      edit.setAttribute('aria-controls', picker.id);
      edit.setAttribute('aria-expanded', String(editingExisting && editing === group.id));
      edit.addEventListener('click', () => openEditor(group, row, edit));
      row.append(button, edit);
      if (editingExisting && editing === group.id) row.append(picker);
      groupList.append(row);
    }
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  }

  function updateActiveMembers() {
    const group = groups.find(({ id }) => id === activeGroup);
    activeMembers = new Set(group?.members.map(({ id }) => id));
    showGroups();
  }

  function applyGroups(next) {
    groups = Array.isArray(next) ? next : [];
    const previous = activeMembers;
    updateActiveMembers();
    if (tier === 'custom' && (previous.size !== activeMembers.size ||
        [...previous].some(id => !activeMembers.has(id)))) {
      document.dispatchEvent(new Event('ptf-filter-changed'));
    }
    schedule();
  }

  function updateGroups(id, edit) {
    const key = groupsKey(id);
    return navigator.locks.request(key, async () => {
      const stored = (await chrome.storage.local.get(key))[key];
      const next = edit(Array.isArray(stored) ? stored : []);
      if (next !== stored) await chrome.storage.local.set({ [key]: next });
      if (viewer === id) applyGroups(next);
    });
  }

  function eligible(member, snapshot) {
    return snapshot.byId.get(member.id)?.[member.source] === true;
  }

  function restoreDirectory(snapshot) {
    directory = { ...snapshot, byId: new Map(snapshot.people.map(person => [person.id, person])) };
  }

  async function syncDirectory(force = false) {
    if (!groupsReady || directoryRequest || (!force && directory &&
        Date.now() - directory.updatedAt < directoryLifetime)) return;
    const id = viewer;
    const controller = new AbortController();
    const { signal } = controller;
    directoryRequest = controller;
    refresh.hidden = false;
    refresh.disabled = true;
    syncStatus.textContent = '正在更新好友與追蹤名單…';
    try {
      if (Date.now() < retryAfter) throw new Error('List requests paused');
      const [friends, following] = await Promise.all([
        loadList(friendsPath, pageSize, id, signal),
        loadList(followingPath, followingPageSize, id, signal, true)
      ]);
      if (signal.aborted || viewer !== id) return;
      const people = [...new Map([...friends, ...following])].map(([userId, row]) => ({
        id: userId,
        label: [row.display_name, row.nick_name && `@${row.nick_name}`].filter(Boolean).join(' ') || userId,
        friends: friends.has(userId),
        following: following.has(userId)
      })).sort((a, b) => a.label.localeCompare(b.label, 'zh-TW'));
      const snapshot = { people, updatedAt: Date.now() };
      restoreDirectory(snapshot);
      const verified = directory;
      await chrome.storage.local.set({ [directoryKey(id)]: snapshot }).catch(() => {});
      if (signal.aborted || viewer !== id) return;
      await updateGroups(id, saved => {
        if (signal.aborted || viewer !== id || directory !== verified) return saved;
        const next = saved.map(group => ({
          ...group, members: group.members.filter(member => eligible(member, verified))
        }));
        return next.some((group, index) => group.members.length !== saved[index].members.length)
          ? next : saved;
      });
      if (signal.aborted || viewer !== id) return;
      for (const [memberId, member] of draftMembers) {
        if (!eligible(member, verified)) draftMembers.delete(memberId);
      }
      if (!picker.hidden) showEditor();
      syncStatus.textContent = '';
    } catch {
      if (signal.aborted || viewer !== id) return;
      controller.abort();
      syncStatus.textContent = directory ? '更新失敗，仍使用上次的名單。' : '無法讀取名單，請再試一次。';
    } finally {
      if (directoryRequest === controller) {
        directoryRequest = undefined;
        refresh.disabled = false;
      }
    }
  }

  addGroup.addEventListener('click', () => openEditor());
  refresh.addEventListener('click', () => syncDirectory(true));
  cancel.addEventListener('click', () => {
    const opener = groupList.querySelector('[aria-expanded="true"]') ?? addGroup;
    closePicker();
    opener.focus();
  });
  groupName.addEventListener('input', updateSave);
  search.addEventListener('compositionstart', () => { composing = true; });
  search.addEventListener('compositionend', () => {
    composing = false;
    resultsDismissed = false;
    showAccounts();
  });
  search.addEventListener('input', event => {
    if (composing || event.isComposing) return;
    resultsDismissed = false;
    showAccounts();
  });
  search.addEventListener('keydown', event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') {
      closeResults();
    } else if (event.key === 'Escape' && (!accounts.hidden || !noResults.hidden)) {
      event.preventDefault();
      closeResults();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!accounts.hidden && highlighted >= 0) addAccount(matches[highlighted].id);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (accounts.hidden) {
        resultsDismissed = false;
        showAccounts();
      }
      if (accounts.hidden) return;
      event.preventDefault();
      accounts.children[highlighted]?.setAttribute('aria-selected', 'false');
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      highlighted = highlighted < 0 && delta < 0 ? matches.length - 1
        : (highlighted + delta + matches.length) % matches.length;
      const option = accounts.children[highlighted];
      option.setAttribute('aria-selected', 'true');
      search.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    }
  });
  search.addEventListener('blur', closeResults);
  document.addEventListener('pointerdown', event => {
    if (!picker.hidden && !accountSearch.contains(event.target)) closeResults();
  }, true);
  picker.addEventListener('submit', async event => {
    event.preventDefault();
    const name = groupName.value.trim();
    if (!name || !editing || saving || composing || !directory) return;
    const id = viewer;
    const groupId = editing;
    const wasEditing = editingExisting;
    const selection = [...draftMembers.values()];
    saving = true;
    save.disabled = true;
    try {
      await updateGroups(id, saved => {
        if (viewer !== id) return saved;
        const group = { id: groupId, name, members: selection.filter(member => eligible(member, directory)) };
        return saved.some(entry => entry.id === groupId)
          ? saved.map(entry => entry.id === groupId ? group : entry)
          : [...saved, group];
      });
      if (viewer !== id) return;
      const opener = groupList.querySelector('[aria-expanded="true"]');
      if (!wasEditing) {
        pending?.abort();
        pending = undefined;
        deferredMode = undefined;
        activeGroup = groupId;
        tier = 'custom';
        stale = false;
      }
      closePicker();
      if (!wasEditing) updateActiveMembers();
      render();
      (wasEditing ? opener : groupList.querySelector('[aria-pressed="true"]'))?.focus();
    } catch {
      if (viewer === id) pickerStatus.textContent = '無法儲存清單，請再試一次。';
    } finally {
      saving = false;
      if (!picker.hidden) showEditor();
    }
  });
  controls.addEventListener('toggle', () => {
    if (!controls.open) closePicker();
  });

  function restore() {
    for (const card of marked) {
      card.classList.remove('ptf-hidden', 'ptf-moved');
      card.style.removeProperty('--ptf-left');
    }
    marked.clear();
  }

  function readSessionViewer() {
    let id;
    function receive(event) {
      if (typeof event.detail === 'string' && /^[1-9]\d*$/.test(event.detail)) id = event.detail;
    }
    document.addEventListener('ptf-session-viewer', receive);
    try {
      document.dispatchEvent(new Event('ptf-read-session-viewer'));
    } finally {
      document.removeEventListener('ptf-session-viewer', receive);
    }
    return id;
  }

  function account(cards) {
    const ids = new Set(cards.flatMap(card =>
      [...card.querySelectorAll('plurk-reactions[current-user-id]')]
        .map(element => element.getAttribute('current-user-id'))
        .filter(id => /^[1-9]\d*$/.test(id))
    ));
    if (ids.size === 1) return ids.values().next().value;
    if (ids.size === 0 && cards.length) return readSessionViewer();
    return undefined;
  }

  function actor(card) {
    if (card.querySelector('td.td_qual .q_replurks')) {
      return card.querySelector('td.td_qual a.name[data-uid]')?.dataset.uid;
    }
    const id = card.dataset.uid;
    return card.querySelector('td.td_qual a.name[data-uid]')?.dataset.uid === id ? id : undefined;
  }

  function matchesActor(id) {
    if (tier === 'custom') return activeMembers.has(id);
    if (!friendList || !/^[1-9]\d*$/.test(id ?? '')) return false;
    const friend = friendList.ids.has(id);
    return tier === 'friends' ? friend : tier === 'following' && id !== viewer && !friend;
  }

  function viewportLeft(block) {
    let boundary = 0;
    for (let parent = block.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible') {
        boundary = Math.max(boundary, parent.getBoundingClientRect().left + parent.clientLeft);
      }
    }
    return Math.max(0, boundary - block.getBoundingClientRect().left);
  }

  function showCount(count) {
    const message = `目前顯示 ${count.toLocaleString('zh-TW')} 則噗文`;
    if (collapsedCount.textContent !== message) collapsedCount.textContent = message;
    if (!pending) status.textContent = message;
  }

  function render() {
    const indicator = document.getElementById('div_loading');
    if (indicator !== loadingIndicator) {
      loadingObserver.disconnect();
      loadingIndicator = indicator;
      if (indicator) loadingObserver.observe(indicator, {
        attributes: true, attributeFilter: ['class', 'style', 'hidden']
      });
    }
    const cards = [...document.querySelectorAll(cardSelector)];
    const nextViewer = account(cards);
    if (nextViewer && nextViewer !== viewer) {
      pending?.abort();
      pending = undefined;
      deferredMode = undefined;
      friendList = undefined;
      closePicker();
      directoryRequest?.abort();
      directoryRequest = undefined;
      directory = undefined;
      groups = [];
      groupsReady = false;
      activeGroup = undefined;
      updateActiveMembers();
      addGroup.disabled = true;
      refresh.disabled = false;
      syncStatus.textContent = '';
      chrome.storage.local.get([groupsKey(nextViewer), directoryKey(nextViewer)]).then(values => {
        if (viewer !== nextViewer) return;
        const snapshot = values[directoryKey(nextViewer)];
        if (Array.isArray(snapshot?.people) && Number.isFinite(snapshot.updatedAt)) restoreDirectory(snapshot);
        groupsReady = true;
        addGroup.disabled = false;
        applyGroups(values[groupsKey(nextViewer)]);
      }).catch(() => {
        if (viewer === nextViewer) syncStatus.textContent = '無法讀取已儲存的清單。';
      });
      stale = false;
      viewer = nextViewer;
      tier = 'all';
      status.textContent = '';
    }
    const customId = tier === 'custom' ? activeGroup : '';
    const modeChanged = controls.dataset.mode !== tier || controls.dataset.customId !== customId;
    controls.dataset.mode = tier;
    controls.dataset.customId = customId;
    currentMode.textContent = tier === 'custom'
      ? groups.find(({ id }) => id === activeGroup)?.name ?? '自訂篩選'
      : buttons.get(tier).textContent;
    if (modeChanged) showGroups();
    notice.textContent = stale ? '目前使用上次成功讀取的名單。' : '';
    for (const [mode, button] of buttons) button.setAttribute('aria-pressed', String(mode === tier));
    if (viewer && !controls.isConnected) {
      document.body.append(controls);
    }
    if (!viewer) controls.remove();
    if (modeChanged) {
      document.dispatchEvent(new Event('ptf-filter-changed'));
      schedule();
      return;
    }
    const nativeCompact = document.body.hasAttribute('data-ptf-native-poc');
    if (!nextViewer && !nativeCompact) {
      restore();
      showCount(cards.filter(card => card.getClientRects().length).length);
      if (tier !== 'all' && !pending) {
        if (loadingIndicator?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
          status.textContent = '等待噗浪載入此頁籤的噗文。';
        } else if (!cards.length) {
          status.textContent = '此頁籤目前沒有噗文。';
        } else {
          status.textContent = '目前無法確認登入帳號，暫停篩選。';
        }
      }
      return;
    }
    if (nextViewer && deferredMode) {
      const mode = deferredMode;
      deferredMode = undefined;
      select(mode);
    }
    restore();
    if (tier === 'all' && !nativeCompact) {
      showCount(cards.filter(card => card.getClientRects().length).length);
      return;
    }

    const blocks = new Map();
    let matches = 0;
    for (const card of cards) {
      if (!card.getClientRects().length) continue;
      const show = nativeCompact || matchesActor(actor(card));
      matches += Number(show);
      const left = Number.parseFloat(getComputedStyle(card).left);
      if (!Number.isFinite(left)) {
        if (!show) {
          card.classList.add('ptf-hidden');
          marked.add(card);
        }
        continue;
      }
      const block = card.parentElement;
      if (!blocks.has(block)) blocks.set(block, []);
      blocks.get(block).push({ card, left, width: card.offsetWidth, show });
    }
    for (const [container, block] of blocks) {
      let shift = 0;
      let right = 0;
      const viewStart = viewportLeft(container);
      const ordered = block.sort((a, b) => a.left - b.left);
      for (const { card, left, width, show } of ordered) {
        if (!show) {
          card.classList.add('ptf-hidden');
          marked.add(card);
          continue;
        }
        // Shift all tracks by the same amount across a gap to preserve relative placement.
        if (left >= viewStart) {
          const gap = left - Math.max(right, viewStart);
          shift += Math.max(0, gap - maximumCardGap);
        }
        if (shift) {
          card.style.setProperty('--ptf-left', `${left - shift}px`);
          card.classList.add('ptf-moved');
          marked.add(card);
        }
        right = Math.max(right, left + width);
      }
    }
    showCount(matches);
  }

  async function loadList(path, limit, id, signal, confirmTail = false) {
    const users = new Map();
    let offset = 0;
    for (let page = 0; page < 100; page++) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: new URLSearchParams({ offset, limit, user_id: id }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
      });
      if (response.status === 429) {
        const retry = response.headers.get('Retry-After');
        const until = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
        retryAfter = Math.max(Date.now() + 1000, until || 0);
      }
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length > limit) throw new Error('Invalid page');
      for (const row of rows) {
        const userId = String(row?.id);
        if (!/^[1-9]\d*$/.test(userId) || users.has(userId)) throw new Error('Invalid or duplicate ID');
        users.set(userId, row);
      }
      if (!rows.length || (!confirmTail && rows.length < limit)) return users;
      offset += rows.length;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error('Page limit reached');
  }

  async function select(mode) {
    closePicker();
    deferredMode = undefined;
    if (pending && mode !== 'all') {
      pendingMode = mode;
      return;
    }
    pending?.abort();
    pending = undefined;
    if (mode === 'all') {
      tier = 'all';
      stale = false;
      status.textContent = '';
      render();
      return;
    }
    const id = account([...document.querySelectorAll(cardSelector)]);
    if (!id || id !== viewer) {
      if (viewer) deferredMode = mode;
      return;
    }
    const controller = new AbortController();
    pending = controller;
    pendingMode = mode;
    status.textContent = '正在讀取名單…';
    try {
      const key = `ptf:lists:v1:${id}:friends`;
      const signal = controller.signal;
      const stillCurrent = () => !signal.aborted && account([...document.querySelectorAll(cardSelector)]) === id;
      let cached = friendList;
      if (directory && (!cached || directory.updatedAt > cached.updatedAt)) {
        cached = { ids: new Set(directory.people.filter(person => person.friends).map(person => person.id)),
          updatedAt: directory.updatedAt };
      }
      let usedStale = false;
      if (!cached || Date.now() - cached.updatedAt >= cacheLifetime) {
        const stored = (await chrome.storage.local.get(key).catch(() => ({})))[key];
        if (stored && Number.isFinite(stored.updatedAt) && stored.updatedAt <= Date.now() &&
            Array.isArray(stored.ids) && stored.ids.every(entry => typeof entry === 'string' && /^[1-9]\d*$/.test(entry)) &&
            (!cached || stored.updatedAt > cached.updatedAt)) {
          cached = { ids: new Set(stored.ids), updatedAt: stored.updatedAt };
        }
      }
      if (!stillCurrent()) return;
      if (!cached || Date.now() - cached.updatedAt >= cacheLifetime) {
        try {
          if (Date.now() < retryAfter) throw new Error('List requests paused');
          const users = await loadList(friendsPath, pageSize, id, signal);
          const ids = new Set(users.keys());
          if (!stillCurrent()) return;
          cached = { ids, updatedAt: Date.now() };
          await chrome.storage.local.set({ [key]: { ids: [...ids], updatedAt: cached.updatedAt } }).catch(() => {});
        } catch (error) {
          if (!cached || !stillCurrent()) throw error;
          usedStale = true;
        }
      }
      if (!stillCurrent()) return;
      friendList = cached;
      pending = undefined;
      stale = usedStale;
      tier = pendingMode;
      render();
    } catch {
      if (controller.signal.aborted) return;
      if (account([...document.querySelectorAll(cardSelector)]) !== id) return;
      pending = undefined;
      status.textContent = '無法讀取名單，目前河道篩選維持原狀。';
    } finally {
      if (pending === controller) {
        pending = undefined;
        deferredMode = pendingMode;
        schedule();
      }
    }
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      render();
    });
  }

  const loadingObserver = new MutationObserver(schedule);
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === 'attributes' || [...change.addedNodes, ...change.removedNodes].some(node =>
        node instanceof Element && (node.matches('.block_cnt, .plurk, plurk-reactions, #div_loading') ||
          node.querySelector('.block_cnt, .plurk, plurk-reactions, #div_loading'))
      )) {
        schedule();
        break;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['current-user-id', 'data-pid', 'data-uid'] });
  window.addEventListener('resize', schedule);
  document.addEventListener('ptf-session-viewer-ready', schedule);
  document.addEventListener('ptf-compact-started', restore);
  document.addEventListener('ptf-compact-ended', schedule);
  document.addEventListener('ptf-compact-rendered', schedule);
  document.addEventListener('ptf-compact-match', event => {
    if (!document.body.hasAttribute('data-ptf-native-poc')) return;
    if (matchesActor(event.detail?.actorId)) event.preventDefault();
  });
  document.addEventListener('ptf-older-match', event => {
    if (matchesActor(event.detail?.actorId)) event.preventDefault();
  });
  const compactKey = 'ptf:compact';
  function setCompact(value) {
    document.dispatchEvent(new CustomEvent('ptf-compact-setting', { detail: value !== false }));
  }
  chrome.storage.local.get(compactKey).then(values => setCompact(values[compactKey])).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (compactKey in changes) setCompact(changes[compactKey].newValue);
    if (viewer && groupsReady && groupsKey(viewer) in changes) {
      applyGroups(changes[groupsKey(viewer)].newValue);
    }
    if (viewer && groupsReady && directoryKey(viewer) in changes) {
      const snapshot = changes[directoryKey(viewer)].newValue;
      if (Array.isArray(snapshot?.people) && (!directory || snapshot.updatedAt > directory.updatedAt)) {
        restoreDirectory(snapshot);
        if (!picker.hidden) showEditor();
      }
    }
  });
  render();
})();
