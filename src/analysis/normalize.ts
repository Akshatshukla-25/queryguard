export type SqlOperation =
  | 'select'
  | 'insert'
  | 'update'
  | 'delete'
  | 'begin'
  | 'commit'
  | 'rollback'
  | 'other';

export interface NormalizedSqlResult {
  normalizedSql: string;
  operation: SqlOperation;
  tables: string[];
  parameterCount: number;
}

export interface NormalizedRedisResult {
  command: string;
  normalizedCommand: string;
  keyPattern?: string;
}

type TokenKind =
  | 'ws'
  | 'comment'
  | 'quoted_ident'
  | 'word'
  | 'literal'
  | 'param'
  | 'operator'
  | 'punct';

interface Token {
  kind: TokenKind;
  value: string;
}

const VALUE_PRECEDING_OPERATORS = new Set(['=', '!=', '<>', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '||']);
const VALUE_PRECEDING_KEYWORDS = new Set([
  'where', 'and', 'or', 'not', 'set', 'values', 'limit', 'offset',
  'when', 'then', 'else', 'case', 'on', 'having', 'between', 'like', 'ilike', 'in', 'return',
]);
const KEYWORD_BEFORE_PAREN_SPACE = new Set([
  'in', 'not', 'and', 'or', 'where', 'on', 'values', 'exists', 'any', 'all', 'some',
  'using', 'as', 'over', 'filter', 'from', 'join', 'set', 'case', 'when', 'then', 'else',
]);
const MULTI_CHAR_OPERATORS = [
  '->>', '#>>', '->', '#>', '::', '!=', '<>', '<=', '>=', '||', '@>', '<@', '?|', '?&', '~*', '!~*', '!~', '~~*', '~~',
];

const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isIdentStart = (ch: string): boolean => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
const isIdentPart = (ch: string): boolean => isIdentStart(ch) || isDigit(ch) || ch === '$';
const isWhitespace = (ch: string): boolean => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';

function readDollarTag(sql: string, pos: number): string | null {
  if (sql[pos] !== '$' || isDigit(sql[pos + 1] ?? '')) return null;
  for (let end = pos + 1; end < sql.length; end++) {
    const ch = sql[end]!;
    if (ch === '$') return sql.slice(pos, end + 1);
    if (!isIdentStart(ch) && !isDigit(ch)) return null;
  }
  return null;
}

