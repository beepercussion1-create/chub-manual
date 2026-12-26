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
  scr: 'home', modal: null, toast: null, t: 0, clock: 14 * 3600 + 20 * 60,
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
  log: [], hist: [], c: cfgFresh(), saved: false, down: {}, off: [0, 0], calOpen: false, radDirty: false, play: false, track: 1, ring: 0, snz: 0, testB: 0,
  fLvl: false, fWater: false, fWaterT: 0, fHot: false, boxT: 28.4, boxFan: 0, boxCut: false, drive: false, driveT: 0, climBlock: false, batLow: false,
  dSel: 'hub', dPg: 0, dSvc: false, dOpen: false, dTest: 0, dArm: null, pulse: null, err: { hub: 0, water: 0 },
  wall: wallFresh(), wEntry: false, pinBad: 0, pinLock: 0, fDisp: false,
  ve: { f: 0, ft: 0, v: 0, cool: 45, oil: 40, soot: 3.1, km: 212, idle: 0, dev: null, ct: 0, p: null, rx: -99 }
});
let S;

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

const NM = { boiler: ['boiler', 'Boiler'], pump: ['pump', 'Pumpe'], inv: ['inverter', 'Wechselrichter'] };

/* ── actuators ── */
const lowWater = () => S.lowW;
function gate(turnOn) {                       // STBY: switching ON needs the PIN, OFF always works
  if (viaPanel || !S.stby || !turnOn) return false;
  S.buf = ''; S.bad = false; S.modal = { t: 'stbypin' }; return true;
}
function fan(i, o) {
  const f = S.f[i]; Object.assign(f, o);
  if (o.dir >= 2 && f.auto && o.lidT === undefined) f.lidT = 100;
  if (f.dir < 2) f.sp = 0;
}
function bothFans(d0, s0, d1, s1, lid) { fan(0, { dir: d0, sp: s0, lidT: lid }); fan(1, { dir: d1, sp: s1, lidT: lid }); }
const fansOff = () => bothFans(0, 0, 0, 0, 0);
// rain sensor in the fan itself: lid closed, fan off, no opening until it is dry (only the gas purge is stronger)
function rainStop() {
  if (!S.rain || S.owner === 'purge' || !S.f.some(f => f.sp || f.dir || f.lidT)) return;
  S.owner = null; fansOff(); log('Rain sensor: roof lids close, fans stop.', 'Regensensor: Dachluken schließen, Lüfter stoppen.');
}
const wet = on => { if (!on || !S.rain) return false; toast('Rain: the lid stays closed', 'Regen: Die Luke bleibt zu'); return true; };
function userFan() { if (S.owner === 'co2') S.co2Block = true; if (S.owner === 'clim') S.climBlock = true; if (S.owner !== 'purge') S.owner = null; }
function heatOn() { if (S.h.st === 0 || S.h.st >= 4) { S.h.st = 1; S.h.t = 0; log('Heater: 12 V on, then ignition.', 'Heizung: 12 V ein, dann Zündung.'); } }
function heatOff() { if (S.h.st >= 1 && S.h.st <= 3) { S.h.st = 4; S.h.t = 0; log('Heater STOP: it cools down first, then the 12 V is cut (2 min in reality).', 'Heizung STOPP: erst abkühlen, dann 12 V trennen (real 2 min).'); } }
function load(k, on) {
  if (gate(on)) return;
  if (on && S.boxCut && k !== 'pump' && k !== 'fridge') return toast('Power box too hot: locked', 'Stromkasten zu heiß: gesperrt');
  if (on && (k === 'pump' || k === 'boiler') && lowWater()) return toast('Fresh water below 10 L: pump and boiler are locked', 'Frischwasser unter 10 L: Pumpe und Boiler gesperrt');
  if (on && k === 'pump' && S.frostOpen) return toast('Frost protection: the pump stays off', 'Frostschutz: Pumpe bleibt aus');
  S[k] = on; S.parked = S.parked.filter(x => x !== k);
}
function stbyOn(keepHeat) {
  S.stby = true; S.modal = null; S.lights = S.lights.map(() => 0); S.dimSave = null; S.parked = [];
  S.boiler = S.inv = S.pump = false; S.wcBefore = S.wc; S.wc = 'off'; if (!keepHeat) heatOff(); S.keepHeat = keepHeat; S.owner = S.alarm ? S.owner : null; if (!S.alarm) fansOff(); S.tabDir = 0;
  log('STBY: loads off, roof lids closed, only the fridge stays on. Ending it needs the PIN.', 'STBY: Verbraucher aus, Dachluken zu, nur der Kühlschrank bleibt an. Beenden nur mit PIN.');
}
function stbyEnd() { S.stby = S.keepHeat = false; S.modal = null; S.wc = S.wcBefore || 'auto'; log('STBY ended. The loads stay off until you switch them on.', 'STBY beendet. Die Verbraucher bleiben aus, bis man sie einschaltet.'); }
function startPurge() { S.alarm = true; S.owner = 'purge'; bothFans(3, 100, 2, 100, 100);
  log(`GAS ALARM: roof lids open, front fan OUT 100 %, rear fan IN 100 %. ${isGasNight() ? 'Night: siren.' : 'Day: buzzer only.'}`, `GASALARM: Luken auf, vorne RAUS 100 %, hinten REIN 100 %. ${isGasNight() ? 'Nacht: Sirene.' : 'Tag: nur Summer.'}`); }
function endPurge(en, de) { S.alarm = false; if (S.owner === 'purge') { S.owner = null; fansOff(); } log(en, de); }

const summer = () => { const m = new Date().getMonth() + 1, a = S.c.hA, b = S.c.hB; return S.c.hSum && (a <= b ? m >= a && m <= b : m >= a || m <= b); };

