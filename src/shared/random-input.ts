export const randomCharacterSets = {
  digits: "0123456789",
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  text: "清风明月星辰山河云海长安春夏秋冬青松白鹿飞羽紫竹天涯江湖烟雨花落归来",
};
type Part = { characters: string[]; min: number; max: number };
type Params = Record<string, string | number | boolean | null>;
export function normalizeRandomSettings(input: unknown): Params {
  const raw = input ?? {};
  if (typeof raw !== "object" || Array.isArray(raw))
    throw Error("随机输入配置无效");
  const defaults: Params = {
      mode: "letters",
      minLength: 6,
      maxLength: 6,
      letterCase: "lower",
      characters: "",
      nonzero: false,
      pattern: "[a-z]{6}[0-9]{4}",
      prefix: "",
      suffix: "",
      saveAs: "",
    },
    p: Params = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (typeof value !== typeof defaults[key])
      throw Error("随机输入参数类型无效");
    p[key] = value as string | number | boolean;
  }
  if (
    !["text", "digits", "letters", "mixed", "format"].includes(
      String(p.mode),
    ) ||
    !["lower", "upper", "mixed"].includes(String(p.letterCase))
  )
    throw Error("随机输入选项无效");
  for (const key of ["characters", "prefix", "suffix", "pattern"]) {
    if (String(p[key]).length > (key === "pattern" ? 1000 : 500))
      throw Error("随机输入参数过长");
  }
  if (
    p.saveAs &&
    (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(String(p.saveAs)) ||
      ["constructor", "prototype", "__proto__"].includes(String(p.saveAs)))
  )
    throw Error("随机结果变量名称无效");
  compileRandomInput(p);
  return p;
}
const unique = (text: string) => [...new Set(Array.from(text))];
const count = (value: string, min = 1, max = 1000) => {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(n) || n < min || n > max)
    throw Error("随机长度需为1–1000整数");
  return n;
};
export function compileRandomInput(p: Params): {
  parts: Part[];
  min: number;
  max: number;
  prefix: string;
  suffix: string;
} {
  const prefix = String(p.prefix || ""),
    suffix = String(p.suffix || "");
  const chinese = String(p.characters || randomCharacterSets.text),
    letters =
      p.letterCase === "upper"
        ? randomCharacterSets.upper
        : p.letterCase === "mixed"
          ? randomCharacterSets.lower + randomCharacterSets.upper
          : randomCharacterSets.lower;
  const pools: Record<string, string> = {
    文字: chinese,
    汉字: chinese,
    数字: randomCharacterSets.digits,
    字母: letters,
    大写: randomCharacterSets.upper,
    小写: randomCharacterSets.lower,
  };
  let parts: Part[] = [];
  if (p.mode !== "format") {
    const min = Number(p.minLength),
      max = Number(p.maxLength);
    if (
      !Number.isInteger(min) ||
      !Number.isInteger(max) ||
      min < 1 ||
      max > 1000 ||
      min > max
    )
      throw Error("随机长度应满足1≤最短≤最长≤1000");
    const characters = unique(
      p.mode === "digits"
        ? randomCharacterSets.digits
        : p.mode === "letters"
          ? letters
          : p.mode === "mixed"
            ? letters + randomCharacterSets.digits
            : chinese,
    );
    if (!characters.length) throw Error("随机字符集不能为空");
    if (p.mode === "digits" && p.nonzero) {
      parts = [{ characters: Array.from("123456789"), min: 1, max: 1 }];
      if (max > 1) parts.push({ characters, min: min - 1, max: max - 1 });
    } else parts = [{ characters, min, max }];
  } else {
    const pattern = String(p.pattern || "");
    if (!pattern) throw Error("请填写自定义随机格式");
    let i = 0;
    const quantifier = () => {
      if (!/^\{\d/.test(pattern.slice(i))) return { min: 1, max: 1 };
      const m = /^\{(\d+)(?:,(\d+))?\}/.exec(pattern.slice(i));
      if (!m) throw Error("格式中的长度写法无效");
      i += m[0].length;
      const min = count(m[1]),
        max = count(m[2] || m[1]);
      if (min > max) throw Error("随机长度范围顺序无效");
      return { min, max };
    };
    while (i < pattern.length) {
      let characters: string[], fixed: undefined | { min: number; max: number };
      const c = pattern[i++];
      if (c === "[") {
        let content = "";
        while (i < pattern.length && pattern[i] !== "]") {
          if (pattern[i] === "\\") {
            i++;
            if (i >= pattern.length) throw Error("字符集转义未完成");
          }
          content += pattern[i++];
        }
        if (pattern[i++] !== "]" || !content)
          throw Error("随机字符集括号未闭合或为空");
        characters = [];
        const values = Array.from(content);
        for (let n = 0; n < values.length; n++) {
          if (n + 2 < values.length && values[n + 1] === "-") {
            const a = values[n].codePointAt(0)!,
              b = values[n + 2].codePointAt(0)!;
            if (a > b || b - a > 256) throw Error("字符范围无效或过大");
            for (let code = a; code <= b; code++)
              characters.push(String.fromCodePoint(code));
            n += 2;
          } else characters.push(values[n]);
        }
        characters = [...new Set(characters)];
      } else if (c === "\\") {
        const next = pattern[i++];
        if (!next) throw Error("格式转义未完成");
        characters = Array.from(
          next === "d"
            ? randomCharacterSets.digits
            : next === "w"
              ? randomCharacterSets.lower +
                randomCharacterSets.upper +
                randomCharacterSets.digits +
                "_"
              : next === "a"
                ? letters
                : next,
        );
      } else if (c === "{") {
        const m = /^(文字|汉字|数字|字母|大写|小写):(\d+)(?:,(\d+))?\}/.exec(
          pattern.slice(i),
        );
        if (!m) throw Error("格式占位符无效，例如 {数字:4}");
        i += m[0].length;
        characters = unique(pools[m[1]]);
        fixed = { min: count(m[2]), max: count(m[3] || m[2]) };
        if (fixed.min > fixed.max) throw Error("随机长度范围顺序无效");
      } else {
        if ("]}()*+?|^$".includes(c))
          throw Error("不支持此格式符号；使用字符集、长度或转义文字");
        const cp = pattern.codePointAt(i - 1)!;
        const literal = String.fromCodePoint(cp);
        if (literal.length === 2) i++;
        characters = [literal];
      }
      if (
        !characters.length ||
        characters.some((c) => /[\u0000-\u001f\u007f]/.test(c))
      )
        throw Error("随机字符集含不可填写字符");
      parts.push({ characters, ...(fixed || quantifier()) });
    }
  }
  const min = parts.reduce(
      (sum, p) => sum + p.min,
      Array.from(prefix + suffix).length,
    ),
    max = parts.reduce(
      (sum, p) => sum + p.max,
      Array.from(prefix + suffix).length,
    );
  if (
    parts.some((part) =>
      part.characters.some((c) => /[\u0000-\u001f\u007f]/.test(c)),
    )
  )
    throw Error("随机字符集含不可填写字符");
  if (
    !parts.length ||
    max > 5000 ||
    /[\u0000-\u001f\u007f]/.test(prefix + suffix)
  )
    throw Error("生成内容过长或含不可填写字符，最多5000字");
  return { parts, min, max, prefix, suffix };
}
export function generateRandomInput(
  p: Params,
  choose: (upper: number) => number,
): string {
  const plan = compileRandomInput(p);
  let result = plan.prefix;
  for (const part of plan.parts) {
    const length =
      part.min + (part.max > part.min ? choose(part.max - part.min + 1) : 0);
    for (let n = 0; n < length; n++)
      result +=
        part.characters[
          part.characters.length === 1 ? 0 : choose(part.characters.length)
        ];
  }
  result += plan.suffix;
  if (result.length > 5000) throw Error("生成内容超过输入长度限制");
  return result;
}
