/* Доступ к API МЭШ СПО из открытой вкладки school.mos.ru в сеансе преподавателя.
   Токен берётся из cookie сайта и никуда, кроме school.mos.ru, не отправляется. */
(() => {
  'use strict';
  if (globalThis.spoApi) return;
  const BASE = '/api/profeducation/';
  const R = globalThis.spoRules;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const cookie = n => decodeURIComponent((document.cookie.match('(?:^|; )' + n + '=([^;]*)') || [])[1] || '');
  const ls = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const jsonLs = k => { try { return JSON.parse(ls(k)); } catch { return null; } };

  function headers() {
    const token = cookie('aupd_token');
    const profile = ls('MES_API_PROFILE_ID').replace(/"/g, '');
    if (!token || !profile) throw new Error('Нет входа в МЭШ СПО. Войдите под учётной записью преподавателя и обновите страницу.');
    const h = { Authorization: 'Bearer ' + token, 'Profile-Id': profile, 'x-mes-subsystem': 'teacherspow', 'x-mes-hostid': '1', Accept: 'application/json' };
    const year = ls('MES_API_YEAR_ID').replace(/"/g, ''); if (year) h.aid = year;
    const role = ls('current_role_id').replace(/"/g, ''); if (role) h['x-mes-roleid'] = role;
    return h;
  }

  class ApiError extends Error { constructor(status, text, path) { super(`МЭШ ответил ${status} на ${path}: ${String(text).slice(0, 200)}`); this.status = status; } }

  async function call(method, path, body, { tries = 3 } = {}) {
    for (let k = 1; ; k++) {
      let r;
      try {
        const h = headers();
        if (body !== undefined) h['Content-Type'] = 'application/json';
        r = await fetch(BASE + path, { method, headers: h, credentials: 'include',
          cache: method === 'GET' ? 'no-store' : 'default',
          body: body === undefined ? undefined : JSON.stringify(body) });
      } catch (e) {
        if (k >= tries || e.message.startsWith('Нет входа')) throw e;
        await sleep(2000 * k); continue;
      }
      const text = await r.text();
      if (r.status === 401) throw new Error('Сеанс МЭШ истёк: обновите страницу и при необходимости войдите заново.');
      if ((r.status >= 500 || r.status === 429) && k < tries) { await sleep(3000 * k); continue; }
      if (!r.ok) throw new ApiError(r.status, text, path);
      return text ? JSON.parse(text) : null;
    }
  }
  const get = path => call('GET', path);

  /** GET с постраничной выборкой (page/per_page). */
  async function getAll(path, perPage = 300) {
    const out = [];
    for (let page = 1; page < 50; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const part = await get(`${path}${sep}per_page=${perPage}&page=${page}`);
      const arr = Array.isArray(part) ? part : (part && (part.data || part.items)) || [];
      out.push(...arr);
      if (arr.length < perPage) break;
    }
    return out;
  }

  const me = () => {
    const info = jsonLs('profileInfo');
    const id = Number(ls('MES_API_PROFILE_ID').replace(/"/g, '')) || (info && info.id);
    if (!id) throw new Error('Не удалось определить преподавателя: откройте МЭШ СПО под учётной записью преподавателя.');
    return id;
  };
  let yearCache;
  async function yearId() {
    if (yearCache) return yearCache;
    const y = Number(ls('MES_API_YEAR_ID').replace(/"/g, ''));
    if (y) return (yearCache = y);
    const ys = await get('core/teacher/v1/academic_years');
    return (yearCache = (ys.find(x => x.current_year) || ys[ys.length - 1]).id);
  }

  /** Уроки преподавателя за период (включительно), с темами КТП и типами занятий. */
  const scheduleItems = (from, to) =>
    get(`plan/teacher/v1/schedule_items?from=${from}&to=${to}&teacher_id=${me()}&with_group_class_subject_info=true&with_lesson_info=true&with_course_calendar_info=true&with_availability_info=true&per_page=1000`);

  /** Студенты группы, состоящие в ней на дату iso. */
  async function students(groupId, iso) {
    const year = await yearId();
    const list = await getAll(`core/teacher/v1/student_profiles?academic_year_id=${year}&group_ids=${groupId}&with_groups=true&with_deleted=false&with_archived_groups=false&with_transferred=false&with_academic_vacation=false`, 150);
    const toIso = s => s ? `${s.slice(6, 10)}-${s.slice(3, 5)}-${s.slice(0, 2)}` : null;
    return list.filter(s => !s.deleted && (s.groups || []).some(g => g.id === groupId &&
      (!g.begin_date || toIso(g.begin_date) <= iso) && (!g.end_date || toIso(g.end_date) >= iso)))
      .map(s => ({ id: s.id, name: s.user_name || [s.last_name, s.first_name, s.middle_name].filter(Boolean).join(' ') }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  /** Отсутствия («н» и др.) и оценки по урокам группы за дату. */
  async function lessonState(groupId, iso, lessonIds) {
    const year = await yearId();
    const att = await getAll(`core/teacher/v1/attendances?group_ids=${groupId}&academic_year_id=${year}&start_at=${iso}&stop_at=${iso}`, 1000);
    const marks = await getAll(`core/teacher/v1/marks?schedule_lesson_ids=${lessonIds.join(',')}`, 300);
    return lessonIds.map(id => ({
      id,
      absent: new Set(att.filter(a => Number(a.schedule_lesson_id) === Number(id)).map(a => Number(a.student_profile_id))),
      marked: new Set(marks.filter(m => m.schedule_lesson_id === id && !m.deleted_by).map(m => m.student_profile_id)),
    }));
  }

  let lessonTypesCache;
  const lessonTypes = async () => lessonTypesCache || (lessonTypesCache = await get('plan/teacher/v1/lesson_types'));

  /** Формы контроля с 5-балльной шкалой для дисциплины. */
  async function controlForms(subjectId) {
    const year = await yearId();
    const list = await get(`core/teacher/v1/control_forms?academic_year_id=${year}&subject_id=${subjectId}&with_grade_system=true&with_deleted=false&page=1&per_page=1000`);
    return (list || []).filter(c => c.grade_system && (c.grade_system.type === 'five' || /5-балл/.test(c.grade_system.name || '')))
      .map(c => ({ id: c.id, name: c.name, gradeSystemId: c.grade_system.id }));
  }

  /** Поставить оценку (как кнопка журнала). Возвращает созданную запись. */
  const postMark = ({ lesson, studentId, form, mark, comment }) => call('POST', 'core/teacher/v1/marks', {
    comment: comment || '', is_exam: false, is_criterion: false, is_point: false, point_date: null,
    schedule_lesson_id: lesson.id, student_profile_id: studentId, teacher_id: me(), control_form_id: form.id, weight: 1,
    theme_frame_integration_id: lesson.topic_theme_frame_integration_id || null, course_lesson_topic_id: null,
    grade_origins: [{ grade_origin: String(mark), grade_system_id: form.gradeSystemId }], grade_system_type: false,
  }, { tries: 1 });                                             // запись не повторяем автоматически — без дублей
  const deleteMark = id => call('DELETE', `core/teacher/v1/marks/${id}`, undefined, { tries: 1 });
  // Тот же запрос, который отправляет журнал МЭШ СПО при выборе «Н».
  const postAbsence = (lessonId, studentId) => call('POST', 'core/teacher/v1/attendances', {
    absence_reason_id: 2, schedule_lesson_id: Number(lessonId),
    student_profile_id: studentId, teacher_id: me(),
  }, { tries: 1 });

  const absenceRequests = new Map();

  async function confirmAbsence(groupId, iso, lessonId, studentId) {
    const key = `${groupId}/${lessonId}/${studentId}`;
    if (absenceRequests.get(key) === 'confirmed') return 'confirmed';
    if (!absenceRequests.has(key)) {
      absenceRequests.set(key, 'pending');
      try {
        const result = await postAbsence(lessonId, studentId);
        const row = result?.data ?? result;
        if (Number(row?.id) > 0 &&
            (row.schedule_lesson_id == null || Number(row.schedule_lesson_id) === Number(lessonId)) &&
            (row.student_profile_id == null || Number(row.student_profile_id) === Number(studentId))) {
          absenceRequests.set(key, 'confirmed');
          return 'confirmed';
        }
      } catch (error) {
        if (error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status)) {
          absenceRequests.delete(key);
          throw error;
        }
      }
    }
    for (const delay of [0, 750, 1500, 2500]) {
      if (delay) await sleep(delay);
      try {
        const [checked] = await lessonState(groupId, iso, [lessonId]);
        if (checked.absent.has(Number(studentId))) {
          absenceRequests.set(key, 'confirmed');
          return 'confirmed';
        }
      } catch (error) {
        if (error.status === 403 || error.message.startsWith('Сеанс МЭШ')) break;
      }
    }
    return 'pending';
  }

  /* ---------- без ДЗ ---------- */
  const homeworkAbsences = (groupId, from, to) =>
    getAll(`core/teacher/v1/homework_absences?group_id=${groupId}&begin_date=${R.ruDate(from)}&end_date=${R.ruDate(to)}`, 100);
  async function homeworkPresence(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 10) {
      const r = await get(`core/teacher/v1/homework_presence?lesson_schedule_item_ids=${ids.slice(i, i + 10).join(',')}`);
      out.push(...(Array.isArray(r) ? r : (r && r.data) || []));
    }
    return out;
  }
  const postHomeworkAbsence = (groupId, iso) =>
    call('POST', 'core/teacher/v1/homework_absences', { group_id: groupId, date: R.ruDate(iso), created_by: me() }, { tries: 1 });

  /* ---------- КТП ---------- */
  async function teacherGroupIds() {
    const p = await get(`core/teacher/v1/teacher_profiles/${me()}?with_assigned_groups=true&with_replacement_groups=true`);
    return [...new Set([...(p.assigned_group_ids || []), ...(p.group_ids || [])])];
  }
  async function calendarPlans() {
    const year = await yearId(), ids = await teacherGroupIds();
    const out = [];
    for (let i = 0; i < ids.length; i += 40) {
      const part = await get(`plan/teacher/v1/calendar_plans?academic_year_id=${year}&group_id=${ids.slice(i, i + 40).join(',')}&for_metagroup=false`);
      out.push(...(Array.isArray(part) ? part : (part && part.data) || []));
    }
    return out;
  }
  const calendarPlan = id => get(`plan/teacher/v1/calendar_plans/${id}`);
  const groupSchedule = async groupId => get(`plan/teacher/v1/schedule_items?academic_year_id=${await yearId()}&group_id=${groupId}&per_page=1000`);
  const recalcPlan = id => call('POST', `plan/teacher/v1/calendar_plans/${id}/recalc?ignore_IA=true`, undefined, { tries: 1 });
  const lessonPlan = id => get(`plan/teacher/v1/lesson_plans/${id}`);

  globalThis.spoApi = { call, get, getAll, me, yearId, scheduleItems, students, lessonState, lessonTypes, controlForms, postMark, deleteMark, confirmAbsence,
    homeworkAbsences, homeworkPresence, postHomeworkAbsence, calendarPlans, calendarPlan, groupSchedule, recalcPlan, lessonPlan, sleep };
})();
