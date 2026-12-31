const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => iso(new Date());
const nice = s => s ? new Date(s.slice(0, 10) + 'T00:00').toLocaleDateString('en-IN', {day:'numeric', month:'short', year:'numeric'}) : '';
const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const field = (label, name, value = '', type = 'text', extra = '') => `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const area = (label, name, value = '') => `<label>${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);

const cfg = window.CONFIG;
let sb, user = null, me = null, admin = false, channel = null, turn = 0;

function say(text) {
  $('msg').textContent = text; $('msg').hidden = false;
  clearTimeout(say.t); say.t = setTimeout(() => $('msg').hidden = true, 4000);
}
// Every database call goes through this so that errors are never silent.
async function run(query) {
  const { data, error } = await query;
  if (error) { say(error.message); throw error; }
  return data;
}

async function loadUser(session) {
  user = session?.user || null; me = null; admin = false;
  if (channel) { sb.removeChannel(channel); channel = null; }
  if (!user) return;
  me = await run(sb.from('trainers').select('*').eq('id', user.id).maybeSingle());
  admin = !!(await run(sb.rpc('is_admin')));
  // Live updates: a new request shows up without refreshing.
  channel = sb.channel('requests').on('postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'requests', filter: 'trainer_id=eq.' + user.id },
    p => { say('New request from ' + p.new.name); if (location.hash === '#/dashboard') render(); }).subscribe();
}

