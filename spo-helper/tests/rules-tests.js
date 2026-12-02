/* Проверки правил: выполнить в любой странице после rules.js (см. tests/README.txt). Возвращает список ошибок. */
async () => {
  const R = globalThis.spoRules, fails = [];
  const eq = (name, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${name}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };

  eq('range', R.homeworkRange('2026-11-08', 14), { from: '2026-11-09', to: '2026-11-22' });
  eq('range month', R.homeworkRange('2026-11-25', 14), { from: '2026-11-26', to: '2026-12-09' });
  eq('moscow', R.moscowToday(new Date('2026-11-12T22:30:00Z')), '2026-11-13');

  const it = (id, g, t, d = [2026, 11, 11]) => ({ id, group_id: g, date: d, time: t, cancelled: false });
  const ps = R.pairs([it(1, 5, [16, 30]), it(2, 5, [17, 35]), it(3, 6, [8, 20]), it(4, 6, [9, 5]), it(5, 6, [12, 10]), it(6, 7, [10, 0])]);
  eq('pairs', ps.map(p => p.map(i => i.id)), [[3, 4], [6], [5], [1, 2]]);

  // детерминированный «случай»
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const studs = Array.from({ length: 20 }, (_, i) => i + 1);
  const L = (id, absent = [], marked = []) => ({ id, absent: new Set(absent), marked: new Set(marked) });
  let r = R.randomMarks(studs, [L(101, [1, 2]), L(102, [1, 2])], 100, rnd);
  eq('100% present', [r.present, r.target, r.add.length], [18, 18, 18]);
  eq('100% balanced', [r.add.filter(a => a.lessonId === 101).length, r.add.filter(a => a.lessonId === 102).length], [9, 9]);
  eq('no absent', r.add.some(a => a.studentId <= 2), false);
  eq('unique', new Set(r.add.map(a => a.studentId)).size, r.add.length);
  r = R.randomMarks(studs, [L(101, [], [3, 4, 5]), L(102, [], [6])], 30, rnd);
  eq('30% counts existing', [r.target, r.already, r.add.length], [6, 4, 2]);
  eq('30% balances to lesson 102', r.add.every(a => a.lessonId === 102), true);
  r = R.randomMarks(studs, [L(101, [7]), L(102, [8])], 100, rnd);
  eq('half-present goes to other lesson', [r.add.find(a => a.studentId === 7).lessonId, r.add.find(a => a.studentId === 8).lessonId], [102, 101]);
  r = R.randomMarks(studs, [L(101, studs)], 30, rnd);
  eq('all absent', [r.present, r.add.length], [0, 0]);

  const rows = R.parseMarksText('ФИО\tОценка\tКомментарий\n1. Иванов Иван Иванович\t5\tПЗ №3\nПетрова Анна;4;ПЗ №3. Нет вывода\nСидоров П.С. 3\nКто-то без оценки\n');
  eq('parse', rows.map(x => x.error ? 'E:' + x.error : [x.name, x.mark, x.comment]), [['Иванов Иван Иванович', '5', 'ПЗ №3'], ['Петрова Анна', '4', 'ПЗ №3. Нет вывода'], ['Сидоров П.С', '3', ''], 'E:нет оценки 2–5']);

  const S = [{ id: 1, name: 'Иванов Иван Иванович' }, { id: 2, name: 'Иванов Пётр Сергеевич' }, { id: 3, name: 'Петрова Анна Олеговна' }, { id: 4, name: 'Сидоров Павел Семёнович' }];
  eq('match full', R.matchStudent('иванов иван иванович', S).id, 1);
  eq('match two words', R.matchStudent('Петрова Анна', S).id, 3);
  eq('match initials', R.matchStudent('Сидоров П.С', S).id, 4);
  eq('match ё', R.matchStudent('Иванов Петр', S).id, 2);
  eq('match ambiguous', !!R.matchStudent('Иванов', S).error, true);
  eq('match surname', R.matchStudent('Петрова', S).id, 3);
  eq('match none', R.matchStudent('Смирнов Олег', S).error, 'нет в группе');

  const sp = R.spreadOverPair([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], [L(101, [4], [1]), L(102, [4])]);
  eq('spread', sp.map(x => x.skip || x.lessonId), ['уже есть оценка за эту пару', 102, 101, 'отсутствовал (н)']);
  return fails.length ? fails : 'OK: все проверки правил пройдены';
}
