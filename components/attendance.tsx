'use client'
import { ChevronLeft, ChevronRight, Coffee, FileText, HandCoins, LogIn, LogOut, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { BASIS_LABEL, hours, STATUS_LABEL, STATUSES, type DayStatus, type PayBasis } from '@/lib/attendance'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { ROLE_LABEL } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { PaymentForm, PaymentHistory } from './payments'
import { Button, buttonVariants } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th, type Tone } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Toggle } from './ui/form'
import { useUser } from './user'

type Tab = 'today' | 'month' | 'people' | 'shifts' | 'pay'
type People = OutputOf<'employees.list'>
type Employee = People['employees'][number]
type Sheet = OutputOf<'attendance.month'>[number]
type Cell = Sheet['cells'][number]
type Row = OutputOf<'payroll.month'>[number]
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const short = (min: number) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}` : '')

export function AttendancePage({ today, cloud }: { today: string; cloud: boolean }) {
  const user = useUser()
  const [tab, setTab] = useState<Tab>('today')
  const [month, setMonth] = useState(today.slice(0, 7))
  const people = useAction('employees.list', {}, 60_000)
  const move = (n: number) => {
    const d = new Date(`${month}-15T00:00:00Z`)
    d.setUTCMonth(d.getUTCMonth() + n)
    setMonth(d.toISOString().slice(0, 7))
  }
  if (!people.data) return people.error ? <Empty title="Could not load">{people.error}</Empty> : <Loading />
  const none = !people.data.employees.length
  return (
    <>
      <PageHead title="Attendance and pay">
        {(tab === 'month' || tab === 'pay') && <span className="flex items-center gap-1"><Button size="icon" variant="outline" aria-label="Month before" onClick={() => move(-1)}><ChevronLeft /></Button><Input type="month" aria-label="Month" className="w-44" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /><Button size="icon" variant="outline" aria-label="Next month" onClick={() => move(1)}><ChevronRight /></Button></span>}
      </PageHead>
      <Segmented label="Section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={setTab} options={[{ value: 'today', label: 'Today' }, { value: 'month', label: 'Month' }, { value: 'people', label: 'Employees' }, { value: 'shifts', label: 'Shifts and holidays' }, ...(can(user, 'payroll') ? [{ value: 'pay' as const, label: 'Payroll' }] : [])]} />
      {none && tab !== 'people' && tab !== 'shifts' ? <Card><Empty title="No employees yet">Add the people who work here first.<Button className="mt-4" onClick={() => setTab('people')}>Go to employees</Button></Empty></Card> : (
        <>
          {tab === 'today' && <Today cloud={cloud} />}
          {tab === 'month' && <Month month={month} today={today} people={people.data} cloud={cloud} />}
          {tab === 'people' && <Employees data={people.data} today={today} cloud={cloud} reload={() => void people.reload()} />}
          {tab === 'shifts' && <Shifts data={people.data} cloud={cloud} reload={() => void people.reload()} />}
          {tab === 'pay' && <Payroll key={month} month={month} today={today} cloud={cloud} />}
        </>
      )}
    </>
  )
}

const STATE: Record<string, [string, Tone]> = {
  working: ['Working', 'good'], break: ['On a break', 'warn'], left: ['Finished', 'blue'], missing: ['Not here', 'neutral'], present: ['Present', 'good'], half: ['Half day', 'warn'], absent: ['Absent', 'bad'],
  leave_paid: ['Paid leave', 'lavender'], leave_unpaid: ['Unpaid leave', 'lavender'], holiday: ['Holiday', 'neutral'], off: ['Day off', 'neutral'],
}
function Today({ cloud }: { cloud: boolean }) {
  const { data, error, reload } = useAction('attendance.today', {}, 30_000)
  const { busy, submit } = useSubmit()
  if (!data) return error ? <Card><Empty title="Could not load">{error}</Empty></Card> : <Loading />
  const t = data.totals
  const act = (employeeId: number, what: 'in' | 'out' | 'break' | 'resume') => submit(() => call('attendance.clock', { employeeId, what }), { in: 'Checked in', out: 'Checked out', break: 'Break started', resume: 'Back at work' }[what]).then(reload)
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{([['Present', t.present], ['Not here', t.absent], ['Late', t.late], ['Working now', t.working], ['Hours so far', short(t.worked) || '0:00'], ['Attendance', t.percent === null ? '-' : `${t.percent}%`]] as const).map(([l, v]) => <div key={l} className="rounded-card bg-background p-5"><dt className="text-sm text-muted-foreground">{l}</dt><dd className="num text-3xl font-extrabold">{v}</dd></div>)}</dl>
      {data.holiday && <p className="rounded-2xl bg-blue-soft px-4 py-3 text-blue">Today is a holiday: {data.holiday}</p>}
      <Card className="p-2"><ul className="divide-y">{data.rows.map((r) => {
        const [label, tone] = r.due ? (['Late, not here', 'bad'] as const) : STATE[r.state]
        const here = r.state === 'working' || r.state === 'break'
        return (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-lavender-soft font-bold text-[#4c3ab8]">{r.name.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-40 flex-1"><b className="block">{r.name}</b><span className="text-sm text-muted-foreground">{[r.designation, r.shift].filter(Boolean).join(', ')}</span></span>
            <span className="num min-w-40 text-sm">{r.checkIn && <>{r.checkIn} to {r.checkOut || 'now'}, <b>{short(r.worked) || '0:00'} h</b></>}<span className="block text-xs">{r.late > 0 && <span className="text-danger">{r.late} min late </span>}{r.early > 0 && <span className="text-warning">left {r.early} min early </span>}{r.overtime > 0 && <span className="text-green-ink">{r.overtime} min overtime</span>}</span></span>
            <Badge tone={tone}>{label}</Badge>
            {!cloud && <span className="flex gap-2 max-sm:w-full">
              {here ? <>
                <Button size="sm" variant="outline" className="max-sm:flex-1" disabled={busy} onClick={() => act(r.id, r.state === 'break' ? 'resume' : 'break')}>{r.state === 'break' ? <><Play /> End break</> : <><Coffee /> Break</>}</Button>
                <Button size="sm" className="max-sm:flex-1" disabled={busy} onClick={() => act(r.id, 'out')}><LogOut /> Check out</Button>
              </> : r.state !== 'left' && <Button size="sm" className="max-sm:flex-1" disabled={busy} onClick={() => act(r.id, 'in')}><LogIn /> Check in</Button>}
            </span>}
          </li>
        )
      })}</ul></Card>
    </div>
  )
}

/** Letters as well as colours, so the grid reads without them. */
const CELL: Record<Cell['status'], [string, string]> = {
  present: ['P', 'bg-green-soft text-green-ink'], half: ['½', 'bg-warning-soft text-warning'], absent: ['A', 'bg-danger-soft text-danger'], leave_paid: ['L', 'bg-lavender-soft text-[#4c3ab8]'], leave_unpaid: ['U', 'bg-lavender-soft text-[#4c3ab8]'],
  holiday: ['H', 'bg-blue-soft text-blue'], off: ['O', 'bg-muted text-muted-foreground'], unmarked: ['?', 'border border-dashed border-orange text-orange'], coming: ['', 'bg-muted/50'], away: ['', ''],
}
function Month({ month, today, people, cloud }: { month: string; today: string; people: People; cloud: boolean }) {
  const { data, error, reload } = useAction('attendance.month', { month }, 60_000)
  const [edit, setEdit] = useState<{ who: Sheet; cell: Cell } | null>(null)
  const { busy, submit } = useSubmit()
  if (!data) return error ? <Card><Empty title="Could not load">{error}</Empty></Card> : <Loading />
  if (!data.length) return <Card><Empty title="Nobody worked here in that month" /></Card>
  const open = data.filter((s) => s.totals.unmarked)
  const fill = (s: Sheet, status: 'present' | 'absent') => submit(() => call('attendance.fill', { employeeId: s.id, month, status }), 'Days marked').then(reload)
  return (
    <div className="space-y-3">
      {!cloud && open.length > 0 && (
        <Card><CardTitle title="Days nobody marked" hint="They are not paid until someone says what happened. People paid by the hour also need the times, so mark their days one by one." />
          <ul className="space-y-2 text-sm">{open.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-2"><span className="flex-1"><b>{s.name}</b>, {s.totals.unmarked} {s.totals.unmarked === 1 ? 'day' : 'days'}</span><Button size="sm" variant="outline" disabled={busy} onClick={() => fill(s, 'present')}>All present</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => fill(s, 'absent')}>All absent</Button></li>)}</ul>
        </Card>
      )}
      <Card className="p-3">
        <div className="overflow-x-auto"><table className="num text-xs">
          <thead><tr><th className={`${th} sticky left-0 z-10 bg-background`}>Name</th>{data[0].cells.map((c) => <th key={c.date} className={cn('w-8 px-0.5 pb-1 text-center font-bold', c.date === today ? 'text-foreground' : 'text-muted-foreground')}>{Number(c.date.slice(8))}<span className="block font-medium">{DAYS[new Date(`${c.date}T00:00:00Z`).getUTCDay()].slice(0, 2)}</span></th>)}{['Present', 'Absent', 'Leave', 'Late', 'Hours', 'Overtime', '%'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
          <tbody>{data.map((s) => (
            <tr key={s.id} className="border-t">
              <td className="sticky left-0 z-10 bg-background py-2 pr-3 pl-3 text-sm font-bold whitespace-nowrap">{s.name}</td>
              {s.cells.map((c) => {
                const [letter, look] = CELL[c.status]
                const name = c.status === 'unmarked' ? 'Not marked' : c.status === 'coming' ? 'Still to come' : c.status === 'away' ? '' : STATUS_LABEL[c.status]
                return <td key={c.date} className="p-0.5">{c.status !== 'away' && <button disabled={cloud} onClick={() => setEdit({ who: s, cell: c })} aria-label={`${s.name}, ${c.date}: ${name}`} title={[c.date, name, c.checkIn && `${c.checkIn} to ${c.checkOut || 'now'}`, c.late && `${c.late} min late`, c.note].filter(Boolean).join(', ')} className={cn('relative grid size-7 place-items-center rounded-lg font-bold enabled:hover:ring-2 enabled:hover:ring-primary/40', look)}>{letter}{c.late > 0 && <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-danger" />}</button>}</td>
              })}
              <td className={`${td} text-right`}>{s.totals.present + s.totals.half / 2}</td><td className={`${td} text-right`}>{s.totals.absent}</td><td className={`${td} text-right`}>{s.totals.paidLeave + s.totals.unpaidLeave}</td><td className={`${td} text-right`}>{s.totals.lateDays}</td><td className={`${td} text-right`}>{short(s.totals.worked)}</td><td className={`${td} text-right`}>{short(s.totals.overtime)}</td><td className={`${td} text-right font-bold`}>{s.attendance === null ? '' : `${s.attendance}%`}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-3 text-xs text-muted-foreground">{(Object.keys(CELL) as Cell['status'][]).filter((k) => CELL[k][0]).map((k) => <span key={k} className="flex items-center gap-1.5"><span className={cn('grid size-5 place-items-center rounded-md font-bold', CELL[k][1])}>{CELL[k][0]}</span>{k === 'unmarked' ? 'Not marked' : STATUS_LABEL[k as DayStatus]}</span>)}<span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-danger" /> Came late</span></p>
      </Card>
      {edit && <DayForm {...edit} shifts={people.shifts} today={today} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </div>
  )
}
function DayForm({ who, cell, shifts, today, onClose, onDone }: { who: Sheet; cell: Cell; shifts: People['shifts']; today: string; onClose: () => void; onDone: () => void }) {
  const known = (STATUSES as readonly string[]).includes(cell.status)
  const shift = shifts.find((s) => s.id === cell.workShiftId)
  const future = cell.date > today
  const [x, setX] = useState({ status: (known ? cell.status : future ? 'leave_paid' : 'present') as DayStatus, workShiftId: cell.workShiftId, checkIn: cell.checkIn, checkOut: cell.checkOut, note: known ? cell.note : '' })
  const [rest, setRest] = useState('0')
  const { busy, submit } = useSubmit()
  const works = x.status === 'present' || x.status === 'half'
  return (
    <Dialog open onClose={onClose} title={`${who.name}, ${cell.date}`} className="sm:max-w-md">
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('attendance.setDay', { employeeId: who.id, date: cell.date, status: x.status, workShiftId: x.workShiftId, checkIn: (works && x.checkIn) || null, checkOut: (works && x.checkIn && x.checkOut) || null, breakMinutes: works && x.checkIn ? Number(rest) || 0 : 0, note: x.note }), 'Day saved')) && onDone())}>
        <Field label="What happened"><Select value={x.status} onChange={(e) => setX({ ...x, status: e.target.value as DayStatus })}>{STATUSES.filter((s) => !future || !['present', 'half', 'absent'].includes(s)).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</Select></Field>
        {works && <>
          <Field label="Shift"><Select value={x.workShiftId ?? 0} onChange={(e) => setX({ ...x, workShiftId: Number(e.target.value) || null })}><option value={0}>None</option>{shifts.filter((s) => s.active || s.id === x.workShiftId).map((s) => <option key={s.id} value={s.id}>{s.name}, {s.start} to {s.end}</option>)}</Select></Field>
          <div className="grid grid-cols-3 gap-3"><Field label="Came"><Input type="time" value={x.checkIn} onChange={(e) => setX({ ...x, checkIn: e.target.value })} /></Field><Field label="Left"><Input type="time" value={x.checkOut} onChange={(e) => setX({ ...x, checkOut: e.target.value })} /></Field><Field label="Break, min"><Input inputMode="numeric" value={rest} onChange={(e) => setRest(e.target.value.replace(/\D/g, ''))} /></Field></div>
          <p className="text-xs text-muted-foreground">Times are optional. Without them the day counts, but no hours. {shift && !x.checkIn && <button type="button" className="font-semibold underline" onClick={() => (setX({ ...x, checkIn: shift.start, checkOut: shift.end }), setRest(String(shift.breakMinutes)))}>Use the times of the shift</button>}</p>
        </>}
        <Field label="Note"><Input maxLength={140} value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} /></Field>
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

function Employees({ data, today, cloud, reload }: { data: People; today: string; cloud: boolean; reload: () => void }) {
  const [edit, setEdit] = useState<Employee | 'new' | null>(null)
  return (
    <Card>
      <CardTitle title="Employees" hint="Everyone who works here. A login is optional.">{!cloud && <Button size="sm" onClick={() => setEdit('new')}><Plus /> Add employee</Button>}</CardTitle>
      {!data.employees.length ? <Empty title="No employees yet">Add names, joining dates and shifts to keep attendance.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[44rem] text-sm">
          <thead><tr className="border-b">{['ID', 'Name', 'Designation', 'Mobile', 'Shift', 'Joined', ...(data.canPay ? ['Salary'] : []), 'Login', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{data.employees.map((e) => (
            <tr key={e.id} className="border-b last:border-0"><td className={`${td} num`}>{e.code}</td><td className={`${td} font-bold`}>{e.name}</td><td className={td}>{e.designation}</td><td className={`${td} num`}>{e.mobile}</td><td className={td}>{e.shift}</td><td className={`${td} num whitespace-nowrap`}>{e.joinedOn}</td>{data.canPay && <td className={`${td} num whitespace-nowrap`}>{e.pay && `${rupees(e.pay.salary)} ${BASIS_LABEL[e.pay.payBasis]}`}</td>}<td className={td}>{e.login ? ROLE_LABEL[e.login.role] : ''}</td><td className={td}>{e.active ? <Badge tone="good">Working here</Badge> : <Badge>Left {e.leftOn}</Badge>}</td><td>{!cloud && <button aria-label={`Edit ${e.name}`} onClick={() => setEdit(e)} className="grid size-10 place-items-center rounded-full hover:bg-muted"><Pencil className="size-4" /></button>}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <EmployeeForm e={edit === 'new' ? null : edit} data={data} today={today} onClose={() => setEdit(null)} onDone={() => (setEdit(null), reload())} />}
    </Card>
  )
}
function EmployeeForm({ e, data, today, onClose, onDone }: { e: Employee | null; data: People; today: string; onClose: () => void; onDone: () => void }) {
  const next = `E${String(Math.max(0, ...data.employees.map((y) => Number(/\d+$/.exec(y.code)?.[0] ?? 0))) + 1).padStart(3, '0')}`
  const [x, setX] = useState({ code: e?.code ?? next, name: e?.name ?? '', mobile: e?.mobile ?? '', designation: e?.designation ?? '', joinedOn: e?.joinedOn ?? today, leftOn: e?.leftOn ?? '', workShiftId: e?.workShiftId ?? 0, userId: e?.login?.id ?? 0 })
  const [pay, setPay] = useState({ payBasis: e?.pay?.payBasis ?? ('monthly' as PayBasis), salary: e?.pay?.salary ?? (null as number | null), overtimeRate: e?.pay?.overtimeRate ?? (0 as number | null) })
  /** -1: a day off, 0: the normal shift, otherwise a shift of its own. */
  const [week, setWeek] = useState<number[]>(DAYS.map((_, d) => { const r = e?.roster.find((y) => y.weekday === d); return r ? (r.workShiftId ?? -1) : e ? 0 : d === 0 ? -1 : 0 }))
  const { busy, submit } = useSubmit()
  const input = (k: 'code' | 'name' | 'mobile' | 'designation', max: number) => ({ value: x[k], maxLength: max, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: ev.target.value }) })
  const shifts = data.shifts.filter((s) => s.active)
  return (
    <Dialog open onClose={onClose} title={e ? `Edit ${e.name}` : 'Add employee'} className="sm:max-w-2xl">
      <form className="space-y-5 overflow-y-auto p-6" onSubmit={async (ev) => {
        ev.preventDefault()
        const roster = week.flatMap((w, weekday) => (w === 0 ? [] : [{ weekday, workShiftId: w === -1 ? null : w }]))
        if (await submit(() => call('employees.save', { id: e?.id ?? null, ...x, leftOn: x.leftOn || null, workShiftId: x.workShiftId || null, userId: x.userId || null, roster, pay: data.canPay ? { ...pay, salary: pay.salary ?? 0, overtimeRate: pay.overtimeRate ?? 0 } : null }), 'Employee saved')) onDone()
      }}>
        <div className="grid gap-4 sm:grid-cols-3"><Field label="Name" className="sm:col-span-2"><Input required autoFocus {...input('name', 60)} /></Field><Field label="Employee ID"><Input required {...input('code', 20)} /></Field>
          <Field label="Mobile"><Input inputMode="tel" {...input('mobile', 15)} /></Field><Field label="Designation"><Input placeholder="For example: Cook" {...input('designation', 40)} /></Field>
          <Field label="Login" hint="Lets them check in by themselves"><Select value={x.userId} onChange={(ev) => setX({ ...x, userId: Number(ev.target.value) })}><option value={0}>None</option>{data.logins.map((l) => <option key={l.id} value={l.id}>{l.name}, {ROLE_LABEL[l.role]}</option>)}</Select></Field>
          <Field label="Joined on"><Input type="date" required value={x.joinedOn} onChange={(ev) => setX({ ...x, joinedOn: ev.target.value })} /></Field><Field label="Last day" hint="Only when they leave"><Input type="date" min={x.joinedOn} value={x.leftOn} onChange={(ev) => setX({ ...x, leftOn: ev.target.value })} /></Field>
        </div>
        {data.canPay && <div className="grid gap-4 border-t pt-5 sm:grid-cols-3">
          <Field label="Paid"><Select value={pay.payBasis} onChange={(ev) => setPay({ ...pay, payBasis: ev.target.value as PayBasis })}><option value="monthly">By the month</option><option value="daily">By the day</option><option value="hourly">By the hour</option></Select></Field>
          <Field label={`Salary ${BASIS_LABEL[pay.payBasis]}`}><MoneyInput value={pay.salary} onChange={(salary) => setPay({ ...pay, salary })} /></Field>
          <Field label="Overtime per hour" hint="0: overtime is not paid extra"><MoneyInput value={pay.overtimeRate} onChange={(overtimeRate) => setPay({ ...pay, overtimeRate })} /></Field>
        </div>}
        <div className="space-y-3 border-t pt-5">
          <Field label="Normal shift"><Select value={x.workShiftId} onChange={(ev) => setX({ ...x, workShiftId: Number(ev.target.value) })}><option value={0}>None: hours count, being late does not</option>{shifts.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.start} to {s.end}</option>)}</Select></Field>
          <div><p className="mb-1.5 text-sm font-semibold">The week</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[1, 2, 3, 4, 5, 6, 0].map((d) => <label key={d} className="text-xs font-semibold text-muted-foreground">{DAYS[d]}<Select className="mt-1 text-foreground" value={week[d]} onChange={(ev) => setWeek(week.map((w, i) => (i === d ? Number(ev.target.value) : w)))}><option value={0}>Normal</option><option value={-1}>Day off</option>{shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></label>)}</div></div>
        </div>
        <Button type="submit" className="w-full" disabled={busy}>Save employee</Button>
      </form>
    </Dialog>
  )
}

function Shifts({ data, cloud, reload }: { data: People; cloud: boolean; reload: () => void }) {
  const [edit, setEdit] = useState<People['shifts'][number] | 'new' | null>(null)
  const [day, setDay] = useState({ date: '', name: '' })
  const { busy, submit } = useSubmit()
  const working = data.employees.filter((e) => e.active)
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card><CardTitle title="Shifts">{!cloud && <Button size="sm" variant="outline" onClick={() => setEdit('new')}><Plus /> Add</Button>}</CardTitle>
        <ul className="divide-y text-sm">{data.shifts.map((s) => <li key={s.id} className={cn('flex items-center gap-3 py-3', !s.active && 'opacity-50')}><span className="flex-1"><b className="block">{s.name}{!s.active && ' (not used)'}</b><span className="num text-muted-foreground">{s.start} to {s.end}{s.end <= s.start && ' the next day'}, {s.breakMinutes} min break, late after {s.graceMinutes} min</span></span>{!cloud && <button aria-label={`Edit ${s.name}`} onClick={() => setEdit(s)} className="grid size-9 place-items-center rounded-full hover:bg-muted"><Pencil className="size-4" /></button>}</li>)}</ul>
      </Card>
      <Card><CardTitle title="Holidays" hint="Paid for monthly staff, and nobody counts as absent" />
        {!cloud && <form className="mb-3 flex flex-wrap gap-2" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('holidays.save', day), 'Holiday saved')) && (setDay({ date: '', name: '' }), reload()))}><Input type="date" required aria-label="Date" className="w-40" value={day.date} onChange={(e) => setDay({ ...day, date: e.target.value })} /><Input required maxLength={60} placeholder="For example: Diwali" aria-label="Name" className="min-w-32 flex-1" value={day.name} onChange={(e) => setDay({ ...day, name: e.target.value })} /><Button type="submit" disabled={busy}>Add</Button></form>}
        {!data.holidays.length ? <p className="text-sm text-muted-foreground">None yet.</p> : <ul className="divide-y text-sm">{data.holidays.map((h) => <li key={h.id} className="flex items-center gap-3 py-2"><span className="num text-muted-foreground">{h.date}</span><b className="flex-1">{h.name}</b>{!cloud && <button aria-label={`Remove ${h.name}`} disabled={busy} onClick={() => submit(() => call('holidays.delete', { id: h.id }), 'Holiday removed').then(reload)} className="grid size-9 place-items-center rounded-full hover:bg-danger-soft hover:text-danger"><Trash2 className="size-4" /></button>}</li>)}</ul>}
      </Card>
      {working.length > 0 && <Card className="lg:col-span-2"><CardTitle title="Weekly schedule" hint="Changed on each employee" />
        <div className="overflow-x-auto"><table className="w-full min-w-[44rem] text-sm"><thead><tr className="border-b"><th className={th}>Name</th>{[1, 2, 3, 4, 5, 6, 0].map((d) => <th key={d} className={th}>{DAYS[d]}</th>)}</tr></thead>
          <tbody>{working.map((e) => <tr key={e.id} className="border-b last:border-0"><td className={`${td} font-bold`}>{e.name}</td>{[1, 2, 3, 4, 5, 6, 0].map((d) => { const r = e.roster.find((y) => y.weekday === d); return <td key={d} className={cn(td, r && !r.workShiftId && 'text-muted-foreground')}>{r ? (data.shifts.find((s) => s.id === r.workShiftId)?.name ?? 'Off') : e.shift || 'Any time'}</td> })}</tr>)}</tbody></table></div>
      </Card>}
      {edit && <ShiftForm s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), reload())} />}
    </div>
  )
}
function ShiftForm({ s, onClose, onDone }: { s: People['shifts'][number] | null; onClose: () => void; onDone: () => void }) {
  const [x, setX] = useState({ name: s?.name ?? '', start: s?.start ?? '09:00', end: s?.end ?? '17:00', breakMinutes: s?.breakMinutes ?? 30, graceMinutes: s?.graceMinutes ?? 10, active: s?.active ?? true })
  const { busy, submit } = useSubmit()
  const whole = (k: 'breakMinutes' | 'graceMinutes') => ({ inputMode: 'numeric' as const, value: x[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: Number(e.target.value.replace(/\D/g, '')) }) })
  return (
    <Dialog open onClose={onClose} title={s ? 'Edit shift' : 'Add shift'} className="sm:max-w-md">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('shifts.save', { id: s?.id ?? null, ...x }), 'Shift saved')) && onDone())}>
        <Field label="Name"><Input required autoFocus maxLength={30} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-4"><Field label="Starts"><Input type="time" required value={x.start} onChange={(e) => setX({ ...x, start: e.target.value })} /></Field><Field label="Ends" hint={x.end <= x.start ? 'The next day' : undefined}><Input type="time" required value={x.end} onChange={(e) => setX({ ...x, end: e.target.value })} /></Field><Field label="Break, minutes"><Input {...whole('breakMinutes')} /></Field><Field label="Late after, minutes"><Input {...whole('graceMinutes')} /></Field></div>
        <Toggle label="In use" checked={x.active} onChange={(active) => setX({ ...x, active })} />
        {s && <p className="text-xs text-muted-foreground">Days already worked keep the hours counted then.</p>}
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

function Payroll({ month, today, cloud }: { month: string; today: string; cloud: boolean }) {
  const { data, error, reload } = useAction('payroll.month', { month }, 60_000)
  const [open, setOpen] = useState<{ row: Row; what: 'approve' | 'pay' | 'advance' } | null>(null)
  const { busy, submit } = useSubmit()
  if (!data) return error ? <Card><Empty title="Could not load">{error}</Empty></Card> : <Loading />
  const running = month >= today.slice(0, 7)
  const sum = (f: (r: Row) => number) => data.reduce((a, r) => a + f(r), 0)
  const done = () => (setOpen(null), void reload())
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([['Earned', sum((r) => r.slip?.gross ?? r.gross)], ['To be paid', sum((r) => r.slip?.net ?? r.net)], ['Already paid', sum((r) => r.slip?.paid ?? 0)], ['Advances open', sum((r) => Math.max(0, r.outstanding))]] as const).map(([l, v]) => <div key={l} className="rounded-card bg-background p-5"><dt className="text-sm text-muted-foreground">{l}</dt><dd className="num text-2xl font-extrabold">{rupees(v)}</dd></div>)}</dl>
      {running && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">This month is not over. For monthly staff the days to come count as worked.</p>}
      <Card className="p-2">{!data.length ? <Empty title="Nobody to pay in this month" /> : (
        <div className="overflow-x-auto"><table className="num w-full min-w-[56rem] text-sm">
          <thead><tr className="border-b">{['Name', 'Days', 'Basic', 'Overtime', 'Earned', 'Advance', 'To be paid', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.id} className="border-b last:border-0">
              <td className={td}><b className="block">{r.name}</b><span className="text-xs text-muted-foreground">{rupees(r.salary)} {BASIS_LABEL[r.basis]}</span></td>
              <td className={td}>{r.basis === 'hourly' ? short(r.totals.worked) || '0:00' : r.days}{r.totals.unmarked > 0 && !r.slip && <span className="block text-xs font-bold text-orange">{r.totals.unmarked} not marked</span>}</td>
              <td className={td}>{rupees(r.basic)}{r.leaveDeduction > 0 && <span className="block text-xs text-muted-foreground">{rupees(r.leaveDeduction)} off for days missed</span>}</td>
              <td className={td}>{r.overtimePay ? rupees(r.overtimePay) : ''}</td><td className={td}>{rupees(r.slip?.gross ?? r.gross)}</td><td className={td}>{(r.slip?.advance ?? r.advance) ? rupees(-(r.slip?.advance ?? r.advance)) : ''}</td><td className={`${td} font-extrabold`}>{rupees(r.slip?.net ?? r.net)}</td>
              <td className={td}>{!r.slip ? <Badge>Not approved</Badge> : r.slip.left <= 0 ? <Badge tone="good">Paid</Badge> : <Badge tone="warn">{r.slip.paid ? `${rupees(r.slip.left)} left` : 'To be paid'}</Badge>}</td>
              <td className={td}><span className="flex justify-end gap-1.5">
                {!cloud && !r.slip && <Button size="sm" disabled={r.gross <= 0 && r.basis !== 'monthly'} onClick={() => setOpen({ row: r, what: 'approve' })}>Approve</Button>}
                {!cloud && r.slip && r.slip.left > 0 && <Button size="sm" onClick={() => setOpen({ row: r, what: 'pay' })}>Pay</Button>}
                {r.slip && <a href={`/api/pdf/payslip/${r.slip.id}`} target="_blank" className={buttonVariants({ size: 'sm', variant: 'outline' })}><FileText /> Slip</a>}
                {!cloud && r.slip && !r.slip.paid && r.slip.left > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => window.confirm(`Cancel the payslip of ${r.name}? You can approve the month again.`) && submit(() => call('payroll.cancel', { id: r.slip!.id }), 'Payslip cancelled').then(reload)}>Cancel</Button>}
                {!cloud && <Button size="sm" variant="outline" title="Advance and payments" onClick={() => setOpen({ row: r, what: 'advance' })}><HandCoins /> Advance</Button>}
              </span></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}</Card>
      {open?.what === 'approve' && <ApproveForm r={open.row} month={month} onClose={() => setOpen(null)} onDone={done} />}
      {open?.what === 'pay' && <Dialog open onClose={() => setOpen(null)} title={`Salary of ${open.row.name}`}><div className="space-y-6 overflow-y-auto p-6"><PaymentForm kind="salary" who={{ employeeId: open.row.id, payslipId: open.row.slip!.id }} max={open.row.slip!.left} today={today} onDone={done} /></div></Dialog>}
      {open?.what === 'advance' && <Dialog open onClose={() => setOpen(null)} title={`Advance to ${open.row.name}`}><div className="space-y-6 overflow-y-auto p-6">
        <p className="text-sm text-muted-foreground">{open.row.outstanding > 0 ? `${rupees(open.row.outstanding)} is still open and comes off the next payslip.` : 'An advance comes off the next payslip.'}</p>
        <PaymentForm kind="advance" who={{ employeeId: open.row.id }} today={today} onDone={done} />
        <div><h3 className="mb-1 text-sm font-bold">Advances before</h3><PaymentHistory kind="advance" who={{ employeeId: open.row.id }} canVoid={!cloud} onChange={done} /></div>
        <div><h3 className="mb-1 text-sm font-bold">Salary payments</h3><PaymentHistory kind="salary" who={{ employeeId: open.row.id }} canVoid={!cloud} onChange={done} /></div>
      </div></Dialog>}
    </div>
  )
}
function ApproveForm({ r, month, onClose, onDone }: { r: Row; month: string; onClose: () => void; onDone: () => void }) {
  const [bonus, setBonus] = useState<number | null>(null)
  const [deduction, setDeduction] = useState<number | null>(null)
  const [advance, setAdvance] = useState<number | null>(r.advance)
  const [note, setNote] = useState('')
  const { busy, submit } = useSubmit()
  const gross = r.basic + r.overtimePay + (bonus ?? 0) - (deduction ?? 0)
  const net = gross - (advance ?? 0)
  const t = r.totals
  return (
    <Dialog open onClose={onClose} title={`Payslip for ${r.name}, ${month}`}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('payroll.approve', { employeeId: r.id, month, bonus: bonus ?? 0, deduction: deduction ?? 0, advance: advance ?? 0, note }), 'Payslip approved')) && onDone())}>
        <p className="num rounded-2xl bg-muted px-4 py-3 text-sm">{t.present} present, {t.half} half, {t.absent} absent, {t.paidLeave} paid and {t.unpaidLeave} unpaid leave, {t.off + t.holiday} off. {hours(t.worked)} worked, {hours(t.overtime)} overtime.</p>
        {t.unmarked > 0 && <p role="alert" className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning"><b>{t.unmarked} days are not marked</b> and will not be paid. Mark them under Month first, if they were worked.</p>}
        <dl className="num space-y-1 text-sm"><div className="flex justify-between"><dt>Basic</dt><dd>{rupees(r.basic)}</dd></div>{r.overtimePay > 0 && <div className="flex justify-between"><dt>Overtime</dt><dd>{rupees(r.overtimePay)}</dd></div>}</dl>
        <div className="grid gap-4 sm:grid-cols-3"><Field label="Bonus"><MoneyInput value={bonus} onChange={setBonus} placeholder="0" /></Field><Field label="Other deduction"><MoneyInput value={deduction} onChange={setDeduction} placeholder="0" /></Field><Field label="Take off advance" hint={`${rupees(Math.max(0, r.outstanding))} open`}><MoneyInput value={advance} onChange={setAdvance} placeholder="0" /></Field></div>
        <Field label="Note on the payslip"><Input maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <p className="num flex justify-between border-t pt-3 text-xl font-extrabold"><span>To be paid</span><span>{net < 0 ? `-${rupees(-net)}` : rupees(net)}</span></p>
        <Button type="submit" className="w-full" disabled={busy || gross <= 0 || net < 0}>Approve and book</Button>
        <p className="text-center text-xs text-muted-foreground">Books the salary as an expense and as money owed to {r.name}.</p>
      </form>
    </Dialog>
  )
}