function readQuoted(sql: string, start: number, quote: '"' | "'", isEscape: boolean): number {
  let i = start + 1;
  while (i < sql.length) {
    const cur = sql[i]!;
    if (isEscape && cur === '\\') {
      i += 2;
      continue;
    }
    if (cur === quote) {
      if (sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return sql.length;
}

function tokenizeSql(sql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i]!;

    if (isWhitespace(ch)) {
      const start = i;
      while (i < n && isWhitespace(sql[i]!)) i++;
      tokens.push({ kind: 'ws', value: sql.slice(start, i) });
      continue;
    }

    if (ch === '-' && sql[i + 1] === '-') {
      const start = i;
      i += 2;
      while (i < n && sql[i] !== '\n') i++;
      tokens.push({ kind: 'comment', value: sql.slice(start, i) });
      continue;
    }

    if (ch === '/' && sql[i + 1] === '*') {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      tokens.push({ kind: 'comment', value: sql.slice(start, i) });
      continue;
    }

    if (ch === '"') {
      const end = readQuoted(sql, i, '"', false);
      tokens.push({ kind: 'quoted_ident', value: sql.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === "'" || ((ch === 'e' || ch === 'E' || ch === 'b' || ch === 'B' || ch === 'x' || ch === 'X') && sql[i + 1] === "'")) {
      const isEscape = ch === 'e' || ch === 'E';
      const quoteStart = ch === "'" ? i : i + 1;
      const end = readQuoted(sql, quoteStart, "'", isEscape);
      tokens.push({ kind: 'literal', value: sql.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '$') {
      if (isDigit(sql[i + 1] ?? '')) {
        const start = i++;
        while (i < n && isDigit(sql[i]!)) i++;
        tokens.push({ kind: 'param', value: sql.slice(start, i) });
        continue;
      }
      const tag = readDollarTag(sql, i);
      if (tag) {
        const closeIdx = sql.indexOf(tag, i + tag.length);
        const end = closeIdx === -1 ? n : closeIdx + tag.length;
        tokens.push({ kind: 'literal', value: sql.slice(i, end) });
        i = end;
        continue;
      }
    }

    if (ch === '?' && sql[i + 1] !== '|' && sql[i + 1] !== '&') {
      tokens.push({ kind: 'param', value: '?' });
      i++;
      continue;
    }

    if (isDigit(ch) || (ch === '.' && isDigit(sql[i + 1] ?? ''))) {
      const start = i;
      while (i < n && isDigit(sql[i]!)) i++;
      if (sql[i] === '.') {
        i++;
        while (i < n && isDigit(sql[i]!)) i++;
      }
      if ((sql[i] === 'e' || sql[i] === 'E') && (isDigit(sql[i + 1] ?? '') || ((sql[i + 1] === '+' || sql[i + 1] === '-') && isDigit(sql[i + 2] ?? '')))) {
        i++;
        if (sql[i] === '+' || sql[i] === '-') i++;
        while (i < n && isDigit(sql[i]!)) i++;
      }
      tokens.push({ kind: 'literal', value: sql.slice(start, i) });
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      while (i < n && isIdentPart(sql[i]!)) i++;
      tokens.push({ kind: 'word', value: sql.slice(start, i) });
      continue;
    }

    if (ch === '(' || ch === ')' || ch === ',' || ch === ';' || ch === '[' || ch === ']') {
      tokens.push({ kind: 'punct', value: ch });
      i++;
      continue;
    }

    const matchedOp = MULTI_CHAR_OPERATORS.find((op) => sql.startsWith(op, i));
    tokens.push({ kind: 'operator', value: matchedOp ?? ch });
    i += matchedOp ? matchedOp.length : 1;
  }

  return tokens;
}

function isValuePosition(prev: Token | undefined): boolean {
  if (!prev) return false;
  if (prev.kind === 'punct') return prev.value === '(' || prev.value === ',' || prev.value === '[';
  if (prev.kind === 'operator') return VALUE_PRECEDING_OPERATORS.has(prev.value);
  return prev.kind === 'word' && VALUE_PRECEDING_KEYWORDS.has(prev.value.toLowerCase());
}

function findMatchingParen(tokens: Token[], openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    if (tokens[i]?.kind === 'punct' && tokens[i]?.value === '(') depth++;
    else if (tokens[i]?.kind === 'punct' && tokens[i]?.value === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isSimpleLiteralOrParamList(slice: Token[]): boolean {
  if (slice.length === 0) return false;
  let i = 0;
  while (i < slice.length) {
    const tok = slice[i]!;
    const isScalar =
      tok.kind === 'literal' ||
      tok.kind === 'param' ||
      (tok.kind === 'word' && /^(null|true|false|default)$/i.test(tok.value));
    if (!isScalar) return false;

    i++;
    if (slice[i]?.kind === 'operator' && slice[i]?.value === '::') {
      i++;
      while (
        i < slice.length &&
        (slice[i]?.kind === 'word' ||
          slice[i]?.kind === 'quoted_ident' ||
          (slice[i]?.kind === 'operator' && slice[i]?.value === '.') ||
          (slice[i]?.kind === 'punct' && (slice[i]?.value === '[' || slice[i]?.value === ']')))
      ) {
        i++;
      }
    }
    if (i < slice.length) {
      if (slice[i]?.kind === 'punct' && slice[i]?.value === ',') i++;
      else return false;
    }
  }
  return true;
}

function collapseListsAndRenumber(tokens: Token[]): { tokens: Token[]; paramCount: number } {
  const collapsed: Token[] = [];
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i]!;
    const lower = tok.kind === 'word' ? tok.value.toLowerCase() : '';

    if (lower === 'in' && tokens[i + 1]?.kind === 'punct' && tokens[i + 1]?.value === '(') {
      const closeIdx = findMatchingParen(tokens, i + 1);
      if (closeIdx !== -1 && isSimpleLiteralOrParamList(tokens.slice(i + 2, closeIdx))) {
        collapsed.push({ kind: 'word', value: 'in' }, { kind: 'punct', value: '(' }, { kind: 'param', value: '$?' }, { kind: 'punct', value: ')' });
        i = closeIdx + 1;
        continue;
      }
    }

    if (lower === 'values' && tokens[i + 1]?.kind === 'punct' && tokens[i + 1]?.value === '(') {
      let cursor = i + 1;
      let tupleCount = 0;
      let allSimple = true;
      while (cursor < tokens.length && tokens[cursor]?.kind === 'punct' && tokens[cursor]?.value === '(') {
        const closeIdx = findMatchingParen(tokens, cursor);
        if (closeIdx === -1 || !isSimpleLiteralOrParamList(tokens.slice(cursor + 1, closeIdx))) {
          allSimple = false;
          break;
        }
        tupleCount++;
        cursor = closeIdx + 1;
        if (tokens[cursor]?.kind === 'punct' && tokens[cursor]?.value === ',') cursor++;
        else break;
      }
      if (allSimple && tupleCount > 1) {
        collapsed.push({ kind: 'word', value: 'values' }, { kind: 'punct', value: '(' }, { kind: 'param', value: '$?' }, { kind: 'punct', value: ')' });
        i = cursor;
        continue;
      }
    }

    collapsed.push(tok);
    i++;
  }

  let paramCount = 0;
  const finalTokens = collapsed.map((t) => {
    if (t.kind === 'param' && t.value === '$?') return t;
    if (t.kind === 'literal' || t.kind === 'param') {
      return { kind: 'param' as const, value: `$${++paramCount}` };
    }
    return t.kind === 'word' ? { kind: 'word' as const, value: t.value.toLowerCase() } : t;
  });

  return { tokens: finalTokens, paramCount };
}

function formatTokens(tokens: Token[]): string {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct' && tok.value === ';' && i === tokens.length - 1) continue;

    const prev = out.length > 0 ? tokens[i - 1] : undefined;
    if (prev) {
      const noSpaceBefore =
        (tok.kind === 'punct' && (tok.value === ',' || tok.value === ';' || tok.value === ')' || tok.value === ']')) ||
        (tok.kind === 'operator' && (tok.value === '.' || tok.value === '::')) ||
        (tok.kind === 'punct' && tok.value === '(' && prev.kind === 'word' && !KEYWORD_BEFORE_PAREN_SPACE.has(prev.value));
      const noSpaceAfterPrev =
        (prev.kind === 'punct' && (prev.value === '(' || prev.value === '[')) ||
        (prev.kind === 'operator' && (prev.value === '.' || prev.value === '::'));
      if (!noSpaceBefore && !noSpaceAfterPrev) out.push(' ');
    }
    out.push(tok.value);
  }
  return out.join('').trim();
}

function extractOperation(tokens: Token[]): SqlOperation {
  let i = 0;
  while (i < tokens.length && tokens[i]?.kind === 'punct' && tokens[i]?.value === '(') i++;
  const first = tokens[i];
  if (!first || first.kind !== 'word') return 'other';

  const kw = first.value.toLowerCase();
  if (kw === 'select' || kw === 'insert' || kw === 'update' || kw === 'delete') return kw;
  if (kw === 'begin' || kw === 'start') return 'begin';
  if (kw === 'commit' || kw === 'end') return 'commit';
  if (kw === 'rollback') return 'rollback';

  if (kw === 'with') {
    let depth = 0;
    for (let j = i + 1; j < tokens.length; j++) {
      const t = tokens[j]!;
      if (t.kind === 'punct' && t.value === '(') depth++;
      else if (t.kind === 'punct' && t.value === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && t.kind === 'word') {
        const inner = t.value.toLowerCase();
        if (inner === 'select' || inner === 'insert' || inner === 'update' || inner === 'delete') return inner;
      }
    }
    return 'select';
  }
  return 'other';
}

function unquoteIdentifier(tok: Token): string {
  return tok.kind === 'quoted_ident'
    ? tok.value.slice(1, -1).replace(/""/g, '"')
    : tok.value.toLowerCase();
}

function extractTables(tokens: Token[]): string[] {
  const tables = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.kind !== 'word') continue;
    const kw = tok.value.toLowerCase();
    if (kw !== 'from' && kw !== 'join' && kw !== 'into' && kw !== 'update') continue;

    const next = tokens[i + 1];
    if (!next || (next.kind !== 'word' && next.kind !== 'quoted_ident')) continue;

    // Handle schema.table -> check qualifier first
    const hasSchema =
      tokens[i + 2]?.kind === 'operator' &&
      tokens[i + 2]?.value === '.' &&
      (tokens[i + 3]?.kind === 'word' || tokens[i + 3]?.kind === 'quoted_ident');
    const tableTok = hasSchema ? tokens[i + 3]! : next;
    const afterTable = tokens[hasSchema ? i + 4 : i + 2];

    // Skip table-valued functions like FROM unnest(...), while preserving INSERT INTO "Post" (...)
    if (kw !== 'into' && afterTable?.kind === 'punct' && afterTable?.value === '(') continue;
    tables.add(unquoteIdentifier(tableTok));
  }
  return Array.from(tables);
}

export function normalizeSql(rawSql: string): NormalizedSqlResult {
  const rawTokens = tokenizeSql(rawSql);
  const meaningful: Token[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i]!;
    if (tok.kind === 'ws' || tok.kind === 'comment') continue;

    if (
      tok.kind === 'operator' &&
      (tok.value === '-' || tok.value === '+') &&
      rawTokens[i + 1]?.kind === 'literal' &&
      isValuePosition(meaningful[meaningful.length - 1])
    ) {
      meaningful.push({ kind: 'literal', value: `${tok.value}${rawTokens[i + 1]!.value}` });
      i++;
      continue;
    }

    if (tok.kind === 'word') {
      const lower = tok.value.toLowerCase();
      const prev = meaningful[meaningful.length - 1];
      const prevIs = prev?.kind === 'word' && (prev.value.toLowerCase() === 'is' || prev.value.toLowerCase() === 'not');
      if ((lower === 'true' || lower === 'false') && !prevIs && isValuePosition(prev)) {
        meaningful.push({ kind: 'literal', value: lower });
        continue;
      }
    }

    meaningful.push(tok);
  }

  const operation = extractOperation(meaningful);
  const tables = extractTables(meaningful);
  const { tokens: normalizedTokens, paramCount } = collapseListsAndRenumber(meaningful);
  return {
    normalizedSql: formatTokens(normalizedTokens),
    operation,
    tables,
    parameterCount: paramCount,
  };
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const HEX_RE = /\b[0-9a-f]{12,}\b/gi;
const NUMERIC_SEGMENT_RE = /(^|[:/_-])\d+(?=$|[:/_-])/g;

export function normalizeRedisKey(key: string, mode: 'strict' | 'prefix' = 'strict'): string {
  if (mode === 'prefix') {
    const sepIndex = key.indexOf(':');
    if (sepIndex > 0) return `${key.slice(0, sepIndex)}:*`;
  }
  return key
    .replace(UUID_RE, '{uuid}')
    .replace(EMAIL_RE, '{email}')
    .replace(HEX_RE, '{hash}')
    .replace(NUMERIC_SEGMENT_RE, '$1{id}');
}

const MULTI_KEY_COMMANDS = new Set(['MGET', 'DEL', 'UNLINK', 'EXISTS', 'TOUCH']);

export function normalizeRedisCommand(
  rawCommand: string,
  args: unknown[] = [],
  mode: 'strict' | 'prefix' = 'strict'
): NormalizedRedisResult {
  const command = rawCommand.trim().toUpperCase();
  const stringArgs = args.map((a) => (typeof a === 'string' || typeof a === 'number' ? String(a) : ''));

  if (stringArgs.length === 0 || !stringArgs[0]) {
    return { command, normalizedCommand: command };
  }

  const keyPattern = normalizeRedisKey(stringArgs[0], mode);
  if (MULTI_KEY_COMMANDS.has(command)) {
    return {
      command,
      normalizedCommand: `${command} ${keyPattern}${stringArgs.length > 1 ? ' ...' : ''}`,
      keyPattern,
    };
  }
  if (command === 'MSET' || command === 'MSETNX') {
    return { command, normalizedCommand: `${command} ${keyPattern} $...`, keyPattern };
  }
  if (command === 'HGET' || command === 'HSET' || command === 'HDEL' || command === 'HEXISTS') {
    const field = stringArgs[1] ? ` ${normalizeRedisKey(stringArgs[1], mode)}` : '';
    return { command, normalizedCommand: `${command} ${keyPattern}${field}`, keyPattern };
  }
  return { command, normalizedCommand: `${command} ${keyPattern}`, keyPattern };
}
