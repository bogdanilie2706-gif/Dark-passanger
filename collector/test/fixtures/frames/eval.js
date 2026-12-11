(async () => {
  const names = ['sandbox-scripts', 'srcdoc', 'sandbox-same-origin'];
  for (let i = 0; i < 40 && names.some((n) => !(window.frameReports || {})[n]); i++) await new Promise((r) => setTimeout(r, 100));
  const r = window.frameReports || {};
  const left = names.filter((n) => !r[n] || r[n].blanket);
  return { reports: r, missingOrBlanket: left, pass: left.length === 0 };
})()
