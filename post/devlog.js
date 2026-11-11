const root = document.getElementById('devlog');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function pad(value) { return String(value).padStart(2, '0'); }
function formatDate(value) { return String(value || '').replaceAll('-', '.'); }
function sourceLabel(value) { return String(value || '').replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, ''); }

/* Kinetic headline ------------------------------------------------------- */
function splitHeadline() {
  for (const line of document.querySelectorAll('.title-line')) {
    const text = line.textContent || '';
    line.textContent = '';
    let index = 0;
    for (const char of text) {
      const span = element('span', 'char', char === ' ' ? '\u00a0' : char);
      span.style.setProperty('--i', String(index++));
      line.append(span);
    }
  }
}

/* Typewriter ------------------------------------------------------------- */
function typeDek(node) {
  if (!node) return;
  const text = node.textContent.replace('▮', '').trim();
  if (reduceMotion) { node.textContent = text; return; }
  node.textContent = '';
  const cursor = element('span', 'type-cursor', '▮');
  cursor.setAttribute('aria-hidden', 'true');
  node.append(cursor);
  let index = 0;
  const tick = () => {
    if (index >= text.length) { cursor.remove(); return; }
    const char = text[index++];
    cursor.before(document.createTextNode(char));
    window.setTimeout(tick, char === ' ' ? 8 : 12 + (index % 5));
  };
  tick();
}

/* Ticker ----------------------------------------------------------------- */
function buildTicker(entries) {
  const track = document.getElementById('ticker-track');
  if (!track) return;
  const group = element('div', 'ticker-group');
  entries.forEach((item, index) => {
    const row = element('span', 'ticker-item');
    row.append(element('b', '', pad(index + 1)), document.createTextNode(item.title.toUpperCase()));
    group.append(row);
  });
  track.replaceChildren(group, group.cloneNode(true));
}

