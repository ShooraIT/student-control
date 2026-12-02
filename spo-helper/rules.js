/* Чистые правила «Помощника преподавателя СПО»: даты, пары, случайный выбор, сопоставление ФИО.
   Без обращений к МЭШ — проверяются отдельно (tests.html). */
(() => {
  'use strict';
  const pad = n => String(n).padStart(2, '0');

  /** Сегодняшняя дата по Москве: 'ГГГГ-ММ-ДД'. */
  function moscowToday(now = new Date()) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const g = t => p.find(x => x.type === t).value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  }
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const isoOf = arr => `${arr[0]}-${pad(arr[1])}-${pad(arr[2])}`;          // [2026,11,13] -> '2026-11-13'
  const ruDate = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;   // -> '13.11.2026'
  const short = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
  const minutes = t => t[0] * 60 + t[1];

  /** Период «без ДЗ»: с завтрашнего дня на days календарных дней (включительно). */
  function homeworkRange(today = moscowToday(), days = 14) {
    return { from: addDays(today, 1), to: addDays(today, days) };
  }

  /** Разбить уроки (schedule_items) на пары: соседние уроки одной группы в один день,
      второй начинается не позже чем через 75 минут после первого. */
  function pairs(items) {
    const list = items.filter(i => !i.cancelled).slice().sort((a, b) =>
      a.group_id - b.group_id || isoOf(a.date).localeCompare(isoOf(b.date)) || minutes(a.time) - minutes(b.time));
    const out = [];
    for (let k = 0; k < list.length; k++) {
      const a = list[k], b = list[k + 1];
      const sameSlot = b && b.group_id === a.group_id && isoOf(b.date) === isoOf(a.date) && minutes(b.time) - minutes(a.time) <= 75;
      if (sameSlot) { out.push([a, b]); k++; } else out.push([a]);
    }
    return out.sort((x, y) => minutes(x[0].time) - minutes(y[0].time));
  }

  function shuffle(arr, random = Math.random) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /** Случайные оценки на пару.
      students: [id]; lessons: [{id, absent:Set(id), marked:Set(id)}] (1 или 2 урока пары);
      percent: доля присутствовавших на паре, у которых должна быть оценка (уже стоящие засчитываются).
      Возвращает {present, target, already, add:[{lessonId, studentId}]}. Каждому студенту — не больше одной оценки за пару,
      новые оценки распределяются так, чтобы на уроках пары оценок было поровну. */
  function randomMarks(students, lessons, percent, random = Math.random) {
    const presentAt = s => lessons.filter(l => !l.absent.has(s));
    const present = students.filter(s => presentAt(s).length);
    const already = new Set(present.filter(s => lessons.some(l => l.marked.has(s))));
    const target = Math.min(present.length, Math.ceil(present.length * percent / 100 - 1e-9));
    const need = Math.max(0, target - already.size);
    const count = new Map(lessons.map(l => [l.id, students.filter(s => l.marked.has(s)).length]));
    const add = [];
    const chosen = shuffle(present.filter(s => !already.has(s)), random).slice(0, need)
      // сначала те, кто был только на одном уроке пары: у них нет выбора урока
      .sort((a, b) => presentAt(a).length - presentAt(b).length);
    for (const s of chosen) {
      const opts = presentAt(s).sort((x, y) => count.get(x.id) - count.get(y.id) || random() - 0.5);
      const l = opts[0];
      count.set(l.id, count.get(l.id) + 1);
      add.push({ lessonId: l.id, studentId: s });
    }
    return { present: present.length, target, already: already.size, add };
  }

  /* ---------- ФИО ---------- */
  const normName = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я\s-]/g, ' ').replace(/\s+/g, ' ').trim();

  /** Строки из Excel/текста -> [{line, name, mark, comment}] или {line, error}. */
  function parseMarksText(text) {
    const out = [];
    String(text || '').split(/\r?\n/).forEach((raw, idx) => {
      const line = raw.replace(/ /g, ' ').trim();
      if (!line) return;
      if (/^(фио|ф\.и\.о|студент|обучающийся|№|n\b)/i.test(line) && !/\s[2-5](\s|$)/.test(line.replace(/\t/g, ' '))) return;   // заголовок
      let name, mark, comment = '';
      if (raw.includes('\t')) {
        const cols = raw.split('\t').map(c => c.trim());
        const mi = cols.findIndex((c, i) => i > 0 && /^[2-5]$/.test(c));
        if (mi < 0) { out.push({ line: idx + 1, text: line, error: 'нет оценки 2–5' }); return; }
        name = cols.slice(0, mi).filter(Boolean).join(' '); mark = cols[mi]; comment = cols.slice(mi + 1).filter(Boolean).join(' ');
      } else {
        const m = line.match(/^(.*?[^\s;,.])[\s;,.]+([2-5])(?:[\s;,.]+(.*))?$/);
        if (!m) { out.push({ line: idx + 1, text: line, error: 'нет оценки 2–5' }); return; }
        [, name, mark, comment = ''] = m;
      }
      if (/^(фио|студент|обучающийся|№)/i.test(name)) return;              // строка заголовка
      name = name.replace(/^\d+[.)]?\s*/, '');                             // номер по списку
      out.push({ line: idx + 1, text: line, name: name.trim(), mark, comment: comment.trim() });
    });
    return out;
  }

  /** Найти студента по ФИО. students: [{id, name}] (name — полное ФИО).
      Возвращает {id} или {error}. Допускается «Фамилия Имя», «Фамилия И.О.», только фамилия (если она уникальна). */
  function matchStudent(name, students) {
    const q = normName(name).split(' ').filter(Boolean);
    if (!q.length) return { error: 'пустое ФИО' };
    const cands = students.map(s => ({ s, w: normName(s.name).split(' ') }));
    const tests = [
      c => q.length === c.w.length && q.every((x, i) => x === c.w[i]),
      c => q.length >= 2 && q.every((x, i) => c.w[i] === x),
      c => q.length >= 2 && c.w[0] === q[0] && q.slice(1).every((x, i) => c.w[i + 1] && c.w[i + 1].startsWith(x.replace(/\s/g, ''))),
      c => q.length === 1 && c.w[0] === q[0],
    ];
    for (const t of tests) {
      const hit = cands.filter(t);
      if (hit.length === 1) return { id: hit[0].s.id, name: hit[0].s.name };
      if (hit.length > 1) return { error: 'несколько студентов: ' + hit.map(h => h.s.name).join(', ') };
    }
    return { error: 'нет в группе' };
  }

  /** Раскладка оценок из таблицы на уроки пары: поровну, с учётом «н» и уже стоящих оценок. */
  function spreadOverPair(rows, lessons) {
    const count = new Map(lessons.map(l => [l.id, l.marked.size]));
    return rows.map(r => {
      if (lessons.some(l => l.marked.has(r.id))) return Object.assign({}, r, { skip: 'уже есть оценка за эту пару' });
      const opts = lessons.filter(l => !l.absent.has(r.id)).sort((x, y) => count.get(x.id) - count.get(y.id));
      if (!opts.length) return Object.assign({}, r, { skip: 'отсутствовал (н)' });
      count.set(opts[0].id, count.get(opts[0].id) + 1);
      return Object.assign({}, r, { lessonId: opts[0].id });
    });
  }

  function attendanceImport(text) {
    let packet;
    try { packet = JSON.parse(text); } catch {}
    const date = packet?.date;
    const dateParsed = new Date(date + 'T12:00:00Z');
    const slots = typeof packet?.time === 'string' ? packet.time.split(', ').map(slot =>
      slot.match(/^([01]\d|2[0-3]):([0-5]\d)–([01]\d|2[0-3]):([0-5]\d)$/)) : [];
    if (packet?.type !== 'pc-monitor-attendance-v1' || typeof packet.label !== 'string'
        || typeof date !== 'string' || !Number.isFinite(+dateParsed) || dateParsed.toISOString().slice(0, 10) !== date
        || !slots.length || slots.some(s => !s) || !Array.isArray(packet.rows) || !packet.rows.length
        || packet.rows.some(row => typeof row?.name !== 'string' || !row.name.trim()
          || typeof row.group !== 'string' || !row.group.trim())) {
      throw new Error('Скопируйте регистрации конкретной пары кнопкой «Копировать для МЭШ».');
    }
    const windows = slots.map(s => [minutes([+s[1], +s[2]]), minutes([+s[3], +s[4]])]);
    if (windows.some(([start, end]) => end <= start)) throw new Error('Проверьте время пары.');
    return { ...packet, windows };
  }

  const normGroup = value => String(value || '').toUpperCase().replace(/Ё/g, 'Е').replace(/[^A-ZА-Я0-9]/g, '');

  function attendanceLessons(items, packet) {
    const grouped = new Map();
    for (const lesson of items) {
      if (lesson.cancelled || !lesson.id || !lesson.group_id || !Array.isArray(lesson.date)
          || !Array.isArray(lesson.time) || isoOf(lesson.date) !== packet.date) continue;
      const time = minutes(lesson.time);
      if (!packet.windows.some(([start, end]) => start <= time && time < end)) continue;
      const group = lesson.class_unit_name || lesson.group_name || String(lesson.group_id);
      const subject = lesson.subject_name || '';
      const key = JSON.stringify([lesson.group_id, lesson.subject_id, subject]);
      if (!grouped.has(key)) grouped.set(key, { group, subject, lessons: [] });
      const entry = grouped.get(key);
      if (!entry.lessons.some(x => x.id === lesson.id)) entry.lessons.push(lesson);
    }
    return [...grouped.values()].map(entry => ({ ...entry,
      lessons: entry.lessons.sort((a, b) => minutes(a.time) - minutes(b.time)),
    }));
  }

  function attendanceReview(registrations, students, lessons) {
    const matched = new Set(), unresolved = [];
    for (const name of new Map(registrations.map(name => [normName(name), name])).values()) {
      const result = matchStudent(name, students);
      if (result.error) unresolved.push({ name, error: result.error });
      else matched.add(result.id);
    }
    const studentsToReview = students.map(student => {
      if (matched.has(student.id)) return { ...student, status: 'registered', lessons: [] };
      if (lessons.some(lesson => lesson.marked.has(student.id))) return { ...student, status: 'graded', lessons: [] };
      const unmarked = lessons.filter(lesson => !lesson.absent.has(student.id)).map(lesson => lesson.id);
      return { ...student, status: unmarked.length ? 'review' : 'absent', lessons: unmarked };
    });
    return { matched, unresolved, studentsToReview };
  }

  globalThis.spoRules = { moscowToday, addDays, isoOf, ruDate, short, homeworkRange, pairs, shuffle, randomMarks, normName, parseMarksText, matchStudent, spreadOverPair, attendanceImport, normGroup, attendanceLessons, attendanceReview };
})();