/* ── 1 Hz simulation ── */
function tick() {
  S.t++; S.clock = (S.clock + 1) % 86400;
  const h = S.h, p = power(), wob = (per, a) => Math.sin(S.t / per * 6.283) * a;
  S.soc = S.soc.map(v => clamp(v + p.net / CAP / 60 * 100, 2, 100));
  if (S.chgAuto && !S.fDisp) { if (S.shore && p.soc >= 95) S.shore = false; else if (!S.shore && p.soc < 75) S.shore = true; }

  // heater
  h.t++;
  if (h.st === 1 && h.t >= 3) { h.st = 2; h.t = 0; } else if (h.st === 2 && h.t >= 5) { h.st = 3; h.t = 0; log('Heater is running.', 'Heizung läuft.'); }
  else if (h.st === 4 && h.t >= 8) { h.st = 5; h.t = 0; } else if (h.st === 5 && h.t >= 10) { h.st = 0; log('Heater is off, 12 V disconnected.', 'Heizung ist aus, 12 V getrennt.'); }
  h.body += ((h.st === 3 ? 60 + h.lvl * 6 : h.st === 2 ? 45 : S.room) - h.body) * .2;
  const lids = S.f.some(f => f.lid > 0) ? 2 : 0;
  S.room += ((h.st === 3 ? 12 + h.lvl * 1.8 : 11) - lids * .5 - S.room) * .012;
  if (h.thermo && !S.fDisp && (!S.stby || S.keepHeat)) {
    if (S.room > h.min && S.room < h.max) h.hold = false;
    if (!h.hold) {
      if (S.room <= h.min && (h.st === 0 || h.st >= 4) && !summer()) heatOn();
      if (h.st === 3) { h.lvl = clamp(Math.round(10 - 9 * (S.room - h.min) / (h.max - h.min)), 1, 10); if (S.room >= h.max && h.lvl === 1) heatOff(); }
    }
  }
  // fans
  rainStop();
  S.f.forEach(f => { f.lid += clamp(f.lidT - f.lid, -34, 34); if (f.lid === 0 && f.lidT === 0 && f.dir >= 2) { f.dir = 1; f.sp = 0; } });

  // water, frost, low water
  if (S.pump) { S.fw -= .05; S.ww += .045; }
  if (S.drainF) S.fw -= 3; if (S.drainW) S.ww -= 3;
  S.fw = clamp(S.fw, 0, TANK); S.ww = clamp(S.ww, 0, TANK);
  S.tw += clamp((S.frost ? 1.5 : 14) - S.tw, -1.6, 1.6);
  if (!S.fDisp && !S.frostOpen && !S.frostDone && S.tw <= 3 && S.fw > 10 && S.ww > 10) { S.frostOpen = S.drainF = S.drainW = true; S.pump = false; log('Frost protection: water at 3 °C, both drain valves open.', 'Frostschutz: Wasser bei 3 °C, beide Ablassventile auf.'); }
  if (S.frostOpen) { if (S.fw < 10) S.drainF = false; if (S.ww < 10) S.drainW = false; if (!S.drainF && !S.drainW && !S.frostDone) { S.frostDone = true; log('Tanks below 10 L: drain valves closed again. The pump stays off until it is warmer.', 'Tanks unter 10 L: Ablassventile wieder zu. Die Pumpe bleibt aus, bis es wärmer ist.'); } }
  if (S.tw > 5 && (S.frostOpen || S.frostDone)) { S.frostOpen = S.frostDone = S.drainF = S.drainW = false; log('Water above 5 °C: frost protection is over. Refill the tanks.', 'Wasser über 5 °C: Frostschutz beendet. Tanks wieder füllen.'); }
  if (!S.fDisp && !S.lowW && S.fw < 10) { S.lowW = true; S.pump = S.boiler = false; S.parked = S.parked.filter(k => k === 'inv'); log('Fresh water below 10 L: pump and boiler locked.', 'Frischwasser unter 10 L: Pumpe und Boiler gesperrt.'); }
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
  } else if (!S.fDisp && !S.owner && S.co2vent && !S.stby && !S.co2Block && S.co2 >= 1200 && !S.rain && !S.f[0].sp && !S.f[1].sp) {
    S.owner = 'co2'; bothFans(2, 10, 3, 10, 100); log('CO2 above 1200 ppm: lids open, both fans at 10 %.', 'CO2 über 1200 ppm: Luken auf, beide Lüfter 10 %.');
  } else if (S.co2src && S.owner !== 'purge' && S.co2 <= 900 && flow) { S.co2src = false; log('The running fans already keep CO2 low.', 'Die laufenden Lüfter halten CO2 bereits niedrig.'); }

  // presence: 5 s = "no motion" time, 8 s = away time, 2 s back
  if (S.away) {
    S.awayT++; S.backT = 0;
    if (!S.stby && !S.fDisp) {
      if (S.awayT === S.c.lIdle && S.autodim && S.lights.some(Boolean)) { const c = S.c, H = hour(), nt = c.lnF <= c.lnT ? H >= c.lnF && H < c.lnT : H >= c.lnF || H < c.lnT, ch = nt ? c.lNch : c.lDch, pc = nt ? c.lNp : c.lDp, n = pc > 0; S.dimSave = [...S.lights]; S.lights = S.lights.map((v, i) => i === ch - 1 ? pc : 0);
        log(n ? `Nobody there: only CH${ch} stays on at ${pc} %.` : 'Nobody there: lights off.', n ? `Niemand da: nur CH${ch} mit ${pc} % bleibt an.` : 'Niemand da: Licht aus.'); }
      const off = ['boiler', 'pump', 'inv'].filter(k => S[k] && S.c['f' + k] && S.awayT === Math.max(1, Math.round(S.c['o' + k] * .8)) && !(k === 'boiler' && S.shore && S.c.shoreKeep));
      if (off.length) { off.forEach(k => { S[k] = false; S.parked.push(k); }); log(`Away: ${off.map(k => NM[k][0]).join(', ')} off (minutes are seconds here).`, `Abwesend: ${off.map(k => NM[k][1]).join(', ')} aus (Minuten sind hier Sekunden).`); }
    }
  } else { S.awayT = 0; S.backT++;
    if (S.backT === 1 && S.dimSave && !S.stby && !S.fDisp) { S.lights = S.dimSave; S.dimSave = null; log('Someone is back: lights as before.', 'Jemand ist zurück: Licht wie vorher.'); }
    if (S.parked.length && !S.stby && !S.fDisp) { const on = S.parked.filter(k => S.c['b' + k] && S.backT >= S.c['b' + k] + 2);
      on.forEach(k => { if (!(k !== 'inv' && S.lowW) && !(k === 'pump' && S.frostOpen) && !S.boxCut) S[k] = true; }); S.parked = S.parked.filter(k => !on.includes(k));
      if (on.length) log(`Someone is back: ${on.map(k => NM[k][0]).join(', ')} on again.`, `Jemand ist zurück: ${on.map(k => NM[k][1]).join(', ')} wieder an.`);
      if (S.backT > 32) S.parked = []; } }
  // security
  const was = S.sec;
  if (S.sec === 1 && S.away) S.sec = 2;
  else if (S.sec === 2 && !S.away) { S.sec = 3; S.left = 15; S.hist = []; S.scr = 'sec'; S.modal = null; S.buf = ''; }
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
  tickSetup();
  tickVeh();
  tickWall();
  render();
}
function out() {
  const klx = S.sec === 4 || S.testK > 0 || (S.alarm && S.gasKlx && isGasNight());
  const sir = S.sec === 4 || S.testS > 0 || (S.ring > 0 && S.c.kSir) || S.smoke || (S.alarm && isGasNight());
  return { klx, sir, buz: klx || sir || S.alarm || S.sec === 3 || S.testB > 0 || S.ring > 0 || S.boxT >= 60 };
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
  scope: '<path d="M6 3v6a4 4 0 0 0 8 0V3M10 13v3a5 5 0 0 0 10 0v-3"/><circle cx="20" cy="10.500" r="2.200"/>', moon: '<path d="M20 14A8.500 8.500 0 1 1 10 4a7 7 0 0 0 10 10z"/>', shield: '<path d="M12 2l8 3v6c0 5-3.500 9-8 11-4.500-2-8-6-8-11V5z"/>', lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>', van: '<path d="M2 16V6h13l6 5v5zM15 6v5h6"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>', back: '<path d="M20 12H4M10 6l-6 6 6 6"/>', eng: '<path d="M5 10h3l2-2h6v3h2v-1h3v8h-3v-2h-1l-2 3H9l-2-3H5zM12.500 8V5M10 5h5M2 10v6M2 13h3"/>'
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const B = (label, act, cls = '', x = '') => `<button type="button" class="b ${cls}" data-a="${act}" ${x}>${label}</button>`;
const head = (icon, title, col, setup) => `<div class="hd" style="--k:var(--${col})"><button type="button" data-a="back">${ic('back')} ${T('BACK', 'ZURÜCK')}</button>
  <button type="button" class="q" data-a="help" aria-label="${T('Help', 'Hilfe')}">?</button><h2>${ic(icon)}${title}</h2>${setup ? `<button type="button" data-a="go:${setup}">SETUP</button>` : ''}</div>`;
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
    const [ti, ro] = tilt(), bad = Math.max(Math.abs(ti), Math.abs(ro)) > S.c.vL, lv = S.fLvl ? '--' : bad ? 'TILT' : 'OK', wOff = S.fWaterT >= 6 || down('hub'), wp = Math.round(S.fw / TANK * 100), gp = Math.round(S.ww / TANK * 100), date = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `<div class="hb"><button type="button" data-a="go:set" aria-label="${T('Settings', 'Einstellungen')}">${ic('gear')}</button><button type="button" data-a="go:ctrl">${ic('list')}${T('CTRL', 'BEDIEN')}</button>
      <button type="button" data-a="go:prot" class="${S.boxCut ? 'r' : S.boxT >= 60 ? 'o' : ''}">${ic('warn')}${T('PWR', 'STROM')}</button><button type="button" data-a="wc" class="${S.wc === 'off' ? 'r' : S.wc === 'auto' ? '' : 'o'}">${wc}</button>
      <button type="button" data-a="go:guard" class="${gc}">${ic('warn')}${T('GUARD', 'WACHE')}</button><button type="button" data-a="help" aria-label="${T('Help', 'Hilfe')}">?</button>
      <button type="button" data-a="stby" class="${S.stby ? 'o' : ''}">STBY</button><span class="sp"></span>
      <button type="button" data-a="audio" class="${S.audio ? 'g' : ''}" aria-label="${T('Audio power', 'Audio ein/aus')}">${ic(S.audio ? 'spk' : 'mute')}</button><button type="button" data-a="go:aud">${ic('spk')}AUD</button><span class="can"><i></i>CAN</span></div>
    <div class="vol"><button type="button" data-a="mute" class="${S.mute ? 'r' : ''}" aria-label="${T('Mute', 'Stumm')}">${ic(S.mute ? 'mute' : 'spk')}</button>
      <div class="track" data-s="vol" tabindex="0" role="slider" aria-label="${T('Volume', 'Lautstärke')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${S.vol}"><div><i style="width:${S.mute ? 0 : S.vol}%"></i></div></div>
      <b class="${S.mute ? 'r' : 'g'}">${S.mute ? 0 : S.vol}</b><button type="button" class="g" data-a="full" aria-label="${T('Full volume', 'Volle Lautstärke')}">${ic('spk')}</button></div>
    <div class="home">
      <div class="card kg"><h3>INFO<span class="c">${ic('van')}</span></h3><div class="info">
        <div class="big o">${S.room.toFixed(1)}°C<small>${T('INSIDE', 'INNEN')}</small></div><button type="button" class="bell ${S.c.kOn ? 'o' : ''}" data-a="go:wake" aria-label="${T('Wake-up alarm', 'Wecker')}">${ic('bell')}</button>
        <div class="big c" style="text-align:right">${Math.round(S.hum)}%<small>${T('HUMIDITY', 'FEUCHTE')}</small></div>
        <button type="button" class="clk" data-a="clk">${hhmm()}<span>${date}</span></button><button type="button" class="air" data-a="go:health">${air}</button><button type="button" class="eng ${vCls(vZone())}" data-a="go:veh" aria-label="${T('Engine', 'Motor')}">${ic('eng')}</button></div></div>
      <div class="card"><h3>${T('CONTROLS', 'BEDIENUNG')}<span class="o">${ic('list')}</span></h3><div class="tiles">
        ${tile({ n: T('LIGHTS', 'LICHT'), sub: T('icon = details ›', 'Symbol = Details ›'), v: nL ? nL + ' ON' : 'OFF', on: nL, c: 'yel', icon: 'bulb', a: 'lights', ia: 'go:lights', il: T('Light details', 'Licht Details') })}
        ${tile({ n: T('HEATER', 'HEIZUNG'), sub: T('swipe 1–10 · hold = details ›', 'wischen 1–10 · halten = Details ›'), v: hv, on: h.st, c: 'org', icon: 'fire', p: h.st >= 1 && h.st <= 3 ? h.lvl * 10 : 0, a: 'hint', h: 'go:heat', s: 'heat', ia: 'heat', il: T('Heater on or off', 'Heizung ein/aus') })}
        ${tile({ n: T('FAN', 'LÜFTER'), sub: T('swipe 0–100 % · hold = details ›', 'wischen 0–100 % · halten = Details ›'), v: fs ? fs + '%' : 'OFF', on: fs, c: 'cyn', icon: 'fan', p: fs, a: 'hint', h: 'go:fans', s: 'fan', ia: 'fanT', il: T('Fans on or off', 'Lüfter ein/aus') })}</div></div>
      <div class="card kg"><h3>${T('BATTERY', 'BATTERIE')}<span class="g">${ic('bat')}</span></h3><div class="tiles">
        ${tile({ n: Math.round(soc) + '%', sub: `${chg ? T('CHARGING', 'LADEN') : T('DISCHARGING', 'ENTLADEN')} ${p.v.toFixed(1)} V ${Math.abs(p.net).toFixed(1)} A`, v: (chg ? '+' : '') + Math.round(p.w) + ' W', on: 1, c: chg ? 'grn' : 'org', icon: 'bat', p: soc, a: 'go:bat' })}
        ${S.soc.map((s, i) => tile({ n: 'BAT ' + (i + 1), sub: '19°C', v: `${(p.v + (i ? -.01 : .01)).toFixed(2)} V &nbsp;${Math.round(s)}%`, on: 1, c: 'grn', p: s, a: 'go:bat' })).join('')}</div></div>
      <div class="card kg"><h3>STATUS<span class="c">${ic('lvl')}</span></h3><div class="tiles">
        ${tile({ n: T('LEVEL', 'NIVEAU'), v: lv + ' ›', on: !S.fLvl, c: bad ? 'org' : 'grn', a: 'go:level' })}
        ${tile({ n: T('FRESH', 'FRISCH'), v: wOff ? '--' : `${Math.round(S.fw)}L ${Math.round(S.tw)}°`, on: !wOff, c: wp <= 15 ? 'red' : 'grn', p: wOff ? 0 : wp, a: 'go:ctrl' })}
        ${tile({ n: T('WASTE', 'ABWASSER'), v: wOff ? '--' : `${Math.round(S.ww)}L ${Math.round(S.tw + 1)}°`, on: !wOff, c: gp >= 85 ? 'red' : 'grn', p: wOff ? 0 : gp, a: 'go:ctrl' })}</div></div>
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
    return head('bulb', T('LIGHTS', 'LICHT'), 'yel', 'sLights') + `<div class="body"><div class="pn w"><div class="chs">${S.lights.map((v, i) => `<button type="button" class="ch ${v ? 'on' : ''}" data-a="ch:${i}" data-h="dim:${i}" data-k="dim:${i}"><b>CH${i + 1}</b><span>${v}%</span><small>${T('tap = on/off · hold = set', 'tippen = ein/aus · halten = einstellen')}</small></button>`).join('')}</div>
      <div class="row wrap">${B('✓ ' + T('ALL ON', 'ALLE EIN'), 'all:1', 'on')}${B('✕ ' + T('ALL OFF', 'ALLE AUS'), 'all:0', 'fr')}${B('AUTO-DIM: ' + ONOFF(S.autodim), 'adim', S.autodim ? 'lg' : '')}</div></div></div>`;
  },
  heat() {
    const h = S.h, run = h.st >= 1 && h.st <= 3, st = (t, k, v, c) => `<div class="lab">${t}</div><div class="step">${B('−', k + ':-1', '', `aria-label="${t} −"`)}<div class="b v ${c}">${v}</div>${B('+', k + ':1', '', `aria-label="${t} +"`)}</div>`;
    return head('fire', T('HEATER', 'HEIZUNG'), 'org', 'sHeat') + `<div class="body fill"><div class="pn">${kv('Status:', hState(), h.st === 3 ? 'r' : h.st ? 'o' : 's')}${kv(T('Error:', 'Fehler:'), 'OK', 'g')}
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
      <div class="fb">${bb('↓ IN', 'in', f.dir === 2 ? 'lc' : '')}${bb('↑ OUT', 'out', f.dir === 3 ? 'lc' : '')}${bb('RAIN', 'rain', f.rain || S.rain ? 'lc' : f.dir ? '' : 'dim')}${bb('PWR', 'pwr', f.dir ? 'lg' : '')}${bb('▲ LID', 'lup')}${bb('▼ LID', 'ldn')}${bb('⟳ AUTO', 'auto', f.auto ? 'lg' : '')}${bb('■ STOP', 'stop')}</div>
      <div class="sps">${[...Array(10)].map((_, n) => bb((n + 1) * 10, 's' + (n + 1) * 10, f.sp === (n + 1) * 10 || (!f.sp && f.set === (n + 1) * 10) ? 'lc' : '')).join('')}</div>
      <div><div class="s">${T('LID', 'LUKE')}: ${f.lid === f.lidT ? (f.lid === 0 ? T('closed', 'zu') : T('open', 'offen')) : f.lidT > f.lid ? T('opening…', 'öffnet…') : T('closing…', 'schließt…')} ${Math.round(f.lid)}%</div><div class="prog"><i style="width:${f.lid}%"></i></div></div></div>`; };
    return head('fan', T('FANS', 'LÜFTER'), 'cyn') + `<div class="body">${F(0)}${F(1)}<div class="pn w"><div class="row" style="margin:0">${B('⇄ ' + T('BOTH: VENTILATE', 'BEIDE: LÜFTEN'), 'fv', 'lg')}${B('✕ ' + T('BOTH: OFF', 'BEIDE: AUS'), 'fo', 'lr')}</div>
      <p>${S.owner === 'purge' ? T('The gas purge controls the fans.', 'Die Gas-Spülung steuert die Lüfter.') : S.owner === 'co2' ? T('CO2 ventilation controls the fans.', 'Die CO2-Lüftung steuert die Lüfter.') : S.rain ? T('Rain: lids closed, fans off. They can be opened again when it is dry.', 'Regen: Luken zu, Lüfter aus. Öffnen geht erst wieder, wenn es trocken ist.') : T('You control the fans by hand.', 'Du steuerst die Lüfter von Hand.')}</p></div></div>`;
  },
  bat() {
    const p = power(), sg = v => (v > 0 ? '+' : '') + v, c = p.net > 0 ? 'g' : 'o', b = (l, v, k) => `<div>${l}<b class="${k}">${v}</b></div>`;
    return head('bat', T('BATTERY', 'BATTERIE'), 'grn', 'sBat') + `<div class="body"><div class="pn w bank">${b('SoC', Math.round(p.soc) + '%', 'g')}${b(T('Voltage', 'Spannung'), p.v.toFixed(2) + ' V', 'c')}${b(T('Current', 'Strom'), sg(p.net.toFixed(1)) + ' A', c)}${b(T('Power', 'Leistung'), Math.round(p.w) + ' W', c)}${b(T('Capacity', 'Kapazität'), CAP + ' Ah', '')}${b(p.net > 0 ? T('to full', 'bis voll') : T('to empty', 'bis leer'), hm(p.h), c)}${b('Online', '2/2', 'g')}</div>
      ${S.soc.map((s, i) => `<div class="pn"><div>${T('BATTERY', 'BATTERIE')} ${i + 1}</div><div class="big1 g">${Math.round(s)}<small>%</small></div><div class="prog"><i style="width:${s}%"></i></div>
      ${kv(T('Voltage', 'Spannung'), (p.v + (i ? -.01 : .01)).toFixed(2) + ' V', 'g')}${kv(T('Current', 'Strom'), sg((p.net * (i ? .49 : .51)).toFixed(1)) + ' A', c)}${kv(T('Power', 'Leistung'), Math.round(p.w * (i ? .49 : .51)) + ' W', c)}
      ${kv(T('TEMPERATURES', 'TEMPERATUREN'), '18°C &nbsp; 19°C', 'g', 1)}${kv('Min / Max', i ? '3326 / 3334 mV' : '3329 / 3336 mV', 'g', 1)}${kv('Balance', (i ? 8 : 7) + ' mV', 'g')}
      ${kv(T('Capacity', 'Kapazität'), '314 Ah', '', 1)}${kv(T('Remaining', 'Rest'), '~' + Math.round(s * 3.14) + ' Ah', 's')}${kv('Status:', p.net > 0 ? T('Charging', 'Lädt') : T('Discharging', 'Entlädt'), c, 1)}</div>`).join('')}</div>`;
  },
  solar() {
    const p = power(), on = p.sol > .5, w = p.solW * 1.06;
    return head('sun', 'SOLAR', 'yel', 'sSolar') + `<div class="body fill"><div class="pn"><h4 class="y">SOLAR MPPT</h4>${kv(T('PV Voltage', 'PV Spannung'), (on ? 38.2 : 0).toFixed(1) + ' V', 'g')}${kv(T('PV Current', 'PV Strom'), (w / 38.2).toFixed(1) + ' A', 'g')}${kv(T('PV Power', 'PV Leistung'), Math.round(w) + ' W', 'g')}
      <h4 style="margin-top:30px">${T('ALTERNATOR', 'LICHTMASCHINE')} DC-DC</h4>${kv(T('Starter Voltage', 'Starter Spannung'), '12.7 V', 'g')}${kv(T('DC-DC Current', 'DC-DC Strom'), '0.0 A', 's')}${kv(T('DC-DC Power', 'DC-DC Leistung'), '0 W', 's')}</div>
      <div class="pn"><h4>${T('STARTER BATTERY', 'STARTERBATTERIE')}</h4><div class="big1 g">12.70<small>V</small></div><div class="prog"><i style="width:97%"></i></div>${kv(T('Charge (est.)', 'Ladung (ca.)'), '~97 %', 'g')}${kv('Status', 'OK', 'g')}
      ${kv(T('Total Charge Power', 'Ladeleistung gesamt'), Math.round(p.solW + (S.shore ? 30 * p.v : 0)) + ' W', 'y', 1)}${kv(T('Controller', 'Regler'), '31°C', 'g', 1)}${kv(T('Service battery', 'Aufbaubatterie'), '19°C', 'g')}
      <div class="kv l"><b class="${on ? 'y' : 's'}">${on ? T('SOLAR CHARGING', 'SOLAR LÄDT') : T('no charge', 'keine Ladung')}</b></div></div></div>`;
  },
  level() {
    if (S.fLvl) return head('lvl', T('VAN LEVELING', 'VAN NIVELLIERUNG'), 'cyn', 'sLevel') + `<div class="body"><div class="pn w r" style="font-size:26px;text-align:center;padding:60px 16px">${T('No data from the level sensor', 'Keine Daten vom Neigungssensor')}<p>${T('See SETTINGS → DIAGNOSTICS.', 'Siehe EINSTELLUNGEN → DIAGNOSE.')}</p></div></div>`;
    const [pi, ro] = tilt(), R = Math.PI / 180, bad = Math.max(Math.abs(pi), Math.abs(ro)) > S.c.vL;
    const hs = [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([f, r]) => f * S.c.vB / 2 * Math.sin(pi * R) - r * S.c.vT / 2 * Math.sin(ro * R)), mx = Math.max(...hs), c = bad ? 'r' : 'g';
    return head('lvl', T('VAN LEVELING', 'VAN NIVELLIERUNG'), 'cyn', 'sLevel') + `<div class="body fill"><div class="pn" style="text-align:center"><div class="bub ${c}"><i style="left:${50 + ro * 16}%;top:${50 - pi * 16}%"></i></div>
      <div class="row"><div class="lab">PITCH<div class="${c}" style="font-size:24px">${pi > 0 ? '+' : ''}${pi.toFixed(1)}°</div></div><div class="lab">ROLL<div class="${c}" style="font-size:24px">${ro > 0 ? '+' : ''}${ro.toFixed(1)}°</div></div></div><div class="${c}" style="font-size:28px;margin-top:20px">${bad ? T('NOT LEVEL', 'NICHT WAAGERECHT') : '✓ ' + T('LEVEL', 'WAAGERECHT')}</div></div>
      <div class="pn" style="text-align:center"><h4>${T('WHEEL BLOCKS', 'AUFFAHRKEILE')}</h4><div class="d">${T('FRONT', 'VORNE')}</div><div class="whl">${hs.map((h, i) => { const cm = bad ? mx - h : 0, n = Math.round(cm / S.c.vH); return `<div class="${n > 4 ? 'r' : n > 2 ? 'o' : n ? 'y' : 'g'}"><small>${['FL', 'FR', 'RL', 'RR'][i]}</small>${n}<em>${cm.toFixed(1)} cm</em></div>`; }).join('')}</div><div class="d" style="margin-top:16px">${T('REAR', 'HINTEN')}</div></div></div>`;
  },
  guard() {
    const pr = S.storm ? 1002.4 : 1013.2, al = S.alarm || S.smoke || S.sec === 4, a = (k, v, c = '') => `<span>${k}</span><b class="${c}">${v}</b>`;
    const co = S.co2 >= 1500 ? 'r' : S.co2 >= 1000 ? 'o' : 'g', vo = S.voc >= 250 ? 'r' : S.voc >= 150 ? 'o' : 'g';
    return head('shield', T('GUARD', 'WÄCHTER'), 'red') + `<div class="body"><div class="pn"><h4>${T('AIR QUALITY', 'LUFTQUALITÄT')} (SGP41 + SCD41 + AHT25)</h4><div class="air7">${a('VOC Index', Math.round(S.voc), vo)}${a('NOx Index', 1, 'g')}${a('CO2 ppm', Math.round(S.co2), co)}${a('Temp', S.room.toFixed(1) + ' C')}${a(T('Humidity', 'Feuchte'), Math.round(S.hum) + ' %')}${a(T('Pressure', 'Luftdruck'), `${pr} hPa ${S.storm ? '-4.6/3h ' + T('STORM', 'STURM') : '-0.6/3h'}`, S.storm ? 'r' : '')}</div></div>
      <div class="pn"><h4>${T('SECURITY + HAZARD', 'SICHERHEIT + GEFAHR')}</h4><div class="air7">${a(T('Presence', 'Präsenz'), S.away ? T('empty', 'leer') : T('PRESENT', 'ANWESEND'), S.away ? 's' : 'c')}${a(T('Guard', 'Wächter'), S.sec > 1 ? T('ARMED', 'SCHARF') : S.sec ? T('ARMING...', 'SCHALTET...') : T('disarmed', 'unscharf'), S.sec ? 'r' : 's')}${a(T('Smoke / H2', 'Rauch / H2'), (S.smoke ? 71 : 3) + ' %', S.smoke ? 'r' : 'g')}</div>
      <div class="${al ? 'r' : 's'}" style="font-size:40px;margin-top:26px">${S.smoke ? T('SMOKE/H2', 'RAUCH/H2') : S.alarm ? T('GAS ALARM', 'GASALARM') : S.sec === 4 ? T('INTRUDER', 'EINBRUCH') : 'OK'}</div></div>
      <div class="pn w"><h4>${T('CONTROL', 'STEUERUNG')}</h4><div class="row wrap">${B('⚠ ' + T('SECURITY', 'SICHERHEIT'), 'go:sec', S.sec ? 'fr' : '')}${B(T('GAS GUARD', 'GAS-WÄCHTER'), 'gasarm', S.gasArm ? 'on' : '')}${B(T('KLAXON', 'HUPE'), 'testK', S.testK ? 'fy' : '')}${B(T('SIREN', 'SIRENE'), 'testS', S.testS ? 'fy' : '')}${B('✓ ' + T('CLEAR', 'LÖSCHEN'), 'clear')}</div>
      <div class="row wrap">${B(S.co2vent ? T('CO2 VENT: AUTO', 'CO2 LÜFTUNG: AUTO') : T('CO2 VENT: OFF', 'CO2 LÜFTUNG: AUS'), 'co2v', S.co2vent ? 'on' : '')}${B(S.gasKlx ? T('GAS ALARM: + KLAXON', 'GASALARM: + HUPE') : T('GAS ALARM: SIREN ONLY', 'GASALARM: NUR SIRENE'), 'gklx', 'lc')}${B(T('HEALTH', 'GESUNDHEIT'), 'go:health', '')}</div>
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
  }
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
  set: ['Tap a section to change its settings. The dots on the right show which modules are answering.', 'Bereich antippen, um seine Einstellungen zu ändern. Die Punkte rechts zeigen, welche Module antworten.'],
  diag: ['Tap a module to see its checks. Then press one of the faults next to the display and watch what turns yellow or red.', 'Modul antippen, um seine Prüfungen zu sehen. Dann neben dem Display einen Fehler drücken und sehen, was gelb oder rot wird.'],
  veh: ['Engine diagnostics from a separate box on the engine data bus. It only reads: it never clears faults and never controls the engine. Grey means no fresh data, never OK. It needs a profile for the engine and does not replace the warning lights or a workshop.', 'Motordiagnose von einer eigenen Box am Motor-Datenbus. Sie liest nur: Sie löscht keine Fehler und steuert nichts am Motor. Grau heißt keine frischen Daten, nie OK. Sie braucht ein Profil für den Motor und ersetzt weder Warnleuchten noch Werkstatt.'],
  _: ['The values are simulated and react to what you switch on. Try the situations next to the display.', 'Die Werte sind simuliert und reagieren auf deine Eingaben. Probiere die Situationen neben dem Display.']
};
function modal() {
  const m = S.modal; if (!m) return '';
  let c = '';
  if (m.t === 'help') c = `<h3>${T('Short guide', 'Kurzanleitung')}</h3><p>${T(...(HELP[S.scr] || HELP._))}</p>${B('OK', 'close', 'on', 'style="width:100%"')}`;
  if (m.t === 'stby') c = `<h3>STBY</h3><p>${T('For driving: lights, boiler, inverter, pump, WC fan and heater go off, the roof lids close. The fridge stays on.', 'Für die Fahrt: Licht, Boiler, Wechselrichter, Pumpe, WC-Lüfter und Heizung gehen aus, die Dachluken schließen. Der Kühlschrank bleibt an.')}</p><div class="row">${B(T('CANCEL', 'ABBRUCH'), 'close')}${B(T('STBY ON', 'STBY EIN'), 'stbyon', 'fy')}</div>`;
  if (m.t === 'stbypin') c = `<h3>${T('STBY is active', 'STBY ist aktiv')}</h3><p>${T('Enter the PIN to end it. Demo PIN', 'PIN eingeben zum Beenden. Demo-PIN')}: ${S.pin}</p>${dots()}${pad()}<div style="margin-top:14px">${B(T('CANCEL', 'ABBRUCH'), 'close', '', 'style="width:100%"')}</div>`;
  if (m.t === 'dim') c = `<h3 class="y">CH${m.ch + 1}: ${S.lights[m.ch]}%</h3><div class="track" style="height:70px;margin-bottom:18px" data-s="dim" tabindex="0" role="slider" aria-label="${T('Brightness', 'Helligkeit')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${S.lights[m.ch]}"><div><i style="width:${S.lights[m.ch]}%"></i></div></div>${B('✓ ' + T('DONE', 'FERTIG'), 'close', 'on', 'style="width:100%"')}`;
  if (m.t === 'ring') c = `<h3 class="y">${T('WAKE-UP', 'WECKER')} ${hhmm()}</h3><div class="row">${B('SNOOZE', 'snooze', '', 'style="min-height:90px"')}${B('STOP', 'rstop', 'fr', 'style="min-height:90px"')}</div>`;
  if (m.t === 'clk') { const q = (k, l) => `<div style="text-align:center"><div class="big1 g" style="margin-bottom:10px">${String(m[k]).padStart(2, '0')}</div><div class="row">${B('−', `clkn:${k}:-1`, '', `aria-label="${l} −"`)}${B('+', `clkn:${k}:1`, '', `aria-label="${l} +"`)}</div><div class="s">${l}</div></div>`; c = `<h3>${T('SET TIME', 'UHRZEIT EINSTELLEN')}</h3><div class="row" style="gap:40px;margin:20px 0">${q('h', T('HOUR', 'STUNDE'))}${q('m', T('MINUTE', 'MINUTE'))}</div><div class="row">${B(T('CANCEL', 'ABBRUCH'), 'close')}${B('✓ SET', 'clkset', 'lg')}</div>`; }
  return `<div class="ov" data-a="bg"><div class="dlg" role="dialog" aria-modal="true" data-a="nop">${c}</div></div>`;
}

