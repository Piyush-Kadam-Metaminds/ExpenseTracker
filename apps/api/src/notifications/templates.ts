/** Escapes text for HTML email bodies; merchant names and comments come from users. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

interface Action {
  label: string;
  url: string;
}

/** One plain layout for every email: a heading, a few lines, an optional button and a second link beside it. */
export function renderEmail(opts: { heading: string; lines: string[]; action?: Action; secondary?: Action }) {
  const actions = [opts.action, opts.secondary].filter((a) => a !== undefined);
  const text = [opts.heading, '', ...opts.lines, ...(actions.length > 0 ? ['', ...actions.map((a) => `${a.label}: ${a.url}`)] : [])].join('\n');
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#0f172a;max-width:560px;margin:24px auto;padding:0 16px">
<h2 style="font-size:18px;margin:0 0 12px">${escapeHtml(opts.heading)}</h2>
${opts.lines.map((l) => `<p style="margin:0 0 8px;line-height:1.5">${escapeHtml(l)}</p>`).join('\n')}
${
  opts.action
    ? `<p style="margin:20px 0"><a href="${escapeHtml(opts.action.url)}" style="background:#0f766e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">${escapeHtml(opts.action.label)}</a>${
        opts.secondary ? ` <a href="${escapeHtml(opts.secondary.url)}" style="color:#0f766e;padding:10px 12px;display:inline-block">${escapeHtml(opts.secondary.label)}</a>` : ''
      }</p>`
    : ''
}
<p style="color:#64748b;font-size:12px;margin-top:24px">IT Expense Tracker</p>
</body></html>`;
  return { text, html };
}
