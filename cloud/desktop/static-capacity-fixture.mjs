// Loaded only by the disposable test proxy. Each edge serves one simulated user's windows.
const windows = new Map();
export function serveTextFixture(url, request, response) {
  if (url.pathname === '/static-capacity/stats') {
    const from = Number(url.searchParams.get('from')), to = Number(url.searchParams.get('to'));
    const pages = [...windows].map(([identity, state]) => {
      const events = state.events.filter(time => time >= from && time <= to);
      const boundaries = [from, ...events, to], hist = [];
      let maxGap = 0;
      for (let i = 1; i < boundaries.length; i++) {
        const gap = boundaries[i] - boundaries[i - 1];
        maxGap = Math.max(maxGap, gap);
        const bucket = Math.min(1199, Math.floor(gap / 50));
        hist[bucket] = (hist[bucket] || 0) + 1;
      }
      return {identity, count:events.length, errors:state.errors, hist, maxGap, started:from, measuredAt:to};
    });
    response.writeHead(200, {'Content-Type':'application/json'});
    response.end(JSON.stringify(pages));
    return;
  }
  const match = /^\/static-capacity\/(u\d+-w\d+)\/(\d{1,8})$/.exec(url.pathname);
  if (!match) {response.writeHead(404);response.end();return;}
  const [, identity, cursor] = match;
  const sequence = Number(cursor);
  const state = windows.get(identity) || {cursor:-1, events:[], errors:0};
  windows.set(identity, state);
  const cookie = request.headers.cookie?.match(/(?:^|;\s*)capacity_window=([^;]+)/)?.[1];
  if (request.method !== 'GET' || sequence !== state.cursor + 1 ||
      (sequence === 0 ? cookie !== undefined : cookie !== identity)) {
    state.errors++;response.writeHead(409);response.end('Fixture cursor or session mismatch');return;
  }
  state.cursor = sequence;
  if (sequence > 0) state.events.push(Date.now());
  response.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    ...(sequence === 0 ? {'Set-Cookie':'capacity_window='+identity+'; Path=/; HttpOnly'} : {})});
  response.end(`<!doctype html><html lang="zh"><meta charset="utf-8"><title>文字任务</title><p>已执行 ${sequence} 次</p><a href="/static-capacity/${identity}/${sequence+1}">继续 ${identity}</a></html>`);
}
