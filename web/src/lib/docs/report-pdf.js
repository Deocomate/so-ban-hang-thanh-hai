// Tệp PDF dùng chung cho các trang báo cáo dạng "ô tóm tắt + các bảng có thanh tiêu đề" (Báo cáo tháng bán hàng / mua hàng).
// Giấy A4 ngang, phông Arimo (≈ Arial), số trang ở chân trang.
import { money, dmy } from '../format.js';
import { pdfFromDef } from './pdf.js';

const TEAL = '#115462';
export const ORANGE = '#e08a3c';
const LINE = '#9aa5a8';
const FOOT_FILL = '#f1ece4';

const tableLayout = {
  hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => LINE, vLineColor: () => LINE,
  paddingLeft: () => 4, paddingRight: () => 4, paddingTop: () => 3, paddingBottom: () => 3,
};
const bar = (title, value, color) => ({
  table: { widths: ['*', 'auto'], body: [[{ text: title, bold: true, color: '#ffffff' }, { text: value ?? '', bold: true, color: '#ffffff', alignment: 'right' }]] },
  layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => color, paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 4, paddingBottom: () => 4 },
  margin: [0, 12, 0, 0],
});
// Ô bảng: chuỗi / số hoặc { text, bold, color, italics, colSpan }; căn lề theo cột
const cell = (v, col, extra = {}) => {
  const o = v && typeof v === 'object' ? { ...v } : { text: v == null ? '' : String(v) };
  if (o.text == null && !o.stack) o.text = '';
  if (col.align && !o.alignment) o.alignment = col.align;
  return { ...o, ...extra };
};
const kpiCell = ({ label, value, sub, hero, fill }) => ({
  stack: [{ text: label, fontSize: 9, color: hero ? '#ffffff' : '#555555' },
    { text: typeof value === 'number' ? money(value) : value, fontSize: 14, bold: true, color: hero ? '#ffffff' : '#111111', margin: [0, 2, 0, 0] },
    sub ? { text: sub, fontSize: 8, color: hero ? '#e6eef0' : '#666666', margin: [0, 2, 0, 0] } : ''],
  fillColor: fill || (hero ? TEAL : '#f6f3ee'),
});

// title: dòng tiêu đề; kpis: mảng các hàng, mỗi hàng 4 ô { label, value, sub, hero };
// sections: [{ title, total, color, columns: [{ h, w, align }], rows: [[ô…]], foot: [ô…], empty, note }]
export async function reportPdf({ title, today, kpis = [], sections = [], fileTitle, footerText }) {
  const content = [
    { text: title, fontSize: 15, bold: true, color: TEAL },
    { text: `Xuất ngày ${dmy(today)}`, fontSize: 9, color: '#777777', margin: [0, 2, 0, 8] },
  ];
  if (kpis.length) {
    content.push({ table: { widths: kpis[0].map(() => '*'), body: kpis.map((r) => r.map(kpiCell)) },
      layout: { hLineWidth: () => 3, vLineWidth: () => 3, hLineColor: () => '#ffffff', vLineColor: () => '#ffffff', paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6 } });
  }
  for (const s of sections) {
    content.push(bar(s.title, s.total, s.color || TEAL));
    if (!s.rows.length) {
      content.push({ text: s.empty || 'Không có dữ liệu', italics: true, color: '#777777', margin: [0, 6, 0, 0] });
    } else {
      const head = s.columns.map((c) => ({ text: c.h, bold: true, color: '#ffffff', fillColor: TEAL, alignment: c.align || 'left' }));
      const body = s.rows.map((r) => r.map((v, i) => cell(v, s.columns[i])));
      const foot = s.foot ? [s.foot.map((v, i) => cell(v, s.columns[i], { bold: true, fillColor: FOOT_FILL }))] : [];
      content.push({ table: { headerRows: 1, dontBreakRows: true, widths: s.columns.map((c) => c.w || 'auto'), body: [head, ...body, ...foot] }, layout: tableLayout });
    }
    if (s.note) content.push({ text: s.note, fontSize: 8, color: '#777777', margin: [0, 4, 0, 0] });
  }
  return pdfFromDef({
    pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [28, 28, 28, 36], content,
    info: { title: fileTitle || title, creator: 'Sổ bán hàng gốm sứ' },
    defaultStyle: { font: 'Arimo', fontSize: 9, lineHeight: 1.1 },
    footer: (page, n) => ({ columns: [{ text: footerText || fileTitle || title, fontSize: 8, color: '#777777' }, { text: `Trang ${page}/${n}`, alignment: 'right', fontSize: 8, color: '#777777' }], margin: [28, 10, 28, 0] }),
  });
}

// Tải PDF về máy; trả về tên tệp nếu đã lưu
export async function downloadPdf(name, make, toast) {
  try {
    const blob = await make();
    const { saveFile } = await import('../excel.js');
    if (await saveFile(name, blob)) toast?.(`Đã tải ${name}`);
  } catch (e) { toast?.('Không tạo được PDF: ' + e.message, 'err'); }
}
