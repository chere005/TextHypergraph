const overscan = 4;

export function createScrollList(list, renderRow) {
  function spacer() {
    const node = document.createElement('li');
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  const leading = spacer();
  const trailing = spacer();
  const mounted = new Map();
  let count = 0;
  let rowHeight = 0;
  let frame = 0;
  list.setAttribute('role', 'list');
  list.tabIndex = -1;
  list.replaceChildren(leading, trailing);

  function render() {
    const height = list.clientHeight;
    if (!count || !height || !rowHeight) return;
    const start = Math.max(0, Math.floor(list.scrollTop / rowHeight) - overscan);
    const end = Math.min(count, Math.ceil((list.scrollTop + height) / rowHeight) + overscan);
    for (const [index, row] of mounted) {
      if (index >= start && index < end) continue;
      if (row.contains(document.activeElement)) list.focus({ preventScroll:true });
      row.remove();
      mounted.delete(index);
    }
    // Keep the scrollbar mapped to every result while only mounting nearby rows.
    leading.style.height = start * rowHeight + 'px';
    trailing.style.height = (count - end) * rowHeight + 'px';
    let next = trailing;
    for (let index = end - 1; index >= start; index--) {
      let row = mounted.get(index);
      if (!row) {
        row = renderRow(index);
        row.dataset.rowIndex = index;
        row.setAttribute('aria-posinset', index + 1);
        row.setAttribute('aria-setsize', count);
        row.querySelector('button').tabIndex = -1;
        list.insertBefore(row, next);
        mounted.set(index, row);
      }
      next = row;
    }
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  function setRows(total) {
    if (list.contains(document.activeElement) && document.activeElement !== list) list.focus({ preventScroll:true });
    count = total;
    list.tabIndex = count ? 0 : -1;
    rowHeight = parseFloat(getComputedStyle(list).getPropertyValue('--corpus-row-height'));
    mounted.clear();
    leading.style.height = '0px';
    trailing.style.height = count * rowHeight + 'px';
    list.replaceChildren(leading, trailing);
    list.scrollTop = 0;
    render();
  }

  function reveal(index) {
    if (index < 0 || index >= count || !rowHeight) return;
    const top = index * rowHeight;
    const bottom = top + rowHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    render();
  }

  list.addEventListener('scroll', schedule, { passive:true });
  new ResizeObserver(render).observe(list);
  list.addEventListener('keydown', event => {
    if (!count || !rowHeight || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const first = Math.floor(list.scrollTop / rowHeight);
    const focusedIndex = event.target.closest('[data-row-index]')?.dataset.rowIndex;
    const current = focusedIndex === undefined ? first : Number(focusedIndex);
    const page = Math.max(1, Math.floor(list.clientHeight / rowHeight));
    const destinations = { ArrowUp:current - 1, ArrowDown:current + 1, PageUp:current - page,
      PageDown:current + page, Home:0, End:count - 1 };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(count - 1, destinations[event.key]));
    reveal(index);
    mounted.get(index)?.querySelector('button').focus({ preventScroll:true });
  });

  return { setRows, reveal };
}
