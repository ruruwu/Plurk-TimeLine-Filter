(() => {
  const prototype = window.PlurkTimeline?.prototype;
  const originalAdd = prototype?.addPlurks;
  if (typeof originalAdd !== 'function') return;

  const marker = 'data-ptf-native-poc';
  let active;
  let holder;
  let enabled = true;
  let olderSearch;

  function setPosition(state, left) {
    state.container.style.left = left;
    state.background.style.left = left;
  }

  function matches(item, eventName = 'ptf-compact-match') {
    const { element, plurk } = item;
    if (!plurk || plurk.anonymous || plurk.is_gam_ad) return false;
    const author = element?.querySelector?.('td.td_qual a.name[data-uid]');
    const actor = author?.dataset.uid ?? plurk.replurker_id ?? plurk.owner_id;
    // Ask the isolated filter for a decision without passing the friend list to the page.
    return !document.dispatchEvent(new CustomEvent(eventName, {
      cancelable: true,
      detail: { actorId: String(actor ?? '') }
    }));
  }

  function reportOlder(message, busy = false) {
    document.dispatchEvent(new CustomEvent('ptf-older-status', { detail: { message, busy } }));
  }

  function isLoading() {
    return document.getElementById('div_loading')?.checkVisibility({
      visibilityProperty: true, opacityProperty: true
    });
  }

  function waitForOlderBatch(timeline, before) {
    return new Promise(resolve => {
      const deadline = Date.now() + 10000;
      const timer = setInterval(() => {
        if (holder !== timeline || !timeline.holder.isConnected) {
          clearInterval(timer);
          resolve();
          return;
        }
        const added = timeline.items.filter(item => item.plurk && !before.has(olderKey(item)));
        if ((added.length && !isLoading()) || Date.now() >= deadline) {
          clearInterval(timer);
          resolve(added);
        }
      }, 100);
    });
  }

  function olderKey({ plurk }) {
    return `${plurk.plurk_id}:${plurk.replurker_id ?? ''}`;
  }

  async function findOlder() {
    if (olderSearch) return;
    const timeline = holder;
    if (!timeline?.holder?.isConnected || !Array.isArray(timeline.items) ||
        typeof timeline.onScrollEnd !== 'function') {
      reportOlder('目前無法從這個河道載入更早的噗。');
      return;
    }
    if (isLoading()) {
      reportOlder('噗浪正在載入，請稍後再試。');
      return;
    }
    const all = document.querySelector('.ptf-controls')?.dataset.mode === 'all';
    const limit = all ? 1 : 5;
    const search = { cancelled: false };
    olderSearch = search;
    let message = '';
    try {
      for (let batch = 1; batch <= limit; batch++) {
        reportOlder(`正在找更早的噗（第 ${batch}／${limit} 批）…`, true);
        const before = new Set(timeline.items.filter(item => item.plurk).map(olderKey));
        timeline.onScrollEnd(2);
        const added = await waitForOlderBatch(timeline, before);
        if (search.cancelled || !added) return;
        if (!added.length) {
          message = '噗浪沒有回傳更早的噗，請稍後再試。';
          return;
        }
        const count = all ? added.length : added.filter(item => matches(item, 'ptf-older-match')).length;
        if (count) {
          message = `已載入 ${count} 則更早的噗，往河道較舊端就能看到。`;
          return;
        }
      }
      message = `往前找了 ${limit} 批，還沒有符合的噗。可以再找一次。`;
    } catch {
      message = '載入更早的噗時發生錯誤，請稍後再試。';
    } finally {
      olderSearch = undefined;
      reportOlder(search.cancelled ? '' : message);
    }
  }

  function compactRelayout(state, args) {
    const { layout, relayout, timeline } = state;
    const mode = document.querySelector('.ptf-controls')?.dataset.mode;
    if (!mode || mode === 'all') {
      if (document.body.hasAttribute(marker)) {
        document.body.removeAttribute(marker);
        document.dispatchEvent(new Event('ptf-compact-ended'));
      }
      return Reflect.apply(relayout, layout, args);
    }
    const descriptor = Object.getOwnPropertyDescriptor(layout, '_generateBlocks');
    const generate = layout._generateBlocks;
    document.body.setAttribute(marker, '');
    document.dispatchEvent(new Event('ptf-compact-started'));
    const items = timeline.items.filter(item => matches(item));
    if (!items.length) {
      document.body.removeAttribute(marker);
      document.dispatchEvent(new Event('ptf-compact-ended'));
      return Reflect.apply(relayout, layout, args);
    }
    try {
      layout._generateBlocks = function (block) {
        if (block.items !== timeline.items) return generate.call(this, block);
        return generate.call(this, { ...block, items: items.map(item => ({ ...item, track: undefined })) });
      };
      const result = Reflect.apply(relayout, layout, args);
      const left = Number.parseFloat(state.container.style.left) || 0;
      const minimum = Math.min(0, timeline.holder.clientWidth - state.container.offsetWidth);
      if (left < minimum || left > 0) {
        // Render at the corrected position without invoking the native scroll-end callback.
        const corrected = Math.min(0, Math.max(minimum, left));
        setPosition(state, `${corrected}px`);
        layout._generateBlocksElements(corrected);
      }
      document.dispatchEvent(new Event('ptf-compact-rendered'));
      return result;
    } finally {
      if (descriptor) Object.defineProperty(layout, '_generateBlocks', descriptor);
      else delete layout._generateBlocks;
    }
  }

  function stop(rebuild = true) {
    if (!active) return;
    const state = active;
    active = undefined;
    if (state.descriptor) Object.defineProperty(state.layout, 'relayout', state.descriptor);
    else delete state.layout.relayout;
    const wasCompact = document.body.hasAttribute(marker);
    document.body.removeAttribute(marker);
    if (rebuild && wasCompact && state.container.isConnected) {
      try {
        setPosition(state, state.originalLeft);
        state.relayout.call(state.layout);
      } catch {
        // Let the isolated filter resume its DOM fallback.
      }
    }
    document.dispatchEvent(new Event('ptf-compact-ended'));
  }

  prototype.addPlurks = function (...args) {
    const candidate = this.timelineHolder;
    if (candidate?.holder?.id === 'timeline_holder') {
      if (active && (candidate !== holder || candidate.layout !== active.layout)) stop(false);
      holder = candidate;
    }
    const result = Reflect.apply(originalAdd, this, args);
    if (candidate?.holder?.id === 'timeline_holder') start();
    return result;
  };

  function start() {
    if (!enabled || active) return;
    const layout = holder?.layout;
    const container = holder?.blockCnt;
    const background = holder?.blockBg;
    if (!(container instanceof HTMLElement) || !container.isConnected || !(background instanceof HTMLElement) ||
        typeof layout?._generateBlocks !== 'function' || typeof layout._generateBlocksElements !== 'function' ||
        typeof layout.relayout !== 'function' || !Array.isArray(holder.items)) return;
    const state = { layout, container, background, timeline: holder, relayout: layout.relayout,
      descriptor: Object.getOwnPropertyDescriptor(layout, 'relayout'), originalLeft: container.style.left };

    try {
      layout.relayout = function (...args) {
        try {
          return compactRelayout(state, args);
        } catch {
          stop(false);
          setPosition(state, state.originalLeft);
          return Reflect.apply(state.relayout, this, args);
        }
      };
      active = state;
      const mode = document.querySelector('.ptf-controls')?.dataset.mode;
      if (mode && mode !== 'all') layout.relayout();
    } catch {
      stop();
    }
  }

  document.addEventListener('ptf-find-older', event => {
    event.preventDefault();
    findOlder();
  });
  document.addEventListener('ptf-filter-changed', () => {
    if (olderSearch) olderSearch.cancelled = true;
    reportOlder('', !!olderSearch);
    const mode = document.querySelector('.ptf-controls')?.dataset.mode;
    if ((mode && mode !== 'all') || document.body.hasAttribute(marker)) active?.layout.relayout();
  });
  document.addEventListener('ptf-compact-setting', event => {
    if (typeof event.detail !== 'boolean') return;
    enabled = event.detail;
    if (enabled) start();
    else stop();
  });
})();
