// Build a minimal text PDF (or a page containing only a graphic) without committing fixtures.
export function pdf(title, text) {
  const stream = text ? 'BT /F1 8 Tf 18 TL 40 700 Td ' + text.split('\n').map(line => `(${line}) Tj`).join(' T* ') + ' ET'
    : '80 80 250 250 re S';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Title (${title}) >>`,
  ];
  let value = '%PDF-1.4\n';
  const offsets = objects.map((item, index) => {
    const offset = value.length;
    value += `${index + 1} 0 obj\n${item}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = value.length;
  value += `xref\n0 7\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value);
}