/* ── actions ── */
const A = {
  nop() {}, close() { S.modal = null; }, bg() { if (S.modal && S.modal.t === 'ring') S.ring = 0; S.modal = null; }, help() { S.modal = { t: 'help' }; },
  go(s) { if (S.scr !== s) { if (s === 'home') S.hist = []; else S.hist.push(S.scr); } S.scr = s; S.modal = null; S.buf = ''; S.bad = false; S.pinMode = ''; if (narrow()) bezel.scrollIntoView({ block: 'start' }); },
  hint() { toast('Round icon = on/off, swipe = power, hold = details', 'Rundes Symbol = ein/aus, wischen = Leistung, halten = Details'); },
  audio() { S.audio = !S.audio; }, mute() { S.mute = !S.mute; }, full() { S.mute = false; S.vol = volMax(); },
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
    if (gate(on) || wet(on)) return; userFan();
    if (a === 'in' || a === 'out') fan(i, { dir: a === 'in' ? 2 : 3, sp: f.set || 40 });
    else if (a[0] === 's' && a !== 'stop') { f.set = +a.slice(1); if (f.dir >= 2) f.sp = f.set; }
    else if (a === 'stop') fan(i, { dir: f.dir ? 1 : 0 });
    else if (a === 'pwr') fan(i, { dir: f.dir ? 0 : 1, lidT: f.dir ? 0 : f.lidT });
    else if (a === 'lup' || a === 'ldn') { const t = a === 'lup' ? 100 : 0; f.lidT = f.lid !== f.lidT ? f.lid : t; }
    else if (a === 'rain') { if (f.dir) f.rain = !f.rain; } else if (a === 'auto') f.auto = !f.auto;
  },
  fv() { if (S.owner === 'purge' || gate(true) || wet(true)) return; userFan(); bothFans(2, 50, 3, 50, 100); }, fo() { if (S.owner === 'purge') return; userFan(); fansOff(); },
  load(k) { if (k === 'fridge' && gate(true)) return; load(k, !S[k]); if (k === 'shore') S.chgAuto = false; }, chga() { S.chgAuto = !S.chgAuto; },
  wc() { if (gate(true)) return; S.wc = S.wc === 'auto' ? 'on1' : S.wc === 'off' ? 'auto' : 'off'; }, wcm(m) { if (!gate(m !== 'off')) S.wc = m; },
  drain(k) { if (gate(!S['drain' + k])) return; if (S.frostOpen && !S.frostDone) return toast('Frost protection controls the valves', 'Der Frostschutz steuert die Ventile'); S['drain' + k] = !S['drain' + k]; },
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
    if (!S.modal && S.scr === 'diag') { S.dOpen = true; return; }
    if (!S.modal && S.scr === 'sLevel') { S.calOpen = true; return; }
    if (S.modal && S.modal.t === 'stbypin') { stbyEnd(); return toast('✓ STBY OFF', '✓ STBY AUS'); }
    if (S.sec) { S.sec = 0; log('PIN correct: alarm system disarmed.', 'PIN richtig: Alarmanlage unscharf.'); }
  }
};
function setFans(sp) { if (S.owner === 'purge') return toast('Gas purge is running', 'Gas-Spülung läuft'); if (gate(sp) || wet(sp)) return; userFan(); if (sp) { S.f.forEach(f => f.set = sp); bothFans(2, sp, 3, sp, 100); } else fansOff(); }
const volMax = () => { const c = S.c, h = hour(); return c.nOn && (c.nF <= c.nT ? h >= c.nF && h < c.nT : h >= c.nF || h < c.nT) ? c.nM : 100; };
const SL = {      // sliders: get / set 0..100, arrow-key step
  vol: { g: () => S.vol, s: v => { S.vol = Math.min(Math.round(v), volMax()); S.mute = false; }, d: 5 },
  dim: { g: () => S.lights[S.modal.ch], s: v => { S.lights[S.modal.ch] = Math.round(v / 5) * 5; if (v >= 5) S.last[S.modal.ch] = S.lights[S.modal.ch]; }, d: 5 },
  bright: { g: () => S.c.bright, s: v => { S.c.bright = clamp(Math.round(v), 10, 97); S.saved = true; }, d: 5 }, sub: { g: () => S.c.sub, s: v => { S.c.sub = Math.round(v); S.saved = true; }, d: 5 },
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
  ['rain', 'Rain', 'Regen', on => { log(on ? 'It is raining. The lids stay closed, only a gas alarm may open them.' : 'Rain has stopped. The fans can be used again.', on ? 'Es regnet. Die Luken bleiben zu, nur ein Gasalarm darf sie öffnen.' : 'Der Regen hat aufgehört. Die Lüfter sind wieder frei.'); rainStop(); }],
  ['frost', 'Frost', 'Frost', on => log(on ? 'The water is getting cold.' : 'The water warms up.', on ? 'Das Wasser wird kalt.' : 'Das Wasser wird wärmer.')],
  ['storm', 'Storm coming', 'Sturm zieht auf', on => on && log('Air pressure fell 4.6 hPa in 3 h: storm warning on the INFO card.', 'Luftdruck fiel 4,6 hPa in 3 h: Sturmwarnung auf der INFO-Karte.')],
  ['night', 'Night', 'Nacht', on => { S.clock = (on ? 23 * 60 + 10 : 14 * 60 + 20) * 60; log(on ? 'It is 23:10: no solar power, night rules apply.' : 'It is 14:20: day rules apply.', on ? 'Es ist 23:10: kein Solarstrom, Nachtregeln gelten.' : 'Es ist 14:20: Tagregeln gelten.'); }],
  ['slope', 'Sloping ground', 'Schräger Platz', () => {}],
  ['drive', 'Driving', 'Fahrt', on => log(on ? 'The camper is driving.' : 'The camper has stopped.', on ? 'Der Camper fährt.' : 'Der Camper steht.')],
  ['leg', 'Table leg unfolded', 'Stützbein ausgeklappt', () => {}],
  ['refill', 'Refill the tanks', 'Tanks füllen', () => { S.refill = false; S.fw = 55; S.ww = 8; log('Fresh water full, waste water emptied.', 'Frischwasser voll, Abwasser geleert.'); }],
  ['fLvl', 'Fault: level sensor', 'Fehler: Neigungssensor', on => { if (on) S.err.hub++; log(on ? 'The level sensor does not answer: see DIAGNOSTICS → HUB.' : 'The level sensor answers again.', on ? 'Der Neigungssensor antwortet nicht: siehe DIAGNOSE → HUB.' : 'Der Neigungssensor antwortet wieder.'); }],
  ['fWater', 'Fault: water module silent', 'Fehler: Wassermodul stumm', on => log(on ? 'The water module has stopped sending.' : 'The water module is sending again.', on ? 'Das Wassermodul sendet nicht mehr.' : 'Das Wassermodul sendet wieder.')],
  ['fHot', 'Fault: power box gets hot', 'Fehler: Stromkasten wird heiß', on => on && log('The power box is getting warm.', 'Der Stromkasten wird warm.')],
  ['fDisp', 'Fault: big display dead', 'Fehler: großes Display tot', on => { S.modal = null; S.hist = []; S.scr = 'home'; log(on ? 'The big display is dead. The wall panels still switch lights, fans and music. The PIN and the automatic functions of the display pause.' : 'The big display is back.', on ? 'Das große Display ist tot. Die Wandpanels schalten weiter Licht, Lüfter und Musik. PIN und Automatik des Displays pausieren.' : 'Das große Display ist wieder da.'); }]
];
$('sc').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const c = SC[+b.dataset.i]; S[c[0]] = !S[c[0]]; c[3](S[c[0]]); render(); });

