/* CamperHub web demo: a simulation, not the firmware. One state object, one 1 Hz tick, one render().
 * Long waits (minutes on the real system) are shortened to seconds. Gas rule shown here = the planned one:
 * purge day and night, siren at night, only the buzzer by day. */
'use strict';
(() => {
const $ = id => document.getElementById(id);
const stage = $('stage'), bezel = document.querySelector('.bezel');
let lang = 'en';
try { lang = new URLSearchParams(location.search).get('lang') || localStorage.getItem('ch-lang') || ((navigator.language || '').startsWith('de') ? 'de' : 'en'); } catch (e) {}
if (lang !== 'de') lang = 'en';
const T = (en, de) => lang === 'de' ? de : en;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const PIN0 = '0000', TANK = 60, CAP = 628;

const fresh = () => ({
  scr: 'home', shot: null, modal: null, toast: null, t: 0, clock: 14 * 3600 + 20 * 60,
  vol: 35, mute: false, audio: true,
  lights: [80, 60, 0, 40, 0, 0], last: [80, 60, 70, 40, 70, 70], autodim: true, dimSave: null,
  h: { st: 3, lvl: 5, t: 0, min: 16, max: 21, thermo: false, hold: false, body: 90 }, room: 20.7,
  f: [0, 1].map(i => ({ dir: i ? 0 : 2, sp: i ? 0 : 40, set: 40, lid: i ? 0 : 100, lidT: i ? 0 : 100, rain: false, auto: true })),
  owner: null, co2Block: false,
  soc: [87, 85], pump: true, inv: false, fridge: true, boiler: true, shore: false, chgAuto: false,
  wc: 'auto', drainF: false, drainW: false, fw: 43, ww: 20, tw: 14, frostOpen: false,
  leg: false, table: 0, tabDir: 0, tabWarn: 0,
  voc: 98, co2: 720, hum: 51, gasArm: true, gasKlx: false, gas: false, gasAck: false, alarm: false, co2vent: true, smoke: false,
  sec: 0, left: 0, gone: 0, testK: 0, testS: 0, gFrom: 22, gTo: 8,
  stby: false, pin: PIN0, buf: '', bad: false, pinMode: '',
  rain: false, away: false, awayT: 0, backT: 0, parked: [], frost: false, storm: false, slope: false, co2src: false, night: false,
  log: []
});
let S = fresh();

const hour = () => Math.floor(S.clock / 3600) % 24;
const hhmm = () => { const m = Math.floor(S.clock / 60) % 1440, p = n => String(n).padStart(2, '0'); return p(Math.floor(m / 60)) + ':' + p(m % 60); };
const log = (en, de) => { S.log.unshift({ at: hhmm(), en, de }); S.log.length = Math.min(S.log.length, 30); if (narrow()) toast(en, de); };
const toast = (en, de) => { S.toast = { en, de, till: Date.now() + 3200 }; };
const isGasNight = () => { const h = hour(); return S.gFrom <= S.gTo ? h >= S.gFrom && h < S.gTo : h >= S.gFrom || h < S.gTo; };
const sun = () => { const h = S.clock / 3600 % 24; return h < 6.5 || h > 19.5 ? 0 : Math.sin((h - 6.5) / 13 * Math.PI); };

/* ── power ── */
function power() {
  const nL = S.lights.reduce((a, v) => a + v, 0) / 100;
  const load = 1.6 + nL * 1.1 + (S.pump ? 4 : 0) + (S.inv ? 9 : 0) + (S.fridge ? 3.2 : 0) + (S.boiler ? 5 : 0)
    + S.f.reduce((a, f) => a + f.sp * .02, 0) + ([0, 1, 9, 2.4, 1.5, 0][S.h.st]) + (S.audio ? .8 : 0) + (S.tabDir && !S.tabWarn ? 12 : 0);
  const sol = Math.max(0, 25 * sun() + (sun() ? Math.sin(S.t / 9) * .8 : 0));
  const net = sol + (S.shore ? 30 : 0) - load, soc = (S.soc[0] + S.soc[1]) / 2;
  const v = 13.05 + (soc - 50) * .006 + net * .006;
  return { load, sol, net, soc, v, w: net * v, solW: sol * v, h: net > 0 ? CAP * (100 - soc) / 100 / net : CAP * soc / 100 / Math.max(.1, -net) };
}
const hm = h => h > 99 ? '>99h' : `${Math.floor(h)}h ${String(Math.floor(h % 1 * 60)).padStart(2, '0')}m`;

/* ── actuators ── */
const lowWater = () => S.lowW;
function gate(turnOn) {                       // STBY: switching ON needs the PIN, OFF always works
  if (!S.stby || !turnOn) return false;
  S.buf = ''; S.bad = false; S.modal = { t: 'stbypin' }; return true;
}
function fan(i, o) {
  const f = S.f[i]; Object.assign(f, o);
  if (o.dir >= 2 && f.auto && o.lidT === undefined) f.lidT = 100;
  if (f.dir < 2) f.sp = 0;
}
function bothFans(d0, s0, d1, s1, lid) { fan(0, { dir: d0, sp: s0, lidT: lid }); fan(1, { dir: d1, sp: s1, lidT: lid }); }
const fansOff = () => bothFans(0, 0, 0, 0, 0);
function userFan() { if (S.owner === 'co2') S.co2Block = true; if (S.owner !== 'purge') S.owner = null; }
function heatOn() { if (S.h.st === 0 || S.h.st >= 4) { S.h.st = 1; S.h.t = 0; log('Heater: 12 V on, then ignition.', 'Heizung: 12 V ein, dann Zündung.'); } }
function heatOff() { if (S.h.st >= 1 && S.h.st <= 3) { S.h.st = 4; S.h.t = 0; log('Heater STOP: it cools down first, then the 12 V is cut (2 min in reality).', 'Heizung STOPP: erst abkühlen, dann 12 V trennen (real 2 min).'); } }
function load(k, on) {
  if (gate(on)) return;
  if (on && (k === 'pump' || k === 'boiler') && lowWater()) return toast('Fresh water below 10 L: pump and boiler are locked', 'Frischwasser unter 10 L: Pumpe und Boiler gesperrt');
  if (on && k === 'pump' && S.frostOpen) return toast('Frost protection: the pump stays off', 'Frostschutz: Pumpe bleibt aus');
  S[k] = on; S.parked = S.parked.filter(x => x !== k);
}
function stbyOn() {
  S.stby = true; S.modal = null; S.lights = S.lights.map(() => 0); S.dimSave = null; S.parked = [];
  S.boiler = S.inv = S.pump = false; S.wcBefore = S.wc; S.wc = 'off'; heatOff(); S.owner = S.alarm ? S.owner : null; if (!S.alarm) fansOff(); S.tabDir = 0;
  log('STBY: loads off, roof lids closed, only the fridge stays on. Ending it needs the PIN.', 'STBY: Verbraucher aus, Dachluken zu, nur der Kühlschrank bleibt an. Beenden nur mit PIN.');
}
function startPurge() { S.alarm = true; S.owner = 'purge'; bothFans(3, 100, 2, 100, 100);
  log(`GAS ALARM: roof lids open, front fan OUT 100 %, rear fan IN 100 %. ${isGasNight() ? 'Night: siren.' : 'Day: buzzer only.'}`, `GASALARM: Luken auf, vorne RAUS 100 %, hinten REIN 100 %. ${isGasNight() ? 'Nacht: Sirene.' : 'Tag: nur Summer.'}`); }
function endPurge(en, de) { S.alarm = false; if (S.owner === 'purge') { S.owner = null; fansOff(); } log(en, de); }

/* ── 1 Hz simulation ── */
function tick() {
  S.t++; S.clock = (S.clock + 1) % 86400;
  const h = S.h, p = power(), wob = (per, a) => Math.sin(S.t / per * 6.283) * a;
  S.soc = S.soc.map(v => clamp(v + p.net / CAP / 60 * 100, 2, 100));
  if (S.chgAuto) { if (S.shore && p.soc >= 95) S.shore = false; else if (!S.shore && p.soc < 75) S.shore = true; }

  // heater
  h.t++;
  if (h.st === 1 && h.t >= 3) { h.st = 2; h.t = 0; } else if (h.st === 2 && h.t >= 5) { h.st = 3; h.t = 0; log('Heater is running.', 'Heizung läuft.'); }
  else if (h.st === 4 && h.t >= 8) { h.st = 5; h.t = 0; } else if (h.st === 5 && h.t >= 10) { h.st = 0; log('Heater is off, 12 V disconnected.', 'Heizung ist aus, 12 V getrennt.'); }
  h.body += ((h.st === 3 ? 60 + h.lvl * 6 : h.st === 2 ? 45 : S.room) - h.body) * .2;
  const lids = S.f.some(f => f.lid > 0) ? 2 : 0;
  S.room += ((h.st === 3 ? 12 + h.lvl * 1.8 : 11) - lids * .5 - S.room) * .012;
  if (h.thermo && !S.stby) {
    if (S.room > h.min && S.room < h.max) h.hold = false;
    if (!h.hold) {
      if (S.room <= h.min && (h.st === 0 || h.st >= 4)) heatOn();
      if (h.st === 3) { h.lvl = clamp(Math.round(10 - 9 * (S.room - h.min) / (h.max - h.min)), 1, 10); if (S.room >= h.max && h.lvl === 1) heatOff(); }
    }
  }
  // fans
  S.f.forEach(f => { f.lid += clamp(f.lidT - f.lid, -34, 34); if (f.lid === 0 && f.lidT === 0 && f.dir >= 2) { f.dir = 1; f.sp = 0; } });

  // water, frost, low water
  if (S.pump) { S.fw -= .05; S.ww += .045; }
  if (S.drainF) S.fw -= 3; if (S.drainW) S.ww -= 3;
  S.fw = clamp(S.fw, 0, TANK); S.ww = clamp(S.ww, 0, TANK);
  S.tw += clamp((S.frost ? 1.5 : 14) - S.tw, -1.6, 1.6);
  if (!S.frostOpen && S.tw <= 3) { S.frostOpen = S.drainF = S.drainW = true; S.pump = false; log('Frost protection: water at 3 °C, both drain valves open.', 'Frostschutz: Wasser bei 3 °C, beide Ablassventile auf.'); }
  if (S.frostOpen && S.tw > 5) { S.frostOpen = S.drainF = S.drainW = false; log('Water above 5 °C: drain valves closed. Refill the tanks.', 'Wasser über 5 °C: Ventile zu. Tanks wieder füllen.'); }
  if (!S.lowW && S.fw < 10) { S.lowW = true; S.pump = S.boiler = false; S.parked = S.parked.filter(k => k === 'inv'); log('Fresh water below 10 L: pump and boiler locked.', 'Frischwasser unter 10 L: Pumpe und Boiler gesperrt.'); }
  if (S.lowW && S.fw >= 11) S.lowW = false;

  // air
  const flow = Math.max(S.f[0].sp, S.f[1].sp) * (S.f.some(f => f.lid > 50) ? 1 : 0);
  if (S.co2src && !flow) S.co2 = Math.min(1650, S.co2 + 90);
  else if (flow) S.co2 = Math.max(S.co2src ? 860 : 620, S.co2 - 25 - flow * .6);
  else S.co2 += clamp((S.away ? 480 : 720) - S.co2, -15, 15);
  if (S.owner === 'purge') S.voc -= 30; else if (S.gas) S.voc += 90; else S.voc -= 12;
  S.voc = clamp(S.voc, 96 + wob(41, 4), 460); if (S.gas && S.voc >= 460 && !S.gasArm) S.gas = false;
  S.hum = 51 + wob(90, 2);
  if (S.voc >= 300 && S.gasArm && !S.alarm && !S.gasAck) { S.gas = false; startPurge(); }
  if (S.voc < 200) { S.gasAck = false; if (S.alarm) endPurge('Air is clean again: fans off, lids closed.', 'Luft wieder sauber: Lüfter aus, Luken zu.'); }
  // CO2 vent
  if (S.co2 <= 900) S.co2Block = false;
  if (S.owner === 'co2') {
    if (!S.co2vent || S.rain || S.co2 <= 900) { S.owner = null; fansOff(); if (S.co2 <= 900) S.co2src = false;
      log(S.rain ? 'Rain: automatic ventilation stopped, lids closed.' : 'CO2 below 900 ppm: fans off, lids closed.', S.rain ? 'Regen: automatische Lüftung aus, Luken zu.' : 'CO2 unter 900 ppm: Lüfter aus, Luken zu.'); }
  } else if (!S.owner && S.co2vent && !S.stby && !S.co2Block && S.co2 >= 1200 && !S.rain && !S.f[0].sp && !S.f[1].sp) {
    S.owner = 'co2'; bothFans(2, 10, 3, 10, 100); log('CO2 above 1200 ppm: lids open, both fans at 10 %.', 'CO2 über 1200 ppm: Luken auf, beide Lüfter 10 %.');
  } else if (S.co2src && S.owner !== 'purge' && S.co2 <= 900 && flow) { S.co2src = false; log('The running fans already keep CO2 low.', 'Die laufenden Lüfter halten CO2 bereits niedrig.'); }

  // presence: 5 s = "no motion" time, 8 s = away time, 2 s back
  if (S.away) {
    S.awayT++; S.backT = 0;
    if (!S.stby) {
      if (S.awayT === 5 && S.autodim && S.lights.some(Boolean)) { const n = hour() >= 21 || hour() < 6; S.dimSave = [...S.lights]; S.lights = S.lights.map((v, i) => n && i === 0 ? 20 : 0);
        log(n ? 'Nobody there: only the night light CH1 stays on at 20 %.' : 'Nobody there: lights off.', n ? 'Niemand da: nur Nachtlicht CH1 mit 20 % bleibt an.' : 'Niemand da: Licht aus.'); }
      if (S.awayT === 8) { S.parked = ['boiler', 'pump', 'inv'].filter(k => S[k]); S.parked.forEach(k => S[k] = false);
        if (S.parked.length) log('Away mode: boiler, pump and inverter off (10 min in reality).', 'Abwesend: Boiler, Pumpe und Wechselrichter aus (real 10 min).'); }
    }
  } else { S.awayT = 0; S.backT++;
    if (S.backT === 1 && S.dimSave && !S.stby) { S.lights = S.dimSave; S.dimSave = null; log('Someone is back: lights as before.', 'Jemand ist zurück: Licht wie vorher.'); }
    if (S.backT === 3 && S.parked.length && !S.stby) { S.parked.forEach(k => { if (k !== 'inv' && !S.lowW && !(k === 'pump' && S.frostOpen)) S[k] = true; });
      log('Boiler and pump back on. The inverter stays off until switched on by hand.', 'Boiler und Pumpe wieder an. Der Wechselrichter bleibt aus, bis man ihn einschaltet.'); S.parked = []; } }
  // security
  const was = S.sec;
  if (S.sec === 1 && S.away) S.sec = 2;
  else if (S.sec === 2 && !S.away) { S.sec = 3; S.left = 15; S.scr = 'sec'; S.modal = null; S.buf = ''; }
  else if (S.sec === 3 && --S.left <= 0) S.sec = 4;
  else if (S.sec === 4) { S.gone = S.away ? S.gone + 1 : 0; if (S.gone >= 5) { S.sec = 2; S.gone = 0; } }
  if (was !== S.sec) log(...{ 2: was === 4 ? ['The person has left: alarm off, still armed.', 'Person ist weg: Alarm aus, weiter scharf.'] : ['Alarm system armed.', 'Alarmanlage scharf.'],
    3: ['Someone entered: 15 seconds to type the PIN.', 'Jemand ist eingetreten: 15 Sekunden für die PIN.'], 4: ['No PIN: klaxon and siren.', 'Keine PIN: Hupe und Sirene.'] }[S.sec]);
  // table
  if (S.tabDir) {
    if (!S.leg) { S.tabDir = 0; }
    else if (S.tabWarn > 0) S.tabWarn--;
    else { S.table = clamp(S.table + S.tabDir * 10, 0, 100); if (S.table === 0 || S.table === 100) { S.tabDir = 0; log('Lift table has reached the end.', 'Hubtisch ist am Ende angekommen.'); } }
  }
  if (S.testK) S.testK--; if (S.testS) S.testS--;
  render();
}
function out() {
  const klx = S.sec === 4 || S.testK > 0 || (S.alarm && S.gasKlx && isGasNight());
  const sir = S.sec === 4 || S.testS > 0 || S.smoke || (S.alarm && isGasNight());
  return { klx, sir, buz: klx || sir || S.alarm || S.sec === 3 };
}

/* ── drawing helpers ── */
const P = {
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.200v3M2.800 12h3M18.200 12h3M5.500 5.500l2.100 2.100M16.400 16.400l2.100 2.100M18.500 5.500l-2.100 2.100M7.600 16.400l-2.100 2.100"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', warn: '<path d="M12 4 2.800 20h18.400zM12 10v4M12 17h.01"/>',
  spk: '<path d="M4 9v6h4l5 4V5L8 9zM16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11"/>', mute: '<path d="M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5"/>',
  bulb: '<path d="M9 18h6M10 21h4M8.500 15a6 6 0 1 1 7 0v1h-7zM12 1v1M3 5l1 1M21 5l-1 1"/>', fire: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2.500-6.500C10.500 8 12 5 12 2zM12 20c-2 0-3-3-.5-5.500C12.500 16 15 17 14 19z"/>',
  fan: '<circle cx="12" cy="12" r="2"/><path d="M12 10c-3-3-2-8 1-8s3 5-1 8M14 12c3-3 8-2 8 1s-5 3-8-1M12 14c3 3 2 8-1 8s-3-5 1-8M10 12c-3 3-8 2-8-1s5-3 8 1"/>',
  bat: '<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M7 4v3M17 4v3M7 13h4M14 13h4M16 11v4"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  lvl: '<path d="M3 20h18M4 20 17 6M10 20a8 8 0 0 0-2.500-5"/>', drop: '<path d="M12 3c3 4.500 6 7.500 6 11a6 6 0 0 1-12 0c0-3.500 3-6.500 6-11z"/>', plug: '<path d="M8 2v6M16 2v6M5 8h14v3a7 7 0 0 1-14 0zM12 18v4"/>',
  frg: '<rect x="6" y="2" width="12" height="19" rx="2"/><path d="M6 9h12M9 5v2M9 12v3"/>', tap: '<path d="M4 21V9h8M4 14h5M12 6v6h5v4M9 6h6M12 3v3M17 20h.01"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4M3 3l18 18"/>',
  shield: '<path d="M12 2l8 3v6c0 5-3.500 9-8 11-4.500-2-8-6-8-11V5z"/>', lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>', van: '<path d="M2 16V6h13l6 5v5zM15 6v5h6"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>', back: '<path d="M20 12H4M10 6l-6 6 6 6"/>'
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const B = (label, act, cls = '', x = '') => `<button type="button" class="b ${cls}" data-a="${act}" ${x}>${label}</button>`;
const head = (icon, title, col, setup) => `<div class="hd" style="--k:var(--${col})"><button type="button" data-a="go:home">${ic('back')} ${T('BACK', 'ZURÜCK')}</button>
  <button type="button" class="q" data-a="help" aria-label="${T('Help', 'Hilfe')}">?</button><h2>${ic(icon)}${title}</h2>${setup ? `<button type="button" data-a="shot:${setup}">SETUP</button>` : ''}</div>`;
const tile = o => `<div class="tile ${o.on ? 'on' : ''} ${o.icon ? '' : 'plain'}" style="--c:var(--${o.c})" tabindex="0" role="${o.ia ? 'group' : 'button'}" aria-label="${o.n} ${o.v}" data-a="${o.a}" ${o.h ? `data-h="${o.h}"` : ''} ${o.s ? `data-s="${o.s}"` : ''}>
  <u style="width:${o.p || 0}%"></u>${o.icon ? (o.ia ? `<button type="button" class="ico" data-a="${o.ia}" ${o.h ? `data-h="${o.h}"` : ''} aria-label="${o.il}">${ic(o.icon)}</button>` : `<span class="ico">${ic(o.icon)}</span>`) : ''}
  <span class="nm">${o.n}${o.sub ? `<small>${o.sub}</small>` : ''}</span><span class="vl">${o.v}</span></div>`;
const kv = (k, v, c = '', l) => `<div class="kv ${l ? 'l' : ''}"><span>${k}</span><b class="${c}">${v}</b></div>`;
const ONOFF = b => b ? T('ON', 'EIN') : T('OFF', 'AUS');
const wcLvl = () => S.wc === 'on1' ? 1 : S.wc === 'on2' ? 2 : 0;
const hState = () => [T('Off', 'Aus'), T('Starting', 'Startet'), T('Ignition', 'Zündung'), T('Running', 'Läuft'), T('Cooldown', 'Abkühlen'), T('Off', 'Aus')][S.h.st];

/* ── screens ── */
const V = {
  home() {
    const p = power(), nL = S.lights.filter(Boolean).length, h = S.h, o = out(), fs = Math.max(S.f[0].sp, S.f[1].sp);
    const hv = [T('OFF', 'AUS'), 'POWER…', 'START…', Math.round(S.room) + '°C', T('COOLING', 'ABKÜHLEN'), 'CUT 0:' + String(10 - h.t).padStart(2, '0')][h.st];
    const wc = S.wc === 'auto' ? (S.away ? 'WC A' : 'WC 0') : S.wc === 'off' ? 'WC OFF' : 'WC ON';
    const gc = S.alarm || S.sec >= 3 || S.smoke ? 'fl' : S.sec || S.gasArm ? 'g' : '', soc = p.soc, chg = p.net > 0;
    const air = S.storm ? `<span class="o">${T('STORM', 'STURM')} -4.6 hPa</span>` : `<span class="${S.voc >= 250 ? 'r' : S.voc >= 150 ? 'o' : 'g'}">AIR ${Math.round(S.voc)} ${S.voc >= 250 ? 'BAD' : S.voc >= 150 ? 'FAIR' : 'GOOD'}</span>`;
    const lv = S.slope ? 'TILT' : 'OK', wp = Math.round(S.fw / TANK * 100), gp = Math.round(S.ww / TANK * 100), date = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `<div class="hb"><button type="button" data-a="shot:13_settings" aria-label="${T('Settings', 'Einstellungen')}">${ic('gear')}</button><button type="button" data-a="go:ctrl">${ic('list')}${T('CTRL', 'BEDIEN')}</button>
      <button type="button" data-a="shot:24_protect">${ic('warn')}${T('PWR', 'STROM')}</button><button type="button" data-a="wc" class="${S.wc === 'off' ? 'r' : S.wc === 'auto' ? '' : 'o'}">${wc}</button>
      <button type="button" data-a="go:guard" class="${gc}">${ic('warn')}${T('GUARD', 'WACHE')}</button><button type="button" data-a="help" aria-label="${T('Help', 'Hilfe')}">?</button>
      <button type="button" data-a="stby" class="${S.stby ? 'o' : ''}">STBY</button><span class="sp"></span>
      <button type="button" data-a="audio" class="${S.audio ? 'g' : ''}" aria-label="${T('Audio power', 'Audio ein/aus')}">${ic(S.audio ? 'spk' : 'mute')}</button><button type="button" data-a="shot:23_dsp">${ic('spk')}AUD</button><span class="can"><i></i>CAN</span></div>
    <div class="vol"><button type="button" data-a="mute" class="${S.mute ? 'r' : ''}" aria-label="${T('Mute', 'Stumm')}">${ic(S.mute ? 'mute' : 'spk')}</button>
      <div class="track" data-s="vol" tabindex="0" role="slider" aria-label="${T('Volume', 'Lautstärke')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${S.vol}"><div><i style="width:${S.mute ? 0 : S.vol}%"></i></div></div>
      <b class="${S.mute ? 'r' : 'g'}">${S.mute ? 0 : S.vol}</b><button type="button" class="g" data-a="full" aria-label="${T('Full volume', 'Volle Lautstärke')}">${ic('spk')}</button></div>
    <div class="home">
      <div class="card kg"><h3>INFO<span class="c">${ic('van')}</span></h3><div class="info">
        <div class="big o">${S.room.toFixed(1)}°C<small>${T('INSIDE', 'INNEN')}</small></div><button type="button" class="bell" data-a="shot:30_wake" aria-label="${T('Wake-up alarm', 'Wecker')}">${ic('bell')}</button>
        <div class="big c" style="text-align:right">${Math.round(S.hum)}%<small>${T('HUMIDITY', 'FEUCHTE')}</small></div>
        <button type="button" class="clk" data-a="shot:00b_set_date_time">${hhmm()}<span>${date}</span></button><button type="button" class="air" data-a="go:guard">${air}</button></div></div>
      <div class="card"><h3>${T('CONTROLS', 'BEDIENUNG')}<span class="o">${ic('list')}</span></h3><div class="tiles">
        ${tile({ n: T('LIGHTS', 'LICHT'), sub: T('icon = details ›', 'Symbol = Details ›'), v: nL ? nL + ' ON' : 'OFF', on: nL, c: 'yel', icon: 'bulb', a: 'lights', ia: 'go:lights', il: T('Light details', 'Licht Details') })}
        ${tile({ n: T('HEATER', 'HEIZUNG'), sub: T('swipe 1–10 · hold = details ›', 'wischen 1–10 · halten = Details ›'), v: hv, on: h.st, c: 'org', icon: 'fire', p: h.st >= 1 && h.st <= 3 ? h.lvl * 10 : 0, a: 'hint', h: 'go:heat', s: 'heat', ia: 'heat', il: T('Heater on or off', 'Heizung ein/aus') })}
        ${tile({ n: T('FAN', 'LÜFTER'), sub: T('swipe 0–100 % · hold = details ›', 'wischen 0–100 % · halten = Details ›'), v: fs ? fs + '%' : 'OFF', on: fs, c: 'cyn', icon: 'fan', p: fs, a: 'hint', h: 'go:fans', s: 'fan', ia: 'fanT', il: T('Fans on or off', 'Lüfter ein/aus') })}</div></div>
      <div class="card kg"><h3>${T('BATTERY', 'BATTERIE')}<span class="g">${ic('bat')}</span></h3><div class="tiles">
        ${tile({ n: Math.round(soc) + '%', sub: `${chg ? T('CHARGING', 'LADEN') : T('DISCHARGING', 'ENTLADEN')} ${p.v.toFixed(1)} V ${Math.abs(p.net).toFixed(1)} A`, v: (chg ? '+' : '') + Math.round(p.w) + ' W', on: 1, c: chg ? 'grn' : 'org', icon: 'bat', p: soc, a: 'go:bat' })}
        ${S.soc.map((s, i) => tile({ n: 'BAT ' + (i + 1), sub: '19°C', v: `${(p.v + (i ? -.01 : .01)).toFixed(2)} V &nbsp;${Math.round(s)}%`, on: 1, c: 'grn', p: s, a: 'go:bat' })).join('')}</div></div>
      <div class="card kg"><h3>STATUS<span class="c">${ic('lvl')}</span></h3><div class="tiles">
        ${tile({ n: T('LEVEL', 'NIVEAU'), v: lv + ' ›', on: 1, c: S.slope ? 'org' : 'grn', a: 'go:level' })}
        ${tile({ n: T('FRESH', 'FRISCH'), v: `${Math.round(S.fw)}L ${Math.round(S.tw)}°`, on: 1, c: wp <= 15 ? 'red' : 'grn', p: wp, a: 'go:ctrl' })}
        ${tile({ n: T('WASTE', 'ABWASSER'), v: `${Math.round(S.ww)}L ${Math.round(S.tw + 1)}°`, on: 1, c: gp >= 85 ? 'red' : 'grn', p: gp, a: 'go:ctrl' })}</div></div>
      <div class="card"><h3>${T('LOADS', 'VERBRAUCHER')}<span class="o">${ic('plug')}</span></h3><div class="tiles">
        ${tile({ n: T('PUMP', 'PUMPE'), v: S.pump ? 'ON' : 'OFF', on: S.pump, c: 'cyn', icon: 'tap', a: 'load:pump' })}
        ${tile({ n: T('INVERTER', 'WR'), v: S.inv ? 'ON' : 'OFF', on: S.inv, c: 'org', icon: 'plug', a: 'load:inv' })}
        ${tile({ n: T('FRIDGE', 'KÜHL'), v: S.fridge ? 'ON' : 'OFF', on: S.fridge, c: 'cyn', icon: 'frg', a: 'load:fridge' })}</div></div>
      <div class="card ky"><h3>SOLAR<span class="y">${ic('sun')}</span></h3><div class="tiles">
        ${tile({ n: Math.round(p.solW) + ' W', sub: p.sol > .5 ? `${T('CHARGING', 'LADEN')} ${chg ? hm(p.h) + ' ' + T('to full', 'bis voll') : ''}` : T('no charge', 'keine Ladung'), v: p.sol.toFixed(1) + ' A', on: p.sol > .5, c: 'yel', icon: 'sun', p: p.sol * 3, a: 'go:solar' })}
        ${tile({ n: 'PV', sub: `Panel ${Math.round(p.solW * 1.06)} W`, v: `${p.sol > .5 ? '38.2' : '0.0'} V &nbsp;${(p.solW * 1.06 / 38.2).toFixed(1)} A`, on: p.sol > .5, c: 'yel', p: p.sol * 3, a: 'go:solar' })}
        ${tile({ n: 'STARTER', sub: 'DC-DC ' + T('off', 'aus'), v: '12.7 V', c: 'grn', a: 'go:solar' })}</div></div></div>`;
  },
  ctrl() {
    const fn = i => { const f = S.f[i]; return `<div class="${f.sp ? 'c' : 's'}" style="margin-bottom:12px">${i ? T('REAR', 'HINTEN') : T('FRONT', 'VORNE')}: ${['off', 'standby', 'IN', 'OUT'][f.dir]} ${f.sp}%</div>`; };
    const L = (k, t) => B(t, 'load:' + k, S[k] ? 'on' : '');
    return head('list', T('CONTROLS', 'BEDIENUNG'), 'org') + `<div class="body">
      <div class="pn"><h4>${T('LOADS', 'VERBRAUCHER')}</h4><div class="row">${L('fridge', T('FRIDGE', 'KÜHL'))}${L('inv', T('INVERTER', 'WR'))}</div>
        <div class="row">${B(S.boiler ? T('BOIL ON', 'BOIL EIN') : T('BOIL OFF', 'BOIL AUS'), 'load:boiler', S.boiler ? 'lg' : '')}${L('shore', T('SHORE CHG', 'LANDSTROM'))}</div>
        <div class="row">${B(T('CHARGER AUTO', 'LADER AUTO'), 'chga', S.chgAuto ? 'on' : '')}</div>
        <p>${T('CHARGER AUTO: 220V charger off at 95 %, on again below 75 %.', 'LADER AUTO: 220V-Lader AUS bei 95 %, wieder EIN unter 75 %.')}</p></div>
      <div class="pn"><h4>${T('WC / TOILET FAN', 'WC / TOILETTE')}</h4><div class="row wrap">${['off', 'auto', 'on1', 'on2'].map(m => B(m === 'off' ? T('OFF', 'AUS') : m.toUpperCase(), 'wcm:' + m, S.wc === m ? 'on' : '')).join('')}</div>
        <div class="s">fan level ${wcLvl()} / 2${S.wc === 'auto' && S.away ? ' · ' + T('AUTO - paused, nobody inside', 'AUTO - pausiert, niemand da') : ''}</div><p>${T('AUTO = odour (TVOC) + humidity drive the two motors.', 'AUTO = Geruch (TVOC) + Feuchte steuern die Motoren.')}</p></div>
      <div class="pn"><h4>${T('ROOF FANS', 'DACHLÜFTER')}</h4>${fn(0)}${fn(1)}${B('DETAILS ›', 'go:fans')}
        <h4 style="margin:22px 0 12px">${T('WATER DRAIN', 'WASSER ABLASSEN')}</h4><div class="row">${B(S.drainF ? T('FRESH DRAINING', 'FRISCH LÄUFT') : T('DRAIN FRESH', 'FRISCH ABL.'), 'drain:F', S.drainF ? 'fy' : '')}${B(S.drainW ? T('WASTE DRAINING', 'ABWASSER LÄUFT') : T('DRAIN WASTE', 'ABWASSER ABL.'), 'drain:W', S.drainW ? 'fy' : '')}</div>
        <div class="s">${T('Fresh', 'Frisch')} ${Math.round(S.fw)} L · ${T('Waste', 'Abwasser')} ${Math.round(S.ww)} L</div></div>
      <div class="pn"><h4>${T('LIFT TABLE (BED)', 'HUBTISCH (BETT)')}</h4><div class="row">${B('▲ ' + T('UP', 'HOCH'), 'tab:1', S.leg ? 'lg' : 'lr')}${B('▼ ' + T('DOWN', 'RUNTER'), 'tab:-1', S.leg ? 'lg' : 'lr')}</div>${B('■ STOP', 'tab:0', '', 'style="width:100%"')}
        <div style="margin-top:16px" class="${S.leg ? 'g' : 'r'}">${S.leg ? T('leg: OPEN ✓ ready', 'Bein: OFFEN ✓ bereit') : T('leg: FOLDED ⚠ blocked', 'Bein: EINGEKLAPPT ⚠ gesperrt')}</div>
        <div class="prog" style="margin-top:14px"><i style="width:${S.table}%"></i></div><div class="s">${S.tabDir ? (S.tabWarn ? T('Warning: the table lamp flashes', 'Warnung: Tischlampe blinkt') : S.tabDir > 0 ? T('moving UP', 'fährt HOCH') : T('moving DOWN', 'fährt RUNTER')) : T('idle', 'bereit')}</div></div></div>`;
  },
  lights() {
    return head('bulb', T('LIGHTS', 'LICHT'), 'yel', '12_lights_set') + `<div class="body"><div class="pn w"><div class="chs">${S.lights.map((v, i) => `<button type="button" class="ch ${v ? 'on' : ''}" data-a="ch:${i}" data-h="dim:${i}" data-k="dim:${i}"><b>CH${i + 1}</b><span>${v}%</span><small>${T('tap = on/off · hold = set', 'tippen = ein/aus · halten = einstellen')}</small></button>`).join('')}</div>
      <div class="row wrap">${B('✓ ' + T('ALL ON', 'ALLE EIN'), 'all:1', 'on')}${B('✕ ' + T('ALL OFF', 'ALLE AUS'), 'all:0', 'fr')}${B('AUTO-DIM: ' + ONOFF(S.autodim), 'adim', S.autodim ? 'lg' : '')}</div></div></div>`;
  },
  heat() {
    const h = S.h, run = h.st >= 1 && h.st <= 3, st = (t, k, v, c) => `<div class="lab">${t}</div><div class="step">${B('−', k + ':-1', '', `aria-label="${t} −"`)}<div class="b v ${c}">${v}</div>${B('+', k + ':1', '', `aria-label="${t} +"`)}</div>`;
    return head('fire', T('HEATER', 'HEIZUNG'), 'org', '08_heater_set') + `<div class="body fill"><div class="pn">${kv('Status:', hState(), h.st === 3 ? 'r' : h.st ? 'o' : 's')}${kv(T('Error:', 'Fehler:'), 'OK', 'g')}
      <div class="kv l">${T('Room Temperature', 'Raumtemperatur')}</div><div class="big1 c">${S.room.toFixed(1)}<small>°C</small></div>${kv(T('Body', 'Gerät'), Math.round(h.body) + '°C', 'y')}
      ${kv(T('Voltage', 'Spannung'), power().v.toFixed(1) + ' V', 'g', 1)}${kv(T('Fan', 'Lüfter'), h.st ? (h.st === 5 ? 0 : 1650 + h.lvl * 300) : 0, 'c')}${kv(T('Power Level', 'Leistung'), h.lvl, 'o')}
      ${kv(T('PUMP', 'PUMPE'), (h.st === 3 ? .6 + h.lvl * .4 : 0).toFixed(1) + ' Hz', 'y', 1)}${kv(T('Glow', 'Glüh'), (h.st === 2 ? 80 : 0) + '%', h.st === 2 ? 'o' : 's')}</div>
      <div class="pn">${B((run ? T('STOP', 'STOPP') : 'START'), 'heat', run ? 'fr' : 'on', 'style="width:100%;min-height:72px;margin-bottom:18px;font-size:19px"')}
      ${st(T('START below (MIN)', 'START unter (MIN)'), 'hmin', h.min + '°C', 'c')}${st(T('STOP above (MAX)', 'STOPP über (MAX)'), 'hmax', h.max + '°C', 'o')}${st(T('Power Level', 'Leistung'), 'hlvl', h.lvl, 'y')}
      <div class="kv l"><span>Thermostat</span>${B(ONOFF(h.thermo), 'thermo', h.thermo ? 'lg' : '', 'style="width:130px"')}</div>
      <p>${T('Thermostat on: the heater starts at MIN and turns itself down on the way to MAX.', 'Thermostat ein: Die Heizung startet bei MIN und regelt bis MAX selbst herunter.')}</p></div></div>`;
  },
  fans() {
    const F = i => { const f = S.f[i], nm = i ? T('REAR', 'HINTEN') : T('FRONT', 'VORNE'), k = i ? 'org' : 'cyn', C = 2 * Math.PI * 124, d = ['OFF', 'STANDBY', 'IN', 'OUT'][f.dir], bb = (t, a, c) => B(t, `f:${i}:${a}`, c);
      return `<div class="pn fan" style="--k:var(--${k})"><div class="hdl"><span class="${i ? 'o' : 'c'}">${nm}</span><span class="${f.sp ? '' : 's'}">${d}${f.sp ? ' - ' + f.sp + '%' : ''}</span></div>
      <div class="dial"><svg viewBox="0 0 270 270" aria-hidden="true"><circle cx="135" cy="135" r="124"/><circle cx="135" cy="135" r="124" style="stroke-dasharray:${C};stroke-dashoffset:${C * (1 - f.sp / 100)};opacity:${f.sp ? 1 : 0}"/></svg><div>${f.sp ? f.sp + '%' : '--'}<small>${d}</small></div></div>
      <div class="fb">${bb('↓ IN', 'in', f.dir === 2 ? 'lc' : '')}${bb('↑ OUT', 'out', f.dir === 3 ? 'lc' : '')}${bb('RAIN', 'rain', f.rain ? 'lc' : f.dir ? '' : 'dim')}${bb('PWR', 'pwr', f.dir ? 'lg' : '')}${bb('▲ LID', 'lup')}${bb('▼ LID', 'ldn')}${bb('⟳ AUTO', 'auto', f.auto ? 'lg' : '')}${bb('■ STOP', 'stop')}</div>
      <div class="sps">${[...Array(10)].map((_, n) => bb((n + 1) * 10, 's' + (n + 1) * 10, f.sp === (n + 1) * 10 || (!f.sp && f.set === (n + 1) * 10) ? 'lc' : '')).join('')}</div>
      <div><div class="s">${T('LID', 'LUKE')}: ${f.lid === f.lidT ? (f.lid === 0 ? T('closed', 'zu') : T('open', 'offen')) : f.lidT > f.lid ? T('opening…', 'öffnet…') : T('closing…', 'schließt…')} ${Math.round(f.lid)}%</div><div class="prog"><i style="width:${f.lid}%"></i></div></div></div>`; };
    return head('fan', T('FANS', 'LÜFTER'), 'cyn') + `<div class="body">${F(0)}${F(1)}<div class="pn w"><div class="row" style="margin:0">${B('⇄ ' + T('BOTH: VENTILATE', 'BEIDE: LÜFTEN'), 'fv', 'lg')}${B('✕ ' + T('BOTH: OFF', 'BEIDE: AUS'), 'fo', 'lr')}</div>
      <p>${S.owner === 'purge' ? T('The gas purge controls the fans.', 'Die Gas-Spülung steuert die Lüfter.') : S.owner === 'co2' ? T('CO2 ventilation controls the fans.', 'Die CO2-Lüftung steuert die Lüfter.') : S.rain ? T('Rain: the automatic ventilation is paused.', 'Regen: die automatische Lüftung pausiert.') : T('You control the fans by hand.', 'Du steuerst die Lüfter von Hand.')}</p></div></div>`;
  },
  bat() {
    const p = power(), sg = v => (v > 0 ? '+' : '') + v, c = p.net > 0 ? 'g' : 'o', b = (l, v, k) => `<div>${l}<b class="${k}">${v}</b></div>`;
    return head('bat', T('BATTERY', 'BATTERIE'), 'grn', '04_battery_set') + `<div class="body"><div class="pn w bank">${b('SoC', Math.round(p.soc) + '%', 'g')}${b(T('Voltage', 'Spannung'), p.v.toFixed(2) + ' V', 'c')}${b(T('Current', 'Strom'), sg(p.net.toFixed(1)) + ' A', c)}${b(T('Power', 'Leistung'), Math.round(p.w) + ' W', c)}${b(T('Capacity', 'Kapazität'), CAP + ' Ah', '')}${b(p.net > 0 ? T('to full', 'bis voll') : T('to empty', 'bis leer'), hm(p.h), c)}${b('Online', '2/2', 'g')}</div>
      ${S.soc.map((s, i) => `<div class="pn"><div>${T('BATTERY', 'BATTERIE')} ${i + 1}</div><div class="big1 g">${Math.round(s)}<small>%</small></div><div class="prog"><i style="width:${s}%"></i></div>
      ${kv(T('Voltage', 'Spannung'), (p.v + (i ? -.01 : .01)).toFixed(2) + ' V', 'g')}${kv(T('Current', 'Strom'), sg((p.net * (i ? .49 : .51)).toFixed(1)) + ' A', c)}${kv(T('Power', 'Leistung'), Math.round(p.w * (i ? .49 : .51)) + ' W', c)}
      ${kv(T('TEMPERATURES', 'TEMPERATUREN'), '18°C &nbsp; 19°C', 'g', 1)}${kv('Min / Max', i ? '3326 / 3334 mV' : '3329 / 3336 mV', 'g', 1)}${kv('Balance', (i ? 8 : 7) + ' mV', 'g')}
      ${kv(T('Capacity', 'Kapazität'), '314 Ah', '', 1)}${kv(T('Remaining', 'Rest'), '~' + Math.round(s * 3.14) + ' Ah', 's')}${kv('Status:', p.net > 0 ? T('Charging', 'Lädt') : T('Discharging', 'Entlädt'), c, 1)}</div>`).join('')}</div>`;
  },
  solar() {
    const p = power(), on = p.sol > .5, w = p.solW * 1.06;
    return head('sun', 'SOLAR', 'yel') + `<div class="body fill"><div class="pn"><h4 class="y">SOLAR MPPT</h4>${kv(T('PV Voltage', 'PV Spannung'), (on ? 38.2 : 0).toFixed(1) + ' V', 'g')}${kv(T('PV Current', 'PV Strom'), (w / 38.2).toFixed(1) + ' A', 'g')}${kv(T('PV Power', 'PV Leistung'), Math.round(w) + ' W', 'g')}
      <h4 style="margin-top:30px">${T('ALTERNATOR', 'LICHTMASCHINE')} DC-DC</h4>${kv(T('Starter Voltage', 'Starter Spannung'), '12.7 V', 'g')}${kv(T('DC-DC Current', 'DC-DC Strom'), '0.0 A', 's')}${kv(T('DC-DC Power', 'DC-DC Leistung'), '0 W', 's')}</div>
      <div class="pn"><h4>${T('STARTER BATTERY', 'STARTERBATTERIE')}</h4><div class="big1 g">12.70<small>V</small></div><div class="prog"><i style="width:97%"></i></div>${kv(T('Charge (est.)', 'Ladung (ca.)'), '~97 %', 'g')}${kv('Status', 'OK', 'g')}
      ${kv(T('Total Charge Power', 'Ladeleistung gesamt'), Math.round(p.solW + (S.shore ? 30 * p.v : 0)) + ' W', 'y', 1)}${kv(T('Controller', 'Regler'), '31°C', 'g', 1)}${kv(T('Service battery', 'Aufbaubatterie'), '19°C', 'g')}
      <div class="kv l"><b class="${on ? 'y' : 's'}">${on ? T('SOLAR CHARGING', 'SOLAR LÄDT') : T('no charge', 'keine Ladung')}</b></div></div></div>`;
  },
  level() {
    const pi = S.slope ? -2.1 : .1, ro = S.slope ? 1.4 : -.1, R = Math.PI / 180;       // front lower, right lower
    const hs = [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([f, r]) => f * 170 * Math.sin(pi * R) - r * 90 * Math.sin(ro * R)), mx = Math.max(...hs), c = S.slope ? 'r' : 'g';
    return head('lvl', T('VAN LEVELING', 'VAN NIVELLIERUNG'), 'cyn', '06_level_set') + `<div class="body fill"><div class="pn" style="text-align:center"><div class="bub ${c}"><i style="left:${50 + ro * 16}%;top:${50 - pi * 16}%"></i></div>
      <div class="row"><div class="lab">PITCH<div class="${c}" style="font-size:24px">${pi > 0 ? '+' : ''}${pi.toFixed(1)}°</div></div><div class="lab">ROLL<div class="${c}" style="font-size:24px">${ro > 0 ? '+' : ''}${ro.toFixed(1)}°</div></div></div><div class="${c}" style="font-size:28px;margin-top:20px">${S.slope ? T('NOT LEVEL', 'NICHT WAAGERECHT') : '✓ ' + T('LEVEL', 'WAAGERECHT')}</div></div>
      <div class="pn" style="text-align:center"><h4>${T('WHEEL BLOCKS', 'AUFFAHRKEILE')}</h4><div class="d">${T('FRONT', 'VORNE')}</div><div class="whl">${hs.map((h, i) => { const cm = S.slope ? mx - h : 0, n = Math.round(cm / 2.5); return `<div class="${n > 4 ? 'r' : n > 2 ? 'o' : n ? 'y' : 'g'}"><small>${['FL', 'FR', 'RL', 'RR'][i]}</small>${n}<em>${cm.toFixed(1)} cm</em></div>`; }).join('')}</div><div class="d" style="margin-top:16px">${T('REAR', 'HINTEN')}</div></div></div>`;
  },
  guard() {
    const pr = S.storm ? 1002.4 : 1013.2, al = S.alarm || S.smoke || S.sec === 4, a = (k, v, c = '') => `<span>${k}</span><b class="${c}">${v}</b>`;
    const co = S.co2 >= 1500 ? 'r' : S.co2 >= 1000 ? 'o' : 'g', vo = S.voc >= 250 ? 'r' : S.voc >= 150 ? 'o' : 'g';
    return head('shield', T('GUARD', 'WÄCHTER'), 'red') + `<div class="body"><div class="pn"><h4>${T('AIR QUALITY', 'LUFTQUALITÄT')} (SGP41 + SCD41 + AHT25)</h4><div class="air7">${a('VOC Index', Math.round(S.voc), vo)}${a('NOx Index', 1, 'g')}${a('CO2 ppm', Math.round(S.co2), co)}${a('Temp', S.room.toFixed(1) + ' C')}${a(T('Humidity', 'Feuchte'), Math.round(S.hum) + ' %')}${a(T('Pressure', 'Luftdruck'), `${pr} hPa ${S.storm ? '-4.6/3h ' + T('STORM', 'STURM') : '-0.6/3h'}`, S.storm ? 'r' : '')}</div></div>
      <div class="pn"><h4>${T('SECURITY + HAZARD', 'SICHERHEIT + GEFAHR')}</h4><div class="air7">${a(T('Presence', 'Präsenz'), S.away ? T('empty', 'leer') : T('PRESENT', 'ANWESEND'), S.away ? 's' : 'c')}${a(T('Guard', 'Wächter'), S.sec > 1 ? T('ARMED', 'SCHARF') : S.sec ? T('ARMING...', 'SCHALTET...') : T('disarmed', 'unscharf'), S.sec ? 'r' : 's')}${a(T('Smoke / H2', 'Rauch / H2'), (S.smoke ? 71 : 3) + ' %', S.smoke ? 'r' : 'g')}</div>
      <div class="${al ? 'r' : 's'}" style="font-size:40px;margin-top:26px">${S.smoke ? T('SMOKE/H2', 'RAUCH/H2') : S.alarm ? T('GAS ALARM', 'GASALARM') : S.sec === 4 ? T('INTRUDER', 'EINBRUCH') : 'OK'}</div></div>
      <div class="pn w"><h4>${T('CONTROL', 'STEUERUNG')}</h4><div class="row wrap">${B('⚠ ' + T('SECURITY', 'SICHERHEIT'), 'go:sec', S.sec ? 'fr' : '')}${B(T('GAS GUARD', 'GAS-WÄCHTER'), 'gasarm', S.gasArm ? 'on' : '')}${B(T('KLAXON', 'HUPE'), 'testK', S.testK ? 'fy' : '')}${B(T('SIREN', 'SIRENE'), 'testS', S.testS ? 'fy' : '')}${B('✓ ' + T('CLEAR', 'LÖSCHEN'), 'clear')}</div>
      <div class="row wrap">${B(S.co2vent ? T('CO2 VENT: AUTO', 'CO2 LÜFTUNG: AUTO') : T('CO2 VENT: OFF', 'CO2 LÜFTUNG: AUS'), 'co2v', S.co2vent ? 'on' : '')}${B(S.gasKlx ? T('GAS ALARM: + KLAXON', 'GASALARM: + HUPE') : T('GAS ALARM: SIREN ONLY', 'GASALARM: NUR SIRENE'), 'gklx', 'lc')}</div>
      <p>${T('CO2: above 1200 ppm the lids open and the fans run at 10 %; below 900 ppm they close. Gas: ventilation day and night, siren only at night, buzzer by day. Smoke/H2: siren at any time.', 'CO2: über 1200 ppm öffnen die Luken, Lüfter 10 %; unter 900 ppm schließen sie. Gas: Lüftung Tag und Nacht, Sirene nur nachts, tagsüber Summer. Rauch/H2: Sirene jederzeit.')}</p></div></div>`;
  },
  sec() {
    const [t, s, c] = S.pinMode ? [T('CHANGE PIN', 'PIN ÄNDERN'), S.pinMode === 'old' ? T('enter current PIN', 'aktuelle PIN eingeben') : T('enter NEW PIN', 'neue PIN eingeben'), 'c'] : [
      [T('DISARMED', 'UNSCHARF'), T('press SECURITY ON to arm', 'SICHERHEIT EIN zum Scharfschalten'), 's'], [T('ARMING...', 'SCHALTET...'), T('leave the vehicle to arm', 'Fahrzeug verlassen zum Scharfschalten'), 'o'],
      [T('ARMED', 'SCHARF'), T('enter PIN to disarm', 'PIN zum Entschärfen'), 'r'], [T('ENTER PIN', 'PIN EINGEBEN'), S.left + T('s to klaxon!', 's bis Sirene!'), 'o'], ['ALARM', T('enter PIN to stop', 'PIN zum Stoppen'), 'r']][S.sec];
    const hr = (l, k, v) => `<div class="kv" style="max-width:320px;margin:0 auto;align-items:center"><span>${l}</span>${B('−', k + ':-1', '', `style="width:50px;min-height:44px" aria-label="${l} −"`)}<b class="o">${String(v).padStart(2, '0')}:00</b>${B('+', k + ':1', '', `style="width:50px;min-height:44px" aria-label="${l} +"`)}</div>`;
    return head('lock', T('SECURITY', 'SICHERHEIT'), 'red') + `<div class="sec"><div>${pad()}<div style="max-width:424px;margin:16px auto 0">${B(S.pinMode ? T('CANCEL', 'ABBRUCH') : T('CHANGE PIN', 'PIN ÄNDERN'), 'chpin', 'lc', 'style="width:100%"')}</div></div>
      <div class="st"><h3 class="${c}">${t}</h3><p>${s}</p>${dots()}<div class="s" style="margin:14px 0 18px">${T('Demo PIN', 'Demo-PIN')}: ${S.pin}</div>${B('⚠ ' + T('SECURITY ON', 'SICHERHEIT EIN'), 'arm', 'lr', `style="width:100%;min-height:100px;font-size:19px" ${S.sec ? 'disabled' : ''}`)}
      <div class="c" style="font-size:15px;margin:22px 0 6px">${T('GAS KLAXON HOURS', 'GAS-SIRENE ZEITEN')}</div>${hr(T('From', 'Von'), 'gf', S.gFrom)}${hr(T('To', 'Bis'), 'gt', S.gTo)}</div></div>`;
  },
  shot() { return `<button type="button" class="shot" data-a="go:${S.from || 'home'}"><img src="img/${lang}/${S.shot}.webp" alt="${T('Screenshot of this screen', 'Bild dieser Seite')}"><span>${T('Picture only in this demo. Tap to go back.', 'In dieser Demo nur ein Bild. Tippen = zurück.')}</span></button>`; }
};
const pad = () => `<div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => B(n, 'pin:' + n)).join('')}${B('✕', 'pin:x', 'x', `aria-label="${T('Clear', 'Löschen')}"`)}${B(0, 'pin:0')}${B('⌫', 'pin:b', 'x', `aria-label="${T('Delete digit', 'Ziffer löschen')}"`)}</div>`;
const dots = () => `<div class="dots ${S.bad ? 'bad' : ''}" role="status" aria-label="${S.bad ? T('Wrong PIN', 'Falsche PIN') : S.buf.length + '/4'}">${[0, 1, 2, 3].map(i => `<i>${S.bad ? '✕' : S.buf[i] ? '•' : ''}</i>`).join('')}</div>`;
const HELP = {
  home: ['Tap a tile to switch it. On HEATER and FAN: tap the round icon for on/off, swipe sideways for power, hold for details.', 'Kachel antippen = schalten. Bei HEIZUNG und LÜFTER: rundes Symbol = ein/aus, seitlich wischen = Leistung, halten = Details.'],
  ctrl: ['All loads in one place. The lift table only moves when the support leg is unfolded (button next to the display).', 'Alle Verbraucher an einem Ort. Der Hubtisch fährt nur mit ausgeklapptem Stützbein (Knopf neben dem Display).'],
  lights: ['Tap a channel for on/off, hold it to set the brightness.', 'Kanal antippen = ein/aus, halten = Helligkeit einstellen.'],
  heat: ['Switch the thermostat on and raise MIN above the room temperature: the heater starts by itself.', 'Thermostat einschalten und MIN über die Raumtemperatur stellen: Die Heizung startet von selbst.'],
  fans: ['Choose a speed, then IN or OUT. The lid opens by itself in AUTO.', 'Stufe wählen, dann IN oder OUT. In AUTO öffnet die Luke von selbst.'],
  sec: ['Press SECURITY ON, then "Nobody home". Switch it off again: someone comes in and the countdown starts.', 'SICHERHEIT EIN drücken, dann „Niemand da“. Wieder ausschalten: Jemand kommt herein und der Countdown läuft.'],
  _: ['The values are simulated and react to what you switch on. Try the situations next to the display.', 'Die Werte sind simuliert und reagieren auf deine Eingaben. Probiere die Situationen neben dem Display.']
};
function modal() {
  const m = S.modal; if (!m) return '';
  let c = '';
  if (m.t === 'help') c = `<h3>${T('Short guide', 'Kurzanleitung')}</h3><p>${T(...(HELP[S.scr] || HELP._))}</p>${B('OK', 'close', 'on', 'style="width:100%"')}`;
  if (m.t === 'stby') c = `<h3>STBY</h3><p>${T('For driving: lights, boiler, inverter, pump, WC fan and heater go off, the roof lids close. The fridge stays on.', 'Für die Fahrt: Licht, Boiler, Wechselrichter, Pumpe, WC-Lüfter und Heizung gehen aus, die Dachluken schließen. Der Kühlschrank bleibt an.')}</p><div class="row">${B(T('CANCEL', 'ABBRUCH'), 'close')}${B(T('STBY ON', 'STBY EIN'), 'stbyon', 'fy')}</div>`;
  if (m.t === 'stbypin') c = `<h3>${T('STBY is active', 'STBY ist aktiv')}</h3><p>${T('Enter the PIN to end it. Demo PIN', 'PIN eingeben zum Beenden. Demo-PIN')}: ${S.pin}</p>${dots()}${pad()}<div style="margin-top:14px">${B(T('CANCEL', 'ABBRUCH'), 'close', '', 'style="width:100%"')}</div>`;
  if (m.t === 'dim') c = `<h3 class="y">CH${m.ch + 1}: ${S.lights[m.ch]}%</h3><div class="track" style="height:70px;margin-bottom:18px" data-s="dim" tabindex="0" role="slider" aria-label="${T('Brightness', 'Helligkeit')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${S.lights[m.ch]}"><div><i style="width:${S.lights[m.ch]}%"></i></div></div>${B('✓ ' + T('DONE', 'FERTIG'), 'close', 'on', 'style="width:100%"')}`;
  return `<div class="ov" data-a="bg"><div class="dlg" role="dialog" aria-modal="true" data-a="nop">${c}</div></div>`;
}

/* ── actions ── */
const A = {
  nop() {}, close() { S.modal = null; }, bg() { S.modal = null; }, help() { S.modal = { t: 'help' }; },
  go(s) { S.scr = s; S.modal = null; S.buf = ''; S.bad = false; S.pinMode = ''; if (narrow()) bezel.scrollIntoView({ block: 'start' }); },
  shot(n) { S.from = S.scr; S.shot = n; S.scr = 'shot'; },
  hint() { toast('Round icon = on/off, swipe = power, hold = details', 'Rundes Symbol = ein/aus, wischen = Leistung, halten = Details'); },
  audio() { S.audio = !S.audio; }, mute() { S.mute = !S.mute; }, full() { S.mute = false; S.vol = 100; },
  lights() { S.lights.some(Boolean) ? A.all(0) : A.all(2); },
  all(v) { v = +v; if (gate(v)) return; S.dimSave = null; S.lights = S.lights.map((x, i) => { if (x) S.last[i] = x; return v === 0 ? 0 : v === 2 && i > 3 ? 0 : x || S.last[i]; }); },
  ch(i) { i = +i; if (gate(!S.lights[i])) return; if (S.lights[i]) { S.last[i] = S.lights[i]; S.lights[i] = 0; } else S.lights[i] = S.last[i]; },
  dim(i) { if (!gate(true)) S.modal = { t: 'dim', ch: +i }; }, adim() { S.autodim = !S.autodim; },
  heat() { const run = S.h.st >= 1 && S.h.st <= 3; if (gate(!run)) return; if (S.h.thermo) S.h.hold = true; run ? heatOff() : heatOn(); },
  hmin(d) { S.h.min = clamp(S.h.min + +d, 5, S.h.max - 1); S.h.hold = false; }, hmax(d) { S.h.max = clamp(S.h.max + +d, S.h.min + 1, 30); S.h.hold = false; }, hlvl(d) { S.h.lvl = clamp(S.h.lvl + +d, 1, 10); },
  thermo() { S.h.thermo = !S.h.thermo; S.h.hold = false; },
  fanT() { S.f.some(f => f.sp) ? setFans(0) : setFans(S.f[0].set || 40); },
  f(i, a) {
    const f = S.f[i], on = /^(in|out|lup)$/.test(a) || (a === 'pwr' && !f.dir);
    if (S.owner === 'purge') return toast('Gas purge is running', 'Gas-Spülung läuft');
    if (gate(on)) return; userFan();
    if (a === 'in' || a === 'out') fan(i, { dir: a === 'in' ? 2 : 3, sp: f.set || 40 });
    else if (a[0] === 's' && a !== 'stop') { f.set = +a.slice(1); if (f.dir >= 2) f.sp = f.set; }
    else if (a === 'stop') fan(i, { dir: f.dir ? 1 : 0 });
    else if (a === 'pwr') fan(i, { dir: f.dir ? 0 : 1, lidT: f.dir ? 0 : f.lidT });
    else if (a === 'lup' || a === 'ldn') { const t = a === 'lup' ? 100 : 0; f.lidT = f.lid !== f.lidT ? f.lid : t; }
    else if (a === 'rain') { if (f.dir) f.rain = !f.rain; } else if (a === 'auto') f.auto = !f.auto;
  },
  fv() { if (S.owner === 'purge' || gate(true)) return; userFan(); bothFans(2, 50, 3, 50, 100); }, fo() { if (S.owner === 'purge') return; userFan(); fansOff(); },
  load(k) { if (k === 'fridge' && gate(true)) return; load(k, !S[k]); if (k === 'shore') S.chgAuto = false; }, chga() { S.chgAuto = !S.chgAuto; },
  wc() { if (gate(true)) return; S.wc = S.wc === 'auto' ? 'on1' : S.wc === 'off' ? 'auto' : 'off'; }, wcm(m) { if (!gate(m !== 'off')) S.wc = m; },
  drain(k) { if (gate(!S['drain' + k])) return; if (S.frostOpen) return toast('Frost protection keeps the valves open', 'Frostschutz hält die Ventile offen'); S['drain' + k] = !S['drain' + k]; },
  tab(d) { d = +d; if (!d) { S.tabDir = 0; return; } if (gate(true)) return; if (!S.leg) return toast('Unfold the support leg first', 'Erst das Stützbein ausklappen'); S.tabDir = d; S.tabWarn = 4; },
  gasarm() { S.gasArm = !S.gasArm; if (!S.gasArm && S.alarm) endPurge('Gas guard off: ventilation stopped.', 'Gas-Wächter aus: Lüftung beendet.'); }, co2v() { S.co2vent = !S.co2vent; }, gklx() { S.gasKlx = !S.gasKlx; },
  testK() { S.testK = 3; }, testS() { S.testS = 3; },
  clear() { if (S.sec === 4) A.go('sec'); if (S.alarm) { S.gasAck = true; endPurge('Gas alarm acknowledged.', 'Gasalarm quittiert.'); } },
  stby() { if (S.stby) gate(true); else S.modal = { t: 'stby' }; }, stbyon() { stbyOn(); },
  arm() { S.sec = S.away ? 2 : 1; S.buf = ''; log(S.away ? 'Alarm system armed.' : 'Arming: it waits until nobody is inside. Press "Nobody home".', S.away ? 'Alarmanlage scharf.' : 'Schaltet scharf, sobald niemand mehr da ist. „Niemand da“ drücken.'); },
  gf(d) { S.gFrom = (S.gFrom + +d + 24) % 24; }, gt(d) { S.gTo = (S.gTo + +d + 24) % 24; }, chpin() { S.pinMode = S.pinMode ? '' : 'old'; S.buf = ''; S.bad = false; },
  pin(k) {
    if (S.bad) { S.buf = ''; S.bad = false; }
    if (k === 'x') S.buf = ''; else if (k === 'b') S.buf = S.buf.slice(0, -1); else if (S.buf.length < 4) S.buf += k;
    if (S.buf.length < 4) return;
    const v = S.buf; S.buf = '';
    if (S.pinMode === 'new') { S.pin = v; S.pinMode = ''; return toast('✓ PIN CHANGED', '✓ PIN GEÄNDERT'); }
    if (v !== S.pin) { S.bad = true; return; }
    if (S.pinMode === 'old') { S.pinMode = 'new'; return; }
    if (S.modal && S.modal.t === 'stbypin') { S.stby = false; S.modal = null; S.wc = S.wcBefore || 'auto'; log('STBY ended. The loads stay off until you switch them on.', 'STBY beendet. Die Verbraucher bleiben aus, bis man sie einschaltet.'); return toast('✓ STBY OFF', '✓ STBY AUS'); }
    if (S.sec) { S.sec = 0; log('PIN correct: alarm system disarmed.', 'PIN richtig: Alarmanlage unscharf.'); }
  }
};
function setFans(sp) { if (S.owner === 'purge') return toast('Gas purge is running', 'Gas-Spülung läuft'); if (gate(sp)) return; userFan(); if (sp) { S.f.forEach(f => f.set = sp); bothFans(2, sp, 3, sp, 100); } else fansOff(); }
const SL = {      // sliders: get / set 0..100, arrow-key step
  vol: { g: () => S.vol, s: v => { S.vol = Math.round(v); S.mute = false; }, d: 5 },
  dim: { g: () => S.lights[S.modal.ch], s: v => { S.lights[S.modal.ch] = Math.round(v / 5) * 5; if (v >= 5) S.last[S.modal.ch] = S.lights[S.modal.ch]; }, d: 5 },
  heat: { g: () => S.h.lvl * 10, s: v => { S.h.lvl = clamp(Math.ceil(v / 10), 1, 10); }, d: 10 },
  fan: { g: () => Math.max(S.f[0].sp, S.f[1].sp), s: v => setFans(Math.round(v / 10) * 10), d: 10 }
};
const run = a => { const [n, ...r] = a.split(':'); A[n](...r); render(); };

/* ── input: tap, hold 1 s, swipe ── */
let g = null;
const slide = e => { const r = g.rect; SL[g.s].s(clamp((e.clientX - r.left) / r.width * 100, 0, 100)); if (S.modal && S.modal.t === 'stbypin') g = null; render(); };
stage.addEventListener('pointerdown', e => {
  if (e.button) return;
  const el = e.target.closest('[data-a],[data-s]'); if (!el || el.disabled) return;
  const sl = el.closest('[data-s]');
  g = { a: el.dataset.a, s: sl && sl.dataset.s, x: e.clientX, y: e.clientY, id: e.pointerId, rect: sl && sl.getBoundingClientRect(), mv: false };
  if (g.s && !g.a) { g.mv = true; slide(e); }
  const h = el.dataset.h; if (h) { const me = g; g.tm = setTimeout(() => { if (g === me && !g.mv) { g = null; run(h); } }, 1000); }
});
addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return;
  const dx = Math.abs(e.clientX - g.x), dy = Math.abs(e.clientY - g.y);
  if (!g.mv && g.s && dx > 10 && dx > dy) { g.mv = true; clearTimeout(g.tm); }
  if (g.mv) slide(e); else if (dx + dy > 24) { clearTimeout(g.tm); g = null; }
});
addEventListener('pointerup', e => { if (!g || e.pointerId !== g.id) return; clearTimeout(g.tm); const k = g; g = null; if (!k.mv && k.a) run(k.a); });
addEventListener('pointercancel', () => { if (g) clearTimeout(g.tm); g = null; });
stage.addEventListener('click', e => { if (e.detail === 0) { const el = e.target.closest('[data-a]'); if (el && !el.disabled) run(el.dataset.a); } });   // keyboard / assistive tech
stage.addEventListener('contextmenu', e => e.preventDefault());
stage.addEventListener('dragstart', e => e.preventDefault());
stage.addEventListener('keydown', e => {
  const t = e.target, s = t.dataset.s;
  if (s && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); SL[s].s(clamp(SL[s].g() + (e.key === 'ArrowRight' ? 1 : -1) * SL[s].d, 0, 100)); render(); }
  else if (t.classList.contains('tile') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); run(t.dataset.h || t.dataset.a); }
});
addEventListener('keydown', e => { if (e.key === 'Escape' && S.modal) { S.modal = null; render(); } });

