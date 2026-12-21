import { L } from './i18n.js';
import { createCity } from './city.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 980px)').matches;

/* ---------------- i18n ---------------- */
let lang = (() => {
  const q = new URLSearchParams(location.search).get('lang'); if (L[q]) return q;
  try { const s = localStorage.getItem('uq-lang'); if (L[s]) return s; } catch (e) {}
  const n = (navigator.language || 'ru').slice(0, 2); return L[n] ? n : 'ru';
})();
const T = k => L[lang][k];
const onLang = [];
function applyLang(l) {
  lang = l; try { localStorage.setItem('uq-lang', l); } catch (e) {}
  document.documentElement.lang = l; document.title = T('title');
  $$('[data-i]').forEach(el => { const v = T(el.dataset.i); if (typeof v === 'string') el.innerHTML = v; });
  $$('[data-i-aria]').forEach(el => el.setAttribute('aria-label', T(el.dataset.iAria)));
  $$('[data-i-alt]').forEach(el => el.alt = T(el.dataset.iAlt));
  $$('.langs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.l === l));
  onLang.forEach(f => f());
}
$$('.langs').forEach(g => [['ru', 'RU'], ['uz', 'UZ'], ['en', 'EN']].forEach(([k, t]) => {
  const b = document.createElement('button'); b.type = 'button'; b.dataset.l = k; b.lang = k; b.textContent = t; b.onclick = () => applyLang(k); g.appendChild(b);
}));
const fmt = n => Math.round(n).toLocaleString(T('loc')).replace(/[\u00a0\u202f,]/g, ' ') + ' ' + T('cur');
applyLang(lang);

/* ---------------- clock ---------------- */
const clockFmt = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', second: '2-digit' });
setInterval(() => { $('#clock').textContent = clockFmt.format(new Date()); }, 1000);

/* ---------------- tariffs (no map needed) ---------------- */
const PLANS = { min: { min: 5, max: 180, step: 5, val: 25, price: n => n * 900, label: 'durMin', note: 'nMin' },
  hour: { min: 1, max: 12, step: 1, val: 3, price: n => n * 45000, label: 'durHour', note: 'nHour' },
  day: { min: 1, max: 14, step: 1, val: 2, price: n => n * 390000, label: 'durDay', note: 'nDay' } };
let plan = 'min';
const dur = $('#dur');
function calc() { const p = PLANS[plan], n = +dur.value; $('#dur-l').textContent = T(p.label)(n); $('#cost').textContent = fmt(p.price(n)); $('#calc-n').textContent = T(p.note); }
$$('[data-plan]').forEach(b => b.onclick = () => {
  $$('[data-plan]').forEach(x => x.setAttribute('aria-selected', x === b)); plan = b.dataset.plan;
  const p = PLANS[plan]; dur.min = p.min; dur.max = p.max; dur.step = p.step; dur.value = p.val; calc();
});
dur.oninput = calc; onLang.push(calc); calc();
$$('[data-store]').forEach(b => b.onclick = () => $('#store-msg').textContent = T('storeMsg'));

/* ---------------- reel (pinned horizontal photo story) ---------------- */
const reel = $('#reel'), night = $('#night');
$$('.shot img').forEach(img => { const f = document.createElement('div'); f.className = 'frame'; img.replaceWith(f); f.appendChild(img); });
function reelUpdate() {
  const r = night.getBoundingClientRect(), total = night.offsetHeight - innerHeight;
  const p = Math.min(1, Math.max(0, -r.top / total));
  const maxX = reel.scrollWidth - innerWidth;
  reel.style.transform = `translateX(${-p * maxX}px)`;
  $$('.shot').forEach(s => {
    const b = s.getBoundingClientRect(), c = (b.left + b.width / 2 - innerWidth / 2) / innerWidth; // -1..1 from centre
    const k = Math.min(1, Math.abs(c) * 1.4);
    s.style.setProperty('--ci', (k * 14).toFixed(2) + '%');
    s.style.setProperty('--sc', (1.06 + k * .22).toFixed(3));
    s.style.setProperty('--px', (c * -6).toFixed(2) + '%');
  });
}
if (!reduce) { addEventListener('scroll', reelUpdate, { passive: true }); addEventListener('resize', reelUpdate); reelUpdate(); }

/* ---------------- reveals ---------------- */
const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { threshold: .15 });
$$('section.solid h2, .car-img, .specs, .tar, .app-img, .faq').forEach(el => { el.classList.add('rv'); io.observe(el); });