/* ── SETUP pages: one table of values, one stepper; ranges and defaults as in the manual ── */
const H2 = v => String(v).padStart(2, '0') + ':00', OFF0 = u => v => v ? v + u : T('OFF', 'AUS'), U = u => v => v + u;
const CF = {      // default, min, max, step, text, wraps around
  lnF: [21, 0, 23, 1, H2, 1], lnT: [6, 0, 23, 1, H2, 1], lIdle: [5, 1, 30, 1, U(' min')], lNch: [1, 1, 6, 1, v => 'CH' + v, 1], lNp: [20, 5, 100, 5, U('%')], lDch: [1, 1, 6, 1, v => 'CH' + v, 1], lDp: [0, 0, 100, 5, OFF0('%')],
  bV: [0, 0, 15, .5, v => v ? v.toFixed(1) + ' V' : T('OFF', 'AUS')], bS: [0, 0, 50, 5, OFF0('%')],
  fF: [40, 10, 100, 10, U('%')], fR: [50, 10, 100, 10, U('%')], cT: [25, 15, 40, 1, U('°C')], cH: [65, 40, 90, 5, U('%')],
  hP: [5, 1, 10, 1, U('')], hA: [4, 1, 12, 1, v => mon(v), 1], hB: [9, 1, 12, 1, v => mon(v), 1],
  vB: [340, 100, 600, 10, U(' cm')], vT: [180, 100, 300, 10, U(' cm')], vH: [2.5, .5, 20, .1, v => v.toFixed(1) + ' cm'], vL: [.5, .2, 3, .1, v => v.toFixed(1) + '°'],
  dU: [1, -12, 14, 1, v => 'UTC' + (v < 0 ? '' : '+') + v], dC: [.5, 0, 5, .5, v => v ? v.toFixed(1) + ' A' : T('OFF', 'AUS')], dF: [22, 0, 23, 1, H2, 1], dT: [6, 0, 23, 1, H2, 1],
  ...Object.fromEntries(['w1', 'w2', 'w4'].flatMap(k => [[k + 'b', [3, 0, 10, 1, U('×')]], [k + 'r', [30, 0, 120, 5, U(' min')]]])), w3b: [2, 0, 10, 1, U('×')],
  ...Object.fromEntries(['boiler', 'pump', 'inv'].flatMap(k => [['o' + k, [10, 1, 120, 1, U(' min')]], ['b' + k, [k === 'inv' ? 0 : 1, 0, 30, 1, v => v ? v + ' min' : T('never (by hand)', 'nie (von Hand)')]]])),
  rM: [6, 1, 8, 1, v => v + ' = ' + (v * .75).toFixed(2) + ' m'], rS: [6, 1, 8, 1, v => v + ' = ' + (v * .75).toFixed(2) + ' m'], rN: [60, 5, 300, 5, U(' s')],
  p1: [35, 10, 60, 1, U('°C')], p2: [28, 5, 50, 1, U('°C')], p3: [50, 30, 90, 1, U('°C')], p4: [65, 35, 100, 1, U('°C')], p5: [45, 10, 120, 5, U(' s')], p6: [30, 5, 100, 5, U(' A')],
  aX: [80, 40, 150, 5, U(' Hz')], aD: [0, 0, 10, .5, v => v.toFixed(1) + ' ms'], aB: [0, -10, 10, 1, v => (v > 0 ? '+' : '') + v], aF: [0, -10, 10, 1, v => (v > 0 ? '+' : '') + v],
  ...Object.fromEntries([0, 1, 2, 3, 4].map(i => ['q' + i, [0, -10, 10, 1, v => (v > 0 ? '+' : '') + v]])), nF: [22, 0, 23, 1, H2, 1], nT: [7, 0, 23, 1, H2, 1], nM: [60, 0, 100, 5, U('%')],
  kH: [7, 0, 23, 1, U(''), 1], kM: [0, 0, 55, 5, v => String(v).padStart(2, '0'), 1], kR: [60, 10, 180, 10, U(' s')], kS: [5, 1, 30, 1, U(' min')],
  hW: [35, 28, 38, 1, U('°C')], hC: [5, 1, 12, 1, U('°C')], hF: [22, 0, 23, 1, H2, 1], hT: [7, 0, 23, 1, H2, 1]
};
const SW = { cTon: 0, cHon: 0, hSum: 0, hAuto: 1, hKeep: 1, dst: 1, night: 0, fboiler: 1, fpump: 1, finv: 1, shoreKeep: 1, mono: 0, phase: 0, nOn: 0, kOn: 0, kSir: 1, hOn: 1, van6: 0, bt: 1 };
const mon = m => (lang === 'de' ? ['JAN', 'FEB', 'MÄR', 'APR', 'MAI', 'JUN', 'JUL', 'AUG', 'SEP', 'OKT', 'NOV', 'DEZ'] : ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'])[m - 1];
const cfgFresh = () => ({ ...Object.fromEntries(Object.entries(CF).map(([k, v]) => [k, v[0]])), ...SW, bright: 80, sub: 50, preset: 'FLAT', gate: 0, gm: [50, 50, 40, 30, 20, 15, 15, 15, 15], gs: [0, 0, 40, 40, 30, 30, 20, 20, 20], days: [1, 1, 1, 1, 1, 0, 0] });
const sp = (l, k, c = 'y') => { const v = S.c[k], t = CF[k][4](v); return `<div class="set"><span>${l}</span>${B('−', `n:${k}:-1`, '', `aria-label="${l} −"`)}<b class="${c}">${t}</b>${B('+', `n:${k}:1`, '', `aria-label="${l} +"`)}</div>`; };
const tg = (l, k) => `<div class="set"><span>${l}</span>${B(ONOFF(S.c[k]), 'sw:' + k, S.c[k] ? 'lg' : '', `style="grid-column:2/-1" aria-label="${l}" aria-pressed="${!!S.c[k]}"`)}</div>`;
const h4 = t => `<h4>${t}</h4>`, note = t => `<p>${t}</p>`, sep = '<hr>';
const bar = (k, v, l) => `<div class="track" style="margin:4px 14px 18px 4px" data-s="${k}" tabindex="0" role="slider" aria-label="${l}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${v}"><div><i style="width:${v}%"></i></div></div>`;
const page = (icon, en, de, col, body, cls = '') => head(icon, T(en, de), col) + `<div class="body ${cls}">${body}</div>`;
const pn = (x, w) => `<div class="pn ${w ? 'w' : ''}">${x}</div>`;
const down = k => S.down[k] > 0;                                  // a module that is silent right now
const CONN = [['water', 'Water', 'Wasser'], ['ble', 'Battery A', 'Batterie A'], ['ble', 'Battery B', 'Batterie B'], ['ble', 'Solar', 'Solar'], ['ble', 'Heater', 'Heizung'], ['level', 'Level', 'Nivellierung'], ['hub', 'Lights', 'Licht'], ['hub', 'Fan front', 'Lüfter vorn'], ['hub', 'Fan rear', 'Lüfter hinten'], ['hub', 'WC', 'WC'], ['hub', 'Guard', 'Wächter'], ['hub', 'Power (X8)', 'Strom (X8)'], ['audio', 'Audio', 'Audio']];
const silent = k => k === 'water' ? S.fWater || down('hub') : k === 'level' ? S.fLvl || down('hub') : k === 'audio' ? down('audio') : down('hub');
const upt = () => { const s = 73 * 3600 + 1800 + S.t; return `${Math.floor(s / 3600)}h${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`; };

Object.assign(V, {
  set() {
    const n = (i, t, c, a) => `<button type="button" class="nav" style="--c:var(--${c})" data-a="go:${a}">${ic(i)}<span>${t}</span></button>`;
    return page('gear', 'SETTINGS', 'EINSTELLUNGEN', 'cyn', pn(`${h4(T('SECTION SETTINGS', 'BEREICHE'))}<div class="navs">${n('bulb', T('LIGHTS', 'LICHT'), 'yel', 'sLights')}${n('bat', T('BATTERY', 'BATTERIE'), 'grn', 'sBat')}${n('fan', T('FANS', 'LÜFTER'), 'cyn', 'sFans')}${n('fire', T('HEATER', 'HEIZUNG'), 'org', 'sHeat')}${n('sun', 'SOLAR', 'yel', 'sSolar')}${n('lvl', T('LEVEL', 'NIVEAU'), 'cyn', 'sLevel')}</div>${sep}
      ${h4('SYSTEM')}<div class="navs">${n('spk', 'AUDIO', 'cyn', 'aud')}${n('gear', 'DISPLAY', 'sec', 'sDisp')}${n('list', T('MODULES', 'MODULE'), 'sec', 'mods')}${n('scope', T('DIAGNOSTICS', 'DIAGNOSE'), 'grn', 'diag')}${n('van', 'RADAR', 'cyn', 'radar')}${n('plug', T('AWAY LOADS', 'ABWESEND'), 'org', 'sAway')}${n('eng', T('ENGINE', 'MOTOR'), 'cyn', 'veh')}</div>${sep}
      <div class="g">✓ ${T('Settings are saved with BACK', 'Mit ZURÜCK wird gespeichert')}</div>`)
      + pn(`${h4(T('CONNECTIONS', 'VERBINDUNGEN'))}<div class="conn">${CONN.map(c => { const x = silent(c[0]); return `<div><i class="${x ? 'r' : 'g'}">●</i><span>${T(c[1], c[2])}</span><b class="${x ? 'r' : 'g'}">${x ? '---' : (S.t + c[1].length) % 3 + 's'}</b></div>`; }).join('')}</div>${sep}
      ${h4('SYSTEM INFO')}${kv('Disp up', upt())}${kv('RX pkts', 18452 + S.t * 9, 'g')}${kv('TX', '99%', 'g')}${sep}${h4('FIRMWARE')}${kv(T('Version', 'Version'), 'CamperHub v4.2', 'g')}${kv(T('Restarts', 'Neustarts'), 'brownout 0 &nbsp; panic 0 &nbsp; wdt 0', 'y')}${kv('RTC', T('OK (battery backed)', 'OK (mit Batterie)'), 'g')}`), 'fill sets');
  },
  sLights: () => page('bulb', 'LIGHTS SETTINGS', 'LICHT-EINSTELLUNGEN', 'yel', pn(h4(T('NIGHT HOURS', 'NACHTSTUNDEN')) + sp(T('From', 'Von'), 'lnF', 'c') + sp(T('To', 'Bis'), 'lnT', 'c') + note(T('At night the NIGHT channel stays on as a night light, by day the DAY channel applies.', 'Nachts bleibt der NACHT-Kanal als Nachtlicht an, tagsüber gilt der TAG-Kanal.')))
    + pn(h4(T('AUTO-DIM (PRESENCE)', 'AUTO-DIM (ANWESENHEIT)')) + `<div class="set"><span>AUTO-DIM</span>${B(ONOFF(S.autodim), 'adim', S.autodim ? 'lg' : '', 'style="grid-column:2/-1"')}</div>` + sp(T('No motion', 'Keine Bewegung'), 'lIdle', 'g') + sp(T('NIGHT ch', 'NACHT Kanal'), 'lNch') + sp(T('NIGHT %', 'NACHT %'), 'lNp') + sp(T('DAY ch', 'TAG Kanal'), 'lDch', 'o') + sp(T('DAY %', 'TAG %'), 'lDp', 'o') + note(T('Try it: press "Nobody home" next to the display. 5 minutes take 5 seconds here.', 'Ausprobieren: neben dem Display „Niemand da“ drücken. 5 Minuten dauern hier 5 Sekunden.'))), 'fill'),
  sBat: () => page('bat', 'BATTERY SETTINGS', 'BATTERIE-EINSTELLUNGEN', 'grn', pn(h4(T('CONNECTION', 'VERBINDUNG')) + kv('Status', T('Connected', 'Verbunden'), 'g') + kv(T('Packets received', 'Pakete empfangen'), 18452 + S.t, 'g') + kv(T('Last update', 'Letzte Meldung'), S.t % 2 + 's'))
    + pn(h4(T('ALARM SETTINGS', 'ALARME')) + sp(T('Low Voltage Alarm', 'Spannung niedrig'), 'bV') + sp(T('Low SOC Alarm', 'Ladung niedrig'), 'bS') + note(T('The buzzer beeps when the weaker battery reaches this value. OFF = no alarm.', 'Der Summer piept, wenn die schwächere Batterie diesen Wert erreicht. AUS = kein Alarm.'))), 'fill'),
  sFans: () => page('fan', 'FAN SETUP', 'LÜFTER-EINSTELLUNGEN', 'cyn', pn(h4('SYNC SPEEDS') + sp(T('FRONT (in)', 'VORNE (rein)'), 'fF', 'c') + sp(T('REAR (out)', 'HINTEN (raus)'), 'fR', 'o') + note(T('Used by AUTO CLIMATE: front in, rear out.', 'Gilt für AUTO CLIMATE: vorne rein, hinten raus.')))
    + pn(h4('AUTO CLIMATE') + tg(T('TEMPERATURE', 'TEMPERATUR'), 'cTon') + sp(T('Start above', 'Start über'), 'cT', 'o') + tg(T('HUMIDITY', 'FEUCHTE'), 'cHon') + sp(T('Start above', 'Start über'), 'cH', 'c') + note(`${T('Now', 'Jetzt')}: ${S.room.toFixed(1)} °C, ${Math.round(S.hum)} %. ${T('Set a value below that and leave with BACK: the fans start if nobody uses them.', 'Wert darunter stellen: Die Lüfter starten, wenn sie frei sind.')}`)), 'fill'),
  sHeat: () => page('fire', 'HEATER SETTINGS', 'HEIZUNG-EINSTELLUNGEN', 'org', pn(h4(T('DEFAULT SETTINGS', 'STANDARDWERTE')) + sp(T('Default Power Level', 'Start-Leistung'), 'hP', 'o') + sep + h4(T('SUMMER MODE', 'SOMMERBETRIEB')) + tg('Auto', 'hSum') + sp(T('OFF months: start', 'AUS-Monate: Start'), 'hA', 'c') + sp(T('OFF months: end', 'AUS-Monate: Ende'), 'hB', 'c') + note(T('In these months the thermostat does not start the heater by itself.', 'In diesen Monaten startet der Thermostat die Heizung nicht von selbst.')))
    + pn(h4('AUTO STBY (' + T('DRIVING', 'FAHRT') + ')') + tg(T('STBY after 1 min driving', 'STBY nach 1 min Fahrt'), 'hAuto') + tg(T('Heater keeps running', 'Heizung läuft weiter'), 'hKeep') + note(T('Try it: press "Driving" next to the display. One minute takes 6 seconds here.', 'Ausprobieren: neben dem Display „Fahrt“ drücken. Eine Minute dauert hier 6 Sekunden.'))), 'fill'),
  sSolar: () => page('sun', 'SOLAR SETTINGS', 'SOLAR-EINSTELLUNGEN', 'yel', pn(h4(T('SUPPORTED DEVICES', 'GERÄTE')) + ['Renogy DCC30S / DCC50S', 'Renogy Rover MPPT', 'Renogy Wanderer'].map(x => `<div class="c" style="padding:8px 0">› ${x}</div>`).join('') + note(T('The data comes over Bluetooth. There is nothing to set here.', 'Die Daten kommen über Bluetooth. Hier gibt es nichts einzustellen.')))
    + pn(h4(T('CONNECTION', 'VERBINDUNG')) + kv('Status', T('Connected', 'Verbunden'), 'g') + kv(T('Packets', 'Pakete'), 18452 + S.t, 'g') + kv(T('Last update', 'Letzte Meldung'), S.t % 2 + 's')), 'fill'),
  sLevel() {
    const [p, r] = tilt(), run = S.calOpen;
    return page('lvl', 'LEVEL SETTINGS', 'NIVEAU-EINSTELLUNGEN', 'cyn', pn(h4(T('VEHICLE SETTINGS', 'FAHRZEUG')) + `<div class="set"><span>${T('Vehicle type', 'Fahrzeugtyp')}</span>${B(S.c.van6 ? T('MOTORHOME (6)', 'WOHNMOBIL (6)') : 'VAN (4)', 'sw:van6', '', 'style="grid-column:2/-1"')}</div>` + sp(T('Wheelbase', 'Radstand'), 'vB') + sp(T('Track', 'Spurweite'), 'vT') + sp(T('Block height', 'Klotzhöhe'), 'vH') + sp(T('Tolerance', 'Toleranz'), 'vL') + note(T('The wheel blocks on the LEVEL screen are calculated from these values.', 'Aus diesen Werten werden die Klötze auf der Seite NIVEAU berechnet.')))
      + pn(h4(T('CALIBRATION', 'KALIBRIERUNG')) + (S.fLvl ? `<div class="r">${T('No data from the level sensor', 'Keine Daten vom Neigungssensor')}</div>` : kv('Pitch', (p > 0 ? '+' : '') + p.toFixed(1) + '°', 'g') + kv('Roll', (r > 0 ? '+' : '') + r.toFixed(1) + '°', 'g')) + (run ? `<div class="row" style="margin-top:16px">${B('⤓ SET LEVEL', 'cal:1', 'lg')}${B('✕ RESET CAL', 'cal:0', 'lr')}</div>` + note(T('Only on truly flat ground: SET LEVEL makes the present position zero. In the camper you hold it for 3 s.', 'Nur auf wirklich ebenem Boden: SET LEVEL setzt die jetzige Lage auf null. Im Camper 3 s halten.')) : `<div class="s" style="margin:12px 0">${T('Enter the PIN. Demo PIN', 'PIN eingeben. Demo-PIN')}: ${S.pin}</div>${dots()}<div class="mini">${pad()}</div>`)), 'fill');
  },
  sDisp: () => page('gear', 'DISPLAY SETTINGS', 'DISPLAY-EINSTELLUNGEN', 'cyn', pn(h4(`${T('BRIGHTNESS', 'HELLIGKEIT')} ${S.c.bright}%`) + bar('bright', S.c.bright, T('Brightness', 'Helligkeit')) + `<div class="row">${B('ENGLISH', 'lang:en', lang === 'en' ? 'lc' : '')}${B('DEUTSCH', 'lang:de', lang === 'de' ? 'lc' : '')}</div>` + sp(T('Time zone', 'Zeitzone'), 'dU', 'c') + tg(T('Summer time: AUTO', 'Sommerzeit: AUTO'), 'dst') + kv(T('Screensaver', 'Bildschirmschoner'), '1 min') + sp(T('Charge wake', 'An beim Laden'), 'dC', 'g') + note(T('The display stays bright while more than this charging current flows.', 'Das Display bleibt hell, solange mehr als dieser Ladestrom fließt.')))
    + pn(`<div class="row">${B('♪ TEST', 'beep', S.testB ? 'fy' : '')}${B(T('BUZZER ALWAYS', 'SUMMER IMMER'), 'sw:night', S.c.night ? '' : 'lc')}${B(T('SILENT AT NIGHT', 'NACHTS STUMM'), 'sw:night', S.c.night ? 'lc' : '')}</div>` + sp(T('Night from', 'Nacht von'), 'dF', 'c') + sp(T('Night to', 'Nacht bis'), 'dT', 'c') + sep + h4(T('ALERTS: beeps / repeat', 'ALARME: Töne / Wiederholung')) + [['w1', 'Clean water', 'Frischwasser'], ['w2', 'Waste water', 'Abwasser'], ['w4', 'BMS low', 'Batterie niedrig']].map(a => `<div class="set2">${sp(T(a[1], a[2]), a[0] + 'b')}${sp('', a[0] + 'r', 'c')}</div>`).join('') + sp(T('Level OK', 'Waagerecht'), 'w3b')), 'fill tight'),
  mods() {
    const m = (k, en, de, c) => B(down(k) ? `… ${S.down[k]} s` : `⟳ ${T(en, de)}`, 'restart:' + k, down(k) ? 'fy' : c, 'style="width:100%;margin-bottom:12px"');
    return page('list', 'MODULES', 'MODULE', 'cyn', pn(h4(T('RESTART', 'NEUSTART')) + m('audio', 'RESTART AUDIO BRIDGE', 'AUDIO NEU STARTEN', 'lc') + m('disp', 'RESTART DISPLAY', 'DISPLAY NEU STARTEN', '') + m('hub', 'RESTART CONTROLLER', 'STEUERUNG NEU STARTEN', 'lr') + note(T('Music pauses for about 3 s, the sensors for about 5 s. Look at SETTINGS: the dots turn red meanwhile.', 'Musik pausiert etwa 3 s, die Sensoren etwa 5 s. In den EINSTELLUNGEN werden die Punkte solange rot.')) + sep + h4(T('CONTROLLER', 'STEUERUNG')) + kv('Status', down('hub') ? T('restarting', 'startet neu') : T('Connected', 'Verbunden'), down('hub') ? 'r' : 'g') + kv('Audio', down('audio') ? T('restarting', 'startet neu') : T('Connected', 'Verbunden'), down('audio') ? 'r' : 'g'))
      + pn(h4('DIAG LOG') + `<div class="dlog">${S.log.slice(0, 11).map(l => `<div><b>${l.at}</b> ${T(l.en, l.de)}</div>`).join('') || `<div class="d">${T('Nothing yet.', 'Noch nichts.')}</div>`}</div>`), 'fill');
  },
  sAway() {
    const L = (k, en, de) => pn(h4(T(en, de)) + `<div class="${S[k] ? 'g' : 's'}" style="margin-bottom:12px">${T('now', 'jetzt')}: ${ONOFF(S[k])}${S.parked.includes(k) ? T(' (nobody home)', ' (niemand da)') : ''}</div>` + B(T('FOLLOW PRESENCE: ', 'FOLGT ANWESENHEIT: ') + ONOFF(S.c['f' + k]), 'sw:f' + k, S.c['f' + k] ? 'lg' : '', 'style="width:100%"') + `<div class="lab" style="margin:18px 0 6px">${T('OFF when nobody is home for', 'AUS, wenn niemand da ist seit')}</div>` + sp('', 'o' + k) + `<div class="lab" style="margin:14px 0 6px">${T('ON again when someone is back for', 'Wieder EIN, wenn jemand da ist seit')}</div>` + sp('', 'b' + k)
      + (k === 'boiler' ? B(S.c.shoreKeep ? T('ON SHORE 220 V: leave boiler alone', 'LANDSTROM: Boiler bleibt an') : T('ON SHORE 220 V: switch off too', 'LANDSTROM: auch ausschalten'), 'sw:shoreKeep', 'lc', 'style="width:100%;margin-top:14px"') : ''));
    return page('van', 'AWAY LOADS (PRESENCE)', 'ABWESEND (ANWESENHEIT)', 'org', `<div class="pn w ${S.away ? 'o' : 'g'}">${S.away ? T('Nobody is home', 'Niemand ist da') + ` (${S.awayT} s)` : T('Someone is home', 'Jemand ist da')}<span class="d" style="font-size:14px"> · ${T('10 minutes take 8 seconds here', '10 Minuten dauern hier 8 Sekunden')}</span></div>` + L('boiler', 'BOILER', 'BOILER') + L('pump', 'WATER PUMP', 'WASSERPUMPE') + L('inv', 'INVERTER', 'WECHSELRICHTER'), 'three');
  },
  radar() {
    const c = S.c, w = (i, a) => Math.sin(S.t * 1.7 + i * 2.1 + a) * 3, z = [36, 21, 14, 9, 6, 5, 4, 3, 2], st = [58, 66, 92, 44, 18, 9, 6, 5, 3], y = v => 190 - v * 1.8;
    const bars = z.map((v, i) => { const m = clamp(S.away ? 5 + w(i, 0) : v + w(i, 0), 1, 100), s = clamp(S.away ? 4 + w(i, 1) : st[i] + w(i, 1), 1, 100), x = 10 + i * 62;
      return `<g opacity="${i > Math.max(c.rM, c.rS) ? .35 : 1}"><rect x="${x}" y="${y(m)}" width="22" height="${m * 1.8}" fill="#4dd0ff"/><rect x="${x + 26}" y="${y(s)}" width="22" height="${s * 1.8}" fill="#ff8a4d"/><path d="M${x - 2} ${y(c.gm[i])}h26M${x + 24} ${y(c.gs[i])}h26" stroke="#ffcc4d" stroke-width="3"/><text x="${x + 24}" y="212" text-anchor="middle" fill="${i === c.gate ? '#ffcc4d' : '#8da0b8'}" font-size="15">${i}</text></g>`; }).join('');
    const g = (l, k) => `<div class="set"><span>${l}</span>${B('−', `gt2:${k}:-5`, '', `aria-label="${l} −"`)}<b>${c[k][c.gate]}</b>${B('+', `gt2:${k}:5`, '', `aria-label="${l} +"`)}</div>`;
    return page('van', 'RADAR (PRESENCE)', 'RADAR (ANWESENHEIT)', 'cyn', pn(`<div class="big1 ${S.away ? 's' : 'g'}" style="font-size:34px">${S.away ? T('NOBODY', 'NIEMAND') : T('STILL', 'RUHIG')}</div>` + kv(T('OUT pin (lights use this)', 'OUT-Pin (für das Licht)'), S.away ? T('nobody', 'niemand') : T('PRESENT', 'ANWESEND'), S.away ? 's' : 'g') + kv(T('Distance', 'Entfernung'), S.away ? '--' : '1.60 m') + `<svg viewBox="0 0 570 220" style="width:100%;height:auto;margin-top:18px" role="img" aria-label="${T('Strength per zone', 'Stärke je Zone')}">${bars}</svg>` + note(T('Cyan = movement, orange = still, yellow line = threshold. A bar above its line means someone is there. One zone = 0.75 m.', 'Blau = Bewegung, Orange = ruhig, gelbe Linie = Schwelle. Balken über der Linie = jemand ist da. Eine Zone = 0,75 m.')))
      + pn(h4(T('RADAR SETTINGS', 'RADAR-EINSTELLUNGEN')) + sp(T('Range movement', 'Reichweite Bewegung'), 'rM') + sp(T('Range still', 'Reichweite ruhig'), 'rS') + sp(T('No-one time', 'Zeit bis „niemand“'), 'rN') + `<div class="gates">${z.map((_, i) => B(i, 'gate:' + i, i === c.gate ? 'fy' : '', `aria-label="${T('Zone', 'Zone')} ${i}"`)).join('')}</div>` + g(T('Threshold movement', 'Schwelle Bewegung'), 'gm') + g(T('Threshold still', 'Schwelle ruhig'), 'gs') + `<div class="row">${B('⟳ READ', 'rad:r', 'lc')}${B('✓ SAVE TO RADAR', 'rad:s', S.radDirty ? 'lr' : 'lg')}</div>`), 'fill');
  },
  prot() {
    const p = power(), on = S.shore;
    return page('warn', 'PROTECTION', 'BATTERIESCHUTZ', 'org', pn(h4(T('BATTERIES / BALANCE', 'BATTERIEN / BALANCE')) + kv(T('Current', 'Strom') + ' 1 / 2', `${(p.net * .51).toFixed(1)} / ${(p.net * .49).toFixed(1)} A`) + kv('SoC 1 / 2', `${Math.round(S.soc[0])} / ${Math.round(S.soc[1])} %`) + kv(T('Cell spread', 'Zellabstand'), '7 / 8 mV', 'g'))
      + pn(h4(T('BUS-BARS / CUT-OFF', 'SAMMELSCHIENEN')) + kv('Bus ++', S.boxT.toFixed(1) + '°C', S.boxT >= S.c.p3 ? 'r' : 'g') + kv('Bus −−', (S.boxT - .5).toFixed(1) + '°C', 'g') + kv('Cut-off', S.boxCut ? T('TRIPPED', 'AUSGELÖST') : S.boxT >= S.c.p3 ? T('WARNED', 'WARNUNG') : T('ARMED', 'BEREIT'), S.boxCut ? 'r' : S.boxT >= S.c.p3 ? 'o' : 'g') + `<div class="row" style="margin:10px 0 0">${B('✓ ' + T('INVERTER ON', 'WR EIN'), 'inv:1', S.inv ? 'on' : '')}${B('✕ ' + T('OFF', 'AUS'), 'inv:0')}</div>`)
      + pn(h4(T('AC / SHORE', 'LANDSTROM')) + kv('Mode', on ? T('SHORE 220 V', 'LANDSTROM') : T('BATTERY', 'BATTERIE'), 'c') + kv(T('Voltage', 'Spannung'), on ? '231 V' : '0 V') + kv(T('Current', 'Strom'), on ? '1.9 A' : '0.0 A') + kv(T('Power', 'Leistung'), on ? '438 W' : '0 W'))
      + pn(h4(T('ALARM SETTINGS', 'ALARM-EINSTELLUNGEN')) + sp('Fan ON', 'p1') + sp('Fan OFF', 'p2') + sp('Bus WARN', 'p3') + sp('Bus CUT', 'p4') + sp('Confirm', 'p5') + sp('Imbalance', 'p6')), 'tight');
  },
  aud() {
    const c = S.c, P2 = { FLAT: [0, 0, 0, 0, 0], ROCK: [5, 2, -1, 3, 5], POP: [2, 1, 2, 2, 3], JAZZ: [3, 1, 0, 2, 3], 'CLASS.': [2, 0, 0, 1, 3], METAL: [6, 0, -2, 4, 5], REGGAE: [5, 2, -1, 1, 2], DISCO: [6, 1, 0, 2, 4], 'BASS+': [8, 3, 0, 0, 0], VOICE: [-4, 0, 4, 3, 0] };
    V.aud.P = P2;
    return page('spk', 'DSP AUDIO', 'DSP AUDIO', 'cyn', pn(`<div class="eq">${['80 Hz', '250 Hz', '1 kHz', '4 kHz', '12 kHz'].map((f, i) => `<div><b class="${c['q' + i] ? 'c' : 's'}">${CF['q' + i][4](c['q' + i])}</b>${B('+', `eq:${i}:1`, '', `aria-label="${f} +"`)}${B('−', `eq:${i}:-1`, '', `aria-label="${f} −"`)}<small>${f}</small></div>`).join('')}</div><div class="pre">${Object.keys(P2).map(k => B(k, 'preset:' + k, c.preset === k ? 'lc' : '')).join('')}</div><div class="s">SUBWOOFER ${c.sub}%</div>${bar('sub', c.sub, 'Subwoofer')}<div class="row">${B('⏮', 'trk:-1', '', `aria-label="${T('Previous track', 'Titel zurück')}"`)}${B(S.play ? '❚❚' : '▶', 'play', 'lc', `aria-label="${T('Play or pause', 'Start oder Pause')}"`)}${B('⏭', 'trk:1', '', `aria-label="${T('Next track', 'Nächster Titel')}"`)}</div><div class="s" style="text-align:center">${S.play ? '♪ ' + T('Track', 'Titel') + ' ' + S.track : T('paused', 'Pause')}</div>`)
      + pn(h4('BALANCE / FADER') + sp(T('Left – right', 'Links – rechts'), 'aB', 'g') + sp(T('Front – rear', 'Vorne – hinten'), 'aF', 'g') + sep + `<div class="row">${B(c.mono ? 'MONO' : 'STEREO', 'sw:mono', 'lc')}${B('PHASE ' + (c.phase ? '180°' : '0°'), 'sw:phase', '')}</div>` + sp('SUB X-OVER', 'aX') + sp('DELAY', 'aD') + sep + tg('NIGHT LIMIT', 'nOn') + sp(T('From', 'Von'), 'nF', 'c') + sp(T('To', 'Bis'), 'nT', 'c') + sp(T('Max. volume', 'Max. Lautstärke'), 'nM')), 'fill tight');
  },
  wake() {
    const c = S.c;
    return page('bell', 'WAKE-UP ALARM', 'WECKER', 'yel', pn(B(T('ALARM: ', 'WECKER: ') + ONOFF(c.kOn), 'sw:kOn', c.kOn ? 'on' : '', 'style="width:100%"') + `<div class="big1 ${c.kOn ? 'y' : 's'}" style="font-size:76px;text-align:center;margin:26px 0">${H2(c.kH).slice(0, 3)}${CF.kM[4](c.kM)}</div>` + sp(T('Hours', 'Stunden'), 'kH') + sp(T('Minutes', 'Minuten'), 'kM') + B('TEST', 'ring', 'lc', 'style="width:100%;margin-top:16px"'))
      + pn(h4(T('DAYS (none = once)', 'TAGE (keiner = einmal)')) + `<div class="gates d7">${(lang === 'de' ? ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']).map((d, i) => B(d, 'day:' + i, c.days[i] ? 'on' : '', `aria-pressed="${!!c.days[i]}"`)).join('')}</div>` + B(c.kSir ? T('SIREN + BUZZER', 'SIRENE + SUMMER') : T('BUZZER ONLY', 'NUR SUMMER'), 'sw:kSir', 'lr', 'style="width:100%;margin:16px 0"') + sp(T('Ring time', 'Klingeldauer'), 'kR') + sp('Snooze', 'kS')), 'fill');
  },
  health() {
    const cd = [720, 860, 980, 1080, 1130, 1160, 1120, 1050, 940], sc = [86, 91, 78, 88, 69, 84, 87], d = lang === 'de' ? ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], col = v => v >= 85 ? 'g' : v >= 70 ? 'c' : v >= 50 ? 'o' : 'r';
    const g = Math.log(S.hum / 100) + 17.62 * S.room / (243.12 + S.room), dew = 243.12 * g / (17.62 - g);
    return page('moon', 'HEALTH', 'GESUNDHEIT', 'cyn', `<div class="pn tall">${h4(T('LAST NIGHT', 'LETZTE NACHT'))}<div class="row" style="grid-auto-columns:auto 1fr;align-items:center;gap:26px"><div class="big1 g" style="font-size:64px">87</div><div><div style="font-size:22px">${T('Very good air', 'Sehr gute Luft')}</div><div class="s" style="font-size:14px;margin-top:6px">${T('Too much CO2: open a hatch a little or leave CO2 VENT on AUTO.', 'Zu viel CO2: Luke etwas öffnen oder CO2 LÜFTUNG auf AUTO lassen.')}</div></div></div>
      ${kv('CO2', T('avg 1004, max 1160 ppm', 'Mittel 1004, max. 1160 ppm'))}${kv(T('Temperature', 'Temperatur'), '17.1 / 18.0 / 18.8 °C')}${kv(T('Humidity', 'Feuchte'), '52 / 56 / 60 %')}${kv(T('Time inside', 'Zeit im Camper'), '9 h 00 min')}
      <h4 style="margin:20px 0 10px">${T('LAST 7 NIGHTS', 'LETZTE 7 NÄCHTE')}</h4><div class="gates d7">${sc.map((v, i) => `<div style="text-align:center" class="${col(v)}">${d[i]}<br>${v}</div>`).join('')}</div>
      <h4 style="margin:20px 0 10px">${T('CO2 PER HOUR (ppm)', 'CO2 PRO STUNDE (ppm)')}</h4><div class="co2">${cd.map(v => `<div><i style="height:${(v - 400) / 8}px;background:var(--${v >= 1000 ? 'org' : 'grn'})"></i><small>${v}</small></div>`).join('')}</div>${note(T('0–100 is our own scale to compare nights, not a medical value.', '0–100 ist unsere eigene Skala zum Vergleich, kein medizinischer Wert.'))}</div>`
      + pn(h4(T('MOULD RISK', 'SCHIMMELRISIKO')) + `<div class="big1 g">${T('LOW', 'GERING')}</div>` + kv(T('Damp hours collected', 'Gesammelte feuchte Stunden'), '5 h') + kv(T('Now', 'Jetzt'), `${S.room.toFixed(1)} °C, ${Math.round(S.hum)} %, ${T('dew point', 'Taupunkt')} ${dew.toFixed(1)} °C`) + note(T('Damp air (70 % and more) adds up, dry air (below 60 %) takes it away again. Watch from 12 h, high from 24 h.', 'Feuchte Luft (ab 70 %) sammelt sich an, trockene (unter 60 %) baut es wieder ab. Achtung ab 12 h, hoch ab 24 h.')))
      + pn(h4(T('HEAT / COLD WITH SOMEBODY INSIDE', 'HITZE / KÄLTE MIT JEMANDEM IM FAHRZEUG')) + tg(T('ALERT', 'ALARM'), 'hOn') + sp(T('Heat warning from', 'Hitzewarnung ab'), 'hW', 'o') + sp(T('Cold warning from', 'Kältewarnung ab'), 'hC', 'c') + sp(T('Night from', 'Nacht von'), 'hF') + sp(T('Night to', 'Nacht bis'), 'hT') + note(T('Nobody outside is told: never leave children or pets alone in the camper.', 'Draußen wird niemand benachrichtigt: Kinder und Tiere nie allein im Camper lassen.'))));
  },
  diag() { return diagScreen(); }
});