function accountChip() {
  const info = user.user_metadata || {};
  const email = user.email || info.email || '';
  const name = (me && me.name) || info.full_name || info.name || email.split('@')[0] || 'Trainer';
  const photo = (me && me.photo_url) || info.avatar_url || '';
  return `<span class="account" title="Signed in as ${esc(email)}">${photo ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="dot" aria-hidden="true">${esc(name.charAt(0).toUpperCase())}</span>`}<span><b>${esc(name)}</b><small>${esc(email)}</small></span></span><button data-act="logout">Sign out</button>`;
}
function nav() {
  $('nav').innerHTML = !user ? '<a class="btn" href="#/">Find a trainer</a><button class="pri" data-act="login">Trainer sign in</button>'
    : admin ? '<a class="btn" href="#/admin" aria-current="page">Dashboard</a>'
    : '<a class="btn" href="#/dashboard">Dashboard</a><a class="btn" href="#/clients">Clients</a><a class="btn" href="#/profile">My profile</a>';
  $('nav').insertAdjacentHTML('beforeend', '<span class="modes" role="group" aria-label="Display mode">' + [['light', '☀', 'Light mode'], ['dark', '☾', 'Dark mode'], ['game', '🎮', 'Game mode']].map(([m, i, l]) => `<button data-act="theme" data-mode="${m}" aria-label="${l}" title="${l}">${i}</button>`).join('') + '</span>');
  if (user) $('nav').insertAdjacentHTML('beforeend', accountChip());
  const here = location.hash.split('/')[1] || '';
  $('nav').querySelectorAll('a').forEach(a => { if (a.hash.slice(2) === here) a.setAttribute('aria-current', 'page'); });
}

/* ---------- public screens ---------- */
let directory = [];
const MODES = [['mode_gym', 'At the gym'], ['mode_home', 'At home'], ['mode_online', 'Online']];
const CITY_AREAS = {
  Pune: ['Aundh', 'Baner', 'Hadapsar', 'Hinjawadi', 'Kharadi', 'Kothrud', 'Viman Nagar', 'Wakad'],
  Mumbai: ['Andheri', 'Bandra', 'Borivali', 'Dadar', 'Powai', 'Thane'],
  Bengaluru: ['HSR Layout', 'Indiranagar', 'Jayanagar', 'Koramangala', 'Whitefield'],
  Delhi: [], Hyderabad: [], Chennai: [], Kolkata: [], Ahmedabad: [], Nagpur: [], Nashik: []
};
const ALIASES = { bangalore: 'Bengaluru', bombay: 'Mumbai', poona: 'Pune', 'new delhi': 'Delhi' };
const tidy = x => String(x || '').trim().replace(/\s+/g, ' ');
const place = x => { const v = tidy(x); return ALIASES[v.toLowerCase()] || v.replace(/(^| )[a-z]/g, m => m.toUpperCase()); };
const areasOf = t => [...new Set(String(t.area || '').split(',').map(place).filter(Boolean))];
function counts(values) {
  const out = {};
  values.forEach(v => { out[v] = (out[v] || 0) + 1; });
  return Object.entries(out).sort((a, b) => a[0].localeCompare(b[0]));
}
const options = (first, entries, chosen = '') => `<option value="">${first}</option>` + entries.map(([v, n]) => `<option value="${esc(v)}" ${v === chosen ? 'selected' : ''}>${esc(v)} (${n})</option>`).join('');
const areaCounts = city => counts(directory.filter(t => place(t.city) === city).flatMap(areasOf));
function areaPicker(city, chosen = []) {
  if (!city) return '<p class="sub">Choose your city first.</p>';
  const known = [...new Set([...(CITY_AREAS[city] || []), ...areaCounts(city).map(x => x[0]), ...chosen])].sort();
  return `<div class="pick">${known.map((a, i) => `<label><input type="checkbox" name="chip_area_${i}" value="${esc(a)}" ${chosen.includes(a) ? 'checked' : ''}><span>${esc(a)}</span></label>`).join('')}</div>
    <label>Add another area (use commas for more than one)<input name="other_area"></label>`;
}
const compare = new Set();
const compareBar = () => compare.size ? `<span>${compare.size} of 3 selected${compare.size < 2 ? '. Pick one more.' : ''}</span>${compare.size > 1 ? '<a class="btn pri" href="#/compare">Compare</a>' : ''}<button data-act="compare-clear">Clear</button>` : '';
function refreshCompare() {
  const bar = $('comparebar');
  if (bar) bar.innerHTML = compareBar();
  document.querySelectorAll('[data-compare]').forEach(x => { x.checked = compare.has(x.dataset.compare); });
}
function compareView() {
  const picked = directory.filter(t => compare.has(t.slug));
  if (picked.length < 2) return '<section class="panel"><p>Choose two or three trainers to compare.</p><a class="btn pri" href="#/">Find trainers</a></section>';
  const price = (t, name) => { const x = (t.services || []).find(y => y.name === name); return x ? money(x.price) : ''; };
  const rows = [
    ['Personal training / month', t => price(t, 'Personal training')], ['Online coaching / month', t => price(t, 'Online coaching')],
    ['Experience', t => Number(t.years) > 0 ? t.years + ' years' : ''],
    ['Teaches', t => t.skills], ['Areas', t => [t.area, t.city].filter(Boolean).join(', ')], ['Training mode', t => t.modes],
    ['Available', t => t.slots], ['Trains', t => t.audience]
  ].filter(([, get]) => picked.some(get));
  return `<h1 class="page">Compare trainers</h1><p><a href="#/">Back to search</a></p><div class="compare"><table>
    <thead><tr><th></th>${picked.map(t => `<th>${t.photo_url ? `<img class="ava" src="${esc(t.photo_url)}" alt="">` : `<span class="ava mono" aria-hidden="true">${esc(initials(t.name))}</span>`}<b>${esc(t.name)}</b></th>`).join('')}</tr></thead>
    <tbody>${rows.map(([label, get]) => `<tr><th scope="row">${label}</th>${picked.map(t => `<td>${esc(get(t) || 'Not added')}</td>`).join('')}</tr>`).join('')}
    <tr><th></th>${picked.map(t => `<td><a class="btn pri" href="#/t/${esc(t.slug)}">View and book</a></td>`).join('')}</tr></tbody></table></div>`;
}
function trainerRows(city = '', area = '', skill = '', max = '', mode = '') {
  const has = (a, b) => a.toLowerCase().includes(b.trim().toLowerCase());
  const from = t => Math.min(...(t.services || []).map(s => Number(s.price)).filter(n => n > 0));
  const online = mode === 'Online';
  const base = directory.filter(t => (!mode || String(t.modes || '').includes(mode)) && has(t.skills, skill) && (!Number(max) || from(t) <= Number(max)));
  const inCity = base.filter(t => online || !city || place(t.city) === city);
  const inArea = inCity.filter(t => online || !area || areasOf(t).includes(area));
  const nearby = area && !inArea.length && inCity.length;
  const note = nearby ? `<p class="note">No trainers in ${esc(area)} yet. Here are others in ${esc(city)}.</p>` : '';
  const cards = (nearby ? inCity : inArea)
    .map(t => `<article class="card"><div class="who">${t.photo_url ? `<img class="ava" src="${esc(t.photo_url)}" alt="">` : `<span class="ava mono" aria-hidden="true">${esc(initials(t.name))}</span>`}<div><h3>${esc(t.name)}</h3><div class="sub">${esc([t.area, t.city, t.gym].filter(Boolean).join(', '))}</div></div></div>
      <div class="tags">${String(t.skills || '').split(',').map(x => x.trim()).filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('')}</div><div class="sub">${esc([Number(t.years) > 0 ? t.years + ' years experience' : '', (t.certs || []).length ? t.certs.length + ' certifications' : ''].filter(Boolean).join(' · '))}</div>${t.modes ? `<div class="sub">${esc(t.modes)}</div>` : ''}
      <div class="foot"><b>${isFinite(from(t)) ? 'From ' + money(from(t)) : 'Ask for price'}</b><a class="btn pri" href="#/t/${esc(t.slug)}">View profile</a></div><label class="cmp"><input type="checkbox" data-compare="${esc(t.slug)}" ${compare.has(t.slug) ? 'checked' : ''}> Compare</label></article>`).join('');
  return note + (cards || `<p class="note">${directory.length ? 'No trainers match yet. Try another city, goal or budget.' : 'Trainers are joining soon. Are you a trainer? Sign in and create your profile.'}</p>`);
}
const initials = name => String(name || '').trim().split(/\s+/).slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('');
const DUMBBELL = '<svg viewBox="0 0 120 60" fill="currentColor" aria-hidden="true"><rect x="6" y="18" width="10" height="24" rx="4"/><rect x="19" y="8" width="14" height="44" rx="5"/><rect x="33" y="26" width="54" height="8"/><rect x="87" y="8" width="14" height="44" rx="5"/><rect x="104" y="18" width="10" height="24" rx="4"/></svg>';
function heroCard() {
  const t = directory.find(x => x.photo_url);
  const years = t && Number(t.years) > 0 ? `<span class="chip low">${esc(t.years)} years experience</span>` : '';
  return `<div class="stack"><figure>${t ? `<img src="${esc(t.photo_url)}" alt="">` : `<div class="art">${DUMBBELL}<strong>Train with a plan</strong></div>`}
    <figcaption><b>${esc(t ? t.name : 'Personal trainers near you')}</b><span class="sub">${esc(t ? [t.area, t.city].filter(Boolean).join(', ') : 'Compare experience, certificates and price')}</span></figcaption></figure>
    <span class="chip top">Free trial requests</span>${years}</div>`;
}
async function searchView() {
  directory = await run(sb.from('trainers').select('*').eq('status', 'approved').order('name').limit(500));
  return `<section class="hero2"><div><h1>Find a gym trainer who fits your <em>goal</em>, budget and area.</h1><p>Compare experience and monthly price, then ask for a free trial.</p>
  <p class="acts"><button class="pri" data-act="find">Find a trainer</button>${user ? '<a class="btn" href="#/dashboard">My dashboard</a>' : '<button data-act="login">I am a trainer</button>'}</p></div>${heroCard()}</section>
  <form data-form="search" class="fields search"><label>City<select name="city">${options('All cities', counts(directory.map(t => place(t.city)).filter(Boolean)))}</select></label><label>Area<select name="area" disabled><option value="">Choose a city first</option></select></label>${field('Goal or speciality', 'skill')}${field('Monthly budget up to (₹)', 'max', '', 'number', 'min="0"')}<label>Training mode<select name="mode"><option value="">Any</option>${MODES.map(m => `<option>${m[1]}</option>`).join('')}</select></label></form>
  <div id="results" class="cards">${trainerRows()}</div>
  <div id="comparebar" class="comparebar" aria-live="polite">${compareBar()}</div>
  <section class="band"><h2>How it works</h2><ol class="timeline"><li><b>Search your area</b>Filter by goal and budget.</li><li><b>Compare profiles</b>See experience, prices and timings.</li><li><b>Ask for a trial</b>Send your name and phone to the trainer.</li></ol></section>
  <section class="cta"><div><h2>Are you a trainer?</h2><p>Create your profile and keep track of clients, attendance and fees.</p></div>${user ? '<a class="btn" href="#/profile">My profile</a>' : '<button data-act="login">Trainer sign in</button>'}</section>`;
}

function social(value, site) {
  let v = String(value || '').trim();
  if (!v) return '';
  if (/^@?[A-Za-z0-9._]+$/.test(v) && !v.includes('.com')) v = `https://www.${site}.com/${v.replace(/^@/, '')}`;
  else if (!/^https?:/i.test(v)) v = 'https://' + v;
  try {
    const url = new URL(v);
    const host = url.hostname.replace(/^(www|m)\./, '');
    return host === site + '.com' && url.pathname.length > 1 ? 'https://www.' + host + url.pathname + url.search : '';
  } catch { return ''; }
}
function whatsapp(phone) {
  let n = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (n.length === 10) n = '91' + n;
  return n.length >= 11 ? `https://wa.me/${n}?text=${encodeURIComponent('Hi, I want a free trial.')}` : '';
}
const SOCIAL_ICONS = {
  instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M5 18l5-5 3 3 3-3 3 3"/></svg>',
  facebook: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 19c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M16 5.5a3 3 0 010 5.5M18 14c2 .8 3 2.5 3 5"/></svg>'
};
function socialCards(t) {
  const cards = [['instagram', 'Instagram', 'Workouts and updates'], ['facebook', 'Facebook', 'Page and community']].map(([k, label, hint]) => {
    const link = social(t[k], k);
    if (!link) return '';
    const path = new URL(link).pathname.replace(/^\/|\/$/g, '');
    const handle = path && !path.includes('/') && !path.endsWith('.php') ? '@' + path : hint;
    return `<a class="social ${k}" href="${esc(link)}" target="_blank" rel="noopener nofollow"><i>${SOCIAL_ICONS[k]}</i><span><b>${label}</b><small>${esc(handle)}</small></span><em aria-hidden="true">↗</em></a>`;
  }).join('');
  return cards ? `<p class="label">Follow ${esc(String(t.name).split(' ')[0])}</p><div class="socials">${cards}</div>` : '';
}
function profileCard(t) {
  const skills = String(t.skills || '').split(',').map(x => x.trim()).filter(Boolean);
  const prices = (t.services || []).map(x => Number(x.price)).filter(n => n > 0);
  const stats = [[esc(t.years), 'Years experience'], [(t.certs || []).length, 'Certifications'], [prices.length ? money(Math.min(...prices)) : 'Ask', 'Starting price']];
  const shown = stats.filter(x => x[0] !== '0' && x[0] !== 0);
  return `<section class="lux"><div><h1>${esc(t.name)}</h1>${t.gym || t.area || t.city ? `<p class="eyebrow">📍 ${esc([t.gym, t.area, t.city].filter(Boolean).join(', '))}</p>` : ''}
    ${skills.length ? `<p class="label">Specialises in</p><div class="tags big">${skills.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    <p class="acts"><button class="pri" data-act="book">Book a free trial</button>${whatsapp(t.phone) ? `<a class="btn" href="${whatsapp(t.phone)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${t.phone ? `<a class="btn" href="tel:${esc(t.phone)}">Call ${esc(t.phone)}</a>` : ''}</p>${socialCards(t)}</div>
    ${t.photo_url ? `<img src="${esc(t.photo_url)}" alt="">` : `<div class="art">${DUMBBELL}<strong>${esc(initials(t.name))}</strong></div>`}</section>
  <div class="tiles">${shown.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join('')}</div>
  ${t.bio ? `<section class="band"><h2>About me</h2><p class="pre lead">${esc(t.bio)}</p></section>` : ''}
  ${(t.services || []).length ? '<section class="band"><h2>Services</h2><div class="cards">' + t.services.map(x => `<article class="card price"><h3>${esc(x.name)}</h3><b>${money(x.price)}</b><span class="sub">per month</span></article>`).join('') + '</div></section>' : ''}
  ${(t.work || []).length ? '<section class="band"><h2>Experience</h2><ul class="timeline">' + t.work.map(w => `<li>${w.from || w.to ? `<span class="when">${esc(w.from || '')}${w.from ? ' – ' : ''}${esc(w.to || 'Present')}</span>` : ''}<b>${esc(w.role || w.place)}</b>${w.role && w.place ? `<span class="sub">${esc(w.place)}</span>` : ''}</li>`).join('') + '</ul></section>' : ''}
  ${(t.certs || []).length ? '<section class="band"><h2>Certifications</h2><div class="cards">' + t.certs.map(parseCert).map(c => `<article class="card">${c.year ? `<span class="when">${esc(c.year)}</span>` : ''}<h3>${esc(c.name)}</h3><span class="sub">${esc(c.by)}</span></article>`).join('') + '</div></section>' : ''}
  ${t.modes || t.slots || t.audience || t.gym_timing ? '<section class="band"><h2>When and where I train</h2><div class="cards">' + [['Training mode', t.modes], ['Available slots', t.slots], ['Who I train', t.audience], ['Gym timings', t.gym_timing]].filter(x => x[1]).map(([k, v]) => `<article class="card"><h3>${k}</h3><span>${esc(v)}</span></article>`).join('') + '</div></section>' : ''}`;
}
function showcase(link) {
  const live = me.status === 'approved';
  const checks = [['photo', me.photo_url], ['about me', me.bio], ['what you teach', me.skills], ['gym name', me.gym], ['certificates', (me.certs || []).length], ['price', (me.services || []).length]];
  const missing = checks.filter(x => !x[1]).map(x => x[0]);
  const score = Math.round((checks.length - missing.length) / checks.length * 100);
  const share = 'https://wa.me/?text=' + encodeURIComponent('Train with me: ' + link);
  return `<section class="show">${me.photo_url ? `<img src="${esc(me.photo_url)}" alt="">` : ''}<div><h2>${live ? 'You are live' : me.status === 'pending' ? 'Waiting for approval' : 'Your profile is not approved'}</h2>
    <p>${live ? 'Share your page and start receiving trial requests.' : me.status === 'pending' ? 'Your profile is saved. Clients can see you after an admin approves it.' : 'Clients cannot see your profile. Check your details or contact the admin.'}</p>
    <label>Profile strength ${score}%<progress max="100" value="${score}"></progress></label>${missing.length ? `<p>Still to add: ${esc(missing.join(', '))}.</p>` : ''}
    <p class="acts"><a class="btn" href="#/t/${esc(me.slug)}">View my page</a><a class="btn" href="#/profile">Edit profile</a>${live ? `<a class="btn" href="${share}" target="_blank" rel="noopener">Share on WhatsApp</a>` : ''}</p></div></section>`;
}
async function trainerView(slug) {
  const t = await run(sb.from('trainers').select('*').eq('slug', slug).maybeSingle());
  if (!t) return '<section class="panel"><p>This trainer profile is not available.</p></section>';
  if (user && (t.id === user.id || admin)) {
    const own = t.id === user.id, link = location.origin + '/#/t/' + t.slug;
    const top = `<div class="preview"><span>${own ? 'This is how clients see your page.' : 'Preview of the client page.'}</span><span class="acts">${own ? `<a class="btn" href="#/profile">Edit profile</a>${t.status === 'approved' ? `<a class="btn pri" href="https://wa.me/?text=${encodeURIComponent('Train with me: ' + link)}" target="_blank" rel="noopener">Share on WhatsApp</a>` : ''}` : '<a class="btn" href="#/admin">Back to dashboard</a>'}</span></div>`;
    return top + `<div class="as-preview">${profileCard(t)}</div>`;
  }
  return profileCard(t) + `<div class="bookbar"><button class="pri" data-act="book">Book a free trial</button></div><section class="panel" id="book"><h2>Book a free trial or ask to join</h2>
  <form data-form="request" data-trainer="${esc(t.id)}" class="fields">${field('Your name', 'name', '', 'text', 'required minlength="2"')}${field('Your phone', 'phone', '', 'tel', 'required pattern="\\+?[0-9 ]{10,15}"')}${field('Your goal', 'goal')}<label>I want<select name="type"><option value="trial">Free trial session</option><option value="enquiry">Joining enquiry</option></select></label>${field('Preferred date', 'preferred_date', '', 'date', `min="${today()}"`)}
  <label><input type="checkbox" required style="width:auto"> Share my name and phone with this trainer</label><button class="pri">Send request</button></form></section>`;
}

/* ---------- trainer screens ---------- */
async function dashboardView() {
  const [requests, clients, present] = await Promise.all([
    run(sb.from('requests').select('*').eq('trainer_id', user.id).order('created_at', { ascending: false }).limit(100)),
    run(sb.from('clients').select('*').eq('active', true).order('name')),
    run(sb.from('attendance').select('client_id').eq('day', today()))
  ]);
  const here = new Set(present.map(a => a.client_id));
  const soon = iso(new Date(Date.now() + 7 * 864e5));
  const due = clients.filter(c => c.fee_due && c.fee_due <= soon);
  const link = location.origin + '/#/t/' + me.slug;
  const tiles = [[requests.filter(r => r.status === 'new').length, 'New requests'], [clients.length, 'Active clients'], [here.size, 'Present today'], [due.length, 'Fees due']];
  const live = me.status === 'approved', started = clients.length > 0;
  return `<h1 class="page">Hello, ${esc(me.name)}</h1>${started ? `<div class="tiles">${tiles.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join('')}</div>` : ''}${showcase(link)}${live ? `<section class="panel"><h2>Your public profile</h2><p><a href="#/t/${esc(me.slug)}">${esc(link)}</a></p><button data-act="copy" data-text="${esc(link)}">Copy link</button><p><span class="qr" data-qr="${esc(link)}"></span></p></section>` : ''}${started ? '' : `<section class="panel"><h2>Next step</h2><p class="sub">Add a client to track attendance and fees.</p><a class="btn pri" href="#/clients">Add a client</a></section>`}
  ${!live && !requests.length ? '' : `<section class="panel"><h2>Requests</h2>${requests.map(r => `<div class="row"><div><b>${esc(r.name)}</b> <span class="sub">${r.type === 'trial' ? 'Free trial' : 'Enquiry'}, ${nice(r.created_at)}</span><div><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a></div><div class="sub">${esc([r.goal, r.preferred_date && 'Wants ' + nice(r.preferred_date)].filter(Boolean).join(', '))}</div></div>
    <label>Status<select data-status="${esc(r.id)}">${['new','contacted','joined','closed'].map(s => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>${clients.some(c => c.phone === r.phone && c.name === r.name) ? '<span class="sub">In Clients ✓</span>' : `<button data-act="convert" data-id="${esc(r.id)}">Add as client</button>`}</div>`).join('') || '<p class="sub">No requests yet. Share your profile link.</p>'}</section>`}
  ${!started ? '' : `<section class="panel"><h2>Attendance today (${here.size} of ${clients.length})</h2>${clients.map(c => `<div class="row"><div><a href="#/client/${c.id}">${esc(c.name)}</a></div><button data-act="mark" data-id="${c.id}" data-on="${here.has(c.id) ? 1 : ''}" class="${here.has(c.id) ? 'pri' : ''}">${here.has(c.id) ? 'Present ✓' : 'Mark present'}</button></div>`).join('') || '<p class="sub">No active clients yet.</p>'}</section>
  <section class="panel"><h2>Fees due</h2>${due.map(c => `<div class="row"><div><a href="#/client/${c.id}">${esc(c.name)}</a><div class="sub">${money(c.monthly_fee)}, ${c.fee_due < today() ? 'overdue since' : 'due'} ${nice(c.fee_due)}</div></div></div>`).join('') || '<p class="sub">Nothing due in the next 7 days.</p>'}</section>`}`;
}

const BIO_LINES = [
  'I help beginners start training safely.',
  'I focus on fat loss with simple, steady habits.',
  'I teach correct form before adding weight.',
  'I make a plan to suit your goal and daily routine.',
  'I track your progress and adjust your plan.'
];
const CHOICES = {
  skills: ['Strength', 'Fat loss', 'Muscle gain', 'Yoga', 'CrossFit', 'Cardio'],
  slots: ['Early morning', 'Morning', 'Afternoon', 'Evening', 'Weekends'],
  audience: ['Beginners', 'Women', 'Men', 'Seniors', 'After injury']
};
const list = text => String(text || '').split(',').map(x => x.trim()).filter(Boolean);
function chips(title, key, value) {
  const chosen = list(value), known = CHOICES[key];
  return `<p><b>${title}</b></p><div class="pick">${known.map((o, i) => `<label><input type="checkbox" name="chip_${key}_${i}" value="${o}" ${chosen.includes(o) ? 'checked' : ''}><span>${o}</span></label>`).join('')}</div>
    <label>Other (optional)<input name="other_${key}" value="${esc(chosen.filter(x => !known.includes(x)).join(', '))}"></label>`;
}
const parseCert = c => {
  const parts = String(c).split(',').map(x => x.trim()).filter(Boolean);
  const year = parts.length > 1 && /^(19|20)\d\d$/.test(parts[parts.length - 1]) ? parts.pop() : '';
  return { name: parts.shift() || '', by: parts.join(', '), year };
};
function entryHtml(kind, x, i, open) {
  const cell = (label, name, value, extra = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${extra}></label>`;
  const year = 'data-year inputmode="numeric" pattern="(19|20)[0-9]{2}" title="4 digit year, like 2021" maxlength="4"';
  const fields = kind === 'work'
    ? cell('Your role', `work_role_${i}`, x.role || '', 'placeholder="Fitness trainer"') + cell('Gym or company', `work_place_${i}`, x.place || '', 'placeholder="Gym name"') + cell('From year', `work_from_${i}`, x.from || '', year) + cell('To year (empty if still there)', `work_to_${i}`, x.to || '', year)
    : cell('Certificate', `cert_name_${i}`, x.name || '', 'placeholder="Personal Trainer"') + cell('Given by', `cert_by_${i}`, x.by || '', 'placeholder="Institute name"') + cell('Year', `cert_year_${i}`, x.year || '', year);
  return `<details class="entry" data-i="${i}" ${open ? 'open' : ''}><summary>${esc((kind === 'work' ? x.role || x.place : x.name) || (kind === 'work' ? 'Job' : 'Certificate'))}</summary><div class="fields">${fields}</div><p class="acts"><button type="button" class="del" data-act="remove-entry">Remove</button></p></details>`;
}
function entryRows(kind, items) {
  const list = items.length ? items : [{}];
  return `<div data-entries="${kind}">${list.map((x, i) => entryHtml(kind, x, i, i === 0)).join('')}</div>
    <p><button type="button" data-act="add-entry" data-kind="${kind}">+ Add ${kind === 'work' ? 'job' : 'certificate'}</button></p>`;
}
document.addEventListener('input', e => {
  if (e.target.matches('[data-year]')) e.target.setCustomValidity(Number(e.target.value) > new Date().getFullYear() ? 'The year cannot be in the future.' : '');
});
const capName = x => String(x || '').trim().replace(/\s+/g, ' ').replace(/(^|[ .-])(\p{Ll})/gu, (m, gap, c) => gap + c.toUpperCase()).replace(/(^| )(\p{Lu}')(\p{Ll})/gu, (m, gap, start, c) => gap + start + c.toUpperCase());
function showStep(form, n) {
  form.querySelectorAll('[data-step]').forEach(x => { x.hidden = x.dataset.step !== String(n); });
  form.querySelectorAll('.stepbar span').forEach((x, i) => x.classList.toggle('on', i < n));
  form.querySelector('.save').classList.toggle('last', n >= 3);
}
document.addEventListener('invalid', e => { const d = e.target.closest('details'); if (d) d.open = true; const step = e.target.closest('[data-step]'); if (step && step.hidden) showStep(step.closest('form'), Number(step.dataset.step)); }, true);
async function myProfileView() {
  directory = await run(sb.from('trainers').select('*').eq('status', 'approved').order('name').limit(500));
  const t = me || { certs: [], services: [] };
  const myCity = place(t.city), myAreas = areasOf(t);
  const cities = [...new Set([...Object.keys(CITY_AREAS), ...directory.map(x => place(x.city)).filter(Boolean), ...(myCity ? [myCity] : [])])].sort();
  const hint = text => `placeholder="${text}"`;
  const box = (label, name, value, example) => `<label>${label}<textarea name="${name}" placeholder="${example}">${esc(value)}</textarea></label>`;
  const all = t.services || [];
  const price = n => (all.find(x => x.name === n) || {}).price || '';
  const others = all.filter(x => !['Personal training', 'Online coaching'].includes(x.name)).map(x => x.name + ' = ' + x.price).join('\n');
  const next = n => `<button type="button" class="pri" data-act="step" data-to="${n}">Next</button>`;
  const back = n => `<button type="button" data-act="step" data-to="${n}">Back</button>`;
  return `<div class="hero"><h1>${me ? 'My profile' : 'Create your profile'}</h1><p>${me ? 'Status: <span class="pill">' + esc(me.status) + '</span>' : 'Four short steps.'}</p></div>
  <form data-form="profile">
  <p class="stepbar"><span class="on">1. You</span><span>2. Training</span><span>3. Price</span><span>4. Experience</span></p>
  <section class="panel" data-step="1"><h2>About you</h2>
    <div class="photo">${t.photo_url ? `<img class="ava" src="${esc(t.photo_url)}" alt="">` : '<span class="ava empty" aria-hidden="true">+</span>'}<label>Your photo<input type="file" name="photo" accept="image/*"></label></div>
    <div class="fields">${field('First name', 'first_name', capName(t.name).split(' ')[0], 'text', 'required data-cap autocapitalize="words" ' + hint('Rahul'))}${field('Surname', 'surname', capName(t.name).split(' ').slice(1).join(' '), 'text', 'required data-cap autocapitalize="words" ' + hint('Sharma'))}${field('Mobile number', 'phone', t.phone, 'tel', 'required pattern="\\+?[0-9 ]{10,15}" ' + hint('98765 43210'))}${field('Years of experience', 'years', t.years || 0, 'number', 'min="0" max="70"')}</div>
    <h2>About me</h2><p class="sub">Tap a sentence to add it, then change the words if you like.</p>
    <div class="suggest">${BIO_LINES.map(x => `<button type="button" data-act="bio-line">${x}</button>`).join('')}</div>
    <label>About me<textarea name="bio" maxlength="2000" placeholder="How you help people">${esc(t.bio)}</textarea></label>
    <h2>Your social pages</h2><p class="sub">Optional. Add them only if you have them.</p>
    <div class="fields">${field('Instagram', 'instagram', t.instagram, 'text', hint('Username or page link'))}${field('Facebook', 'facebook', t.facebook, 'text', hint('Page or profile link'))}</div>
    <p class="acts">${next(2)}</p></section>
  <section class="panel" data-step="2" hidden><h2>Your training</h2>
    <div class="fields"><label>City<select name="city" data-city required><option value="">Choose city</option>${cities.map(c => `<option ${c === myCity ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="Other">Other city</option></select></label><label data-other-city hidden>City name<input name="city_other"></label>${field('Gym name', 'gym', t.gym)}</div>
    <p><b>Which areas do you cover?</b></p><div id="areas">${areaPicker(myCity, myAreas)}</div>
    ${chips('What do you teach?', 'skills', t.skills)}
    <p><b>Where do you train?</b></p><div class="pick">${MODES.map(([k, l]) => `<label><input type="checkbox" name="${k}" ${String(t.modes || '').includes(l) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
    ${chips('When are you free?', 'slots', t.slots)}${chips('Who do you train?', 'audience', t.audience)}
    <p class="acts">${back(1)}${next(3)}</p></section>
  <section class="panel" data-step="3" hidden><h2>Price per month</h2>
    <div class="fields">${field('Personal training (₹)', 'price_personal', price('Personal training'), 'number', 'min="0" ' + hint('6000'))}${field('Online coaching (₹)', 'price_online', price('Online coaching'), 'number', 'min="0" ' + hint('2500'))}</div>
    <details><summary>Add more details (optional)</summary>
      ${box('Other services', 'services', others, 'Diet plan = 1500')}
      <div class="fields">${field('Gym timings', 'gym_timing', t.gym_timing)}${field('Profile link name', 'slug', t.slug, 'text', 'pattern="[a-z0-9\\-]{3,40}" title="3 to 40 small letters, numbers or -" ' + hint('Made from your name'))}</div></details>
    <p class="acts">${back(2)}${next(4)}</p></section>
  <section class="panel" data-step="4" hidden><h2>Where have you worked?</h2><p class="sub">Optional, but clients trust trainers who show it.</p>${entryRows('work', t.work || [])}
    <h2>Your certificates</h2><p class="sub">Add only certificates you hold. The admin may ask to see them.</p>${entryRows('cert', (t.certs || []).map(parseCert))}
    <p class="acts">${back(3)}</p></section>
  <p class="save"><button class="pri">Save profile</button></p></form>`;
}

async function clientsView() {
  const clients = await run(sb.from('clients').select('*').order('name'));
  return `<section class="panel"><h2>Clients (${clients.length})</h2>${clients.map(c => `<div class="row"><div><a href="#/client/${c.id}">${esc(c.name)}</a>${c.active ? '' : ' <span class="sub">(inactive)</span>'}<div class="sub">${esc(c.goal)}</div></div><span class="sub">${c.fee_due ? 'Due ' + nice(c.fee_due) : ''}</span></div>`).join('') || '<p class="sub">No clients yet.</p>'}</section>
  <section class="panel"><h2>Add a client</h2><form data-form="client" class="fields">${field('Name', 'name', '', 'text', 'required')}${field('Phone', 'phone', '', 'tel')}${field('Goal', 'goal')}${field('Monthly fee (₹)', 'monthly_fee', '', 'number', 'min="0"')}${field('Fee due on', 'fee_due', today(), 'date')}<button class="pri">Add client</button></form></section>`;
}

async function clientView(id) {
  const c = await run(sb.from('clients').select('*').eq('id', id).maybeSingle());
  if (!c) return '<section class="panel"><p>Client not found.</p></section>';
  const [days, weights, payments] = await Promise.all([
    run(sb.from('attendance').select('day').eq('client_id', id).order('day', { ascending: false }).limit(30)),
    run(sb.from('weigh_ins').select('*').eq('client_id', id).order('day', { ascending: false }).limit(50)),
    run(sb.from('payments').select('*').eq('client_id', id).order('paid_on', { ascending: false }).limit(50))
  ]);
  return `<section class="panel"><h1>${esc(c.name)}</h1><form data-form="edit" data-id="${c.id}"><div class="fields">${field('Name', 'name', c.name, 'text', 'required')}${field('Phone', 'phone', c.phone, 'tel')}${field('Goal', 'goal', c.goal)}${field('Monthly fee (₹)', 'monthly_fee', c.monthly_fee, 'number', 'min="0"')}${field('Fee due on', 'fee_due', c.fee_due, 'date')}<label>Status<select name="active"><option value="1">Active</option><option value="" ${c.active ? '' : 'selected'}>Inactive</option></select></label></div>
  ${area('Workout plan', 'workout', c.workout)}${area('Diet plan', 'diet', c.diet)}<p class="acts"><button class="pri">Save</button><button type="button" class="del" data-act="delete" data-id="${c.id}">Delete client</button></p></form></section>
  <section class="panel"><h2>Attendance</h2><p class="sub">${days.map(d => nice(d.day)).join(' · ') || 'No visits yet.'}</p><form data-form="visit" data-id="${c.id}" class="fields">${field('Add a visit', 'day', today(), 'date', `required max="${today()}"`)}<button>Add</button></form></section>
  <section class="panel"><h2>Progress</h2><form data-form="weigh" data-id="${c.id}" class="fields">${field('Date', 'day', today(), 'date', 'required')}${field('Weight (kg)', 'kg', '', 'number', 'required step="0.1" min="1" max="499"')}${field('Note', 'note')}<button class="pri">Save</button></form>${weights.map(w => `<div class="row"><div>${nice(w.day)}: <b>${esc(w.kg)} kg</b> <span class="sub">${esc(w.note)}</span></div></div>`).join('')}</section>
  <section class="panel"><h2>Fees</h2><form data-form="pay" data-id="${c.id}" class="fields">${field('Amount (₹)', 'amount', c.monthly_fee || '', 'number', 'required min="1"')}${field('Paid on', 'paid_on', today(), 'date', 'required')}${field('Months covered', 'months', 1, 'number', 'required min="1" max="24"')}<button class="pri">Record payment</button></form>${payments.map(p => `<div class="row"><div><b>${money(p.amount)}</b> on ${nice(p.paid_on)}, ${esc(p.months)} month(s)</div></div>`).join('')}</section>`;
}

// Activity of signed-in trainers only: page, time spent and two actions.
const tracked = { page: '', seconds: 0, lastInput: Date.now() };
const logActivity = (page, action = 'view', seconds = 0) => {
  if (user && me) sb.from('activity').insert({ page, action, seconds }).then(() => {}, () => {});
};
function flushActivity() {
  if (tracked.page && tracked.seconds) logActivity(tracked.page, 'view', Math.min(tracked.seconds, 3600));
  tracked.seconds = 0;
}
function trackPage(page) {
  const next = !user || !me ? '' : ({ dashboard: 'dashboard', clients: 'clients', client: 'clients', profile: 'profile' })[page] || '';
  if (next === tracked.page) return;
  flushActivity();
  tracked.page = next;
  tracked.lastInput = Date.now();
  if (next) logActivity(next);
}
for (const type of ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart']) document.addEventListener(type, () => { tracked.lastInput = Date.now(); }, { passive: true, capture: true });
setInterval(() => {
  if (!tracked.page || document.hidden || Date.now() - tracked.lastInput > 120000) return;
  tracked.seconds += 5;
  if (tracked.seconds >= 60) flushActivity();
}, 5000);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushActivity(); });
async function activityPanel() {
  const { data, error } = await sb.rpc('activity_summary');
  if (error) return '<section class="panel"><h2>Trainer activity</h2><p class="sub">Not set up yet. Run supabase/activity.sql in the Supabase SQL Editor.</p></section>';
  const when = x => x ? new Date(x).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'No activity yet';
  const mins = n => !Number(n) ? '0 min' : n < 60 ? 'under 1 min' : Math.round(n / 60) + ' min';
  const head = ['Trainer', 'Last active', 'Days active (7)', 'Dashboard', 'Clients', 'Profile', 'Profile saves', 'Clients added'];
  return `<section class="panel"><h2>Trainer activity</h2><p class="sub">Time and actions cover the last 30 days. Time is approximate.</p><div class="compare activity"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${(data || []).map(r => `<tr><th scope="row">${esc(r.name)}</th><td>${when(r.last_active)}</td><td>${esc(r.days_7)}</td><td>${mins(r.dashboard_secs)}</td><td>${mins(r.clients_secs)}</td><td>${mins(r.profile_secs)}</td><td>${esc(r.profile_saves)}</td><td>${esc(r.clients_added)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
const adminFilter = { status: '', city: '', text: '' };
const STATUS = [['pending', 'Waiting for approval'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All trainers']];
const missingFrom = t => [['photo', t.photo_url], ['phone', t.phone], ['area', t.area], ['skills', t.skills], ['price', (t.services || []).length], ['certificates', (t.certs || []).length]].filter(x => !x[1]).map(x => x[0]);
function adminRow(t) {
  const missing = missingFrom(t);
  const act = (to, label, cls) => `<button class="${cls}" data-act="review" data-id="${t.id}" data-to="${to}">${label}</button>`;
  return `<article class="trow" data-status-of="${esc(t.status)}" data-city="${esc(place(t.city))}" data-text="${esc([t.name, t.area, t.city, t.gym, t.phone].join(' ').toLowerCase())}">
    <div class="who">${t.photo_url ? `<img class="ava" src="${esc(t.photo_url)}" alt="">` : `<span class="ava mono" aria-hidden="true">${esc(initials(t.name))}</span>`}<div><b>${esc(t.name)}</b>
      <div class="sub">${esc([t.area, t.city].filter(Boolean).join(', ') || 'No location')} · Joined ${nice(t.created_at)}</div>
      <div class="sub">${missing.length ? 'Missing: ' + esc(missing.join(', ')) : 'Profile complete'}</div></div></div>
    <div class="acts"><span class="status ${esc(t.status)}">${esc(t.status === 'pending' ? 'waiting' : t.status)}</span>${t.phone ? `<a class="btn" href="tel:${esc(t.phone)}">Call</a>` : ''}
      ${t.status !== 'approved' ? act('approved', 'Approve', 'pri') : ''}${t.status !== 'rejected' ? act('rejected', t.status === 'approved' ? 'Hide' : 'Reject', 'del') : ''}</div>
    <details class="more"><summary>View profile</summary>${profileCard(t)}</details>
    <details class="more remove"><summary>Delete</summary><p>This permanently deletes the profile with its clients, attendance, fees and requests. It cannot be undone.</p>
      <label>Type <b>${esc(t.name)}</b> to confirm<input autocomplete="off"></label><button class="del" data-act="delete-trainer" data-id="${t.id}" data-name="${esc(t.name)}">Delete permanently</button></details></article>`;
}
function applyAdminFilter() {
  let shown = 0;
  document.querySelectorAll('.trow').forEach(row => {
    const ok = (adminFilter.status === 'all' || row.dataset.statusOf === adminFilter.status)
      && (!adminFilter.city || row.dataset.city === adminFilter.city) && row.dataset.text.includes(adminFilter.text.trim().toLowerCase());
    row.hidden = !ok;
    if (ok) shown++;
  });
  document.querySelectorAll('[data-act="admin-tab"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.to === adminFilter.status)));
  if ($('admin-empty')) $('admin-empty').hidden = shown > 0;
}
async function adminView() {
  const all = await run(sb.from('trainers').select('*').order('created_at', { ascending: false }));
  const count = status => status === 'all' ? all.length : all.filter(t => t.status === status).length;
  if (!adminFilter.status) adminFilter.status = count('pending') ? 'pending' : 'all';
  const week = all.filter(t => Date.now() - new Date(t.created_at) < 7 * 864e5).length;
  const cities = counts(all.map(t => place(t.city)).filter(Boolean));
  return `<h1 class="page">Admin dashboard</h1><p class="sub">${week} new in the last 7 days.</p>
  <div class="tiles">${STATUS.map(([k, label]) => `<button type="button" data-act="admin-tab" data-to="${k}"><b>${count(k)}</b><span>${label}</span></button>`).join('')}</div>
  <div class="fields adminfind"><label>Search name, area, gym or phone<input id="admin-text" value="${esc(adminFilter.text)}"></label><label>City<select id="admin-city">${options('All cities', cities, adminFilter.city)}</select></label></div>
  <div class="trows">${all.map(adminRow).join('')}</div><p class="note" id="admin-empty" hidden>No trainers in this list.</p>
  <details class="band"><summary><b>Trainer activity</b></summary>${await activityPanel()}</details>`;
}

/* ---------- routing ---------- */
async function render() {
  const mine = ++turn;
  nav();
  let [, page = '', arg] = location.hash.split('/');
  // An admin only manages trainers: the trainer and search screens lead to the admin dashboard.
  if (admin && ['', 'dashboard', 'profile', 'clients', 'client', 'compare'].includes(page)) page = 'admin';
  let html;
  try {
    const needsLogin = ['dashboard','profile','clients','client','admin'].includes(page);
    if (needsLogin && !user) html = '<section class="panel"><p>Please sign in to continue.</p><button class="pri" data-act="login">Sign in with Google</button></section>';
    else if (needsLogin && !me && page !== 'admin') html = await myProfileView();
    else if (page === 't') html = await trainerView(arg);
    else if (page === 'compare') {
      directory = await run(sb.from('trainers').select('*').eq('status', 'approved').order('name').limit(500));
      html = compareView();
      scrollTo(0, 0);
    }
    else if (page === 'dashboard') html = await dashboardView();
    else if (page === 'profile') html = await myProfileView();
    else if (page === 'clients') html = await clientsView();
    else if (page === 'client') html = await clientView(arg);
    else if (page === 'admin' && admin) html = await adminView();
    else html = await searchView();
  } catch (e) {
    console.error(e);
    html = '<section class="panel"><p>This page could not load. Check your connection and refresh.</p></section>';
  }
  if (mine !== turn) return; // a newer screen was requested meanwhile
  $('main').innerHTML = html;
  if (page === 'admin') applyAdminFilter();
  trackPage(page);
  if (window.QRCode) document.querySelectorAll('[data-qr]').forEach(el => new QRCode(el, { text: el.dataset.qr, width: 160, height: 160 }));
}

async function uploadPhoto(file) {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height), canvas = document.createElement('canvas');
  canvas.width = canvas.height = 400;
  canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 400, 400);
  const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', .8));
  const path = user.id + '/photo.jpg';
  await run(sb.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/jpeg' }));
  return sb.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now();
}

async function submit(form) {
  const v = Object.fromEntries(new FormData(form));
  const kind = form.dataset.form, id = form.dataset.id;
  if (kind === 'request') {
    // No .select() here: visitors may send a request but never read the table.
    await run(sb.from('requests').insert({ ...v, preferred_date: v.preferred_date || null, trainer_id: form.dataset.trainer }));
    form.reset(); say('Request sent. The trainer will contact you.'); return;
  }
  if (kind === 'profile') {
    const file = v.photo; delete v.photo;
    const row = { ...v, years: Number(v.years) || 0, certs: [],
      services: lines(v.services).map(l => { const at = l.lastIndexOf('='); return at < 0 ? { name: l, price: 0 } : { name: l.slice(0, at).trim(), price: Number(l.slice(at + 1).replace(/[^0-9.]/g, '')) || 0 }; }) };
    for (const [k, label] of [['instagram', 'Instagram'], ['facebook', 'Facebook']]) {
      const link = social(row[k], k);
      if (String(row[k] || '').trim() && !link) { say(`Enter a valid ${label} profile link.`); return; }
      row[k] = link;
    }
    for (const key of Object.keys(CHOICES)) {
      const picked = CHOICES[key].filter((o, i) => row[`chip_${key}_${i}`]);
      row[key] = [...new Set([...picked, ...list(row['other_' + key])])].join(', ');
      CHOICES[key].forEach((o, i) => delete row[`chip_${key}_${i}`]);
      delete row['other_' + key];
    }
    const main = [['Personal training', row.price_personal], ['Online coaching', row.price_online]].filter(x => Number(x[1]) > 0).map(([name, price]) => ({ name, price: Number(price) }));
    row.services = [...main, ...row.services];
    delete row.price_personal; delete row.price_online;
    row.name = capName(`${row.first_name || ''} ${row.surname || ''}`);
    delete row.first_name; delete row.surname;
    if (!row.slug) {
      const base = String(row.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
      row.slug = `${base || 'trainer'}-${Math.random().toString(36).slice(2, 6)}`;
    }
    row.city = place(row.city === 'Other' ? row.city_other : row.city);
    const areas = Object.keys(row).filter(k => k.startsWith('chip_area_')).map(k => row[k]);
    row.area = [...new Set([...areas, ...list(row.other_area)].map(place).filter(Boolean))].join(', ');
    Object.keys(row).filter(k => k.startsWith('chip_area_')).forEach(k => delete row[k]);
    delete row.other_area; delete row.city_other;
    if (!row.city || !row.area) { say('Choose your city and at least one area.'); return; }
    const picked = (prefix, keys) => {
      const found = [...new Set(Object.keys(row).filter(k => k.startsWith(prefix + '_')).map(k => k.split('_')[2]))];
      const out = found.map(i => Object.fromEntries(keys.map(k => [k, String(row[`${prefix}_${k}_${i}`] || '').trim()])));
      found.forEach(i => keys.forEach(k => delete row[`${prefix}_${k}_${i}`]));
      return out;
    };
    row.certs = picked('cert', ['name', 'by', 'year']).filter(x => x.name).map(x => [x.name.replace(/,/g, ' '), x.by, x.year].filter(Boolean).join(', '));
    row.work = picked('work', ['role', 'place', 'from', 'to']).filter(x => x.role || x.place).sort((a, b) => (b.to || '9999').localeCompare(a.to || '9999') || b.from.localeCompare(a.from));
    if (!row.work.length && !(me && 'work' in me)) delete row.work;
    row.modes = MODES.filter(([k]) => row[k]).map(m => m[1]).join(', ');
    MODES.forEach(([k]) => delete row[k]);
    if (file && file.size) row.photo_url = await uploadPhoto(file);
    const query = me ? sb.from('trainers').update(row).eq('id', user.id) : sb.from('trainers').insert({ ...row, id: user.id });
    const { data, error } = await query.select().single();
    if (error) { say(error.code === '23505' ? 'That profile link name is taken. Try another.' : error.message); return; }
    const first = !me; me = data; say(first ? 'Welcome! Your profile is ready.' : 'Profile saved.');
    logActivity('profile', 'profile_save');
    if (first) location.hash = '#/dashboard';
  }
  if (kind === 'client') await run(sb.from('clients').insert({ ...v, monthly_fee: Number(v.monthly_fee) || 0, fee_due: v.fee_due || null }));
  if (kind === 'client') logActivity('clients', 'client_added');
  if (kind === 'edit') { await run(sb.from('clients').update({ ...v, monthly_fee: Number(v.monthly_fee) || 0, fee_due: v.fee_due || null, active: !!v.active }).eq('id', id)); say('Saved.'); }
  if (kind === 'visit') await run(sb.from('attendance').upsert({ client_id: id, day: v.day }, { onConflict: 'client_id,day', ignoreDuplicates: true }));
  if (kind === 'weigh') await run(sb.from('weigh_ins').insert({ ...v, kg: Number(v.kg), client_id: id }));
  if (kind === 'pay') { const next = await run(sb.rpc('record_payment', { p_client: id, p_amount: Number(v.amount), p_paid_on: v.paid_on, p_months: Number(v.months) })); say('Payment saved. Next due ' + nice(next) + '.'); }
  await render();
}

const login = () => run(sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } }));

async function act(button) {
  const { act: what, id, to } = button.dataset;
  if (what === 'login') return login();
  if (what === 'delete-trainer') {
    const typed = button.closest('.remove').querySelector('input').value.trim().toLowerCase();
    if (typed !== button.dataset.name.trim().toLowerCase()) { say('Type the trainer name exactly to confirm.'); return; }
    button.disabled = true;
    try {
      const gone = await run(sb.from('trainers').delete().eq('id', id).select('id'));
      if (!gone.length) { say('Not deleted. Run supabase/admin-delete.sql in Supabase first.'); return; }
      say('Trainer profile deleted.');
      await render();
    } finally { button.disabled = false; }
    return;
  }
  if (what === 'bio-line') {
    const bio = button.closest('form').elements.bio, line = button.textContent;
    if (!bio.value.includes(line)) bio.value = `${bio.value.trim()} ${line}`.trim().slice(0, 2000);
    return;
  }
  if (what === 'admin-tab') { adminFilter.status = to; applyAdminFilter(); return; }
  if (what === 'add-entry') {
    const box = button.closest('[data-step]').querySelector(`[data-entries="${button.dataset.kind}"]`);
    const i = 1 + Math.max(-1, ...[...box.children].map(x => Number(x.dataset.i)));
    box.insertAdjacentHTML('beforeend', entryHtml(button.dataset.kind, {}, i, true));
    box.lastElementChild.querySelector('input').focus();
    return;
  }
  if (what === 'remove-entry') { button.closest('.entry').remove(); return; }
  if (what === 'compare-clear') { compare.clear(); refreshCompare(); return; }
  if (what === 'step') {
    const form = button.closest('form'), current = button.closest('[data-step]');
    if (Number(to) > Number(current.dataset.step) && ![...current.querySelectorAll('input,textarea,select')].every(x => x.reportValidity())) return;
    showStep(form, Number(to));
    form.scrollIntoView();
    return;
  }
  if (what === 'convert') {
    button.disabled = true;
    try {
      const r = await run(sb.from('requests').select('*').eq('id', button.dataset.id).single());
      const same = await run(sb.from('clients').select('id').eq('phone', r.phone).eq('name', r.name));
      if (!same.length) await run(sb.from('clients').insert({ name: r.name, phone: r.phone, goal: r.goal || '', monthly_fee: 0, fee_due: null }));
      if (!same.length) logActivity('dashboard', 'client_added');
      await run(sb.from('requests').update({ status: 'joined' }).eq('id', r.id));
      say(same.length ? 'Already in your clients.' : 'Added to clients. Set the monthly fee and due date.');
      location.hash = '#/clients';
    } finally { button.disabled = false; }
    return;
  }
  if (what === 'book') { document.getElementById('book').scrollIntoView({ behavior: 'smooth' }); return; }
  if (what === 'find') { document.querySelector('[data-form="search"]').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  if (what === 'theme') {
    const root = document.documentElement;
    root.dataset.theme = button.dataset.mode;
    try { localStorage.setItem('theme', root.dataset.theme); } catch {}
    return;
  }
  if (what === 'logout') { await sb.auth.signOut(); location.hash = '#/'; return; }
  if (what === 'copy') return navigator.clipboard.writeText(button.dataset.text).then(() => say('Link copied.'));
  if (what === 'mark') {
    if (button.dataset.on) await run(sb.from('attendance').delete().eq('client_id', id).eq('day', today()));
    else await run(sb.from('attendance').insert({ client_id: id, day: today() }));
  }
  if (what === 'delete') {
    if (!confirm('Delete this client and all their records?')) return;
    await run(sb.from('clients').delete().eq('id', id)); location.hash = '#/clients'; return;
  }
  if (what === 'review') await run(sb.from('trainers').update({ status: to }).eq('id', id));
  await render();
}

async function start() {
  try { const t = localStorage.getItem('theme'); if (t) document.documentElement.dataset.theme = t; } catch {}
  document.title = cfg.appName + ': find a gym trainer near you';
  $('brand').textContent = cfg.appName;
  if (!cfg.supabaseUrl || !cfg.supabaseKey || !window.supabase) {
    $('main').innerHTML = '<section class="panel"><h1>Almost ready</h1><p>Add your Supabase URL and publishable key in <b>public/config.js</b>, then deploy again.</p></section>';
    return;
  }
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { flowType: 'pkce' } });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b) act(b).catch(console.error);
  });
  document.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, button = form.querySelector('button');
    if (form.dataset.form === 'search') return;
    if (button) button.disabled = true; // stops double saving
    try { await submit(form); } catch (err) { console.error(err); }
    if (button) button.disabled = false;
  });
  document.addEventListener('input', e => {
    const form = e.target.closest('[data-form="search"]');
    if (!form) return;
    const { city, area, mode } = form.elements;
    if (e.target === city) area.innerHTML = city.value ? options('All areas', areaCounts(city.value)) : '<option value="">Choose a city first</option>';
    city.disabled = mode.value === 'Online';
    area.disabled = city.disabled || !city.value;
    $('results').innerHTML = trainerRows(city.value, area.value, form.elements.skill.value, form.elements.max.value, mode.value);
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'admin-text') { adminFilter.text = e.target.value; applyAdminFilter(); }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'admin-city') { adminFilter.city = e.target.value; applyAdminFilter(); return; }
    if (e.target.matches('[data-cap]')) e.target.value = capName(e.target.value);
    const slug = e.target.dataset.compare;
    if (slug) {
      if (!e.target.checked) compare.delete(slug);
      else if (compare.size < 3) compare.add(slug);
      else say('You can compare up to 3 trainers.');
      refreshCompare();
      return;
    }
    if (e.target.matches('[data-city]')) {
      const other = e.target.value === 'Other', box = e.target.closest('form').querySelector('[data-other-city]');
      box.hidden = !other;
      box.querySelector('input').required = other;
      $('areas').innerHTML = areaPicker(other ? 'Other' : e.target.value);
      return;
    }
    const id = e.target.dataset.status;
    if (id) run(sb.from('requests').update({ status: e.target.value }).eq('id', id)).then(() => say('Status saved.')).catch(console.error);
  });
  window.addEventListener('hashchange', render);

  const session = (await run(sb.auth.getSession())).session;
  await loadUser(session).catch(console.error);
  if (user && !location.hash) history.replaceState(null, '', location.pathname + '#/dashboard');
  await render();
  sb.auth.onAuthStateChange((event, s) => {
    if ((s?.user?.id || null) === (user?.id || null)) return;
    // Run outside the callback: Supabase calls made inside it can hang.
    setTimeout(() => loadUser(s).then(render).catch(console.error), 0);
  });
}
start().catch(e => { console.error(e); $('main').innerHTML = '<p>Could not start the app. Refresh and try again.</p>'; });
