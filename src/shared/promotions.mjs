export const maxPromotions = 24;
export const defaultPromotionColumns = 3;

export function promotionColumns(value = defaultPromotionColumns) {
  if (!Number.isInteger(value) || value < 1 || value > 6) throw Error('每行广告数须为 1 至 6 的整数');
  return value;
}

export function promotionRowColumns(value = []) {
  if (!Array.isArray(value) || value.length > maxPromotions) throw Error('广告行数超出范围');
  return value.map(n => promotionColumns(n));
}

export function promotionRows(items, columns, rowColumns = []) {
  const rows = [];
  for (let offset = 0; offset < items.length;) {
    const count = rowColumns[rows.length] ?? columns;
    rows.push({columns: count, items: items.slice(offset, offset + count)});
    offset += count;
  }
  return rows;
}

export function promotionFields(row) {
  if (!row || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 64) {
    throw Error('请填写 1–64 字的网站名称');
  }
  if (typeof row.url !== 'string' || row.url.length > 2048 ||
      !/^https?:\/\//i.test(row.url.trim()) || /[\u0000-\u0020\\]/.test(row.url.trim())) {
    throw Error('请填写完整的 HTTP 或 HTTPS 目标网址');
  }
  let url;
  try{url=new URL(row.url.trim());}catch{throw Error('广告网址格式不正确');}
  if(url.href.length>2048)throw Error('广告网址超过 2048 字符');
  if (!url.hostname || url.username || url.password) throw Error('广告网址不能包含登录凭据');
  return {title:row.title.trim(), url:url.href};
}

export function readPromotionFeed(value) {
  if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !Array.isArray(value.items) || value.items.length > maxPromotions) throw Error('广告数据格式无效');
  const ids = new Set();
  const items = value.items.map(row => {
    if (!row || typeof row.id !== 'string' || !/^[a-f0-9-]{36}$/.test(row.id) || ids.has(row.id)) throw Error('广告标识无效');
    ids.add(row.id);
    return {id:row.id,...promotionFields(row)};
  });
  return {revision:value.revision, columns:promotionColumns(value.columns), rowColumns:promotionRowColumns(value.rowColumns), items};
}