/* ── situations next to the display ── */
const SC = [
  ['co2src', 'High CO2', 'Hohes CO2', on => { if (!on) return; if (S.f.some(f => f.sp)) { userFan(); if (S.owner !== 'purge') fansOff(); S.co2Block = false; } S.co2 = Math.max(S.co2, 1050); log('CO2 is rising. The roof fans were switched off for this test.', 'CO2 steigt. Die Dachlüfter wurden für den Test ausgeschaltet.'); }],
  ['gas', 'Gas in the air', 'Gas in der Luft', on => on && log(S.gasArm ? 'The gas sensor sees a rising value.' : 'GAS GUARD is off, so there will be no alarm.', S.gasArm ? 'Der Gassensor meldet steigende Werte.' : 'GAS-WÄCHTER ist aus, es gibt keinen Alarm.')],
  ['smoke', 'Smoke / hydrogen', 'Rauch / Wasserstoff', on => log(on ? 'Smoke or H2 at the battery: siren, day and night.' : 'Smoke gone: siren off.', on ? 'Rauch oder H2 an der Batterie: Sirene, Tag und Nacht.' : 'Rauch weg: Sirene aus.')],
  ['away', 'Nobody home', 'Niemand da', on => log(on ? 'The radar sees nobody.' : 'The radar sees a person.', on ? 'Das Radar sieht niemanden.' : 'Das Radar sieht eine Person.')],
  ['rain', 'Rain', 'Regen', on => log(on ? 'Rain: automatic CO2 ventilation is blocked, the gas purge is not.' : 'Rain has stopped.', on ? 'Regen: automatische CO2-Lüftung gesperrt, Gas-Spülung nicht.' : 'Der Regen hat aufgehört.')],
  ['frost', 'Frost', 'Frost', on => log(on ? 'The water is getting cold.' : 'The water warms up.', on ? 'Das Wasser wird kalt.' : 'Das Wasser wird wärmer.')],
  ['storm', 'Storm coming', 'Sturm zieht auf', on => on && log('Air pressure fell 4.6 hPa in 3 h: storm warning on the INFO card.', 'Luftdruck fiel 4,6 hPa in 3 h: Sturmwarnung auf der INFO-Karte.')],
  ['night', 'Night', 'Nacht', on => { S.clock = (on ? 23 * 60 + 10 : 14 * 60 + 20) * 60; log(on ? 'It is 23:10: no solar power, night rules apply.' : 'It is 14:20: day rules apply.', on ? 'Es ist 23:10: kein Solarstrom, Nachtregeln gelten.' : 'Es ist 14:20: Tagregeln gelten.'); }],
  ['slope', 'Sloping ground', 'Schräger Platz', () => {}],
  ['leg', 'Table leg unfolded', 'Stützbein ausgeklappt', () => {}],
  ['refill', 'Refill the tanks', 'Tanks füllen', () => { S.refill = false; S.fw = 55; S.ww = 8; log('Fresh water full, waste water emptied.', 'Frischwasser voll, Abwasser geleert.'); }]
];
$('sc').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const c = SC[+b.dataset.i]; S[c[0]] = !S[c[0]]; c[3](S[c[0]]); render(); });