/* ── diagnostics: the rows of the central unit, fed by the simulation ── */
const OK = 0, WARN = 1, FAIL = 2, NA = 3, dCol = s => ['g', 'y', 'r', 'd'][s];
const tempSt = t => t > 70 ? FAIL : t > 55 ? WARN : OK;
function hubRows() {
  const p = power(), o = out(), oo = b => ONOFF(b), [pi, ro] = tilt(), L = S.fLvl ? FAIL : OK, n = S.lights, P = k => S.pulse && S.pulse.id === k, tb = S.boxT;
  const G = t => [t], R = (t, v, s = OK) => [t, v, s];
  return [G('SYSTEM'), R('Uptime', upt()), R('Last restart', T('power-on', 'Einschalten')), R('Brownouts', 0), R('Free heap', '182 kB'), R('Chip temp', (tb + 14).toFixed(1) + ' C', tempSt(tb - 8)), R('ESP-NOW rx', 18452 + S.t * 9), R('Errors', S.err.hub, S.err.hub ? WARN : OK), R('Outputs arm', oo(1)),
    G('CHIPS / LINKS'), R('TCA 0x20', 'OK'), R('TCA 0x21', 'OK'), R('INA table', 'OK'), R('INA step', 'OK'), R('MPU 0x68', L ? T('FAIL', 'FEHLER') : 'OK', L), R('CAN', 'OK'), R('C3 BLE link', 'OK'), R('P4 heard', S.t % 3 + 's'), R('P4 STBY', oo(S.stby)),
    G('POWER RAIL'), R('VLOAD', p.v.toFixed(2) + ' V'), R('I table', S.tabDir && !S.tabWarn || P('TABLE UP') || P('TABLE DN') ? '3420 mA' : '0 mA'), R('I step', P('STEP OUT') || P('STEP IN') ? '5100 mA' : '0 mA'), R('MQ-2 AOUT', (S.smoke ? 2310 : 412) + ' mV', S.smoke ? FAIL : OK),
    G('INPUTS'), R('Ignition', oo(S.drive)), R('Table leg', oo(S.leg)), R('Safety J10', oo(1)),
    G('BOX FAN'), R('Fan duty', S.boxFan + ' %'), R('Fan speed', S.boxFan ? S.boxFan * 24 + ' rpm' : 'n/a', S.boxFan ? OK : NA), R('Fan stalled', oo(0)), R('Box air', tb.toFixed(1) + ' C', tb >= 70 ? FAIL : tb >= 60 ? WARN : OK),
    G('OUTPUTS'), R('K2 table up', oo(S.tabDir > 0 && !S.tabWarn || P('TABLE UP'))), R('K3 table dn', oo(S.tabDir < 0 && !S.tabWarn || P('TABLE DN'))), R('K6 klaxon', oo(o.klx)), R('M1 heater', oo(S.h.st || P('M1 HEATER'))), R('M2 boiler', oo(S.boiler || P('M2 BOILER'))), R('M3 charger', oo(S.shore || P('M3 CHARGER'))), R('M5 siren', oo(o.sir)), R('Fridge', oo(S.fridge || P('FRIDGE'))), R('K8 inverter', oo(S.inv)), R('Audio set', oo(S.audio)),
    G('LIGHTS (P4)'), ...n.map((v, i) => R('CH' + (i + 1), (P('CH' + (i + 1)) ? 100 : v) + ' %', v || P('CH' + (i + 1)) ? OK : NA)),
    G('TEMPERATURES'), R('DS18B20', 4), R('Board 1', tb.toFixed(1) + ' C', tempSt(tb)), R('Board 2', (tb - .5).toFixed(1) + ' C', tempSt(tb - .5)), R('Busbar 1', (tb - 2.2).toFixed(1) + ' C'), R('Bus warn', S.c.p3 + ' C'), R('Bus cut', S.c.p4 + ' C'), R('Box warn', '60 C'), R('Box cut', '70 C'),
    G('POWER LOGIC'), R('Inverter', oo(S.inv)), R('Alarms', S.boxCut ? '0x60' : tb >= 60 ? '0x20' : '0x0', tb >= 60 ? WARN : OK), R('Charger', oo(S.shore)), R('Boiler', oo(S.boiler)),
    G('SHORE 220V'), R('Shore', oo(S.shore)), R('Shore V', S.shore ? '231.0 V' : 'n/a', S.shore ? OK : NA), R('Shore W', S.shore ? '438 W' : 'n/a', S.shore ? OK : NA),
    G('BATTERIES'), R('Bat 1 SoC', Math.round(S.soc[0]) + ' %'), R('Bat 2 SoC', Math.round(S.soc[1]) + ' %'), R('Total I', p.net.toFixed(2) + ' A'),
    G('GUARD / AIR'), R('SGP41', 'OK'), R('SCD41 age', S.t % 5 + 's'), R('Presence', oo(!S.away)), R('Gas armed', oo(S.gasArm)), R('Gas alarm', oo(S.alarm), S.alarm ? FAIL : OK), R('CO2 ppm', Math.round(S.co2), S.co2 >= 1500 ? WARN : OK), R('VOC index', Math.round(S.voc), S.voc >= 300 ? WARN : OK), R('MQ-2 smoke', (S.smoke ? 71 : 3) + ' %', S.smoke ? FAIL : OK),
    G('BAROMETER'), R('BMP180', 'OK'), R('hPa', S.storm ? '1002.4' : '1013.2'), R('3h change', S.storm ? '-4.6' : '-0.6', S.storm ? WARN : OK),
    G('LEVEL'), R('MPU-6050', L ? T('FAIL', 'FEHLER') : 'OK', L), R('Pitch', L ? 'n/a' : pi.toFixed(2) + ' deg', L ? NA : OK), R('Roll', L ? 'n/a' : ro.toFixed(2) + ' deg', L ? NA : OK), R('Driving', L ? 'n/a' : oo(S.drive), L ? NA : OK),
    G('RADAR LD2410'), R('UART link', oo(1)), R('OUT pin', oo(!S.away)), R('Detect cm', S.away ? 0 : 160), R('No-one time', S.c.rN + 's'),
    G('TABLE'), R('Leg open', oo(S.leg)), R('Position', S.table + ' %'), R('Jams', 0), R('Pinches', 0)];
}
const NODES = [['hub', 'HUB (brain/power)', 'HUB (brain/power)'], ['ff', 'FAN front', 'LÜFTER vorne'], ['fr', 'FAN rear', 'LÜFTER hinten'], ['media', 'MEDIA', 'MEDIA'], ['water', 'WATER', 'WASSER'], ['li', 'LIGHTS', 'LICHT'], ['wc', 'WC', 'WC']];
function nodeRows(k) {
  const o = b => ONOFF(b), R = (t, v, s = OK) => [t, v, s];
  if (k === 'hub') return hubRows();
  if (k === 'ff' || k === 'fr') { const f = S.f[k === 'ff' ? 0 : 1]; return [R(T('Motor', 'Motor'), o(f.sp)), R(T('Speed', 'Stufe'), f.sp + ' %'), R(T('Direction', 'Richtung'), ['off', 'standby', 'IN', 'OUT'][f.dir]), R(T('Lid', 'Luke'), Math.round(f.lid) + ' %')]; }
  if (k === 'media') return [R('Audio', o(S.audio)), R(T('Volume', 'Lautstärke'), S.vol + ' %'), R(T('Muted', 'Stumm'), o(S.mute))];
  if (k === 'water') return [R(T('Fresh water', 'Frischwasser'), S.fw.toFixed(1) + ' L', S.fw < 10 ? WARN : OK), R(T('Waste water', 'Abwasser'), S.ww.toFixed(1) + ' L', S.ww > 51 ? WARN : OK), R(T('Temperature', 'Temperatur'), S.tw.toFixed(1) + ' C', S.tw <= 3 ? WARN : OK), R(T('Pump', 'Pumpe'), o(S.pump)), R(T('Drain fresh', 'Ablass Frisch'), o(S.drainF)), R(T('Drain waste', 'Ablass Abwasser'), o(S.drainW))];
  if (k === 'li') return S.lights.map((v, i) => R('CH' + (i + 1), v + ' %'));
  return [R(T('Fan level', 'Lüfterstufe'), wcLvl() + ' / 2'), R(T('Mode', 'Modus'), S.wc.toUpperCase())];
}
const OUTS = ['TABLE UP', 'TABLE DN', 'STEP OUT', 'STEP IN', 'KLAXON', 'SPARE REL', 'M1 HEATER', 'M2 BOILER', 'M3 CHARGER', 'M4 VENT', 'M5 SIREN', 'LIGHT 1', 'LIGHT 2', 'LIGHT 3', 'DOOR LIGHT', 'FRIDGE', 'BOX FAN', 'CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'INV CUT', 'BUZZER'];
const offline = k => (k === 'water' && S.fWater && S.fWaterT >= 6) || (k !== 'media' && down('hub')) || (k === 'media' && down('audio'));
function nodeState(k) { return offline(k) ? NA : Math.max(...nodeRows(k).filter(r => r.length > 1).map(r => r[2] === NA ? 0 : r[2])); }
function pages() {                    // 3 columns x 15 rows; a group title never sits in the last row
  const s = []; for (const r of nodeRows(S.dSel)) { if (r.length === 1 && s.length % 15 === 14) s.push(null); s.push(r); }
  return s;
}
function diagScreen() {
  const k = S.dSel, hub = k === 'hub', all = pages(), n = Math.max(1, Math.ceil(all.length / 45)), pg = Math.min(S.dPg, n - 1), off = offline(k), age = off ? 90 + S.fWaterT : S.t % 5, nd = NODES.find(x => x[0] === k);
  const row = r => !r ? '<div></div>' : r.length === 1 ? `<div class="c">${r[0]}</div>` : `<div><i class="${off ? 'd' : dCol(r[2])}">●</i><span>${r[0]}</span><b class="${off || r[2] === NA ? 'd' : r[2] ? dCol(r[2]) : ''}">${off ? '--' : S.dTest ? '…' : r[1]}</b></div>`;
  const svc = !S.dSvc ? '' : !S.dOpen ? `<div class="svc"><div><div class="y" style="font-size:20px">PIN</div>${dots()}<div class="s">${T('The security PIN unlocks the service test. Demo PIN', 'Die Sicherheits-PIN entsperrt den Servicetest. Demo-PIN')}: ${S.pin}</div></div><div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(x => B(x, 'pin:' + x)).join('')}${B('C', 'pin:x')}</div></div>`
    : `<div class="${S.dArm ? 'o' : 's'}" role="status" style="min-height:22px">${!hub ? T('No service outputs for this module yet.', 'Für dieses Modul noch kein Servicetest.') : S.dArm ? S.dArm.id + T(': tap again within 3 s - the motor WILL move!', ': innerhalb 3 s erneut tippen - Motor bewegt sich!') : S.pulse ? S.pulse.id + T(': ON', ': EIN') : T('Tap = output ON for 2 s. Motors: tap twice.', 'Tippen = Ausgang 2 s EIN. Motoren: zweimal tippen.')}</div>${hub ? `<div class="outs">${OUTS.map((x, i) => B(x, 'pulse:' + x, S.pulse && S.pulse.id === x ? 'on' : i < 4 ? 'lr' : 'lg')).join('')}</div>` : ''}`;
  return head('scope', T('SYSTEM / DIAGNOSTICS', 'SYSTEM / DIAGNOSE'), 'grn') + `<div class="diag"><div class="pn">${h4(T('MODULES', 'MODULE'))}${NODES.map(x => { const st = nodeState(x[0]), o = offline(x[0]); return `<button type="button" class="nd ${dCol(st)} ${x[0] === k ? 'sel' : ''}" data-a="node:${x[0]}" aria-pressed="${x[0] === k}">${T(x[1], x[2])}<small>${o ? 'OFFLINE' : [T('OK', 'OK'), T('WARNING', 'WARNUNG'), T('ERROR', 'FEHLER')][st]} &nbsp; ${o ? 90 + S.fWaterT : S.t % 5}s</small></button>`; }).join('')}</div>
    <div class="pn"><div class="dh"><div><div style="font-size:20px">${T(nd[1], nd[2])}</div><small class="s">uptime ${upt()} &nbsp; ${T('last report', 'letzte Meldung')} ${age}s &nbsp; ${T('errors', 'Fehler')} ${S.err[k] || 0}</small></div>${n > 1 ? `<div class="pg">${B('◀', 'dpg:-1', 'lc', `aria-label="${T('Previous page', 'Seite zurück')}" ${pg ? '' : 'disabled'}`)}<span>${pg + 1} / ${n}</span>${B('▶', 'dpg:1', 'lc', `aria-label="${T('Next page', 'Nächste Seite')}" ${pg < n - 1 ? '' : 'disabled'}`)}</div>` : ''}</div>
    <div class="rows">${all.slice(pg * 45, pg * 45 + 45).map(row).join('')}</div>
    <div class="row" style="margin:12px 0">${B(S.dTest ? '… ' + S.dTest + ' s' : '⟳ SELF TEST', 'dtest', 'lc', off ? 'disabled' : '')}${B('✕ CLEAR ERRORS', 'dclr')}${B('⚙ SERVICE TEST', 'dsvc', S.dSvc ? 'fy' : 'lr')}</div>${svc}</div></div>`;
}
Object.assign(A, {
  n(k, d) { const c = CF[k]; let v = +(S.c[k] + d * c[3]).toFixed(2); if (c[5]) v = v > c[2] ? c[1] : v < c[1] ? c[2] : v; S.c[k] = clamp(v, c[1], c[2]); S.saved = true; if (/^r[MSN]$/.test(k)) S.radDirty = true; if (k === 'p4' || k === 'p3') S.c.p3 = Math.min(S.c.p3, S.c.p4 - 5);
    if (k === 'hP' && !S.h.st) S.h.lvl = S.c.hP; },
  sw(k) { S.c[k] = S.c[k] ? 0 : 1; S.saved = true; },
  back() { if (S.saved && S.scr !== 'prot') toast('✓ Saved', '✓ Gespeichert'); S.saved = false; S.scr = S.hist.pop() || 'home'; S.modal = null; S.buf = ''; S.bad = false; S.pinMode = ''; S.dSvc = S.dOpen = S.calOpen = false; S.dArm = null; },
  lang(l) { setLang(l); }, beep() { S.testB = 2; },
  restart(k) { if (down(k)) return; S.down[k] = { audio: 3, disp: 3, hub: 5 }[k]; if (k === 'disp') S.hist = []; log(...{ audio: ['Audio bridge restarts, music pauses.', 'Audio startet neu, die Musik pausiert.'], disp: ['The display restarts. The central unit keeps working.', 'Das Display startet neu. Die Zentrale arbeitet weiter.'], hub: ['Controller restarts, the sensors are gone for about 5 s.', 'Die Steuerung startet neu, die Sensoren fehlen etwa 5 s.'] }[k]); },
  gate(i) { S.c.gate = +i; }, gt2(k, d) { S.c[k][S.c.gate] = clamp(S.c[k][S.c.gate] + +d, 0, 100); S.radDirty = true; }, rad(m) { S.radDirty = false; toast('done - OK', 'done - OK'); },
  inv(v) { if (S.inv !== !!+v) load('inv', !!+v); },
  eq(i, d) { A.n('q' + i, +d); S.c.preset = 'CUSTOM'; }, preset(k) { V.aud.P[k].forEach((v, i) => { S.c['q' + i] = v; }); S.c.preset = k; }, play() { S.play = !S.play; }, trk(d) { S.track = Math.max(1, S.track + +d); S.play = true; },
  day(i) { S.c.days[i] = S.c.days[i] ? 0 : 1; S.saved = true; }, ring() { S.ring = S.c.kR; S.modal = { t: 'ring' }; }, rstop() { S.ring = 0; S.modal = null; }, snooze() { S.ring = 0; S.modal = null; S.snz = S.c.kS; log('Snooze: rings again (minutes = seconds here).', 'Schlummern: klingelt wieder (Minuten = Sekunden hier).'); },
  clk() { S.modal = { t: 'clk', h: hour(), m: Math.floor(S.clock / 60) % 60 }; }, clkn(k, d) { const m = S.modal, z = k === 'h' ? 24 : 60; m[k] = (m[k] + +d + z) % z; }, clkset() { S.clock = (S.modal.h * 60 + S.modal.m) * 60; S.night = false; S.modal = null; },
  cal(v) { if (S.fLvl) return toast('No data from the level sensor', 'Keine Daten vom Neigungssensor'); const r = rawTilt(); S.off = +v ? r : [0, 0]; S.calOpen = false; toast(+v ? '✓ CALIBRATED!' : 'Calibration deleted', +v ? '✓ KALIBRIERT!' : 'Kalibrierung gelöscht'); },
  node(k) { S.dSel = k; S.dPg = 0; S.dArm = null; }, dpg(d) { S.dPg = Math.max(0, S.dPg + +d); }, dtest() { S.dTest = 3; }, dclr() { S.err[S.dSel] = 0; toast('Errors cleared', 'Fehler gelöscht'); },
  dsvc() { S.dSvc = !S.dSvc; S.buf = ''; S.bad = false; S.dArm = null; },
  pulse(id) { if (OUTS.indexOf(id) < 4 && !(S.dArm && S.dArm.id === id)) { S.dArm = { id, t: 3 }; return; }
    S.dArm = null; S.pulse = { id, t: 2 }; if (id === 'KLAXON') S.testK = 2; if (id === 'M5 SIREN') S.testS = 2; if (id === 'BUZZER') S.testB = 2;
    log(`Service test: ${id} on for ${OUTS.indexOf(id) < 4 ? 'half a second' : '2 s'}.`, `Servicetest: ${id} ${OUTS.indexOf(id) < 4 ? 'eine halbe Sekunde' : '2 s'} ein.`); }
});
/* what the settings and faults change every second */
function tickSetup() {
  const c = S.c, h = hour();
  for (const k in S.down) if (S.down[k] > 0) S.down[k]--;
  if (S.dTest && !--S.dTest) { const e = nodeState(S.dSel); log(`Self test ${NODES.find(n => n[0] === S.dSel)[1]}: ${['OK', 'warning', 'ERROR'][e] || 'offline'}.`, `Selbsttest ${NODES.find(n => n[0] === S.dSel)[2]}: ${['OK', 'Warnung', 'FEHLER'][e] || 'offline'}.`); }
  if (S.dArm && --S.dArm.t <= 0) S.dArm = null; if (S.pulse && --S.pulse.t < 0) S.pulse = null; if (S.testB) S.testB--;
  S.fWaterT = S.fWater ? S.fWaterT + 1 : 0; if (S.fWaterT === 6) { S.err.water++; log('WATER has not reported for 90 s: OFFLINE.', 'WASSER meldet sich seit 90 s nicht: OFFLINE.'); }
  // power box temperature: fan from 40, warning 60, cut 70
  const b0 = S.boxT, tgt = S.fHot ? (S.boxCut ? 57 : 78) : 28.4 + (S.inv ? 3 : 0); S.boxT += clamp((tgt - S.boxT) * .12, -2.5, 2.5);
  S.boxFan = S.boxT >= 55 ? 100 : S.boxT >= 40 || (S.boxFan && S.boxT > 35) ? 30 : 0;
  if (b0 < 60 && S.boxT >= 60) { S.err.hub++; log('Power box 60 °C: warning, its fan runs at 100 %.', 'Stromkasten 60 °C: Warnung, sein Lüfter läuft mit 100 %.'); }
  if (!S.boxCut && S.boxT >= 70) { S.boxCut = true; S.inv = S.boiler = S.shore = false; S.parked = S.parked.filter(k => k === 'pump'); log('Power box 70 °C: inverter, boiler and charger off.', 'Stromkasten 70 °C: Wechselrichter, Boiler und Lader aus.'); }
  if (S.boxCut && S.boxT < 58) { S.boxCut = false; S.fHot = false; log('Power box is cooler: loads released. The inverter stays off until switched on by hand.', 'Stromkasten ist kühler: Verbraucher frei. Der Wechselrichter bleibt aus, bis man ihn einschaltet.'); }
  // auto climate
  const wT = !S.fDisp && c.cTon && S.room >= c.cT, wH = !S.fDisp && c.cHon && S.hum >= c.cH;
  if (S.owner === 'clim') { if (S.rain || S.stby || !((c.cTon && S.room > c.cT - 1) || (c.cHon && S.hum > c.cH - 5))) { S.owner = null; fansOff(); log('AUTO CLIMATE: fans off, lids closed.', 'AUTO CLIMATE: Lüfter aus, Luken zu.'); } }
  else if (!wT && !wH) S.climBlock = false;
  else if (!S.owner && !S.climBlock && !S.rain && !S.stby && !S.f[0].sp && !S.f[1].sp) { S.owner = 'clim'; bothFans(2, c.fF, 3, c.fR, 100); log(`AUTO CLIMATE: ${wT ? 'temperature' : 'humidity'} above the limit, fans start.`, `AUTO CLIMATE: ${wT ? 'Temperatur' : 'Feuchte'} über dem Grenzwert, Lüfter starten.`); }
  // driving -> STBY once per drive
  S.driveT = S.drive ? S.driveT + 1 : 0;
  if (S.driveT === 6 && c.hAuto && !S.stby && !S.fDisp) { const run = S.h.st >= 1 && S.h.st <= 3; stbyOn(c.hKeep && run); log('Driving for 1 min: STBY switched on by itself.', 'Seit 1 min Fahrt: STBY hat sich selbst eingeschaltet.'); }
  // battery alarm, once until it recovers
  const low = !S.fDisp && ((c.bS && Math.min(...S.soc) <= c.bS) || (c.bV && power().v <= c.bV)); if (low && !S.batLow) { S.testB = 2; log('Battery alarm: the set value is reached.', 'Batteriealarm: Der eingestellte Wert ist erreicht.'); } S.batLow = low;
  // wake-up alarm
  if (c.kOn && !S.fDisp && h === c.kH && Math.floor(S.clock / 60) % 60 === c.kM && S.clock % 60 === 0) A.ring();
  if (S.snz && !--S.snz) A.ring(); if (S.ring && !--S.ring && S.modal && S.modal.t === 'ring') S.modal = null;
}
const rawTilt = () => S.slope ? [-2.1, 1.4] : [.1, -.1], tilt = () => rawTilt().map((v, i) => v - S.off[i]);

/* ── engine diagnostics: the box judges, the display only shows. No fresh data = grey, never green ── */
const VS = [['Engine', 'Motor'], ['Cooling', 'Kühlung'], ['Charging', 'Ladung'], ['Turbo', 'Turbo'], ['Particle filter', 'Partikelfilter'], ['Fault codes', 'Fehlercodes']];
const VT = { P0217: ['Engine Coolant Over Temperature Condition', 'Motor überhitzt'], P0236: ['Turbocharger Boost Sensor A Circuit Range/Performance', 'Ladedrucksensor: Bereich/Funktion'], P2463: ['Particle filter: soot accumulation', 'Partikelfilter: zu viel Ruß'], P0269: ['Cylinder 3 Contribution/Balance', 'Zylinder 3: Laufruhe'], P0303: ['Cylinder 3 Misfire Detected', 'Zylinder 3: Aussetzer'] };
const VF = [[0, 'Normal', 'Normal'], [1, 'Overheating', 'Überhitzung'], [2, 'Sensor fault', 'Sensorfehler'], [3, 'Filter full', 'Filter voll'], [6, 'Weak cylinder', 'Zylinder schwach'], [4, 'No engine data', 'Keine Daten'], [5, 'Box off', 'Box aus']];
const vLink = () => !!S.ve.p && S.t - S.ve.rx < 10, vZone = () => vLink() ? S.ve.p.zone : -1;       // -1 = no verdict
const vCls = z => z < 0 ? 'd' : z === 3 ? 'r' : z === 2 ? 'y' : 'g', vNum = (v, n = 0, u = '') => v == null ? '--' : v.toFixed(n) + u;
function tickVeh() {
  const e = S.ve, wob = (per, a) => Math.sin(S.t / per * 6.283) * a; e.ft++;
  const goal = e.f === 6 || !S.drive ? 0 : Math.floor(S.t / 30) % 2 ? 108 : 48;
  e.v += (goal - e.v) * (goal ? .1 : .3); if (!goal && e.v < 2) e.v = 0;
  const run = e.v > 5; e.cool = Math.min(88, e.cool + .9); if (e.f === 6) e.cool = 88;
  const cool = e.f === 1 ? Math.min(116, 88 + e.ft * 1.2) : e.cool + (e.cool >= 88 ? wob(41, 1.5) : 0);
  e.oil += (Math.min(95, cool + 6) - e.oil) * .04; e.km += e.v / 180; e.soot += run ? .012 : .004; if (e.soot > 6.5) { e.soot = .4; e.km = 0; }
  const soot = e.f === 3 ? Math.min(13.2, 7 + e.ft * .25) : e.soot;
  e.idle = e.f !== 4 && !e.v && cool >= 60 ? e.idle + 1 : 0;                                        // cylinders: 8 s of warm idle
  if (e.idle >= 8) { e.idle = 0; e.ct = S.t; const w = e.f === 6 ? (e.ft < 25 ? -4.2 : -6.9) : 0, d = w ? [-w / 3 + .4, -w / 3 - .3, w] : [.9 + wob(11, .2), -.2 + wob(17, .2), -.7]; e.dev = [...d, -(d[0] + d[1] + d[2])]; }
  if (e.f === 5) return;                                                                            // box off: the last packet gets old
  e.rx = S.t;
  if (e.f === 4) { e.p = { zone: -1, sys: [-1, -1, -1, -1, -1, -1], codes: null }; return; }
  const cz = e.dev ? Math.max(...e.dev.map(vCyl)) : 0, sys = [cz, 0, 0, 0, 0, 0], codes = [];
  const add = (c, st, z) => { codes.push([c, st, z]); sys[5] = Math.max(sys[5], z); };
  if (e.f === 1) { sys[1] = cool >= 110 ? 3 : cool >= 103 ? 2 : 0; if (cool >= 110) add('P0217', 2, 3); }
  if (e.f === 2) { sys[3] = 2; add('P0236', 1, 2); }
  if (e.f === 3) { sys[4] = soot >= 12 ? 3 : soot >= 8 ? 2 : 0; if (soot >= 8) add('P2463', soot >= 12 ? 2 : 0, sys[4]); }
  if (e.f === 6 && cz >= 2) { add('P0269', cz === 3 ? 2 : 0, cz); if (cz === 3) add('P0303', 0, 2); }
  e.p = { zone: Math.max(...sys), sys, codes, rpm: run ? 1350 + e.v * 9 + wob(7, 90) : 780 + wob(5, 8), v: e.v, load: run ? 34 + wob(9, 14) : 13, bat: 14.2 + wob(17, .14), cool, oil: e.oil, air: run ? 38 + wob(13, 5) : 26, fuel: 24, boost: run ? 1.45 + e.v * .0045 + wob(6, .12) : 1.01, rail: run ? 780 + wob(6, 160) : 280, lam: run ? 1.42 + wob(8, .15) : 3.1, dp: .01 + soot * (run ? .014 : .003), soot, km: e.km };
}
const vCyl = d => Math.abs(d) >= 6 ? 3 : Math.abs(d) >= 3 ? 2 : 0;
Object.assign(A, { vf(f) { const e = S.ve; if (e.f === 6 && +f !== 6) e.dev = null; e.f = +f; e.ft = 0; e.idle = 0; tickVeh(); } });
Object.assign(V, {
  veh() {
    const L = vLink(), p = L ? S.ve.p : { sys: [-1, -1, -1, -1, -1, -1], codes: null }, z = vZone(), bad = VS.filter((n, i) => p.sys[i] >= 2).map(n => T(...n)).join(', ');
    const say = z < 0 ? T('NO DATA', 'KEINE DATEN') : z === 3 ? T('GO TO SERVICE', 'IN DIE WERKSTATT') : z === 2 ? T('CHECK', 'PRÜFEN') : T('OK TO DRIVE', 'FAHRBEREIT');
    const sub = !L ? T('The black box is silent', 'Die Blackbox sendet nicht') : z < 0 ? T('The box has no complete engine data (ignition off?)', 'Die Box hat keine vollständigen Motordaten (Zündung aus?)') : z < 2 ? T('All monitored systems within limits', 'Alle überwachten Systeme im grünen Bereich') : T('Look at: ', 'Betroffen: ') + bad;
    const val = [vNum(p.rpm, 0, T(' rpm', ' U/min')), vNum(p.cool, 0, ' °C'), vNum(p.bat, 1, ' V'), vNum(p.boost, 2, ' bar'), vNum(p.soot, 2, ' g/l'), p.codes ? p.codes.length : '--'];
    const live = [[T('RPM', 'Drehzahl'), vNum(p.rpm)], [T('Speed km/h', 'Tempo km/h'), vNum(p.v)], [T('Load %', 'Last %'), vNum(p.load)], [T('Battery V', 'Batterie V'), vNum(p.bat, 1)], [T('Coolant °C', 'Kühlmittel °C'), vNum(p.cool)], [T('Oil °C', 'Öl °C'), vNum(p.oil)], [T('Charge air °C', 'Ladeluft °C'), vNum(p.air)], [T('Fuel °C', 'Kraftstoff °C'), vNum(p.fuel)], [T('Boost bar', 'Ladedruck bar'), vNum(p.boost, 2)], ['Rail bar', vNum(p.rail)], ['Lambda', vNum(p.lam, 2)], [T('Filter pressure', 'Filterdruck'), vNum(p.dp, 2)]];
    return page('eng', 'ENGINE', 'MOTOR', 'cyn', `<div class="pn w vb ${vCls(z)}"><div class="vl3" aria-hidden="true">${['g', 'y', 'r'].map((c, i) => `<i class="${z >= 0 && (i ? z === i + 1 : z < 2) ? c : ''}"></i>`).join('')}</div><div class="vs" role="status"><b>${say}</b><span>${sub}</span></div>${B(T('Codes + cylinders', 'Codes + Zylinder'), 'go:vdtc', 'lc')}</div>`
      + `<div class="pn">${h4(T('SYSTEMS', 'SYSTEME'))}${VS.map((n, i) => { const q = p.sys[i], c = vCls(q); return `<div class="vr"><i class="${c}">●</i><span>${T(...n)}</span><b>${val[i]}</b><em class="${c}">${q < 0 ? '--' : q === 3 ? T('FAULT', 'FEHLER') : q === 2 ? T('CHECK', 'PRÜFEN') : 'OK'}</em></div>`; }).join('')}</div>`
      + `<div class="pn">${h4(T('LIVE VALUES', 'LIVE-WERTE'))}<div class="vt">${live.map(x => `<div><span>${x[0]}</span><b>${x[1]}</b></div>`).join('')}</div></div>`
      + `<div class="pn">${h4(T('PARTICLE FILTER: SOOT', 'PARTIKELFILTER: RUSS'))}<div class="kv"><b>${vNum(p.soot, 2, ' g/l')}</b><span>${p.km == null ? '' : Math.round(p.km) + T(' km since the last cleaning', ' km seit der letzten Regeneration')}</span></div><div class="prog"><i style="width:${p.soot == null ? 0 : Math.min(100, p.soot / 12 * 100)}%;background:var(--${p.sys[4] === 3 ? 'red' : p.sys[4] === 2 ? 'yel' : 'grn'})"></i></div></div>`
      + `<div class="pn">${h4(T('DEMO: SIMULATED ENGINE', 'DEMO: SIMULIERTER MOTOR'))}<div class="vf">${VF.map(f => B(T(f[1], f[2]), 'vf:' + f[0], S.ve.f === f[0] ? 'lc' : '', `aria-pressed="${S.ve.f === f[0]}"`)).join('')}</div></div>`, 'veh');
  },
  vdtc() {
    const L = vLink(), p = L ? S.ve.p : null, e = S.ve, cy = L && e.dev, age = S.t - e.ct, codes = p && p.codes;
    const st = [T('pending', 'vorläufig'), T('stored', 'gespeichert'), T('active now', 'jetzt aktiv')];
    return page('eng', 'CODES + CYLINDERS', 'CODES + ZYLINDER', 'cyn', `<div class="pn">${h4(T('CYLINDER BALANCE', 'ZYLINDER: LAUFRUHE'))}${[0, 1, 2, 3].map(i => { const d = cy ? e.dev[i] : 0, c = cy ? vCls(vCyl(d)) : 'd', w = Math.min(50, Math.abs(d) * 5); return `<div class="cyl ${c}"><span>${T('Cylinder', 'Zylinder')} ${i + 1}</span><b>${cy ? (d < 0 ? '−' : '+') + Math.abs(d).toFixed(1) : '--'}</b><div><i style="left:${d < 0 ? 50 - w : 50}%;width:${w}%"></i></div></div>`; }).join('')}
      <div role="status">${!L ? T('No data from the box', 'Keine Daten von der Box') : !cy ? T('Not measured yet: let the warm engine idle for 10 s', 'Noch nicht gemessen: warmen Motor 10 s im Leerlauf lassen') : age < 120 ? T(`Measured ${age} s ago`, `Vor ${age} s gemessen`) : T(`Measured ${Math.floor(age / 60)} min ago`, `Vor ${Math.floor(age / 60)} min gemessen`)}</div><div class="s">${T('Check from 3.0, fault from 6.0', 'Prüfen ab 3,0, Fehler ab 6,0')}</div>
      ${note(T('How much each cylinder runs faster or slower than the average, in rpm. Measured only with a warm engine at idle. It points to an injector or to compression, but does not say which.', 'Wie viel jeder Zylinder schneller oder langsamer läuft als der Durchschnitt, in U/min. Nur bei warmem Motor im Leerlauf gemessen. Es deutet auf Injektor oder Kompression hin, sagt aber nicht, was es ist.'))}</div>`
      + `<div class="pn">${h4(T('FAULT CODES', 'FEHLERCODES') + (codes ? ': ' + codes.length : ''))}${!L ? T('No data from the box', 'Keine Daten von der Box') : !codes ? T('Codes not read (ignition off?)', 'Codes nicht gelesen (Zündung aus?)') : !codes.length ? T('No active fault codes', 'Keine aktiven Fehlercodes') : codes.map(c => `<div class="dtc"><i class="${vCls(c[2])}">●</i><b>${c[0]}</b><span>${T(...VT[c[0]])}</span><em>${st[c[1]]}</em></div>`).join('')}</div>`, 'fill vdtc');
  }
});
HELP.vdtc = HELP.veh;

/* ── two wall panels (control_panel_s3, 480 x 320): same state, own page and own keypad ── */
const WCH = ['CH1', 'CH2', 'CH3', 'DOOR', 'CH5', 'CH6'], WT = ['LIGHTS', 'FANS', 'AUDIO', 'SECURITY'], WE = ['BASS', 'L-MID', 'MID', 'H-MID', 'TREB'];
const wallFresh = () => [0, 1].map(i => ({ tab: i, ed: -1, pre: false, buf: '', msg: '', mt: 0 }));
const dispDead = () => S.fDisp || down('disp'), wLock = () => S.stby && !dispDead();
const wb = (l, a, st, c = '', x = '') => `<button type="button" class="wb ${c}" data-w="${a}" style="${st}" ${x}>${l}</button>`, box = (x, y, w, h) => `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
const ws = (k, v, l, st, vert) => `<div class="ws ${vert ? 'v' : ''}" data-ws="${k}" style="${st}" tabindex="0" role="slider" aria-label="${l}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(v)}" ${vert ? 'aria-orientation="vertical"' : ''}><i style="${vert ? 'height' : 'width'}:${v}%"></i></div>`;
const WV = [
  p => S.lights.map((v, i) => `<button type="button" class="wc ${v ? 'on' : ''}" data-w="ch:${i}" data-wh="ed:${i}" aria-pressed="${!!v}" style="${box(6 + i % 3 * 158, 4 + Math.floor(i / 3) * 128, 150, 120)}"><b>${WCH[i]}</b><strong>${v}%</strong><small>hold = set</small></button>`).join(''),
  p => S.f.map((f, i) => { const d = f.dir === 2 ? 'IN' : f.dir === 3 ? 'OUT' : 'OFF', y = 6 + i * 134, n = 'FAN ' + (i + 1) + ' '; return `<div class="wf" style="${box(8, y, 464, 126)}"><b>FAN ${i + 1}</b><small class="${down('hub') ? 'r' : ''}">${d} &nbsp;lid ${Math.round(f.lid)}</small>${wb('OUT', `f:${i}:out`, box(12, 40, 84, 40), d === 'OUT' ? 'on' : '', `aria-label="${n}OUT"`)}${wb('IN', `f:${i}:in`, box(102, 40, 76, 40), d === 'IN' ? 'on' : '', `aria-label="${n}IN"`)}${wb('OFF', `f:${i}:stop`, box(184, 40, 84, 40), d === 'OFF' ? 'off' : '', `aria-label="${n}OFF"`)}${ws('fan' + i, f.sp, n + 'speed', box(14, 88, 240, 28))}<em style="left:264px;top:91px">${f.sp}%</em>${wb('LID UP', `f:${i}:lup`, box(300, 40, 152, 36), '', `aria-label="${n}LID UP"`)}${wb('LID DN', `f:${i}:ldn`, box(300, 82, 152, 36), '', `aria-label="${n}LID DN"`)}</div>`; }).join(''),
  p => `<div class="wn"><em class="cy" style="left:8px;top:8px">${S.play ? '♪ Track ' + S.track : '—'}</em><em style="left:266px;top:8px;color:#2ecc71">BT</em>${wb('PWR', 'pwr', box(388, 2, 88, 34), S.audio ? 'pw' : 'po', `aria-pressed="${S.audio}"`)}
    <em style="left:8px;top:40px">VOL</em>${ws('vol', S.vol, 'Volume', box(60, 40, 300, 26))}<em class="cy" style="left:376px;top:34px;font-size:28px">${S.vol}</em>
    ${wb('⏮', 'trk:-1', box(40, 74, 78, 46), 'ne', 'aria-label="Previous track"')}${wb(S.play ? '❚❚' : '▶', 'play', box(126, 74, 92, 46), 'ne', 'aria-label="Play or pause"')}${wb('⏭', 'trk:1', box(226, 74, 78, 46), 'ne', 'aria-label="Next track"')}${wb('MUTE', 'mute', box(320, 74, 150, 46), S.mute ? 'off' : 'ne', `aria-pressed="${S.mute}"`)}
    <em style="left:8px;top:138px">PRESET</em>${wb(S.c.preset + ' ▾', 'pre', box(90, 128, 180, 40), 'ne')}<em style="left:288px;top:138px">SUB</em>${ws('sub', S.c.sub, 'Subwoofer', box(336, 135, 134, 26))}
    ${WE.map((n, i) => ws('eq' + i, (S.c['q' + i] + 10) * 5, n, box(i * 96 + 32, 176, 32, 80), 1) + `<small style="left:${i * 96}px;top:257px;width:96px">${n}</small>`).join('')}</div>${p.pre ? `<div class="wp">${Object.keys(V.aud.P).map(k => wb(k, 'preset:' + k, '', S.c.preset === k ? 'on' : '')).join('')}</div>` : ''}`,
  p => { const off = down('hub'), lk = wLock(), urg = !off && S.sec >= 3, [t, s, c] = !urg && lk ? ['STBY', 'enter PIN to exit', '#ffa000'] : off ? ['GUARD OFFLINE', '', '#8b8b96'] : [['DISARMED', 'SECURITY ON to arm', '#8b8b96'], ['ARMING…', 'leave to arm', '#ffa000'], ['ARMED', 'enter PIN to disarm', '#2ecc71'], ['ENTER PIN', S.left + 's to klaxon!', '#ffc24d'], ['! ALARM !', 'enter PIN to stop', '#ff6b5b']][S.sec];
    return [1, 2, 3, 4, 5, 6, 7, 8, 9, 'x', 0, 'b'].map((k, i) => wb(k === 'x' ? '✕' : k === 'b' ? '⌫' : k, 'pin:' + k, box(8 + i % 3 * 74, 6 + Math.floor(i / 3) * 52, 68, 46), '', k === 'x' ? 'aria-label="Clear"' : k === 'b' ? 'aria-label="Delete digit"' : '')).join('')
      + `<em style="left:238px;top:6px;font-size:24px;color:${c}">${t}</em><em role="status" style="left:238px;top:40px;color:#a0a0aa">${p.mt ? p.msg : s}</em><em style="left:238px;top:68px;font-size:24px;color:#4dd0ff">${p.buf ? '* '.repeat(p.buf.length) : '_ _ _ _'}</em>`
      + wb(!off && S.sec ? 'ARMED' : 'SECURITY ON', 'arm', box(238, 108, 226, 46), !off && S.sec ? 'on' : '') + wb('GAS GUARD', 'gas', box(238, 162, 226, 46), !off && S.gasArm ? 'on' : '', `aria-pressed="${S.gasArm}"`); }
];
const wallHtml = p => p.ed >= 0 ? `<div class="we">${wb('‹ BACK', 'back', box(10, 10, 120, 48), 'am')}<em style="left:0;right:0;text-align:center;top:20px;font-size:24px;color:#ffa000">${WCH[p.ed]}</em><em style="left:0;right:0;text-align:center;top:96px;font-size:48px">${S.lights[p.ed]}</em>${ws('light', S.lights[p.ed], WCH[p.ed] + ' brightness', box(40, 208, 400, 44))}</div>`
  : `<div class="wt">${WT.map((t, i) => `<button type="button" data-w="tab:${i}" class="${p.tab === i ? 'on' : ''}" aria-pressed="${p.tab === i}">${t}</button>`).join('')}</div><div class="wm">${WV[p.tab](p)}</div>`;
let viaPanel = false;                                  // panels check STBY themselves, the big display must not open its PIN window
const wStop = p => { p.tab = 3; p.ed = -1; p.pre = false; };
const WA = {
  tab(p, i) { p.tab = +i; p.pre = false; }, back(p) { p.ed = -1; }, ed(p, i) { wLock() ? wStop(p) : p.ed = +i; },
  ch(p, i) { if (wLock() && !S.lights[i]) return wStop(p); if (down('hub')) return; A.ch(i); },
  f(p, i, a) { if (wLock() && a !== 'stop' && a !== 'ldn') return wStop(p); if (S.owner !== 'purge' && !down('hub')) A.f(i, a); },
  pwr() { A.audio(); }, play() { A.play(); }, trk(p, d) { A.trk(d); }, mute() { A.mute(); }, pre(p) { p.pre = !p.pre; }, preset(p, k) { A.preset(k); p.pre = false; },
  arm() { if (!S.sec && !down('hub')) A.arm(); }, gas() { if (!down('hub')) A.gasarm(); },
  pin(p, k) {
    p.mt = 0; if (k === 'x') p.buf = ''; else if (k === 'b') p.buf = p.buf.slice(0, -1); else p.buf += k;
    if (p.buf.length < 4) return;
    const v = p.buf; p.buf = ''; if (!S.sec && !wLock()) return;
    const say = m => { p.msg = m; p.mt = 3; };
    if (dispDead()) return say('no answer from P4');
    if (S.pinLock) return say('locked - wait 30 s');
    if (v !== S.pin) { if (++S.pinBad >= 3) { S.pinBad = 0; S.pinLock = 30; return say('locked - wait 30 s'); } return say('wrong PIN'); }
    S.pinBad = 0; say('PIN OK'); if (S.sec) { S.sec = 0; log('PIN correct: alarm system disarmed at a wall panel.', 'PIN richtig: Alarmanlage am Wandpanel entschärft.'); } else stbyEnd();
  }
};
const wSlide = (p, k, v) => {
  v = clamp(v, 0, 100);
  if (k === 'light') { if (wLock()) return wStop(p); v = Math.round(v / 5) * 5; S.lights[p.ed] = v; if (v) S.last[p.ed] = v; }
  else if (k === 'vol') SL.vol.s(v); else if (k === 'sub') S.c.sub = Math.round(v);
  else if (k[0] === 'e') { S.c['q' + k[2]] = Math.round(v / 5) - 10; S.c.preset = 'CUSTOM'; }
  else { const f = S.f[+k[3]]; if (wLock()) return wStop(p); if (S.owner === 'purge') return; v = Math.round(v); if (v) f.set = v; if (f.dir >= 2) { userFan(); f.sp = v; } }
};
const wGet = (p, k) => k === 'light' ? S.lights[p.ed] : k === 'vol' ? S.vol : k === 'sub' ? S.c.sub : k[0] === 'e' ? (S.c['q' + k[2]] + 10) * 5 : S.f[+k[3]].sp;
const wDo = f => { viaPanel = true; try { f(); } finally { viaPanel = false; } render(); };
const wRun = (i, a) => { const [n, ...r] = a.split(':'); wDo(() => WA[n](S.wall[i], ...r)); };
function tickWall() {
  if (S.pinLock) S.pinLock--;
  if (S.sec === 3 && !S.wEntry) S.wall.forEach(wStop); S.wEntry = S.sec === 3;
  S.wall.forEach(p => { if (p.mt) p.mt--; });
}
const wall = $('wall'), wScr = [...wall.querySelectorAll('.wstage')];
let wg = null;
const wDrag = e => { const r = wg.r; wDo(() => wSlide(S.wall[wg.i], wg.s, wg.v ? (r.bottom - e.clientY) / r.height * 100 : (e.clientX - r.left) / r.width * 100)); };
wScr.forEach((el, i) => {
  el.addEventListener('pointerdown', e => {
    if (e.button) return; const t = e.target.closest('[data-w],[data-ws]'); if (!t) return;
    wg = { i, a: t.dataset.w, s: t.dataset.ws, v: t.classList.contains('v'), r: t.getBoundingClientRect(), x: e.clientX, y: e.clientY, id: e.pointerId };
    if (wg.s) return wDrag(e);
    const h = t.dataset.wh; if (h) { const me = wg; wg.tm = setTimeout(() => { if (wg === me) { wg = null; wRun(i, h); } }, 450); }
  });
  el.addEventListener('click', e => { if (e.detail === 0) { const t = e.target.closest('[data-w]'); if (t) wRun(i, t.dataset.w); } });
  el.addEventListener('keydown', e => {
    const s = e.target.dataset.ws, d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
    if (s && d) { e.preventDefault(); wDo(() => wSlide(S.wall[i], s, wGet(S.wall[i], s) + d)); }
    else if (e.key === 'Enter' && e.shiftKey && e.target.dataset.wh) { e.preventDefault(); wRun(i, e.target.dataset.wh); }
  });
  el.addEventListener('contextmenu', e => e.preventDefault());
});
addEventListener('pointermove', e => { if (!wg || e.pointerId !== wg.id) return; if (wg.s) wDrag(e); else if (Math.abs(e.clientX - wg.x) + Math.abs(e.clientY - wg.y) > 24) { clearTimeout(wg.tm); wg = null; } });
addEventListener('pointerup', e => { if (!wg || e.pointerId !== wg.id) return; clearTimeout(wg.tm); const k = wg; wg = null; if (k.a) wRun(k.i, k.a); });
addEventListener('pointercancel', () => { if (wg) clearTimeout(wg.tm); wg = null; });
function renderWall() {
  $('wallT').textContent = T('The two wall panels', 'Die zwei Wandpanels');
  $('wallH').textContent = T('Small touch panels for lights, fans, music and the alarm. Press something here and watch the big display and the other panel follow. The panels are in English.', 'Kleine Touch-Panels für Licht, Lüfter, Musik und Alarm. Hier etwas drücken und zusehen, wie das große Display und das andere Panel folgen. Die Panels sind auf Englisch.');
  wall.querySelectorAll('figcaption').forEach((c, i) => { c.textContent = T('Wall panel ', 'Wandpanel ') + (i + 1); });
  wScr.forEach((el, i) => { const p = S.wall[i], k = p.ed >= 0 ? 'ed' : p.tab; if (el._k !== k) { el.textContent = ''; el._h = null; el._k = k; } put(el, wallHtml(p)); });
}

S = fresh(); V.aud(); tickVeh();
try { const q = new URLSearchParams(location.search).get('scr'); if (q && Object.hasOwn(V, q)) S.scr = q; } catch (e) {}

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
function setLang(l) { lang = l; try { localStorage.setItem('ch-lang', l); } catch (x) {} }
function render() {
  document.documentElement.lang = lang;
  if (S.toast && Date.now() > S.toast.till) S.toast = null;
  const key = S.scr, had = !!stage.querySelector('.dlg');
  if (key !== shown) { stage.textContent = ''; stage._h = null; shown = key; }
  if (S.modal && !had) opener = document.activeElement && document.activeElement.dataset.a;
  stage.style.filter = S.c.bright < 80 ? `brightness(${.35 + S.c.bright / 123})` : '';
  if (S.fDisp) { put(stage, `<div class="dead"></div>`); shown = 'dead'; } else if (down('disp')) { put(stage, `<div class="boot">CamperHub<small>${T('starting…', 'startet…')}</small></div>`); shown = 'boot'; } else
  put(stage, `<div class="scr" ${S.modal ? 'inert' : ''}>${V[S.scr]()}</div><div>${modal()}</div><div role="status">${S.toast ? `<div class="toast">${T(S.toast.en, S.toast.de)}</div>` : ''}</div>`);
  if (S.modal && !had) { const f = stage.querySelector('.dlg button,.dlg [tabindex]'); if (f) f.focus({ preventScroll: true }); }
  if (!S.modal && had && opener) { const f = stage.querySelector(`[data-a="${opener}"]`); if (f) f.focus({ preventScroll: true }); }
  put($('dead'), S.fDisp ? `<div>${T('The big display is dead. Use the wall panels below.', 'Das große Display ist tot. Die Wandpanels unten benutzen.')}</div>` : ''); $('dead').hidden = !S.fDisp;
  renderWall();
  $('intro').textContent = T('Try the touch display. Everything is simulated, and long waits are shortened to seconds.', 'Probiere das Touch-Display aus. Alles ist simuliert, lange Wartezeiten sind auf Sekunden verkürzt.');
  $('site').textContent = T('Camper calculators', 'Camper-Rechner'); $('site').href = 'https://campercalculator.com/' + (lang === 'de' ? 'de/' : '');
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
  wScr.forEach(el => { const q = el.parentElement.clientWidth / 480; el.style.transform = `scale(${q})`; el.parentElement.style.height = 320 * q + 'px'; });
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
  if (sound && !document.hidden) { if (o.sir) f = t % 600 < 300 ? 960 : 720; else if (o.klx) f = t % 800 < 450 ? 400 : 0; else if (S.alarm || S.testB || S.ring) f = t % 1000 < 200 ? 1800 : 0; else if (S.sec === 3) f = t % 1500 < 120 ? 1800 : 0; }
  if (f) osc.frequency.value = f; amp.gain.setTargetAtTime(f ? .04 : 0, ac.currentTime, .01);
}, 50);

document.querySelector('.lang').addEventListener('click', e => { const l = e.target.dataset.lang; if (!l) return; setLang(l); render(); });
$('reset').onclick = () => { S = fresh(); tickVeh(); shown = ''; wScr.forEach(el => { el._k = null; }); render(); };
new ResizeObserver(fit).observe(bezel.parentElement);
fit(); render();
let timer = setInterval(tick, 1000);
if (location.hash === '#wall') wall.scrollIntoView();
window.__demo = { wRun, get S() { return S; }, run, tick, V, A, render, freeze() { clearInterval(timer); } };   // used by the tests
})();