/* Milestone log ---------------------------------------------------------- */
let entryObserver;
function observeEntries() {
  const entries = document.querySelectorAll('.entry');
  if (reduceMotion) { entries.forEach(entry => entry.classList.add('is-visible')); return; }
  if (entryObserver) entryObserver.disconnect();
  entryObserver = new IntersectionObserver(found => {
    for (const result of found) {
      if (!result.isIntersecting) continue;
      result.target.classList.add('is-visible');
      entryObserver.unobserve(result.target);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -7% 0px' });
  entries.forEach(entry => entryObserver.observe(entry));
}

function renderEntries(entries) {
  root.replaceChildren();
  entries.forEach((item, index) => {
    const article = element('article', 'entry');
    article.style.setProperty('--delay', `${Math.min(index, 12) * 18}ms`);
    article.dataset.index = pad(index + 1);

    const rail = element('div', 'entry-rail');
    rail.append(element('div', 'entry-index', pad(index + 1)));

    const body = element('div', 'entry-body');
    const meta = element('div', 'entry-meta');
    meta.append(element('span', 'entry-date', formatDate(item.date)));
    meta.append(element('span', 'entry-signal', 'MILESTONE'));
    if (item.source) meta.append(element('span', 'entry-source', sourceLabel(item.source)));

    const title = element('h2', 'entry-title', item.title);
    const summary = element('p', 'entry-summary', item.summary);

    const details = element('details', 'entry-details');
    const summaryRow = element('summary');
    summaryRow.append(element('span', 'summary-label', 'OPEN BUILD NOTES'), element('span', 'summary-mark'));
    details.append(summaryRow);
    for (const paragraph of item.detail.split(/\n\s*\n/)) {
      details.append(element('p', '', paragraph.replace(/^##\s+/gm, '')));
    }

    const actions = element('div', 'entry-actions');
    if (item.commit) {
      const commit = element('a', 'commit-link', 'SOURCE COMMIT ↗');
      commit.href = item.commit;
      commit.rel = 'noreferrer';
      actions.append(commit);
    }
    if (item.pr) {
      const pr = element('a', 'commit-link secondary', 'PULL REQUEST ↗');
      pr.href = item.pr;
      pr.rel = 'noreferrer';
      actions.append(pr);
    }

    body.append(meta, title, summary, details, actions);
    article.append(rail, body);
    root.append(article);
  });
  const count = document.getElementById('log-count');
  if (count) count.textContent = `${pad(entries.length)} MILESTONES · LIVE`;
  observeEntries();
  document.dispatchEvent(new Event('motion:scan'));
}

/* Scroll meter / clock --------------------------------------------------- */
function wireChrome() {
  const meter = document.getElementById('scroll-meter');
  const update = () => {
    if (!meter) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    meter.style.width = `${(ratio * 100).toFixed(2)}%`;
  };
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  update();

  const clock = document.getElementById('scene-clock');
  const tick = () => {
    if (!clock) return;
    const now = new Date();
    clock.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  };
  tick();
  window.setInterval(tick, 15_000);
}

/* Pixel sky -------------------------------------------------------------- */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function createSky() {
  const canvas = document.getElementById('pixel-sky');
  const context = canvas && canvas.getContext('2d');
  if (!canvas || !context) return { draw() {} };
  const scale = 4;
  const random = seeded(0x5ea7);
  let width = 0, height = 0, stars = [], embers = [], ridge = [];

  function resize() {
    width = Math.max(180, Math.ceil(window.innerWidth / scale));
    height = Math.max(140, Math.ceil(window.innerHeight / scale));
    canvas.width = width;
    canvas.height = height;
    context.imageSmoothingEnabled = false;
    stars = Array.from({ length: Math.round((width * height) / 540) }, () => ({
      x: Math.floor(random() * width),
      y: Math.floor(random() * height * 0.72),
      phase: random() * Math.PI * 2,
      speed: 0.5 + random() * 1.7,
      size: random() > 0.82 ? 2 : 1,
      color: random() > 0.82 ? '#63e7ff' : random() > 0.5 ? '#b8ff6a' : '#d9f4e4',
    }));
    embers = Array.from({ length: Math.max(8, Math.round(width / 26)) }, () => ({
      x: random() * width,
      y: height * 0.45 + random() * height * 0.6,
      vy: 2 + random() * 5,
      swing: 1 + random() * 4,
      phase: random() * Math.PI * 2,
      size: random() > 0.72 ? 2 : 1,
    }));
    ridge = Array.from({ length: Math.ceil(width / 8) + 4 }, (_, index) => ({
      height: 8 + Math.floor((Math.sin(index * 0.62) + 1) * 8 + random() * 11),
      cap: 2 + Math.floor(random() * 5),
    }));
  }

  function draw(time) {
    const horizon = Math.floor(height * 0.67);
    context.globalAlpha = 1;
    context.fillStyle = '#050a12';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#07111c';
    context.fillRect(0, 0, width, horizon * 0.55);
    context.fillStyle = '#0a1622';
    context.fillRect(0, horizon * 0.55, width, horizon * 0.32);
    context.fillStyle = '#0d1b27';
    context.fillRect(0, horizon * 0.87, width, horizon * 0.13);

    for (const star of stars) {
      const glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * star.speed + star.phase));
      context.globalAlpha = glow;
      context.fillStyle = star.color;
      context.fillRect(star.x, star.y, star.size, star.size);
    }
    context.globalAlpha = 1;

    const moonX = width - Math.floor(width * 0.16);
    const moonY = Math.floor(height * 0.14);
    context.fillStyle = '#d9f4d1';
    context.fillRect(moonX, moonY, 14, 14);
    context.fillRect(moonX - 2, moonY + 3, 18, 8);
    context.fillRect(moonX + 3, moonY - 2, 8, 18);
    context.fillStyle = '#9fcaa8';
    context.fillRect(moonX + 7, moonY + 4, 5, 5);
    context.fillRect(moonX + 3, moonY + 9, 3, 3);

    const mountainShift = Math.floor(time * 1.2) % 8;
    ridge.forEach((peak, index) => {
      const x = index * 8 - mountainShift;
      context.fillStyle = '#0b1b24';
      context.fillRect(x, horizon - peak.height, 8, peak.height);
      context.fillRect(x + 2, horizon - peak.height - peak.cap, 4, peak.cap);
    });

    const skylineShift = Math.floor(time * 3) % 48;
    for (let index = 0; index < Math.ceil(width / 14) + 4; index += 1) {
      const x = index * 14 - skylineShift;
      const tower = 6 + ((index * 37) % 22);
      context.fillStyle = '#091820';
      context.fillRect(x, horizon - tower, 11, tower);
      for (let y = horizon - tower + 4; y < horizon - 3; y += 5) {
        if ((index + y) % 3 === 0) {
          context.fillStyle = '#ffc85a';
          context.fillRect(x + 2, y, 2, 2);
        }
      }
    }

    context.fillStyle = '#07130f';
    context.fillRect(0, horizon, width, height - horizon);
    context.fillStyle = '#0b1f17';
    context.fillRect(0, horizon + 7, width, height - horizon - 7);
    context.fillStyle = '#10291e';
    context.fillRect(0, horizon + 17, width, height - horizon - 17);

    const treeShift = Math.floor(time * 6) % 64;
    const treeY = horizon + 6;
    for (let index = -1; index < Math.ceil(width / 34) + 2; index += 1) {
      const x = index * 34 - treeShift;
      const sway = Math.round(Math.sin(time * 1.1 + index) * 2);
      context.fillStyle = '#0a1c15';
      context.fillRect(x, treeY - 16, 3, 16);
      context.fillStyle = '#123324';
      context.fillRect(x - 7 + sway, treeY - 25, 17, 9);
      context.fillRect(x - 5 + sway, treeY - 30, 13, 6);
      context.fillRect(x - 2 + sway, treeY - 34, 7, 5);
    }

    for (const ember of embers) {
      const y = ((ember.y - time * ember.vy) % (height + 20) + height + 20) % (height + 20);
      const x = ember.x + Math.round(Math.sin(time + ember.phase) * ember.swing);
      context.globalAlpha = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(time * 2 + ember.phase));
      context.fillStyle = ember.size > 1 ? '#ffc85a' : '#ff6f9c';
      context.fillRect(Math.round(x), Math.round(y), ember.size, ember.size);
    }
    context.globalAlpha = 1;
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw };
}

/* Hero pixel diorama ------------------------------------------------------ */
function createScene() {
  const canvas = document.getElementById('hero-canvas');
  const context = canvas && canvas.getContext('2d');
  if (!canvas || !context) return { draw() {} };
  const W = 192, H = 144;
  const starList = Array.from({ length: 22 }, (_, index) => ({
    x: (index * 47 + 13) % W,
    y: 8 + ((index * 31) % 62),
    phase: index * 1.7,
    size: index % 5 === 0 ? 2 : 1,
  }));

  function pixel(x, y, w, h, color) {
    context.fillStyle = color;
    context.fillRect(Math.round(x), Math.round(y), Math.max(0, Math.round(w)), Math.max(0, Math.round(h)));
  }
  function tree(x, ground, scale, sway) {
    const s = Math.max(1, Math.round(scale));
    const off = Math.round(Math.sin(sway) * s);
    pixel(x, ground - 15 * s, 3 * s, 15 * s, '#3a2a1c');
    pixel(x - 6 * s + off, ground - 24 * s, 15 * s, 7 * s, '#1d4d34');
    pixel(x - 4 * s + off, ground - 29 * s, 11 * s, 6 * s, '#276440');
    pixel(x - 1 * s + off, ground - 33 * s, 7 * s, 5 * s, '#2f7a4b');
  }
  function agent(x, ground, coat, hat, phase, time) {
    const bob = Math.sin(time * 5 + phase) > 0.55 ? -1 : 0;
    const y = ground + bob;
    pixel(x - 3, ground + 9, 7, 1, 'rgba(0,0,0,.4)');
    pixel(x, y + 3, 4, 6, coat);
    pixel(x - 1, y + 1, 6, 3, hat);
    pixel(x + 1, y + 2, 3, 1, '#ffe0bd');
    pixel(x - 1, y + 4, 1, 3, coat);
    pixel(x + 4, y + 4, 1, 3, coat);
    pixel(x, y + 9, 1, 2, '#17231d');
    pixel(x + 3, y + 9, 1, 2, '#17231d');
  }

  function draw(time) {
    context.imageSmoothingEnabled = false;
    pixel(0, 0, W, H, '#08101c');
    pixel(0, 0, W, 42, '#0a1422');
    pixel(0, 42, W, 30, '#0d1a2a');
    pixel(0, 72, W, 40, '#102232');
    pixel(0, 108, W, 36, '#143026');
    pixel(0, 112, W, 32, '#193a2c');
    pixel(0, 124, W, 20, '#204632');

    for (const star of starList) {
      const glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * 1.6 + star.phase));
      context.globalAlpha = glow;
      pixel(star.x, star.y, star.size, star.size, star.size > 1 ? '#63e7ff' : '#d9f4e4');
    }
    context.globalAlpha = 1;

    pixel(148, 18, 14, 14, '#dff6c8');
    pixel(146, 21, 18, 8, '#dff6c8');
    pixel(151, 16, 8, 18, '#dff6c8');
    pixel(155, 22, 5, 5, '#9fcaa8');
    pixel(150, 26, 3, 3, '#9fcaa8');

    for (let index = 0; index < 25; index += 1) {
      const x = index * 8 - (Math.floor(time * 0.8) % 8);
      const peak = 9 + ((index * 13) % 12);
      pixel(x, 102 - peak, 8, peak, '#0b1b24');
      pixel(x + 2, 102 - peak - 3, 4, 3, '#0b1b24');
    }

    for (let index = 0; index < 16; index += 1) {
      const x = index * 14 - (Math.floor(time * 1.6) % 14);
      const tower = 5 + ((index * 11) % 15);
      pixel(x, 108 - tower, 10, tower, '#091820');
      if (index % 2 === 0) pixel(x + 2, 108 - tower + 3, 2, 2, '#ffc85a');
    }

    pixel(0, 108, W, 36, '#143026');
    pixel(0, 112, W, 32, '#193a2c');
    pixel(0, 124, W, 20, '#204632');
    pixel(60, 122, 72, 7, '#3b3426');
    pixel(66, 124, 60, 4, '#4a4030');

    tree(24, 128, 1, time * 1.2);
    tree(42, 132, 1, time * 1.1 + 1);
    tree(166, 126, 1, time * 1.3 + 2);
    tree(180, 132, 1, time * 1.2 + 3);

    pixel(86, 126, 22, 4, '#4a3020');
    pixel(88, 123, 18, 3, '#5d3d27');
    const flicker = Math.sin(time * 8) + Math.sin(time * 13) * 0.6;
    const flameHeight = 12 + Math.round(flicker * 2);
    pixel(93, 126 - flameHeight, 7, flameHeight, '#ff6f3d');
    pixel(95, 128 - flameHeight, 5, flameHeight - 2, '#ffc85a');
    pixel(97, 130 - flameHeight, 3, Math.max(2, flameHeight - 5), '#fff1b8');
    pixel(94, 121, 2, 2, '#ff6f3d');
    pixel(101, 119, 2, 2, '#ffc85a');
    for (let index = 0; index < 7; index += 1) {
      const age = (time * 18 + index * 13) % 40;
      const x = 96 + Math.sin(time * 2 + index) * 8;
      const color = index % 3 === 0 ? '#ff6f9c' : index % 2 === 0 ? '#ffc85a' : '#ff9a52';
      pixel(x, 120 - age * 0.7, 1, 1, color);
    }

    const firstX = 62 + Math.round(Math.sin(time * 0.45) * 20);
    const secondX = 126 + Math.round(Math.sin(time * 0.45 + 2.4) * 17);
    agent(firstX, 118, '#2f7d8a', '#b8ff6a', 0, time);
    agent(secondX, 120, '#8a4f8f', '#ff6f9c', 1.6, time);

    context.globalAlpha = 0.16;
    pixel(0, 100, W, 14, '#63e7ff');
    context.globalAlpha = 1;
  }

  return { draw };
}

/* Boot ------------------------------------------------------------------- */
function bootAnimations() {
  const sky = createSky();
  const scene = createScene();
  if (reduceMotion) {
    sky.draw(0);
    scene.draw(0);
    return;
  }
  let last = 0;
  const frame = time => {
    if (!document.hidden && time - last >= 50) {
      last = time;
      sky.draw(time / 1000);
      scene.draw(time / 1000);
    }
    window.requestAnimationFrame(frame);
  };
  window.requestAnimationFrame(frame);
}

splitHeadline();
typeDek(document.getElementById('hero-dek'));
wireChrome();
bootAnimations();

async function load() {
  const response = await fetch('/post/devlog.json');
  if (!response.ok) throw new Error('Build log unavailable');
  const data = await response.json();
  if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('Build log format unavailable');
  buildTicker(data.entries);
  renderEntries(data.entries);
}

load().catch(error => {
  root.replaceChildren(element('p', 'log-loading', error.message));
  const count = document.getElementById('log-count');
  if (count) count.textContent = 'LOG OFFLINE';
});