/* ── render: patch only what changed, so focus and transitions survive ── */
function morph(a, b) {
  for (let i = 0; i < b.childNodes.length; i++) {
    const n = b.childNodes[i], o = a.childNodes[i];
    if (!o) { a.appendChild(n.cloneNode(true)); continue; }
    if (o.nodeName !== n.nodeName) { a.replaceChild(n.cloneNode(true), o); continue; }
    if (n.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; continue; }
    for (const at of [...o.attributes]) if (!n.hasAttribute(at.name)) o.removeAttribute(at.name);
    for (const at of n.attributes) if (o.getAttribute(at.name) !== at.value) o.setAttribute(at.name, at.value);
    morph(o, n);
  }
  while (a.childNodes.length > b.childNodes.length) a.removeChild(a.lastChild);
}
const put = (el, html) => { if (el._h === html) return; el._h = html; const t = document.createElement('template'); t.innerHTML = html; morph(el, t.content); };
let shown = '', opener = null;
function render() {
  document.documentElement.lang = lang;
  if (S.toast && Date.now() > S.toast.till) S.toast = null;
  const key = S.scr + S.shot, had = !!stage.querySelector('.dlg');
  if (key !== shown) { stage.textContent = ''; stage._h = null; shown = key; }
  if (S.modal && !had) opener = document.activeElement && document.activeElement.dataset.a;
  put(stage, `<div class="scr" ${S.modal ? 'inert' : ''}>${V[S.scr]()}</div><div>${modal()}</div><div role="status">${S.toast ? `<div class="toast">${T(S.toast.en, S.toast.de)}</div>` : ''}</div>`);
  if (S.modal && !had) { const f = stage.querySelector('.dlg button,.dlg [tabindex]'); if (f) f.focus({ preventScroll: true }); }
  if (!S.modal && had && opener) { const f = stage.querySelector(`[data-a="${opener}"]`); if (f) f.focus({ preventScroll: true }); }
  $('intro').textContent = T('Try the touch display. Everything is simulated, and long waits are shortened to seconds.', 'Probiere das Touch-Display aus. Alles ist simuliert, lange Wartezeiten sind auf Sekunden verkürzt.');
  $('manual').textContent = T('Manual', 'Handbuch'); $('manual').href = 'https://beepercussion1-create.github.io/chub-manual/#' + lang + '-basics';
  $('reset').textContent = T('Start over', 'Neu starten'); $('snd').textContent = T('Sound: ', 'Ton: ') + (sound ? T('on', 'ein') : T('off', 'aus')); $('snd').setAttribute('aria-pressed', sound);
  document.querySelectorAll('.lang button').forEach(b => b.setAttribute('aria-pressed', b.dataset.lang === lang));
  $('scT').textContent = T('What happens if…', 'Was passiert, wenn…'); $('scH').textContent = T('Press a situation and watch the display react.', 'Situation drücken und zusehen, wie das Display reagiert.'); $('logT').textContent = T('What the system does', 'Was das System macht');
  put($('sc'), SC.map((c, i) => `<button type="button" data-i="${i}" ${c[0] === 'refill' ? '' : `aria-pressed="${!!S[c[0]]}"`}>${T(c[1], c[2])}</button>`).join(''));
  put($('log'), S.log.map(l => `<li><time>${l.at}</time><span>${T(l.en, l.de)}</span></li>`).join('') || `<li><time></time><span>${T('Nothing yet.', 'Noch nichts.')}</span></li>`);
  const o = out(), L = (t, on, al) => `<span class="lamp ${on ? (al ? 'al' : 'on') : ''}"><i></i>${t}: ${on ? T('on', 'ein') : T('off', 'aus')}</span>`, lid = S.f.some(f => f.lid > 0);
  put($('van'), L(T('Siren', 'Sirene'), o.sir, 1) + L(T('Klaxon', 'Hupe'), o.klx, 1) + L(T('Buzzer', 'Summer'), o.buz, 1) + `<span class="lamp ${lid ? 'on' : ''}"><i></i>${T('Roof lids', 'Dachluken')}: ${lid ? T('open', 'offen') : T('closed', 'zu')}</span>` + `<span class="lamp ${S.drainF || S.drainW ? 'on' : ''}"><i></i>${T('Drain valves', 'Ablassventile')}: ${S.drainF || S.drainW ? T('open', 'offen') : T('closed', 'zu')}</span>` + `<span class="lamp ${S.away ? '' : 'on'}"><i></i>${T('Person inside', 'Person im Fahrzeug')}: ${S.away ? T('no', 'nein') : T('yes', 'ja')}</span>`);
}
const narrow = () => bezel.classList.contains('narrow');
function fit() {
  const w = bezel.parentElement.clientWidth, n = w < 820;
  bezel.classList.toggle('narrow', n);
  const k = $('fit').clientWidth / 1280;
  stage.style.transform = n ? 'none' : `scale(${k})`; $('fit').style.height = n ? 'auto' : 800 * k + 'px'; $('fit').style.overflow = n ? 'visible' : '';
}

