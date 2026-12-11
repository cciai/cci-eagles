/* CCI payslips — shared by EAGLES (staff) and the HR app.
   compute() builds the payslip figures; pdf()/save() draw the PDF in the browser.
   Rules (India / Tamil Nadu, as at Dec 2026):
   - EPF: employee 12% of earned basic, on wages up to Rs 25,000 (ceiling from 17-09-2026) unless "PF on full basic".
   - ESI: 0.75% of earned gross when monthly gross is Rs 21,000 or less.
   - TN Professional Tax (Greater Chennai Corporation): half-yearly slab, recovered monthly; balance in Mar and Sep.
   - TN Labour Welfare Fund: Rs 20 employee share, recovered with December salary. */
(function(){
  const PF_RATE = 0.12, PF_CEILING = 25000, ESI_LIMIT = 21000, ESI_RATE = 0.0075, LWF = 20;
  const PT_SLABS = [[21000, 0], [30000, 180], [45000, 425], [60000, 930], [75000, 1025], [Infinity, 1250]];
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const COMPANY = { name: 'Cameo Constructions and Infrastructure', addr: '18, Corporation Road, Perungudi, Chennai 600 096', phone: '044 4990 0018' };

  const inr = n => { n = Math.round(Number(n) || 0); const neg = n < 0; let s = String(Math.abs(n));
    if (s.length > 3) { let h = s.slice(0, -3); const t = s.slice(-3); const p = []; while (h.length > 2) { p.unshift(h.slice(-2)); h = h.slice(0, -2); } if (h) p.unshift(h); s = p.join(',') + ',' + t; }
    return (neg ? '-' : '') + s; };
  const ONES = 'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
  const TENS = 'Zero Ten Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
  function words(n){
    n = Math.round(n); if (n <= 0) return 'Zero';
    const two = x => x < 20 ? ONES[x] : TENS[Math.floor(x / 10)] + (x % 10 ? ' ' + ONES[x % 10] : '');
    const three = x => x >= 100 ? ONES[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' + two(x % 100) : '') : two(x);
    const out = []; for (const [d, nm] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) if (n >= d) { out.push(three(Math.floor(n / d)) + ' ' + nm); n %= d; }
    if (n) out.push(three(n)); return out.join(' ');
  }
  const dmy = iso => iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '';
  const mask = a => { a = String(a || '').replace(/\s/g, ''); return a ? 'X'.repeat(Math.max(0, a.length - 4)) + a.slice(-4) : ''; };
  const ptHalfYear = monthlyGross => PT_SLABS.find(([lim]) => monthlyGross * 6 <= lim)[1];

  /* sal: hr_salary row. att: {days, paid, wo, hol, present, nt, pl, ul, hd, absent, missLop}. extra: {tds, other, otherNote}
     emp: {name, code, desig, dept, doj, pan, uan, esi_no, bank, account_no}. month: 'YYYY-MM' */
  function compute({ month, emp, sal, att, extra = {} }){
    const [y, m] = month.split('-').map(Number);
    const parts = [['Basic', 'basic'], ['House Rent Allowance', 'hra'], ['Conveyance Allowance', 'conveyance'], ['Medical Allowance', 'special_allowance'], ['Other Allowance', 'other_allowance']]
      .map(([n, k]) => ({ n, rate: Math.round(Number(sal[k] || 0)) })).filter(c => c.rate > 0 || c.n === 'Basic');
    const ratio = att.days ? Math.min(att.paid, att.days) / att.days : 0;
    parts.forEach(c => c.earned = Math.round(c.rate * ratio));
    const grossRate = parts.reduce((t, c) => t + c.rate, 0), grossEarned = parts.reduce((t, c) => t + c.earned, 0);
    const basicE = parts[0].earned;
    const deds = [], notes = [], employer = [];
    if (sal.pf_applicable) {
      const wage = sal.pf_full_basic ? basicE : Math.min(basicE, PF_CEILING);
      const pf = Math.round(wage * PF_RATE);
      deds.push({ n: 'Provident Fund (12% of basic)', amt: pf });
      employer.push({ n: 'Employer PF (12%)', amt: pf });
      notes.push(sal.pf_full_basic ? 'PF: 12% of full earned basic (voluntary contribution above the wage ceiling).' : `PF: 12% of earned basic, on wages up to Rs ${inr(PF_CEILING)} (EPF wage ceiling from 17-09-2026).`);
    }
    if (sal.esi_applicable && grossRate <= ESI_LIMIT) {
      const esi = Math.ceil(grossEarned * ESI_RATE);
      deds.push({ n: 'ESI (0.75%)', amt: esi });
      employer.push({ n: 'Employer ESI (3.25%)', amt: Math.ceil(grossEarned * 0.0325) });
    }
    if (sal.pt_applicable !== false) {
      const half = ptHalfYear(grossRate);
      if (half) {
        const per = Math.round(half / 6), amt = (m === 3 || m === 9) ? half - per * 5 : per;
        deds.push({ n: 'Professional Tax (TN)', amt });
        notes.push(`Professional Tax (Greater Chennai Corporation): Rs ${inr(half)} per half-year, recovered monthly.`);
      }
    }
    if (m === 12) { deds.push({ n: 'Labour Welfare Fund (TN)', amt: LWF }); }
    if (Number(extra.tds)) deds.push({ n: 'Income Tax (TDS)', amt: Math.round(extra.tds) });
    if (Number(extra.other)) deds.push({ n: extra.otherNote ? String(extra.otherNote).slice(0, 34) : 'Other deduction', amt: Math.round(extra.other) });
    const totalDed = deds.reduce((t, d) => t + d.amt, 0);
    const net = grossEarned - totalDed;
    const lop = Math.round((att.days - Math.min(att.paid, att.days)) * 10) / 10;
    notes.unshift(`Pay = monthly rate × paid days ÷ days in month (${att.paid}/${att.days})` + (lop ? `; ${lop} day(s) loss of pay.` : '.'));
    if (att.nt) notes.push('Days before attendance went live on EAGLES (24-11-2026) are paid in full.');
    const last = new Date(y, m, 0).getDate();
    return {
      v: 1, month, label: MONTHS[m - 1] + ' ' + y, from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}`,
      company: COMPANY,
      emp: { name: emp.name || '', code: emp.code || '', desig: emp.desig || '', dept: emp.dept || '', doj: emp.doj || '',
        pan: emp.pan || '', uan: emp.uan || '', esi_no: emp.esi_no || '', bank: emp.bank || '', acct: mask(emp.account_no) },
      att, parts, grossRate, grossEarned, deds, totalDed, net, employer, notes, generated: new Date().toISOString().slice(0, 10)
    };
  }

  /* ---------- PDF ---------- */
  const loadScript = src => new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('Could not load ' + src)); document.head.appendChild(s); });
  let ready = null;
  function prepare(){
    if (ready) return ready;
    ready = (async () => {
      if (!window.jspdf) await loadScript('lib/jspdf-2.5.2.min.js');
      if (!window.PAYSLIP_FONTS) await loadScript('lib/payslip-fonts.js');
      const blob = await (await fetch('cci-logo.png')).blob();
      const logo = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
      return { logo };
    })();
    ready.catch(() => { ready = null; });
    return ready;
  }

  async function pdf(s){
    const { logo } = await prepare();
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    doc.addFileToVFS('D.ttf', window.PAYSLIP_FONTS.r); doc.addFont('D.ttf', 'D', 'normal');
    doc.addFileToVFS('DB.ttf', window.PAYSLIP_FONTS.b); doc.addFont('DB.ttf', 'D', 'bold');
    doc.setProperties({ title: `Payslip - ${s.emp.name} - ${s.label}`, author: s.company.name });
    const W = 595.28, M = 40;
    const NAVY = '#1F3A7A', GOLD = '#B8913A', INK = '#1E2230', MUTED = '#6B7080', LINE = '#E3E0D8', SOFT = '#F7F4EC', RED = '#B42318';
    const T = (txt, x, y, { size = 9, bold = false, color = INK, align = 'left' } = {}) => { doc.setFont('D', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color); doc.text(String(txt), x, y, { align }); };
    const fill = (c) => doc.setFillColor(c), stroke = (c, w = 0.6) => { doc.setDrawColor(c); doc.setLineWidth(w); };

    doc.addImage(logo, 'PNG', M, 37, 190, 41);
    T('PAYSLIP', W - M, 52, { size: 15, bold: true, color: NAVY, align: 'right' });
    T(`${s.label}  ·  ${dmy(s.from)} to ${dmy(s.to)}`, W - M, 68, { size: 10.5, align: 'right' });
    stroke(GOLD, 1.6); doc.line(M, 92, W - M, 92);
    T(`${s.company.name}  ·  ${s.company.addr}  ·  ${s.company.phone}`, M, 105, { size: 8, color: MUTED });

    // employee block
    let y = 128; fill(SOFT); doc.roundedRect(M, y - 14, W - 2 * M, 96, 8, 8, 'F');
    const left = [['Employee name', s.emp.name], ['Employee code', s.emp.code], ['Designation', s.emp.desig], ['Department', s.emp.dept], ['Date of joining', dmy(s.emp.doj)]];
    const right = [['PAN', s.emp.pan], ['UAN (PF)', s.emp.uan], ['Bank', s.emp.bank], ['Account no.', s.emp.acct], ['Payment mode', 'Bank transfer']];
    if (s.emp.esi_no) right[4] = ['ESI no.', s.emp.esi_no];
    left.forEach(([k, v], i) => { T(k, M + 14, y + i * 17, { size: 8.5, color: MUTED }); T(v || '—', M + 124, y + i * 17, { size: 9.5, bold: true }); });
    right.forEach(([k, v], i) => { T(k, W / 2 + 10, y + i * 17, { size: 8.5, color: MUTED }); T(v || '—', W / 2 + 100, y + i * 17, { size: 9.5, bold: true }); });

    // attendance strip
    y += 112; T('Attendance and leave', M, y, { size: 10, bold: true, color: NAVY });
    const a = s.att, cells = [['Days in month', a.days], ['Week offs', a.wo], ['Holidays', a.hol], ['Present', a.present]];
    if (a.nt) cells.push(['Before go-live (paid)', a.nt]);
    cells.push(['Paid leave', a.pl], ['Unpaid leave', a.ul], ['Half day', a.hd], ['Absent', a.absent]);
    if (a.missLop) cells.push(['Sign-out LOP', a.missLop]);
    cells.push(['Paid days', a.paid]);
    const cw = (W - 2 * M) / cells.length; y += 10;
    cells.forEach(([k, v], i) => {
      const x = M + i * cw; stroke(LINE); doc.rect(x, y, cw, 44);
      const red = (k === 'Absent' || k === 'Sign-out LOP' || k === 'Unpaid leave') && Number(v) > 0;
      T(String(v ?? 0), x + cw / 2, y + 20, { size: 13, bold: true, color: red ? RED : (k === 'Paid days' ? NAVY : INK), align: 'center' });
      doc.setFont('D', 'normal'); doc.setFontSize(6.2);
      doc.splitTextToSize(k, cw - 6).slice(0, 2).forEach((ln, j) => T(ln, x + cw / 2, y + 31 + j * 7, { size: 6.2, color: MUTED, align: 'center' }));
    });

    // tables
    y += 72; const tw = (W - 2 * M - 16) / 2;
    const table = (x, title, head, rows) => {
      fill(NAVY); doc.roundedRect(x, y - 2, tw, 22, 5, 5, 'F');
      T(title, x + 8, y + 12, { size: 9, bold: true, color: '#FFFFFF' });
      head.forEach((h, j) => T(h, x + tw - 8 - (head.length - 1 - j) * 68, y + 12, { size: 9, bold: true, color: '#FFFFFF', align: 'right' }));
      let yy = y + 34;
      rows.forEach(r => {
        T(r[0], x + 8, yy, { size: 9 });
        r.slice(1).forEach((v, j) => T(inr(v), x + tw - 8 - (r.length - 2 - j) * 68, yy, { size: 9, align: 'right' }));
        stroke(LINE, 0.5); doc.line(x + 6, yy + 6, x + tw - 6, yy + 6); yy += 19;
      });
      return yy;
    };
    const ye = table(M, 'EARNINGS', ['Rate', 'Earned'], s.parts.map(p => [p.n, p.rate, p.earned]));
    const yd = table(M + tw + 16, 'DEDUCTIONS', ['Amount'], s.deds.length ? s.deds.map(d => [d.n, d.amt]) : [['No deductions', 0]]);
    const yt = Math.max(ye, yd) + 4;
    [[M, 'Gross earnings', [s.grossRate, s.grossEarned]], [M + tw + 16, 'Total deductions', [s.totalDed]]].forEach(([x, label, vals]) => {
      fill(SOFT); doc.rect(x, yt - 14, tw, 22, 'F'); T(label, x + 8, yt, { size: 9.5, bold: true });
      vals.forEach((v, j) => T(inr(v), x + tw - 8 - (vals.length - 1 - j) * 68, yt, { size: 9.5, bold: true, align: 'right' }));
    });

    // net pay
    y = yt + 40; fill(NAVY); doc.roundedRect(M, y - 16, W - 2 * M, 46, 8, 8, 'F'); fill(GOLD); doc.rect(M, y - 16, 5, 46, 'F');
    T(`NET PAY FOR ${s.label.toUpperCase()}`, M + 18, y - 2, { size: 9, color: '#FFFFFF' });
    T(`Rupees ${words(s.net)} Only`, M + 18, y + 18, { size: 8.5, color: '#FFFFFF' });
    T('₹ ' + inr(s.net), W - M - 16, y + 12, { size: 20, bold: true, color: '#FFFFFF', align: 'right' });

    // employer contributions
    y += 62;
    if (s.employer.length) {
      T('Employer contributions (paid by CCI, not deducted from salary)', M, y, { size: 10, bold: true, color: NAVY }); y += 18;
      s.employer.forEach((e, i) => { const x = M + i * 200; T(e.n, x, y, { size: 9, color: MUTED }); T('₹ ' + inr(e.amt), x + 112, y, { size: 9.5, bold: true }); });
      y += 16; T(`Cost to company this month: ₹ ${inr(s.grossEarned + s.employer.reduce((t, e) => t + e.amt, 0))}`, M, y, { size: 8.5 }); y += 30;
    }
    T('Notes', M, y, { size: 9, bold: true, color: NAVY });
    s.notes.forEach((n, i) => T('•  ' + n.replace(/Rs /g, '₹ '), M + 8, y + 14 + i * 12, { size: 8 }));

    stroke(LINE); doc.line(M, 790, W - M, 790);
    T('This is a system-generated payslip from EAGLES and does not require a signature.', M, 802, { size: 7.5, color: MUTED });
    T(`Generated ${dmy(s.generated)}  ·  Confidential`, W - M, 802, { size: 7.5, color: MUTED, align: 'right' });
    return doc.output('blob');
  }

  async function save(s){
    const blob = await pdf(s);
    const name = `CCI_Payslip_${(s.emp.name || 'staff').replace(/[^A-Za-z0-9]+/g, '_')}_${s.month}.pdf`;
    const file = new File([blob], name, { type: 'application/pdf' });
    const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent);
    if (mobile && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  window.CCIPay = { compute, pdf, save, inr, words, MONTHS };
  if (typeof module !== 'undefined') module.exports = window.CCIPay;
})();
