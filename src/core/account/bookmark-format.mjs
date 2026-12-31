// Game login links may encode credentials as path parameters or arbitrary
// query keys. Retain public pagination and language selections verbatim.
export function portableBookmark(row) {
  if (!row || typeof row !== 'object' || typeof row.id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,80}$/.test(row.id) || typeof row.title !== 'string' ||
      row.title.length > 2048 || !Number.isSafeInteger(row.time) ||
      typeof row.url !== 'string' || row.url.length > 8192) return false;
  try {
    const url = new URL(row.url);
    const path = decodeURIComponent(url.pathname);
    const publicQuery=[...url.searchParams].every(([name,value])=>
      (/^(page|p|offset|limit)$/i.test(name) && /^\d{1,8}$/.test(value)) ||
      (/^(lang|locale)$/i.test(name) && /^[a-z]{2,3}(?:[-_][a-z]{2,4})?$/i.test(value)));
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && publicQuery &&
      !/[#;]/.test(row.url) && !/[?#;]/.test(path) &&
      !/(?:^|\/)(?:jsessionid|session(?:id)?|access[_-]?token|auth[_-]?token|password)(?:[=/]|$)/i.test(path);
  } catch { return false; }
}