/* ── sound (off until switched on) ── */
let sound = false, ac = null, osc = null, amp = null;
$('snd').onclick = () => {
  sound = !sound;
  if (sound && !ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); osc = ac.createOscillator(); amp = ac.createGain(); osc.type = 'square'; amp.gain.value = 0; osc.connect(amp).connect(ac.destination); osc.start(); }
  if (sound) ac.resume(); render();
};
setInterval(() => {
  if (!ac) return; const o = out(), t = Date.now(); let f = 0;
  if (sound && !document.hidden) { if (o.sir) f = t % 600 < 300 ? 960 : 720; else if (o.klx) f = t % 800 < 450 ? 400 : 0; else if (S.alarm) f = t % 1000 < 200 ? 1800 : 0; else if (S.sec === 3) f = t % 1500 < 120 ? 1800 : 0; }
  if (f) osc.frequency.value = f; amp.gain.setTargetAtTime(f ? .04 : 0, ac.currentTime, .01);
}, 50);

document.querySelector('.lang').addEventListener('click', e => { const l = e.target.dataset.lang; if (!l) return; lang = l; try { localStorage.setItem('ch-lang', l); } catch (x) {} render(); });
$('reset').onclick = () => { S = fresh(); shown = ''; render(); };
new ResizeObserver(fit).observe(bezel.parentElement);
fit(); render();
let timer = setInterval(tick, 1000);
window.__demo = { get S() { return S; }, run, tick, V, A, render, freeze() { clearInterval(timer); } };   // used by the tests
})();
