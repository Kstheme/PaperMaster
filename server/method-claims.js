export function methodClaim(row, key) {
  if (key === 'mechanism') return row.fields[key] ?? row.metaMethod?.mechanism;
  return row.fields[key];
}
