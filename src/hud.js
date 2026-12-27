// Race display and slips. DOM only.
import { TEAMS, barcode } from './textures.js';
const $ = (id) => document.getElementById(id);
export const clock = (t) => (t == null || !isFinite(t) ? '--' : `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`);

export function createHud(track) {
  const map = $('map'), g = map.getContext('2d'); let bx = [1e9, 1e9, -1e9, -1e9];
  for (let i = 0; i < track.n; i++) bx = [Math.min(bx[0], track.px[i]), Math.min(bx[1], track.pz[i]), Math.max(bx[2], track.px[i]), Math.max(bx[3], track.pz[i])];
  const k = Math.min((map.width - 26) / (bx[2] - bx[0]), (map.height - 26) / (bx[3] - bx[1])), P = (x, z) => [13 + (x - bx[0]) * k, 13 + (z - bx[1]) * k];
  const base = document.createElement('canvas'); base.width = map.width; base.height = map.height;
  const b = base.getContext('2d'); b.lineJoin = 'round';
  for (const [w, c] of [[13, 'rgba(0,0,0,.6)'], [7, '#fff']]) { b.lineWidth = w; b.strokeStyle = c; b.beginPath(); for (let i = 0; i < track.n; i += 4) b.lineTo(...P(track.px[i], track.pz[i])); b.closePath(); b.stroke(); }
  { const f = track.frame(track.startS, {}); b.strokeStyle = '#ff4d0a'; b.lineWidth = 5; b.beginPath(); b.moveTo(...P(f.x + f.nx * 13, f.z + f.nz * 13)); b.lineTo(...P(f.x - f.nx * 13, f.z - f.nz * 13)); b.stroke(); }
  { const c = $('bar'), q = c.getContext('2d'); barcode(q, 0, 0, 420, 44, 27, '#131416'); }
  let lastPos = 0, lastOrder = '', toastT = 0; const text = {}; const set = (id, v) => { if (text[id] !== v) { text[id] = v; $(id).textContent = v; } };
  $('order').innerHTML = '';
  const lines = TEAMS.map(() => { const li = document.createElement('li'), n = document.createElement('span'), i = document.createElement('i'), q = document.createElement('b'); li.append(n, i, q); $('order').append(li); return { li, n, i, q }; });

  return {
    show(id, v = true) { $(id).hidden = !v; },
    reset() { lastPos = 0; lastOrder = ''; $('toast').textContent = ''; $('count').textContent = ''; $('wrong').hidden = true; },
    toast(t, em = '', cool = false) { const p = document.createElement('p'); p.textContent = t; if (cool) p.className = 'cool'; if (em) { const e = document.createElement('em'); e.textContent = em; p.append(e); } $('toast').replaceChildren(p); clearTimeout(toastT); toastT = setTimeout(() => $('toast').replaceChildren(), 2100); },
    count(t, go) { const s = document.createElement('span'); s.textContent = t; if (go) s.className = 'go'; $('count').replaceChildren(s); setTimeout(() => s.remove(), 900); },
    got() { const e = $('gauge'); e.classList.remove('got'); void e.offsetWidth; e.classList.add('got'); },
    update(me, cars, order, info) {
      const pos = order.indexOf(me) + 1; set('posN', pos);
      if (lastPos && pos !== lastPos) { const e = $('pos'); e.classList.remove('up', 'down'); void e.offsetWidth; e.classList.add(pos < lastPos ? 'up' : 'down'); setTimeout(() => e.classList.remove('up', 'down'), 450); }
      lastPos = pos;
      set('lapN', `${Math.max(1, Math.min(info.laps, me.lap + 1))}/${info.laps}`); set('time', clock(info.time)); set('lapT', clock(Math.max(0, info.time - me.lapStart))); set('best', clock(info.best));
      set('kmh', String(Math.round(Math.abs(me.v) * 3.6)));
      $('fill').style.clipPath = `inset(0 ${(1 - me.gauge) * 100}% 0 0)`;
      const e = $('gauge'); e.classList.toggle('full', me.gauge > .98); e.classList.toggle('on', me.boost);
      set('gtext', me.boost ? 'ブースト中' : me.gauge > .25 ? 'X でブースト' : 'ドリフトでためる');
      const key = order.map((c) => c.id).join(); if (key !== lastOrder) { lastOrder = key; order.forEach((c, i) => { const l = lines[i], t = TEAMS[c.id]; l.n.textContent = c === me ? 'あなた' : t.name; l.i.style.background = t.base; l.q.textContent = i + 1; l.li.className = c === me ? 'me' : ''; }); }
      $('wrong').hidden = me.wrongT < 1.1;
      g.clearRect(0, 0, map.width, map.height); g.drawImage(base, 0, 0);
      for (const c of [...cars].reverse()) { const [x, y] = P(c.x, c.z), own = c === me; g.beginPath(); g.arc(x, y, own ? 10 : 7, 0, 7); g.fillStyle = TEAMS[c.id].base; g.fill(); g.lineWidth = own ? 4 : 2.5; g.strokeStyle = own ? '#ffc400' : '#111'; g.stroke(); }
    },
    result({ rows, pos, time, note, level, record }) {
      $('rlevel').textContent = level; $('rpos').innerHTML = `${pos}<small>位</small>`; $('rtime').textContent = clock(time);
      $('stamp').textContent = pos === 1 ? '最速配達' : pos <= 3 ? '配達完了' : '再配達'; const st = $('stamp'); st.style.animation = 'none'; void st.offsetWidth; st.style.animation = '';
      $('rnote').textContent = note; void record;
      $('rows').replaceChildren(...rows.map((r) => { const tr = document.createElement('tr'); if (r.me) tr.className = 'me'; const cell = (v) => { const td = document.createElement('td'); td.textContent = v; tr.append(td); return td; }; cell(r.pos); const n = cell(r.me ? 'あなた（夜勤）' : r.name), i = document.createElement('i'); i.style.background = r.color; n.prepend(i); cell(r.time); cell(r.best); return tr; }));
    },
  };
}
