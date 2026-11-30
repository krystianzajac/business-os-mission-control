// JSON.parse that refuses a key written twice in one object. JSON.parse keeps the last one silently,
// which would let a second entry in a settings file override the one a person reads first.
export function parseStrict(raw) {
  if (typeof raw !== 'string') throw new SyntaxError('not text');
  const value = JSON.parse(raw); // from here on the text is known to be valid JSON
  const stack = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '{') stack.push(new Set());
    else if (c === '[') stack.push(null);
    else if (c === '}' || c === ']') stack.pop();
    else if (c === '"') {
      let j = i + 1;
      while (raw[j] !== '"') j += raw[j] === '\\' ? 2 : 1;
      let k = j + 1;
      while (' \t\n\r'.includes(raw[k] ?? 'x')) k += 1;
      if (raw[k] === ':') {
        const key = JSON.parse(raw.slice(i, j + 1)); const keys = stack[stack.length - 1];
        if (keys.has(key)) throw new SyntaxError('repeated key');
        keys.add(key);
      }
      i = j;
    }
  }
  return value;
}
