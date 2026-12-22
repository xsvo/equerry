/*
 * Phone version only: Dailies, To-dos and Rewards side by side, one at a
 * time, swiped left and right (CSS scroll snap in css/phone.css), with a
 * small tab row above showing which one is open. The page is redrawn often,
 * so the open panel is put back after every redraw.
 */
(function () {
  'use strict';
  if (!window.HT_PHONE) return;
  const main = document.getElementById('main');
  let idx = 0;
  let ro = null;

  function setup() {
    const cols = main.querySelector('.columns');
    if (!cols || cols.dataset.panels) return;
    cols.dataset.panels = '1';
    const panels = Array.from(cols.children).filter((c) => c.classList.contains('column'));
    if (panels.length < 2) return;
    const tabs = document.createElement('div');
    tabs.className = 'panel-tabs segmented';
    tabs.setAttribute('role', 'tablist');
    panels.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      const h = p.querySelector('.column-head h2');
      b.textContent = h ? h.textContent : p.dataset.type;
      b.addEventListener('click', () => go(i, true));
      tabs.appendChild(b);
    });
    cols.parentNode.insertBefore(tabs, cols);

    const step = () => panels[1].offsetLeft - panels[0].offsetLeft || cols.clientWidth;
    function mark() {
      Array.from(tabs.children).forEach((b, i) => {
        b.classList.toggle('on', i === idx);
        b.setAttribute('aria-selected', String(i === idx));
      });
      // Only as tall as the open panel, so a short one leaves no empty page below.
      cols.style.height = panels[idx].offsetHeight + 'px';
      if (ro) ro.disconnect();
      ro = new ResizeObserver(() => (cols.style.height = panels[idx].offsetHeight + 'px'));
      ro.observe(panels[idx]);
    }
    function go(i, smooth) {
      idx = Math.max(0, Math.min(panels.length - 1, i));
      cols.scrollTo({ left: idx * step(), behavior: smooth ? 'smooth' : 'instant' });
      mark();
    }
    let t = null;
    cols.addEventListener(
      'scroll',
      () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const i = Math.round(cols.scrollLeft / step());
          if (i !== idx) {
            idx = i;
            mark();
            // Scrolled far down a long list: bring the new panel's top into view.
            const bar = document.querySelector('.topbar');
            const top = tabs.getBoundingClientRect().top - (bar ? bar.offsetHeight : 0) - 6;
            if (top < 0) window.scrollBy({ top, behavior: 'instant' });
          }
        }, 60);
      },
      { passive: true }
    );
    go(idx, false);
  }

  new MutationObserver(setup).observe(main, { childList: true });
  setup();
})();
