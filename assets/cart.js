// The library page's basket: tick what you want while you watch it.
//
// It lives in this browser and nowhere else. Nothing is sent anywhere, because there is no
// checkout yet, and the page says so rather than pretending. When checkout exists this is the
// list it reads.
const KEY = 'mocapwork.cart.v1';

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];   // private windows and cleared storage are normal, not errors
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* the page still works, the basket just will not survive a reload */ }
}

const bar = document.getElementById('cart-bar');
const count = document.getElementById('cart-count');
const total = document.getElementById('cart-total');
const clear = document.getElementById('cart-clear');
const boxes = [...document.querySelectorAll('.pick input[type=checkbox]')];
const price = Number(document.body.dataset.scenePrice || 0);

function money(cents) {
  return '$' + (cents / 100).toFixed(2);
}

function paint() {
  const chosen = boxes.filter((b) => b.checked);
  const n = chosen.length;
  if (count) count.textContent = n === 1 ? '1 scene' : `${n} scenes`;
  if (total) total.textContent = money(n * price);
  if (bar) bar.hidden = n === 0;
  for (const b of boxes) {
    const row = b.closest('li');
    if (row) row.classList.toggle('picked', b.checked);
  }
}

const saved = new Set(read());
for (const b of boxes) {
  b.checked = saved.has(b.value);
  b.addEventListener('change', () => {
    const list = boxes.filter((x) => x.checked).map((x) => x.value);
    write(list);
    paint();
  });
}
if (clear) {
  clear.addEventListener('click', () => {
    for (const b of boxes) b.checked = false;
    write([]);
    paint();
  });
}
paint();
