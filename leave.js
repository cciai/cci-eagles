/* CCI leave engine — HR policy CCI/HR/POL/01 (effective 01-01-2027). Shared by hr.html and index.html.
   CCILeave.ledger({ days, doj }) walks one calendar year day by day (from 1 Jan or 01-01-2027) and returns
   per-month figures and closing balances.

   days: [{ ds:'YYYY-MM-DD', code, explicit, holKind }] in date order, covering 1 Jan … the last day wanted.
     code: P / L (worked) · MP / OD (present by HR / on duty) · SUNW (Sunday worked) · HW (holiday worked)
           WO (Sunday off) · H (holiday off) · NT (before attendance went live, paid)
           CL (paid leave) / SL (sick, taken from paid leave) / CO (comp off) — marked by HR · UL (unpaid leave) · HD (half day) · A (absent, no information)
           '' (not employed yet / left / future)
     explicit: true when HR set the day by hand (an HR mark on a Sunday or holiday overrides the sandwich rule)
     holKind: 'national' | 'festival' | 'company' for holidays

   Rules:
   - Paid leave (CL): none during the 6-month probation; 2 a month after it, credited on the 1st of each month from the
     first 1st on or after the probation end date (joining date + 6 months). Lapses 31 Dec. No joining date: treated as confirmed.
     Sick leave (SL) is taken from the same paid-leave balance; it is recorded separately for the medical certificate.
   - CO: 1 for each Sunday or holiday worked; usable until the end of the 2nd month after the month earned.
   - Leave marked by HR uses its own balance first, then CO → CL; anything left is LOP.
   - Half day (marked by HR): the absent ½ uses CO → CL, else LOP.
   - Absent without information (A) and unpaid leave (UL): LOP, never adjusted.
   - Sandwich: a Sunday or company holiday with leave/absence on both neighbouring working days is counted as leave —
     debited CO → CL, else LOP. Not applied when either side is SL, when HR marked the Sunday/holiday by hand, or to
     national / festival (public) holidays, which are always paid. sandwichList() gives the same days for any period (used for the register and Dec 2026).
*/
(function () {
  const START = '2027-01-01';
  const LEAVE = ['CL', 'SL', 'CO'];
  const OUT = ['A', 'UL', 'CL', 'SL', 'CO'];          // days counted as "away" for the sandwich rule
  const r2 = n => Math.round(n * 100) / 100;
  const ym = ds => ds.slice(0, 7);
  const lastOfMonthPlus = (ds, k) => { const [y, m] = ds.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + k + 1, 0)); return d.toISOString().slice(0, 10); };

  function ledger({ days, doj }) {
    const bal = { CL: 0 }; let co = [];           // co: [{ amt, exp }]
    const months = {};
    const M = ds => months[ym(ds)] = months[ym(ds)] || {
      credit: { CL: 0, CO: 0 }, used: { CL: 0, CO: 0 }, sick: 0, coLapsed: 0,
      covered: 0, lop: { absent: 0, unpaid: 0, uncovered: 0, halfday: 0, sandwich: 0 }, sandwichDays: [], notes: [] };
    const coBal = () => r2(co.reduce((t, c) => t + c.amt, 0));
    const takeCO = (need) => { let got = 0; co.sort((a, b) => a.exp < b.exp ? -1 : 1); for (const c of co) { if (got >= need) break; const t = Math.min(c.amt, need - got); c.amt = r2(c.amt - t); got = r2(got + t); } co = co.filter(c => c.amt > 0); return got; };
    // take `need` days, first from `first` (if given) then CO → CL; returns { took: {type: n}, short }
    const take = (need, first, m) => {
      const order = (first ? [first] : []).concat(['CO', 'CL'].filter(x => x !== first));
      let left = need; const took = {};
      for (const t of order) {
        if (left <= 0) break;
        const got = t === 'CO' ? takeCO(left) : Math.min(bal[t], left);
        if (t !== 'CO') bal[t] = r2(bal[t] - got);
        if (got > 0) { took[t] = r2((took[t] || 0) + got); m.used[t] = r2(m.used[t] + got); left = r2(left - got); }
      }
      return { took, short: r2(left) };
    };

    const dojOk = ds => !doj || doj <= ds;
    const year = days.length ? days[0].ds.slice(0, 4) : START.slice(0, 4);
    const jan1 = year + '-01-01';
    const probationEnd = doj ? (() => { const [y, mo, dd] = doj.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + 6, dd)); return t.toISOString().slice(0, 10); })() : null;

    days.forEach((d, i) => {
      const ds = d.ds; if (ds < START) return;
      const m = M(ds);
      // ----- credits -----
      if (ds.slice(8) === '01' && dojOk(ds) && d.code !== '') { const n = probationEnd && ds < probationEnd ? 0 : 2; if (n) { bal.CL += n; m.credit.CL += n; } }
      // CO lapse
      const before = coBal(); co = co.filter(c => c.exp >= ds); const lapsed = r2(before - coBal()); if (lapsed > 0) M(ds).coLapsed = r2(M(ds).coLapsed + lapsed);
      // CO earned
      if (d.code === 'SUNW' || d.code === 'HW') { co.push({ amt: 1, exp: lastOfMonthPlus(ds, 2) }); m.credit.CO += 1; }

      // ----- debits -----
      if (LEAVE.includes(d.code)) {
        if (d.code === 'SL') m.sick += 1;
        const r = take(1, d.code === 'SL' ? 'CL' : d.code, m);
        m.covered = r2(m.covered + 1 - r.short); m.lop.uncovered = r2(m.lop.uncovered + r.short);
      } else if (d.code === 'HD') {
        const r = take(0.5, null, m);
        m.covered = r2(m.covered + 0.5 - r.short); m.lop.halfday = r2(m.lop.halfday + r.short);
      } else if (d.code === 'A') m.lop.absent += 1;
      else if (d.code === 'UL') m.lop.unpaid += 1;

      // ----- sandwich: today is away; look back over Sundays / holidays to the previous working day -----
      if (OUT.includes(d.code)) {
        const block = []; let j = i - 1;
        while (j >= 0 && (days[j].code === 'WO' || days[j].code === 'H')) { block.unshift(days[j]); j--; }
        const prev = j >= 0 ? days[j] : null;
        if (block.length && prev && prev.ds >= START && OUT.includes(prev.code)
            && prev.code !== 'SL' && d.code !== 'SL') {
          block.forEach(b => {
            if (b.explicit) return;                                         // HR override
            if (b.code === 'H' && b.holKind && b.holKind !== 'company') return;   // public holidays always paid
            const r = take(1, null, m);
            m.lop.sandwich = r2(m.lop.sandwich + r.short);
            m.sandwichDays.push({ ds: b.ds, took: r.took, lop: r.short });
          });
        }
      }
    });
    Object.values(months).forEach(m => { m.lopTotal = r2(m.lop.absent + m.lop.unpaid + m.lop.uncovered + m.lop.halfday + m.lop.sandwich); });
    const coNext = co.slice().sort((a, b) => a.exp < b.exp ? -1 : 1)[0];
    return { months, balance: { CL: r2(bal.CL), CO: coBal() }, coExpiry: coNext ? coNext.exp : null, coList: co };
  }

  // the Sundays / holidays counted as sandwich leave, for days on or after `from` (same rule as the ledger)
  function sandwichList(days, from) {
    const out = [];
    days.forEach((d, i) => {
      if (!OUT.includes(d.code) || d.code === 'SL') return;
      const block = []; let j = i - 1;
      while (j >= 0 && (days[j].code === 'WO' || days[j].code === 'H')) { block.unshift(days[j]); j--; }
      const prev = j >= 0 ? days[j] : null;
      if (block.length && prev && prev.ds >= from && OUT.includes(prev.code) && prev.code !== 'SL')
        block.forEach(b => { if (!b.explicit && !(b.code === 'H' && b.holKind && b.holKind !== 'company')) out.push(b.ds); });
    });
    return out;
  }

  // late sign-ins: more than 3 in a month = notice; after that every further 3 = ½ day LOP
  const lateLop = n => Math.floor(Math.max(0, n - 3) / 3) * 0.5;

  // date the 6-month probation ends (paid leave starts the 1st on or after it)
  const probationEnd = doj => { if (!doj) return null; const [y, mo, dd] = doj.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + 6, dd)).toISOString().slice(0, 10); };

  window.CCILeave = { START, ledger, lateLop, sandwichList, probationEnd };
})();
