import writeExcelFile from 'write-excel-file/browser';
import { db, type Member, type Rule } from '../db';
import { attendanceRate, memberAttendance } from './attendance';
import { due, isPaid } from './billing';
import { WEEKDAYS, currentMonth, fullDate, monthName, todayISO } from './dates';
import { saveFile } from './backup';
import { isActiveOn, membershipOn } from './schedule';

type Cell = string | number | null;
const STATUS: Record<Member['status'], string> = { active: 'פעיל/ה', frozen: 'מוקפא/ת', left: 'עזב/ה' };
const METHOD: Record<string, string> = { cash: 'מזומן', bit: 'ביט / פייבוקס', transfer: 'העברה', card: 'אשראי', other: 'אחר' };
const PLAN: Record<string, string> = { perSession: 'לפי אימון', monthly: 'מנוי חודשי', punch: 'כרטיסייה' };

const slotText = (rules: Pick<Rule, 'weekday' | 'start' | 'end'>[]) =>
  rules
    .slice()
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))
    .map((r) => `${WEEKDAYS[r.weekday]} ${r.start}–${r.end}`)
    .join(', ');

/** Everything in the app as one Excel file (a tab per subject), right-to-left. */
export async function exportExcel(): Promise<boolean> {
  const today = todayISO();
  const [members, groups, memberships, rules, sessions, attendance, charges, payments] = await Promise.all([
    db.members.toArray(),
    db.groups.toArray(),
    db.memberships.toArray(),
    db.rules.toArray(),
    db.sessions.toArray(),
    db.attendance.toArray(),
    db.charges.toArray(),
    db.payments.toArray(),
  ]);
  members.sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const memberName = new Map(members.map((m) => [m.id!, m.name]));
  const groupName = new Map(groups.map((g) => [g.id!, g.name]));
  const activeRule = (r: Rule) => r.from <= today && (!r.until || r.until >= today);

  // ------------------------------------------------ members
  const monthFirst = `${currentMonth()}-01`;
  const memberRows: Cell[][] = [];
  for (const m of members) {
    const ms = memberships.filter((x) => x.memberId === m.id && membershipOn(x, today));
    const mc = charges.filter((c) => c.memberId === m.id);
    const owed = mc.reduce((n, c) => n + due(c), 0);
    const rate = attendanceRate(await memberAttendance(m.id!, monthFirst, today));
    const personalRules = rules.filter((r) => r.kind === 'personal' && r.memberId === m.id && activeRule(r));
    memberRows.push([
      m.name,
      m.phone,
      fullDate(m.startDate),
      STATUS[m.status],
      ms.map((x) => groupName.get(x.groupId) ?? '').filter(Boolean).join(', '),
      m.personal ? `${PLAN[m.personal.type]}${m.personal.type === 'punch' ? ` (${m.personal.punchSize})` : ''}` : '',
      m.personal && m.personal.type !== 'punch' ? m.personal.price : null,
      slotText(personalRules),
      m.nutrition ? 'כן' : '',
      owed || null,
      m.credit || null,
      m.lastSeen ? fullDate(m.lastSeen) : '',
      rate.held ? `${rate.came} מתוך ${rate.held}` : '',
      rate.rate != null ? rate.rate / 100 : null,
      m.note,
    ]);
  }

  // ------------------------------------------------ groups
  const groupRows: Cell[][] = groups
    .slice()
    .sort((a, b) => a.archived - b.archived || a.name.localeCompare(b.name, 'he'))
    .map((g) => {
      const inGroup = memberships.filter((x) => x.groupId === g.id && membershipOn(x, today)).map((x) => memberName.get(x.memberId) ?? '');
      return [
        g.name,
        g.price,
        slotText(rules.filter((r) => r.groupId === g.id && activeRule(r))),
        inGroup.length,
        inGroup.sort((a, b) => a.localeCompare(b, 'he')).join(', '),
        g.archived ? 'סגורה' : 'פעילה',
        g.note,
      ];
    });

  // ------------------------------------------------ payments
  const chargeRows: Cell[][] = charges
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.month.localeCompare(a.month) || (memberName.get(a.memberId) ?? '').localeCompare(memberName.get(b.memberId) ?? '', 'he'))
    .map((c) => [
      memberName.get(c.memberId) ?? 'נמחק',
      `${monthName(c.month)} ${c.month.slice(0, 4)}`,
      c.label,
      c.amount,
      isPaid(c) ? 'שולם' : c.part ? 'חלקי' : 'לא שולם',
      c.paidAt ? fullDate(c.paidAt) : '',
      due(c) || null,
    ]);
  const receivedRows: Cell[][] = payments
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((p) => [memberName.get(p.memberId) ?? 'נמחק', fullDate(p.date), p.amount, METHOD[p.method] ?? '', p.note || null]);

  // ------------------------------------------------ attendance (every marked session)
  const sessionById = new Map(sessions.map((s) => [s.id!, s]));
  const memberById = new Map(members.map((m) => [m.id!, m]));
  const attRows: Cell[][] = attendance
    .map((a) => ({ a, s: sessionById.get(a.sessionId) }))
    .filter(({ s }) => s && s.status === 'ok')
    .sort((x, y) => y.s!.date.localeCompare(x.s!.date) || x.s!.start.localeCompare(y.s!.start))
    .map(({ a, s }) => [
      fullDate(s!.date),
      WEEKDAYS[new Date(`${s!.date}T12:00`).getDay()],
      s!.start,
      s!.kind === 'group' ? (groupName.get(s!.groupId!) ?? 'קבוצה') : s!.trial ? 'אימון ניסיון' : 'אימון אישי',
      memberName.get(a.memberId) ?? 'נמחק',
      a.present ? 'הגיע/ה' : memberById.get(a.memberId) && !isActiveOn(memberById.get(a.memberId)!, s!.date) ? 'לא פעיל/ה' : 'לא הגיע/ה',
    ]);

  const head = (titles: string[]) => titles.map((value) => ({ value, fontWeight: 'bold' as const }));
  const sheet = (name: string, titles: string[], rows: Cell[][], widths: number[]) => ({
    sheet: name,
    data: [head(titles), ...rows.map((r) => r.map((v, i) => (v === null ? null : { value: v, ...(titles[i].startsWith('אחוז') ? { format: '0%' } : {}) })))],
    columns: widths.map((width) => ({ width })),
    rightToLeft: true,
    stickyRowsCount: 1,
  });

  const blob = await writeExcelFile([
    sheet('מתאמנים', ['שם', 'טלפון', 'התחיל/ה', 'מצב', 'קבוצות', 'אימון אישי', 'מחיר אישי', 'זמנים אישיים', 'תזונה', 'נשאר לתשלום', 'שולם מראש', 'הגיע/ה לאחרונה', 'אימונים החודש', 'אחוז הגעה החודש', 'הערה'], memberRows, [20, 14, 11, 10, 26, 14, 11, 24, 7, 13, 9, 14, 14, 15, 24]),
    sheet('קבוצות', ['קבוצה', 'מחיר חודשי', 'ימים ושעות', 'מספר מתאמנים', 'מתאמנים', 'מצב', 'הערה'], groupRows, [20, 12, 34, 13, 60, 9, 24]),
    sheet('תשלומים', ['מתאמן', 'חודש', 'פריט', 'סכום', 'מצב', 'שולם בתאריך', 'נשאר'], chargeRows, [20, 14, 30, 10, 10, 13, 10]),
    sheet('סכומים שהתקבלו', ['מתאמן', 'תאריך', 'סכום', 'אופן תשלום', 'עבור'], receivedRows, [20, 12, 10, 14, 34]),
    sheet('נוכחות', ['תאריך', 'יום', 'שעה', 'אימון', 'מתאמן', 'הגיע/ה'], attRows, [11, 9, 7, 22, 20, 11]),
  ] as never).toBlob();

  const file = new File([blob], `המתאמנים-שלי-${today}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  return saveFile(file, 'המתאמנים שלי — אקסל');
}
