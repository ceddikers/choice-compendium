// Drag and drop with a mouse, pen or finger. On touch a short hold picks a character up, so swiping still scrolls.
//   Drag.attach(root, { chip, zone, panel, start(id) -> ids, drop(ids, zoneEl, beforeId) })
const Drag = (() => {
  const HOLD = 220, SLOP = 5, EDGE = 70;

  function attach(root, opts) {
    let press = null, drag = null;

    root.addEventListener('pointerdown', (e) => {
      const chip = e.target.closest(opts.chip);
      if (!chip || e.button !== 0 || drag) return;
      press = { chip, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === 'touch' };
      if (press.touch) press.timer = setTimeout(() => press && begin(press.x, press.y), HOLD);
    });
    const cancelPress = () => { if (press) clearTimeout(press.timer); press = null; };

    function begin(x, y) {
      const ids = opts.start(press.chip.dataset.id);
      const ghost = document.createElement('div');
      ghost.className = 'ghost';
      ghost.append(press.chip.querySelector('img').cloneNode());
      if (ids.length > 1) ghost.insertAdjacentHTML('beforeend', `<b>${ids.length}</b>`);
      document.body.append(ghost);
      const mark = document.createElement('i');
      mark.className = 'drop-mark';
      drag = { ids, ghost, mark, x, y, pointer: press.id, touch: press.touch };
      document.body.classList.add('dragging');
      for (const id of ids) for (const c of root.querySelectorAll(`${opts.chip}[data-id="${CSS.escape(id)}"]`)) c.classList.add('lifted');
      if (press.touch && navigator.vibrate) navigator.vibrate(12);
      press = null;
      move(x, y);
      drag.frame = requestAnimationFrame(scroll);
    }

    function move(x, y) {
      drag.x = x; drag.y = y;
      drag.ghost.style.transform = `translate(${x}px, ${y}px)`;
      const under = document.elementFromPoint(x, y);
      const zone = under && under.closest(opts.zone);
      if (zone !== drag.zone) {
        if (drag.zone) drag.zone.classList.remove('over');
        if (zone) zone.classList.add('over');
        drag.zone = zone;
      }
      drag.before = null;
      if (!zone || zone.dataset.sorted === 'no') { drag.mark.remove(); return; }
      // First chip that sits after the pointer in reading order
      const next = [...zone.querySelectorAll(opts.chip)].find((c) => {
        const r = c.getBoundingClientRect();
        return y < r.top || (y <= r.bottom && x < r.left + r.width / 2);
      });
      drag.before = next ? next.dataset.id : null;
      const box = next || zone.querySelector('[data-end]');
      if (box && box.previousElementSibling !== drag.mark) box.before(drag.mark);
    }

    // Scrolls whatever is under the pointer (the unranked panel or the page) near its edges
    function scroll() {
      if (!drag) return;
      const { x, y } = drag;
      let el = document.elementFromPoint(x, y);
      while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
      const page = !el || el === document.body || el === document.documentElement;
      // On phones the unranked panel covers the bottom of the page, so the page's lower edge is where the panel starts
      const panel = page && opts.panel && root.querySelector(opts.panel).getBoundingClientRect();
      const covered = panel && x >= panel.left && x <= panel.right && panel.top > y;
      const box = page ? { top: 0, bottom: covered ? panel.top : innerHeight } : el.getBoundingClientRect();
      const top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight);
      const by = y < top + EDGE ? -(top + EDGE - y) / 5 : y > bottom - EDGE ? (y - bottom + EDGE) / 5 : 0;
      if (by) { (page ? window : el).scrollBy(0, by); move(x, y); }
      drag.frame = requestAnimationFrame(scroll);
    }

    function end(dropped) {
      const d = drag;
      if (!d) return;
      drag = null;
      cancelAnimationFrame(d.frame);
      d.ghost.remove();
      d.mark.remove();
      document.body.classList.remove('dragging');
      if (d.zone) d.zone.classList.remove('over');
      for (const c of root.querySelectorAll('.lifted')) c.classList.remove('lifted');
      // The click that follows a mouse drop must not count as a click on the character
      if (!d.touch) {
        const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
        addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', eat, { capture: true }), 0);
      }
      if (dropped && d.zone) opts.drop(d.ids, d.zone, d.before);
    }

    const on = {
      pointermove(e) {
        if (drag && e.pointerId === drag.pointer) move(e.clientX, e.clientY);
        else if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) {
          if (press.touch) cancelPress(); else begin(e.clientX, e.clientY);
        }
      },
      pointerup(e) { cancelPress(); if (drag && e.pointerId === drag.pointer) end(true); },
      pointercancel(e) { cancelPress(); if (drag && e.pointerId === drag.pointer) end(false); },
      keydown(e) { if (drag && e.key === 'Escape') end(false); },
      blur() { cancelPress(); end(false); },
    };
    const holdStill = (e) => { if (drag) e.preventDefault(); };
    for (const k in on) addEventListener(k, on[k]);
    root.addEventListener('touchmove', holdStill, { passive: false });
    root.addEventListener('contextmenu', (e) => { if (drag || (press && press.touch)) e.preventDefault(); });
    root.addEventListener('dragstart', (e) => e.preventDefault());
    return () => { end(false); cancelPress(); for (const k in on) removeEventListener(k, on[k]); };
  }
  return { attach };
})();
