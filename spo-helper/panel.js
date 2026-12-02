/* Панель «Помощника преподавателя СПО» на странице school.mos.ru/spo.
   Все изменения — только после «Проверить» и подтверждения; каждая запись сверяется повторным чтением. */
(() => {
  'use strict';
  const VERSION = '1.1.1';
  const KEY = '__spoHelperPanel';
  if (window[KEY] && window[KEY].version === VERSION) { window[KEY].show(); return; }
  if (window[KEY]) window[KEY].dispose();

  const R = globalThis.spoRules, A = globalThis.spoApi;
  const DEFAULTS = { theoryPct: 30, practicePct: 100, otherPct: 0, theoryForm: 'Устный ответ; Опрос; Письменный ответ', practiceForm: 'Практическая работа', hwDays: 14 };
  const storage = globalThis.chrome && chrome.storage && chrome.storage.local;
  let settings = Object.assign({}, DEFAULTS);
  const loadSettings = async () => { try { if (storage) Object.assign(settings, (await storage.get('spoSettings')).spoSettings || {}); } catch {} };
  const saveSettings = async () => { try { if (storage) await storage.set({ spoSettings: settings }); } catch {} };

  /* ---------- разметка ---------- */
  const host = document.createElement('div');
  host.id = 'spo-helper-host';
  host.style.cssText = 'position:fixed;top:72px;right:16px;z-index:2147483000;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
:host{all:initial}
*{box-sizing:border-box;font-family:"Segoe UI",Arial,sans-serif}
.p{width:470px;max-height:calc(100vh - 96px);display:flex;flex-direction:column;background:#fff;color:#1f2937;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 10px 30px rgba(15,23,42,.18);font-size:13px;overflow:hidden}
.h{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#0b5cad;color:#fff;cursor:move;user-select:none}
.h b{flex:1;font-size:14px}.h button{background:transparent;border:0;color:#fff;font-size:16px;cursor:pointer;padding:0 4px}
.tabs{display:flex;border-bottom:1px solid #e2e8f0;background:#f8fafc}
.tabs button{flex:1;border:0;background:transparent;padding:9px 4px;font-size:12.5px;cursor:pointer;color:#475569;border-bottom:2px solid transparent}
.tabs button.on{color:#0b5cad;border-bottom-color:#0b5cad;font-weight:600}
.body{padding:12px;overflow:auto;flex:1}
.sec{display:none}.sec.on{display:block}
p.hint{margin:0 0 10px;color:#475569;line-height:1.4}
label{display:inline-flex;align-items:center;gap:6px;margin:3px 10px 3px 0}
input[type=number]{width:58px}input,select,textarea{font:inherit;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px}
textarea{width:100%;height:120px;resize:vertical}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0}
.btns{display:flex;gap:8px;margin:10px 0 6px;flex-wrap:wrap}
.btns button{border:1px solid #0b5cad;background:#fff;color:#0b5cad;border-radius:8px;padding:6px 12px;cursor:pointer;font-weight:600}
.btns button.main{background:#0b5cad;color:#fff}.btns button.stop{border-color:#b91c1c;color:#b91c1c}
.btns button:disabled{opacity:.45;cursor:default}
table{border-collapse:collapse;width:100%;margin:6px 0;font-size:12px}
td,th{border-bottom:1px solid #e2e8f0;padding:4px;text-align:left;vertical-align:top}
th{color:#475569;font-weight:600;background:#f8fafc}
.log{margin-top:8px;background:#0f172a;color:#e2e8f0;border-radius:8px;padding:8px;font:12px/1.45 Consolas,monospace;white-space:pre-wrap;max-height:220px;overflow:auto}
.log:empty{display:none}
.ok{color:#15803d}.warn{color:#b45309}.err{color:#b91c1c}
.muted{color:#64748b}
</style>
<div class="p">
  <div class="h" id="drag"><b>Помощник преподавателя СПО</b><span class="muted" style="color:#cfe0f5">v${VERSION}</span><button id="min" title="Свернуть">–</button><button id="close" title="Убрать панель">×</button></div>
  <div class="tabs" id="tabs">
    <button data-t="hw" class="on">Без ДЗ</button><button data-t="ktp">Даты КТП</button><button data-t="rnd">Случайные 5</button><button data-t="tbl">Оценки из таблицы</button><button data-t="att">Посещаемость</button>
  </div>
  <div class="body" id="body">
    <section class="sec on" id="s-hw">
      <p class="hint">Отметка «Без домашнего задания» на ваши пары с завтрашнего дня на <input type="number" id="hwDays" min="1" max="31"> дней. Даты с уже заданным ДЗ, уже отмеченные и дни, где у группы есть электронная пара, пропускаются.</p>
      <div class="btns"><button id="hwCheck">Проверить</button><button id="hwRun" class="main" disabled>Отметить</button><button id="hwStop" class="stop" disabled>Остановить</button></div>
      <div id="hwOut"></div>
    </section>
    <section class="sec" id="s-ktp">
      <p class="hint">Находит ваши КТП, где МЭШ просит пересчёт или на будущие пары расписания не хватает занятий, и выполняет штатное «Действия → Пересчитать даты». Статус КТП не меняется.</p>
      <label><input type="checkbox" id="ktpBackup" checked> Скачать копию КТП перед пересчётом (JSON)</label>
      <div class="btns"><button id="ktpCheck">Проверить</button><button id="ktpRun" class="main" disabled>Пересчитать</button><button id="ktpStop" class="stop" disabled>Остановить</button></div>
      <div id="ktpOut"></div>
    </section>
    <section class="sec" id="s-rnd">
      <p class="hint">Ставит «5» случайным присутствовавшим студентам, пока доля оценённых на паре не достигнет нормы для типа занятия. Уже стоящие оценки засчитываются и не меняются, «н» пропускаются; на оба урока пары — поровну, каждому не больше одной оценки за пару.</p>
      <div class="row">Дата <input type="date" id="rndDate"></div>
      <div class="row"><label>Теория/семинар <input type="number" id="theoryPct" min="0" max="100">%</label><label>формы <input id="theoryForm" style="width:210px" title="Через «;» по порядку предпочтения: берётся первая, которая есть у дисциплины"></label></div>
      <div class="row"><label>Практика/лаб. <input type="number" id="practicePct" min="0" max="100">%</label><label>формы <input id="practiceForm" style="width:210px" title="Через «;» по порядку предпочтения"></label></div>
      <div class="row"><label>Тип не указан, прочие <input type="number" id="otherPct" min="0" max="100">%</label></div>
      <div class="row"><label>Комментарий к оценке <input id="rndComment" style="width:220px" placeholder="необязательно"></label></div>
      <div class="btns"><button id="rndCheck">Подобрать</button><button id="rndRun" class="main" disabled>Выставить</button><button id="rndStop" class="stop" disabled>Остановить</button></div>
      <div id="rndOut"></div>
    </section>
    <section class="sec" id="s-tbl">
      <p class="hint">Вставьте из Excel столбцы «ФИО — оценка — комментарий» (комментарий необязателен). Оценки ставятся на выбранную пару и делятся поровну между её уроками; у кого уже есть оценка за пару или «н» — пропускаются.</p>
      <div class="row">Дата <input type="date" id="tblDate"> <button id="tblLoad" style="padding:3px 8px">Показать пары</button></div>
      <div class="row"><select id="tblPair" style="width:100%"><option value="">— сначала выберите дату —</option></select></div>
      <div class="row">Форма контроля <select id="tblForm" style="min-width:220px"></select></div>
      <textarea id="tblText" placeholder="Иванов Иван Иванович&#9;5&#9;ПЗ №3&#10;Петрова Анна&#9;4&#9;ПЗ №3. Нет вывода"></textarea>
      <div class="btns"><button id="tblCheck">Проверить</button><button id="tblRun" class="main" disabled>Выставить</button><button id="tblStop" class="stop" disabled>Остановить</button></div>
      <div id="tblOut"></div>
    </section>
    <section class="sec" id="s-att">
      <p class="hint">В «Контроле рабочих мест» выберите дату и пару в истории, нажмите «Копировать для МЭШ» и вставьте данные ниже.</p>
      <textarea id="attText" aria-label="Регистрации из контроля рабочих мест" placeholder="Вставьте скопированные регистрации"></textarea>
      <div class="row"><button id="attLoad">Найти занятия в МЭШ</button></div>
      <p id="attInfo" class="hint" role="status"></p>
      <div class="row"><label>Группа в регистрациях <select id="attGroup"></select></label></div>
      <div class="row"><label>Занятия в МЭШ <select id="attLesson" style="max-width:310px"></select></label></div>
      <div class="btns"><button id="attCheck">Сверить список</button><button id="attRun" class="main" disabled>Проставить Н</button><button id="attStop" class="stop" disabled>Остановить</button></div>
      <div id="attOut"></div>
    </section>
    <div class="log" id="log"></div>
  </div>
</div>`;
  document.documentElement.appendChild(host);
  const $ = id => root.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- общее ---------- */
  const logEl = $('log');
  const log = (msg, cls = '') => { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = msg; logEl.appendChild(d); logEl.scrollTop = logEl.scrollHeight; };
  let busy = false, stopFlag = false, minimized = false;
  function setBusy(prefix, on) {
    busy = on;
    root.querySelectorAll('.btns button').forEach(b => { if (!b.classList.contains('stop')) b.disabled = on || (b.classList.contains('main') && !plans[b.id.replace('Run', '')]); });
    $(prefix + 'Stop').disabled = !on;
  }
  const plans = {};                                              // результат последней проверки по вкладке
  async function guarded(prefix, fn) {
    if (busy) return;
    stopFlag = false; setBusy(prefix, true);
    try { await fn(); } catch (e) { log('Ошибка: ' + e.message, 'err'); }
    finally { setBusy(prefix, false); }
  }
  const stopped = () => { if (stopFlag) { log('Остановлено. Уже сохранённое остаётся в МЭШ.', 'warn'); return true; } return false; };
  const typeName = new Map();
  async function typeOf(item) {
    if (!typeName.size) (await A.lessonTypes()).forEach(t => typeName.set(t.id, t));
    const t = typeName.get(item.lesson_type_id);
    if (!t) return { kind: 'other', name: 'тип не указан' };
    return { kind: t.category_id === 1 ? 'theory' : t.category_id === 2 ? 'practice' : 'other', name: t.name };
  }
  const pairTitle = p => `${p.map(i => `${String(i.time[0]).padStart(2, '0')}:${String(i.time[1]).padStart(2, '0')}`).join('/')} ${(p[0].class_unit_name || '')} ${(p[0].subject_name || p[0].group_name || '').slice(0, 60)}`;

  /* ---------- вкладки, перетаскивание ---------- */
  $('tabs').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    root.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b === t));
    root.querySelectorAll('.sec').forEach(s => s.classList.toggle('on', s.id === 's-' + t.dataset.t));
  });
  $('min').onclick = () => { minimized = !minimized; $('tabs').style.display = $('body').style.display = minimized ? 'none' : ''; };
  $('close').onclick = () => { if (busy && !confirm('Идёт обработка. Остановить и убрать панель?')) return; stopFlag = true; api.dispose(); };
  (() => {
    let sx, sy, ox, oy;
    $('drag').addEventListener('mousedown', e => {
      if (e.target.tagName === 'BUTTON') return;
      sx = e.clientX; sy = e.clientY; const r = host.getBoundingClientRect(); ox = r.left; oy = r.top;
      const mv = ev => { host.style.left = Math.max(0, ox + ev.clientX - sx) + 'px'; host.style.top = Math.max(0, oy + ev.clientY - sy) + 'px'; host.style.right = 'auto'; };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
  })();
  ['hw', 'ktp', 'rnd', 'tbl', 'att'].forEach(p => { $(p + 'Stop').onclick = () => { stopFlag = true; log('Останавливаю после текущей операции…', 'warn'); }; });

  /* ================= 1. Без ДЗ ================= */
  $('hwCheck').onclick = () => guarded('hw', async () => {
    plans.hw = null; $('hwRun').disabled = true;
    const days = Math.max(1, Math.min(31, Number($('hwDays').value) || 14)); settings.hwDays = days; saveSettings();
    const { from, to } = R.homeworkRange(R.moscowToday(), days);
    log(`Без ДЗ: период ${R.ruDate(from)} – ${R.ruDate(to)}. Читаю расписание…`);
    const items = (await A.scheduleItems(from, to)).filter(i => !i.cancelled);
    const byKey = new Map();
    for (const i of items) { const k = i.group_id + '|' + R.isoOf(i.date); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(i); }
    const presence = new Map((await A.homeworkPresence(items.map(i => i.id))).map(p => [p.lesson_schedule_item_id, p]));
    const done = new Set();
    for (const g of new Set(items.map(i => i.group_id))) {
      if (stopped()) return;
      (await A.homeworkAbsences(g, from, to)).forEach(a => done.add(g + '|' + a.date));
    }
    const rows = [];
    for (const [k, ls] of [...byKey].sort((a, b) => a[0].split('|')[1].localeCompare(b[0].split('|')[1]))) {
      const [g, iso] = k.split('|'); const name = `${ls[0].class_unit_name || ''} ${ls[0].subject_name || ls[0].group_name || ''}`.trim();
      const types = new Set(ls.map(l => l.lesson_type));
      let st = 'отметить';
      if (done.has(g + '|' + R.ruDate(iso)) || ls.some(l => (presence.get(l.id) || {}).is_homework_absences)) st = 'уже отмечено';
      else if (types.size === 1 && types.has('ELECTRONIC')) st = 'электронная пара';
      else if (types.has('ELECTRONIC')) st = 'есть и электронная пара';
      else if (ls.some(l => (presence.get(l.id) || {}).is_homework_exist)) st = 'ДЗ уже задано';
      else if (ls.some(l => l.is_homework_add_allowed === false)) st = 'МЭШ не даёт изменить';
      rows.push({ group: Number(g), iso, name, st });
    }
    const todo = rows.filter(r => r.st === 'отметить');
    $('hwOut').innerHTML = `<table><tr><th>Дата</th><th>Группа и дисциплина</th><th>Действие</th></tr>${rows.map(r =>
      `<tr><td>${R.short(r.iso)}</td><td>${esc(r.name)}</td><td class="${r.st === 'отметить' ? 'ok' : 'muted'}">${esc(r.st)}</td></tr>`).join('')}</table>`;
    log(`Дат к отметке: ${todo.length}; пропуск: ${rows.length - todo.length}.`, todo.length ? 'ok' : '');
    if (todo.length) { plans.hw = todo; }
  });
  $('hwRun').onclick = () => guarded('hw', async () => {
    const todo = plans.hw; if (!todo || !todo.length) return;
    if (!confirm(`Отметить «Без домашнего задания» на ${todo.length} дат(ы)?`)) return;
    let ok = 0, bad = 0;
    for (const r of todo) {
      if (stopped()) break;
      try {
        await A.postHomeworkAbsence(r.group, r.iso);
        const check = await A.homeworkAbsences(r.group, r.iso, r.iso);
        if (check.some(a => a.date === R.ruDate(r.iso))) { ok++; log(`${R.short(r.iso)} ${r.name} — отмечено`, 'ok'); }
        else { bad++; log(`${R.short(r.iso)} ${r.name} — МЭШ не показал отметку после сохранения`, 'err'); }
      } catch (e) { bad++; log(`${R.short(r.iso)} ${r.name} — ${e.message}`, 'err'); }
    }
    log(`Итог: отмечено ${ok}, ошибок ${bad}.`, bad ? 'warn' : 'ok');
    plans.hw = null;
  });

  /* ================= 2. Даты КТП ================= */
  async function ktpState(cp) {
    const full = await A.calendarPlan(cp.id);
    const today = R.moscowToday();
    const count = arr => arr.reduce((m, d) => m.set(d, (m.get(d) || 0) + 1), new Map());
    const ktp = count((full.lessons || []).filter(l => l.date).map(l => R.isoOf(l.date)));
    const sch = count((await A.groupSchedule(full.group_id)).filter(i => !i.cancelled).map(i => R.isoOf(i.date)));
    const lack = [];
    for (const [d, n] of sch) if (d > today && n > (ktp.get(d) || 0)) lack.push(d);
    return { full, lack: lack.sort(), dated: [...ktp.values()].reduce((a, b) => a + b, 0), lessons: [...sch.values()].reduce((a, b) => a + b, 0) };
  }
  $('ktpCheck').onclick = () => guarded('ktp', async () => {
    plans.ktp = null; $('ktpRun').disabled = true;
    log('КТП: загружаю список…');
    const list = await A.calendarPlans();
    const rows = [];
    for (const cp of list) {
      if (stopped()) return;
      const s = await ktpState(cp);
      const need = cp.is_recalc_required || s.lack.length > 0;
      rows.push({ id: cp.id, name: cp.group_name || cp.group_short_name || cp.id, status: cp.status, need, flag: cp.is_recalc_required, lack: s.lack, dated: s.dated, lessons: s.lessons });
    }
    $('ktpOut').innerHTML = `<table><tr><th>КТП</th><th>С датой / уроков</th><th>Состояние</th></tr>${rows.map(r =>
      `<tr><td>${esc(String(r.name).slice(0, 70))}</td><td>${r.dated} / ${r.lessons}</td><td class="${r.need ? 'warn' : 'ok'}">${r.need ?
        (r.flag ? 'МЭШ просит пересчёт. ' : '') + (r.lack.length ? 'без занятия: ' + r.lack.slice(0, 6).map(R.short).join(', ') + (r.lack.length > 6 ? '…' : '') : '') : 'совпадает'}</td></tr>`).join('')}</table>`;
    const need = rows.filter(r => r.need);
    log(`КТП: всего ${rows.length}, к пересчёту ${need.length}.`, need.length ? 'warn' : 'ok');
    if (need.length) plans.ktp = need;
  });
  function download(name, data) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  $('ktpRun').onclick = () => guarded('ktp', async () => {
    const need = plans.ktp; if (!need || !need.length) return;
    if (!confirm(`Пересчитать даты в ${need.length} КТП? Даты уже стоящих занятий могут сдвинуться.`)) return;
    const backup = {};
    for (const r of need) backup[r.id] = await A.calendarPlan(r.id);
    if ($('ktpBackup').checked) download(`КТП_копия_${R.moscowToday()}.json`, backup);
    let ok = 0, rest = 0;
    for (const r of need) {
      if (stopped()) break;
      try {
        await A.recalcPlan(r.id);
        const s = await ktpState({ id: r.id });
        const before = new Map((backup[r.id].lessons || []).map(l => [l.lesson_id, l.date && R.isoOf(l.date)]));
        const moved = (s.full.lessons || []).filter(l => before.get(l.lesson_id) !== (l.date && R.isoOf(l.date))).length;
        if (s.lack.length) {
          rest++;
          const lp = s.full.lesson_plan_id ? await A.lessonPlan(s.full.lesson_plan_id).catch(() => null) : null;
          const why = lp && lp.lesson_count && lp.lesson_count <= s.dated ? `в поурочном плане всего ${lp.lesson_count} занятий — добавьте занятия` : 'проверьте КТП вручную';
          log(`${r.name}: пересчитан (сдвинуто дат ${moved}), но без занятия остаются ${s.lack.map(R.short).join(', ')} — ${why}`, 'warn');
        } else { ok++; log(`${r.name}: пересчитан, сдвинуто дат ${moved}, статус ${s.full.status}`, 'ok'); }
      } catch (e) { rest++; log(`${r.name}: ${e.message}`, 'err'); }
    }
    log(`Итог: обновлено ${ok}, требуют внимания ${rest}.`, rest ? 'warn' : 'ok');
    plans.ktp = null;
  });

  /* ================= 3. Случайные пятёрки ================= */
  /** Форма контроля по списку предпочтений «Устный ответ; Опрос» — первая найденная у дисциплины. */
  const findForm = (forms, wantList) => {
    const n = s => R.normName(s).replace(/\s/g, '');
    for (const want of String(wantList).split(/[;,]/).map(s => s.trim()).filter(Boolean)) {
      const f = forms.find(x => n(x.name) === n(want)) || forms.find(x => n(x.name).startsWith(n(want)));
      if (f) return f;
    }
    return null;
  };
  async function pairsOn(iso) {
    return { pairs: R.pairs((await A.scheduleItems(iso, iso)).filter(i => !i.cancelled)) };
  }
  $('rndCheck').onclick = () => guarded('rnd', async () => {
    plans.rnd = null; $('rndRun').disabled = true;
    for (const k of ['theoryPct', 'practicePct', 'otherPct']) settings[k] = Math.max(0, Math.min(100, Number($(k).value) || 0));
    settings.theoryForm = $('theoryForm').value.trim() || DEFAULTS.theoryForm; settings.practiceForm = $('practiceForm').value.trim() || DEFAULTS.practiceForm;
    saveSettings();
    const iso = $('rndDate').value; if (!iso) throw new Error('Выберите дату.');
    if (iso > R.moscowToday()) throw new Error('Оценки за будущие пары МЭШ не принимает — выберите сегодняшнюю или прошедшую дату.');
    log(`Случайные 5: ${R.ruDate(iso)}. Читаю пары…`);
    const { pairs } = await pairsOn(iso);
    if (!pairs.length) { log('В этот день у вас нет пар.', 'warn'); $('rndOut').innerHTML = ''; return; }
    const formsCache = new Map(), studCache = new Map(), out = [], html = [];
    for (const p of pairs) {
      if (stopped()) return;
      const t = await typeOf(p[0]);
      const pct = t.kind === 'theory' ? settings.theoryPct : t.kind === 'practice' ? settings.practicePct : settings.otherPct;
      const title = pairTitle(p);
      if (p.some(i => i.is_mark_change_allowed === false)) { html.push(`<tr><td>${esc(title)}</td><td>${esc(t.name)}</td><td class="muted" colspan="2">МЭШ не даёт менять оценки</td></tr>`); continue; }
      if (!pct) { html.push(`<tr><td>${esc(title)}</td><td>${esc(t.name)}</td><td class="muted" colspan="2">0% — пропуск</td></tr>`); continue; }
      if (!formsCache.has(p[0].subject_id)) formsCache.set(p[0].subject_id, await A.controlForms(p[0].subject_id));
      const form = findForm(formsCache.get(p[0].subject_id), t.kind === 'theory' ? settings.theoryForm : settings.practiceForm);
      if (!form) { html.push(`<tr><td>${esc(title)}</td><td>${esc(t.name)}</td><td class="err" colspan="2">нет формы контроля «${esc(t.kind === 'theory' ? settings.theoryForm : settings.practiceForm)}»</td></tr>`); continue; }
      const key = p[0].group_id;
      if (!studCache.has(key)) studCache.set(key, await A.students(key, iso));
      const studs = studCache.get(key);
      const state = await A.lessonState(key, iso, p.map(i => i.id));
      const res = R.randomMarks(studs.map(s => s.id), state, pct);
      const nameOf = new Map(studs.map(s => [s.id, s.name]));
      const items = new Map(p.map(i => [i.id, i]));
      res.add.forEach(a => out.push({ lesson: items.get(a.lessonId), studentId: a.studentId, name: nameOf.get(a.studentId), form, title }));
      const per = p.map(i => res.add.filter(a => a.lessonId === i.id).length).join('+');
      html.push(`<tr><td>${esc(title)}</td><td>${esc(t.name)}, ${pct}%<br><span class="muted">${esc(form.name)}</span></td><td>${res.present} / ${res.target} / ${res.already}</td><td class="${res.add.length ? 'ok' : 'muted'}">+${res.add.length}${p.length > 1 ? ` (${per})` : ''}${res.add.length ? '<br><span class="muted">' + esc(res.add.map(a => nameOf.get(a.studentId)).join(', ')) + '</span>' : ''}</td></tr>`);
    }
    $('rndOut').innerHTML = `<table><tr><th>Пара</th><th>Тип, норма</th><th title="Было на паре / нужно оценок по норме / уже стоит">Было / нужно / есть</th><th>Добавить</th></tr>${html.join('')}</table>`;
    log(`Подобрано оценок: ${out.length}. Проверьте список; «Подобрать» ещё раз даст другой случайный набор.`, out.length ? 'ok' : '');
    if (out.length) plans.rnd = out;
  });
  async function postMarks(list, prefix) {
    let ok = 0, bad = 0;
    for (const m of list) {
      if (stopped()) break;
      try {
        const saved = await A.postMark({ lesson: m.lesson, studentId: m.studentId, form: m.form, mark: m.mark || 5, comment: m.comment });
        const st = await A.lessonState(m.lesson.group_id, R.isoOf(m.lesson.date), [m.lesson.id]);
        if (st[0].marked.has(m.studentId)) { ok++; log(`${m.name}: ${m.mark || 5} — сохранено`, 'ok'); }
        else { bad++; log(`${m.name}: МЭШ не показал оценку после сохранения (id ${saved && saved.id})`, 'err'); }
      } catch (e) { bad++; log(`${m.name}: ${e.message}`, 'err'); if (/401|403|Сеанс/.test(e.message)) break; }
    }
    log(`Итог: выставлено ${ok}, ошибок ${bad}. Обновите страницу журнала, чтобы увидеть оценки.`, bad ? 'warn' : 'ok');
    plans[prefix] = null;
  }
  $('rndRun').onclick = () => guarded('rnd', async () => {
    const list = plans.rnd; if (!list || !list.length) return;
    if (!confirm(`Выставить ${list.length} оценок «5» по подобранному списку?`)) return;
    await postMarks(list.map(m => Object.assign({}, m, { comment: $('rndComment').value.trim() })), 'rnd');
  });

  /* ================= 4. Оценки из таблицы ================= */
  let tblPairs = [];
  $('tblLoad').onclick = () => guarded('tbl', async () => {
    const iso = $('tblDate').value; if (!iso) throw new Error('Выберите дату.');
    tblPairs = (await pairsOn(iso)).pairs;
    $('tblPair').innerHTML = tblPairs.length ? tblPairs.map((p, i) => `<option value="${i}">${esc(pairTitle(p))}</option>`).join('') : '<option value="">в этот день у вас нет пар</option>';
    await fillForms();
  });
  async function fillForms() {
    const p = tblPairs[Number($('tblPair').value)];
    if (!p) { $('tblForm').innerHTML = ''; return; }
    const forms = await A.controlForms(p[0].subject_id);
    const t = await typeOf(p[0]);
    const pref = findForm(forms, t.kind === 'theory' ? settings.theoryForm : settings.practiceForm);
    $('tblForm').innerHTML = forms.map(f => `<option value="${f.id}" ${pref && pref.id === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
    $('tblForm')._forms = forms;
  }
  $('tblPair').onchange = () => guarded('tbl', fillForms);
  $('tblCheck').onclick = () => guarded('tbl', async () => {
    plans.tbl = null; $('tblRun').disabled = true;
    const p = tblPairs[Number($('tblPair').value)];
    if (!p) throw new Error('Выберите дату и пару.');
    const iso = R.isoOf(p[0].date);
    if (iso > R.moscowToday()) throw new Error('Оценки за будущие пары МЭШ не принимает.');
    if (p.some(i => i.is_mark_change_allowed === false)) throw new Error('МЭШ не даёт менять оценки за эту пару.');
    const form = ($('tblForm')._forms || []).find(f => String(f.id) === $('tblForm').value);
    if (!form) throw new Error('Выберите форму контроля.');
    const parsed = R.parseMarksText($('tblText').value);
    if (!parsed.length) throw new Error('Вставьте строки «ФИО — оценка — комментарий».');
    const studs = await A.students(p[0].group_id, iso);
    const state = await A.lessonState(p[0].group_id, iso, p.map(i => i.id));
    const seen = new Set(), ready = [], rows = [];
    for (const r of parsed) {
      if (r.error) { rows.push({ r, st: r.error, cls: 'err' }); continue; }
      const m = R.matchStudent(r.name, studs);
      if (m.error) { rows.push({ r, st: m.error, cls: 'err' }); continue; }
      if (seen.has(m.id)) { rows.push({ r, st: 'повтор студента в списке', cls: 'err' }); continue; }
      seen.add(m.id); ready.push({ id: m.id, name: m.name, mark: r.mark, comment: r.comment, r });
    }
    const items = new Map(p.map(i => [i.id, i]));
    const spread = R.spreadOverPair(ready, state);
    const todo = [];
    spread.forEach(x => {
      if (x.skip) rows.push({ r: x.r, who: x.name, st: x.skip, cls: 'muted' });
      else {
        const l = items.get(x.lessonId);
        todo.push({ lesson: l, studentId: x.id, name: x.name, mark: x.mark, comment: x.comment, form });
        rows.push({ r: x.r, who: x.name, st: `${x.mark} → урок ${String(l.time[0]).padStart(2, '0')}:${String(l.time[1]).padStart(2, '0')}`, cls: 'ok' });
      }
    });
    rows.sort((a, b) => a.r.line - b.r.line);
    $('tblOut').innerHTML = `<table><tr><th>Строка</th><th>Студент в МЭШ</th><th>Действие</th><th>Комментарий</th></tr>${rows.map(x =>
      `<tr><td>${esc(x.r.name || x.r.text)}</td><td>${esc(x.who || '')}</td><td class="${x.cls}">${esc(x.st)}</td><td>${esc(x.r.comment || '')}</td></tr>`).join('')}</table>`;
    const missing = studs.filter(s => !seen.has(s.id));
    log(`К выставлению: ${todo.length}; ошибок в строках: ${rows.filter(x => x.cls === 'err').length}; пропуск: ${rows.filter(x => x.cls === 'muted').length}.` +
      (missing.length ? ` Нет в таблице: ${missing.length} студ.` : ''), todo.length ? 'ok' : 'warn');
    if (todo.length) plans.tbl = todo;
  });
  $('tblRun').onclick = () => guarded('tbl', async () => {
    const list = plans.tbl; if (!list || !list.length) return;
    if (!confirm(`Выставить ${list.length} оценок на пару ${pairTitle(tblPairs[Number($('tblPair').value)] || [list[0].lesson])}?`)) return;
    await postMarks(list, 'tbl');
  });

  /* ---------- посещаемость ---------- */
  let attPacket, attGroups = [], attEntries = [];
  const lessonTime = lesson => lesson.time.map(n => String(n).padStart(2, '0')).join(':');
  const attendanceLabel = entry => `${entry.group} · ${entry.lessons.map(lessonTime).join(' / ')} · ${entry.subject}`;
  function clearAttendanceReview() {
    plans.att = null;
    $('attRun').disabled = true;
    $('attOut').replaceChildren();
  }
  $('attText').oninput = () => {
    attPacket = null;
    $('attGroup').replaceChildren();
    $('attLesson').replaceChildren();
    $('attInfo').textContent = '';
    clearAttendanceReview();
  };
  $('attGroup').onchange = () => {
    clearAttendanceReview();
    const group = attGroups[Number($('attGroup').value)];
    const matching = attEntries.map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => [entry.group, ...entry.lessons.map(lesson => lesson.group_name)]
        .some(label => R.normGroup(label) === R.normGroup(group)));
    const options = matching.length ? matching : attEntries.map((entry, index) => ({ entry, index }));
    $('attLesson').innerHTML = '<option value="">Выберите группу и предмет</option>' +
      options.map(({ entry, index }) => `<option value="${index}">${esc(attendanceLabel(entry))}</option>`).join('');
    if (matching.length === 1) $('attLesson').value = matching[0].index;
  };
  $('attLesson').onchange = clearAttendanceReview;

  $('attLoad').onclick = () => guarded('att', async () => {
    $('attText').oninput();
    const text = $('attText').value;
    const packet = R.attendanceImport(text);
    if (packet.date > R.moscowToday()) throw new Error('Выберите сегодняшнюю или прошедшую пару.');
    const items = await A.scheduleItems(packet.date, packet.date);
    if ($('attText').value !== text || stopped()) return;
    attEntries = R.attendanceLessons(items, packet);
    if (!attEntries.length) throw new Error('В расписании МЭШ нет ваших занятий в часы выбранной пары.');
    attGroups = [...new Map(packet.rows.map(row => [R.normGroup(row.group), row.group])).values()];
    attPacket = packet;
    $('attInfo').textContent = `${R.ruDate(packet.date)} · ${packet.label} · ${packet.time}`;
    $('attGroup').innerHTML = attGroups.map((group, index) =>
      `<option value="${index}">${esc(group)}</option>`).join('');
    $('attGroup').onchange();
  });

  $('attCheck').onclick = () => guarded('att', async () => {
    clearAttendanceReview();
    const packet = attPacket;
    const groupIndex = $('attGroup').value;
    const lessonIndex = $('attLesson').value;
    const entry = attEntries[Number(lessonIndex)];
    if (!packet || lessonIndex === '' || !entry) throw new Error('Загрузите регистрации и выберите занятия в МЭШ.');
    const groupId = entry.lessons[0].group_id;
    const ids = entry.lessons.map(lesson => lesson.id);
    const rows = packet.rows.filter(row => R.normGroup(row.group) === R.normGroup(attGroups[Number(groupIndex)]));
    const [students, lessons] = await Promise.all([A.students(groupId, packet.date), A.lessonState(groupId, packet.date, ids)]);
    if (attPacket !== packet || $('attGroup').value !== groupIndex || $('attLesson').value !== lessonIndex || stopped()) return;
    const review = R.attendanceReview(rows.map(row => row.name), students, lessons);
    const canWrite = review.matched.size > 0 && entry.lessons.every(lesson => lesson.is_mark_change_allowed !== false);
    const labels = { registered: 'Есть регистрация', graded: 'Есть оценка', absent: 'Отсутствие уже отмечено', review: 'Нет регистрации' };
    $('attOut').innerHTML = `<p class="hint">${esc(attendanceLabel(entry))}. Совпало регистраций: ${review.matched.size} из ${students.length} студентов.</p>` +
      (review.unresolved.length ? `<p class="warn">Проверьте ФИО, которые не удалось сопоставить.</p><ul>${review.unresolved.map(row =>
        `<li>${esc(row.name)} · ${esc(row.error)}</li>`).join('')}</ul>` : '') +
      (!canWrite ? '<p class="warn">Запись недоступна. Проверьте выбранную группу и возможность редактировать занятия.</p>' :
        '<p class="hint">Отметьте только тех, чьё отсутствие вы подтвердили.</p>') +
      '<table><thead><tr><th>Н</th><th>Студент</th><th>Сверка</th></tr></thead><tbody>' +
      review.studentsToReview.map(row => `<tr><td>${canWrite && row.status === 'review'
        ? `<input type="checkbox" data-att-id="${Number(row.id)}" aria-label="Подтвердить отсутствие: ${esc(row.name)}">` : '—'}</td>
        <td>${esc(row.name)}</td><td>${labels[row.status]}</td></tr>`).join('') + '</tbody></table>';
    if (canWrite && review.studentsToReview.some(row => row.status === 'review')) {
      plans.att = { groupId, ids, entry, date: packet.date, students: review.studentsToReview };
    }
  });

  $('attRun').onclick = () => guarded('att', async () => {
    const plan = plans.att;
    if (!plan) return;
    const selected = new Set([...root.querySelectorAll('[data-att-id]:checked')].map(box => Number(box.dataset.attId)));
    const students = plan.students.filter(row => row.status === 'review' && selected.has(Number(row.id)));
    if (!students.length) { log('Выберите студентов, чьё отсутствие подтвердили.', 'warn'); return; }
    if (!confirm(`Поставить «Н» выбранным студентам (${students.length}) за ${R.ruDate(plan.date)}?\n${attendanceLabel(plan.entry)}`)) return;
    const fresh = await A.lessonState(plan.groupId, plan.date, plan.ids);
    if (plans.att !== plan || stopped()) return;
    let saved = 0;
    try {
      for (const student of students) {
        if (fresh.some(lesson => lesson.marked.has(student.id))) continue;
        for (const id of student.lessons) {
          if (stopped()) return;
          if (fresh.find(lesson => lesson.id === id)?.absent.has(student.id)) continue;
          const result = await A.confirmAbsence(plan.groupId, plan.date, id, student.id);
          if (result !== 'confirmed') {
            log(`Статус отметки пока неизвестен: ${student.name}, ${lessonTime(plan.entry.lessons.find(lesson => lesson.id === id))}. Проверьте журнал перед повторной отправкой.`, 'warn');
            return;
          }
          saved++;
        }
      }
    } finally {
      clearAttendanceReview();
      log(`Подтверждено отметок «Н»: ${saved}. Для нового запуска выполните сверку ещё раз.`, saved ? 'ok' : 'warn');
    }
  });

  /* ---------- запуск ---------- */
  const api = {
    version: VERSION,
    show() { host.style.display = ''; if (minimized) $('min').click(); },
    dispose() { host.remove(); delete window[KEY]; },
  };
  window[KEY] = api;
  loadSettings().then(() => {
    $('hwDays').value = settings.hwDays;
    for (const k of ['theoryPct', 'practicePct', 'otherPct', 'theoryForm', 'practiceForm']) $(k).value = settings[k];
    $('rndDate').value = $('tblDate').value = R.moscowToday();
  });
  try { A.me(); log('Готово. Сначала «Проверить» — изменения вносятся только после подтверждения.'); }
  catch (e) { log(e.message, 'err'); }
})();
