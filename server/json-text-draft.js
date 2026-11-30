// The draft is a preview of one top-level JSON string. The caller still
// validates the full model response before accepting the result.
export function observeJsonText(field, onText, { notifyOnClose = false } = {}) {
  let buffer = '';
  let offset;
  let previous = '';
  let finished = false;
  return delta => {
    if (finished) return;
    buffer += delta;
    if (offset === undefined) {
      // Allow the same opening code fence as the final JSON parser.
      const opening = /^\s*(?:```(?:json)?\s*)?\{/i.exec(buffer);
      if (opening) {
        let depth = 1;
        let before = '{';
        const tokens = /\s*("(?:[^"\\]|\\[\s\S])*"|[{}\[\],:]|[^\s"{}\[\],:]+)/gy;
        tokens.lastIndex = opening[0].length;
        for (const token of buffer.matchAll(tokens)) {
          const value = token[1];
          if (depth === 1 && (before === '{' || before === ',') && value === JSON.stringify(field)) {
            const end = token.index + token[0].length;
            const start = /^\s*:\s*"/.exec(buffer.slice(end));
            if (start) offset = end + start[0].length;
            break;
          }
          if (value === '{' || value === '[') depth++;
          if (value === '}' || value === ']') depth--;
          if (!depth) break;
          before = value;
        }
      }
      if (offset === undefined) {
        if (buffer.length > 65_536) finished = true;
        return;
      }
    }
    // Hold a split JSON escape until it is complete, including Unicode escapes.
    const encoded = /^(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*/.exec(buffer.slice(offset, offset + 210_001))[0];
    const text = JSON.parse('"' + encoded + '"').slice(0, 35_000).replace(/[\uD800-\uDBFF]$/, '');
    const complete = buffer[offset + encoded.length] === '"';
    finished = complete || text.length >= 35_000 || encoded.length >= 210_000;
    if (text.trim() && (text !== previous || (notifyOnClose && complete))) {
      previous = text;
      onText(text, { complete });
    }
  };
}