/* ---------------- the city ---------------- */
const canvas = $('#city');
const ldBar = $('.ld-bar i'), ldCount = $('#ld-count');
let city;
try {
  city = await createCity(canvas, { mobile, onProgress: p => {
    ldBar.parentElement.style.setProperty('--p', p); ldBar.style.setProperty('--p', p);
    ldCount.textContent = Math.round(p * 73283).toLocaleString('ru-RU');
  } });
} catch (e) {
  console.error(e); $('.ld-t').textContent = 'WebGL error'; throw e;
}
document.body.classList.remove('loading');
const { THREE } = city;

// service zone ring (fictional) around the centre
const ZONE_R = 4800;
const zone = new THREE.Mesh(new THREE.RingGeometry(ZONE_R - 30, ZONE_R + 30, 160), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: city.uni.uTime, uA: { value: 0 } },
  vertexShader: 'varying vec2 vP; void main(){ vP=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform float uTime; uniform float uA; varying vec2 vP; void main(){ float a=atan(vP.y,vP.x); float d=.55+.45*sin(a*40.-uTime*2.);
    gl_FragColor=vec4(vec3(1.,.6,.25)*d*uA,1.); }` }));
zone.rotation.x = -Math.PI / 2; zone.position.y = 3; city.scene.add(zone);
const zoneFill = new THREE.Mesh(new THREE.CircleGeometry(ZONE_R, 160), new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
zoneFill.rotation.x = -Math.PI / 2; zoneFill.position.y = 2; city.scene.add(zoneFill);
let zoneTarget = 0;

/* ---------------- stats + nearby ---------------- */
const nearList = $('#near-list');
const dist = c => Math.hypot(c.x - city.me[0], c.y - city.me[1]);
let nearCars = [];
let nearKey = '';
function renderNear(force) {
  nearCars = city.fleet.cars.filter(c => c.state === 'free').sort((a, b) => dist(a) - dist(b)).slice(0, mobile ? 3 : 5);
  const key = lang + nearCars.map(c => c.id).join() + (city.selected ? city.selected.id : '');
  if (key === nearKey && force !== true) return; nearKey = key;
  nearList.innerHTML = '';
  nearCars.forEach(c => {
    const li = document.createElement('li'), b = document.createElement('button');
    const d = dist(c) * 1.3, w = Math.max(1, Math.round(d / 80));
    b.innerHTML = `<i class="dot"></i><span><b>${c.plate}</b><small>${Math.round(d / 10) * 10} ${T('m')} · ${w} ${T('walk')}</small></span><span class="bt">${c.battery}%</span>`;
    b.setAttribute('aria-current', city.selected === c);
    b.onclick = () => openCard(c);
    li.appendChild(b); nearList.appendChild(li);
  });
}
function renderStats() { const s = city.stats(); $('#st-free').textContent = s.free; $('#st-busy').textContent = s.busy; $('#st-charge').textContent = s.charge; }
renderNear(true); renderStats(); onLang.push(() => renderNear(true));

/* ---------------- car card ---------------- */
const card = $('#card'); let bookTimer = null, bookLeft = 0;
function openCard(c) {
  stopOrbit(); city.select(c);
  $('#card-plate').textContent = c.plate; $('#card-pct').textContent = c.battery + '%';
  $('#card-batt').parentElement.style.setProperty('--b', c.battery + '%'); $('#card-batt').style.setProperty('--b', c.battery + '%');
  $('#card-range').textContent = Math.round(c.battery * 3.2) + ' ' + T('km');
  $('#card-walk').textContent = Math.max(1, Math.round(dist(c) * 1.3 / 80)) + ' ' + T('min');
  $('#card-msg').textContent = ''; clearInterval(bookTimer);
  card.hidden = false; renderNear();
}
function closeCard() { card.hidden = true; city.select(null); clearInterval(bookTimer); renderNear(); if (!exploring && activeCam === 'hero') startOrbit(); }
$('#card-x').onclick = closeCard;
$('#book').onclick = () => {
  bookLeft = 15 * 60; clearInterval(bookTimer);
  const tick = () => { const m = String(Math.floor(bookLeft / 60)).padStart(2, '0'), s = String(bookLeft % 60).padStart(2, '0'); $('#card-msg').textContent = T('booked')(`${m}:${s}`); if (bookLeft-- <= 0) clearInterval(bookTimer); };
  tick(); bookTimer = setInterval(tick, 1000);
};
addEventListener('keydown', e => { if (e.key === 'Escape' && !card.hidden) closeCard(); });

// pick cars by clicking the map (hero area or explore mode)
canvas.addEventListener('pointermove', e => { const c = city.pick(e.clientX, e.clientY); city.setHover(c); canvas.style.cursor = c ? 'pointer' : exploring ? 'grab' : ''; });
let downAt = null;
canvas.addEventListener('pointerdown', e => downAt = [e.clientX, e.clientY]);
canvas.addEventListener('pointerup', e => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;
  const c = city.pick(e.clientX, e.clientY, mobile ? 34 : 26); if (c) openCard(c);
});

/* ---------------- explore mode ---------------- */
let exploring = false;
function setExplore(v) {
  exploring = v; document.body.classList.toggle('exploring', v); city.controls.enabled = v;
  $('#explore-done').hidden = !v; document.body.style.overflow = v ? 'hidden' : '';
  if (v) { stopOrbit(); $('#explore-done').focus(); } else { if (card.hidden) startOrbit(); $('#explore').focus(); }
}
$('#explore').onclick = () => setExplore(true);
$('#explore-done').onclick = () => setExplore(false);

/* ---------------- camera choreography ---------------- */
let orbitOn = false, orbitA = .6;
const ctr = new THREE.Vector3();
function orbitFollow(dist, pitch, cx, cy, speed = .035) {
  return (dt, t, cam, controls) => {
    orbitA += dt * speed * (reduce ? 0 : 1);
    const k = 1 - Math.exp(-dt * 2.4);
    ctr.set(cx, 0, -cy); controls.target.lerp(ctr, k);
    const want = new THREE.Vector3(controls.target.x + Math.sin(orbitA) * Math.sin(pitch) * dist, Math.cos(pitch) * dist, controls.target.z + Math.cos(orbitA) * Math.sin(pitch) * dist);
    cam.position.lerp(want, k); cam.lookAt(controls.target);
  };
}
function startOrbit() { orbitOn = true; const [x, y] = city.me; city.setFollow(orbitFollow(mobile ? 3300 : 2600, mobile ? .78 : .92, x + (mobile ? 0 : -700), y)); }
function stopOrbit() { orbitOn = false; city.setFollow(null); }

let chaseCar = null; const chaseTag = $('#chase-tag');
function chaseFollow() {
  chaseCar = city.fleet.cars.filter(c => c.state === 'busy').sort((a, b) => dist(a) - dist(b))[0];
  const back = new THREE.Vector3(), look = new THREE.Vector3();
  let hd = chaseCar.dir;
  return (dt, t, cam, controls) => {
    const c = chaseCar; let dd = c.dir - hd; dd = Math.atan2(Math.sin(dd), Math.cos(dd)); hd += dd * Math.min(1, dt * 2.2);
    look.set(c.x + Math.cos(hd) * 60, 0, -(c.y + Math.sin(hd) * 60));
    back.set(c.x - Math.cos(hd) * 190, 95, -(c.y - Math.sin(hd) * 190));
    cam.position.lerp(back, Math.min(1, dt * 2.5)); controls.target.lerp(look, Math.min(1, dt * 3)); cam.lookAt(controls.target);
    city.select(c);
  };
}

let activeCam = null;
const hubList = $('#hubs'); const SLOTS = [12, 24, 16, 10, 14];
function renderHubs() {
  hubList.innerHTML = '';
  city.hubs.forEach((h, i) => { const li = document.createElement('li'), b = document.createElement('button');
    b.innerHTML = `<span>${T('hubs')[i]}</span><small>${T('slots')(SLOTS[i])}</small>`;
    b.onclick = () => { $$('.hubs button').forEach(x => x.setAttribute('aria-current', x === b)); city.setFollow(null); city.flyTo(h[0], h[1], 520, .98, null, 2); setTimeout(() => { if (activeCam === 'hub') city.setFollow(orbitFollow(520, .98, h[0], h[1], .08)); }, 2100); };
    li.appendChild(b); hubList.appendChild(li); });
}
renderHubs(); onLang.push(renderHubs);

function setCam(name) {
  if (name === activeCam) return; activeCam = name;
  document.body.classList.toggle('cam-chase', name === 'chase');
  city.setRunning(name !== 'pause');
  zoneTarget = name === 'zones' ? 1 : 0;
  if (name !== 'chase' && chaseCar) { city.select(card.hidden ? null : city.selected); chaseCar = null; }
  if (name === 'hero') { if (card.hidden) { city.select(null); startOrbit(); } }
  else if (name === 'chase') { stopOrbit(); closeCardQuiet(); city.setFollow(chaseFollow()); }
  else if (name === 'zones') { stopOrbit(); closeCardQuiet(); city.setFollow(null); city.flyTo(0, 0, mobile ? 15000 : 11000, .32, 0, 2.6); setTimeout(() => { if (activeCam === 'zones') city.setFollow(orbitFollow(mobile ? 15000 : 11000, .32, 0, 0, .02)); }, 2700); }
  else if (name === 'hub') { stopOrbit(); closeCardQuiet(); const h = city.hubs[1]; city.setFollow(null); city.flyTo(h[0], h[1], 520, .98, 2.4, 2.6); setTimeout(() => { if (activeCam === 'hub') city.setFollow(orbitFollow(520, .98, h[0], h[1], .08)); }, 2700); }
}
function closeCardQuiet() { card.hidden = true; clearInterval(bookTimer); }

const sections = $$('[data-cam]');
function whichCam() {
  const mid = innerHeight * .5; let cam = 'hero';
  for (const s of sections) { const r = s.getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) { cam = s.dataset.cam; break; } }
  // solid sections fully covering the screen → pause the renderer
  if (cam === 'pause') { const s = sections.find(x => x.dataset.cam === 'pause' && x.getBoundingClientRect().top <= mid && x.getBoundingClientRect().bottom > mid);
    const r = s.getBoundingClientRect(); if (r.top > 0 || r.bottom < innerHeight) cam = activeCam === 'pause' ? 'pause' : (activeCam || 'hero'); }
  setCam(cam);
}
addEventListener('scroll', whichCam, { passive: true }); whichCam();
startOrbit();

window.__uq = { city, get cam() { return activeCam; } };
/* ---------------- metro labels ---------------- */
const labelLayer = document.createElement('div'); labelLayer.className = 'mlabels'; labelLayer.setAttribute('aria-hidden', 'true'); document.body.appendChild(labelLayer);
const mLabels = city.metro.map(m => { const el = document.createElement('span'); el.className = 'mlabel'; labelLayer.appendChild(el); return { m, el }; });
function nameLabels() { mLabels.forEach(({ m, el }) => el.textContent = m[lang] || m.uz); }
nameLabels(); onLang.push(nameLabels);
const camPos = city.camera.position;
const heroBlocks = [...document.querySelectorAll('.hero-copy, #map .near, #map .card')];
function placeLabels() {
  const show = activeCam !== 'pause' && innerWidth >= 1000;
  const blocks = activeCam === 'hero' && !document.body.classList.contains('exploring') ? heroBlocks.map(e => e.getBoundingClientRect()) : [];
  labelLayer.style.display = show ? '' : 'none'; if (!show) return;
  for (const { m, el } of mLabels) {
    const d = Math.hypot(camPos.x - m.x, camPos.y, camPos.z + m.y);
    if (d > 5200) { el.style.opacity = 0; continue; }
    const p = city.project(m.x, m.y, 230);
    if (p.behind || p.x < -50 || p.x > innerWidth + 50 || p.y < 84 || p.y > innerHeight) { el.style.opacity = 0; continue; }
    if (blocks.some(r => p.x > r.left - 90 && p.x < r.right + 90 && p.y > r.top - 10 && p.y < r.bottom + 40)) { el.style.opacity = 0; continue; }
    el.style.opacity = Math.min(1, (5200 - d) / 900);
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
  }
}
/* ---------------- per-frame UI ---------------- */
let lastUi = 0;
city.onFrame = t => {
  placeLabels();
  const z = zone.material.uniforms.uA; z.value += (zoneTarget - z.value) * .05; zoneFill.material.opacity = z.value * .06;
  if (activeCam === 'chase' && chaseCar) chaseTag.textContent = T('chase')(chaseCar.plate, Math.round(chaseCar.speed * 3.6));
  if (t - lastUi > 2) { lastUi = t; renderStats(); if (activeCam === 'hero' && !exploring) renderNear(); }
};
