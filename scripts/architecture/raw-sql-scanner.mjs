import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Static raw-SQL ownership scanner (Architecture v2 Gate 4, Ticket #688).
 *
 * NOTE: Legacy `db/src/queries/**` is intentionally excluded ONLY until Phase 2b
 * (#693) migrates those queries into their owning context packages and deletes
 * `db/src/queries/`.
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const configsRequire = createRequire(new URL('../../configs/package.json', import.meta.url));
const ts = configsRequire('typescript');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

const TARGET_SCHEMAS = new Set([
  'platform',
  'identity',
  'catalog',
  'partners',
  'school_lists',
  'pricing',
  'orders',
  'inventory',
  'payments',
]);

const RETIRED_SCHEMAS = new Set(['sales', 'school_engine', 'system']);

const ALL_SCHEMAS_PATTERN = [...TARGET_SCHEMAS, ...RETIRED_SCHEMAS].join('|');
const RETIRED_SCHEMA_REF_RE = new RegExp(
  `\\b(${[...RETIRED_SCHEMAS].join('|')})\\.([a-z_][a-z0-9_]*)\\b`,
  'gi',
);
const QUALIFIED_TABLE_REF_SOURCE = `\\b(${ALL_SCHEMAS_PATTERN})\\.([a-z_][a-z0-9_]*)\\b`;
const QUALIFIED_TABLE_REF_RE = new RegExp(QUALIFIED_TABLE_REF_SOURCE, 'gi');
const QUALIFIED_TABLE_REF_TEST_RE = new RegExp(QUALIFIED_TABLE_REF_SOURCE, 'i');
const SQL_KEYWORD_RE = /\b(?:select|insert|update|delete|from|join|alter|drop|create|truncate)\b/i;

const RAW_CLAUSE_RE =
  /\b(delete\s+from|from|join|into|update)\s+("?[a-z_][a-z0-9_]*"?(?:\s*\.\s*"?[a-z_][a-z0-9_]*"?)?)/gi;

const EXPRESSION_PLACEHOLDER_PREFIX = '__FINDEG_EXPR_';

function normalizeOwnerSchema(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  const match = normalized.match(/^packages\/([^/]+)\//);
  if (!match) return null;
  const schemaName = match[1].replace(/-/g, '_');
  return TARGET_SCHEMAS.has(schemaName) ? schemaName : null;
}

function isExcludedPath(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  if (normalized.includes('/__tests__/') || normalized.startsWith('__tests__/')) return true;
  if (normalized.includes('/cypress/') || normalized.startsWith('cypress/')) return true;
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized)) return true;
  if (normalized.endsWith('.d.ts')) return true;
  return false;
}

function listFilesRecursive(dir, results = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return results;
    throw error;
  }
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') {
        continue;
      }
      listFilesRecursive(fullPath, results);
    } else if (entry.isFile()) {
      const dot = entry.name.lastIndexOf('.');
      const ext = dot === -1 ? '' : entry.name.slice(dot);
      if (SOURCE_EXTENSIONS.has(ext)) results.push(fullPath);
    }
  }
  return results;
}

/**
 * Enumerates default scan roots:
 * `packages/*\/src/**`, `backend/src/**`, `frontend/*\/src/**`.
 * Legacy `db/src/queries/**` is excluded until Phase 2b (#693).
 */
export function defaultScanFiles(root = repoRoot) {
  const roots = [join(root, 'backend/src')];

  for (const parent of ['packages', 'frontend']) {
    const parentDir = join(root, parent);
    let children = [];
    try {
      children = readdirSync(parentDir, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const srcDir = join(parentDir, child.name, 'src');
      try {
        if (statSync(srcDir).isDirectory()) roots.push(srcDir);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  const files = [];
  for (const scanRoot of roots) {
    for (const file of listFilesRecursive(scanRoot)) {
      const rel = relative(root, file);
      if (!isExcludedPath(rel)) files.push(file);
    }
  }
  return files.sort();
}

/**
 * Strips SQL line comments, block comments, and single-quoted string literals
 * so prose or string data inside SQL cannot produce false positives.
 */
function stripSqlCommentsAndStrings(sqlText) {
  let out = '';
  let i = 0;
  while (i < sqlText.length) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];

    if (ch === '-' && next === '-') {
      while (i < sqlText.length && sqlText[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sqlText.length && !(sqlText[i] === '*' && sqlText[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < sqlText.length) {
        if (sqlText[i] === "'" && sqlText[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sqlText[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      out += " '' ";
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Extracts CTE names declared via `WITH [RECURSIVE] <cte> [(cols)] AS (...)`
 * (including comma-separated subsequent CTEs) within the same SQL fragment.
 */
function extractCteNames(sanitizedSql) {
  const ctes = new Set();
  const withRegex = /\bwith\s+(?:recursive\s+)?/gi;
  let match;

  while ((match = withRegex.exec(sanitizedSql)) !== null) {
    let pos = match.index + match[0].length;
    while (pos < sanitizedSql.length) {
      while (pos < sanitizedSql.length && /\s/.test(sanitizedSql[pos])) pos += 1;
      const nameMatch = /^"?([a-z_][a-z0-9_]*)"?/i.exec(sanitizedSql.slice(pos));
      if (!nameMatch) break;
      const cteName = nameMatch[1].toLowerCase();
      pos += nameMatch[0].length;

      // Skip optional column list: cte (col1, col2)
      while (pos < sanitizedSql.length && /\s/.test(sanitizedSql[pos])) pos += 1;
      if (sanitizedSql[pos] === '(') {
        pos = skipBalancedParens(sanitizedSql, pos);
        if (pos === -1) break;
      }

      // Expect optional [NOT] MATERIALIZED followed by AS (
      const asMatch = /^\s*as\s+(?:(?:not\s+)?materialized\s+)?\(/i.exec(sanitizedSql.slice(pos));
      if (!asMatch) break;
      ctes.add(cteName);
      pos += asMatch[0].length - 1; // position at '('
      pos = skipBalancedParens(sanitizedSql, pos);
      if (pos === -1) break;

      while (pos < sanitizedSql.length && /\s/.test(sanitizedSql[pos])) pos += 1;
      if (sanitizedSql[pos] === ',') {
        pos += 1;
        continue;
      }
      break;
    }
  }
  return ctes;
}

function skipBalancedParens(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function isNonTableFromClause(sanitizedSql, matchIndex) {
  const before = sanitizedSql.slice(0, matchIndex);
  // IS [NOT] DISTINCT FROM <expr>
  if (/\bdistinct\s*$/i.test(before)) return true;

  // Function-style FROM clauses: EXTRACT(... FROM ...), TRIM(... FROM ...), SUBSTRING(... FROM ...)
  let depth = 0;
  for (let i = before.length - 1; i >= 0; i -= 1) {
    if (before[i] === ')') depth += 1;
    else if (before[i] === '(') {
      if (depth === 0) {
        const fnBefore = before.slice(0, i);
        if (/\b(?:extract|trim|substring|overlay)\s*$/i.test(fnBefore)) return true;
        return false;
      }
      depth -= 1;
    }
  }
  return false;
}

function isSqlClauseKeywordUpdateModifier(sanitizedSql, matchIndex) {
  const before = sanitizedSql.slice(0, matchIndex);
  // SELECT ... FOR UPDATE, ON CONFLICT ... DO UPDATE SET
  return /\b(?:for|do)\s*$/i.test(before);
}

function analyzeSqlFragment({ sqlText, relPath, line, ownerSchema, checkRawClauses }) {
  const violations = [];
  const sanitized = stripSqlCommentsAndStrings(sqlText);
  const cteNames = extractCteNames(sanitized);

  // 1. Retired schema references (always forbidden everywhere in SQL).
  for (const match of sanitized.matchAll(RETIRED_SCHEMA_REF_RE)) {
    violations.push({
      kind: 'retired_schema_sql',
      file: relPath,
      line,
      message: `Retired schema reference "${match[0]}" in SQL (use owning context schema via typed Drizzle queries).`,
    });
  }

  // 2. Cross-schema table references (skip retired schemas already reported above).
  for (const match of sanitized.matchAll(QUALIFIED_TABLE_REF_RE)) {
    const schema = match[1].toLowerCase();
    if (RETIRED_SCHEMAS.has(schema)) continue;
    if (ownerSchema === null || schema !== ownerSchema) {
      violations.push({
        kind: 'cross_schema_sql',
        file: relPath,
        line,
        message: `Cross-schema table reference "${match[0]}" inside ${ownerSchema ? `context "${ownerSchema}"` : 'non-owning app/backend module'}.`,
      });
    }
  }

  // 3. Raw FROM / JOIN / INTO / UPDATE / DELETE FROM table references inside sql`...` etc.
  if (checkRawClauses) {
    for (const match of sanitized.matchAll(RAW_CLAUSE_RE)) {
      const keyword = match[1].replace(/\s+/g, ' ').toLowerCase();
      const rawTarget = match[2].replace(/\s*\.\s*/g, '.').replace(/"/g, '');
      const targetLower = rawTarget.toLowerCase();

      if (targetLower.startsWith(EXPRESSION_PLACEHOLDER_PREFIX.toLowerCase())) continue;
      if (keyword === 'from' && isNonTableFromClause(sanitized, match.index)) continue;
      if (keyword === 'update' && isSqlClauseKeywordUpdateModifier(sanitized, match.index))
        continue;
      if ((keyword === 'from' || keyword === 'join') && cteNames.has(targetLower)) continue;

      violations.push({
        kind: 'raw_table_reference',
        file: relPath,
        line,
        message: `Raw table reference "${match[1]} ${rawTarget}" inside SQL template (use typed Drizzle query builders or interpolated table objects).`,
      });
    }
  }

  return violations;
}

function templateToSqlText(templateNode) {
  if (ts.isNoSubstitutionTemplateLiteral(templateNode)) {
    return templateNode.text;
  }
  if (ts.isTemplateExpression(templateNode)) {
    let text = templateNode.head.text;
    templateNode.templateSpans.forEach((span, idx) => {
      text += ` ${EXPRESSION_PLACEHOLDER_PREFIX}${String(idx)}__ `;
      text += span.literal.text;
    });
    return text;
  }
  return null;
}

function isSqlTag(tag) {
  if (ts.isIdentifier(tag)) return tag.text === 'sql';
  if (ts.isPropertyAccessExpression(tag)) return tag.name.text === 'sql';
  return false;
}

function isSqlCall(callExpr) {
  const expr = callExpr.expression;
  if (ts.isPropertyAccessExpression(expr)) {
    if (
      expr.name.text === 'raw' &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'sql'
    ) {
      return true;
    }
    if (expr.name.text === 'execute' || expr.name.text === 'unsafe') {
      return true;
    }
  }
  return false;
}

/**
 * Scans a single source string for raw-SQL ownership violations.
 */
export function scanSourceForRawSql(sourceText, relPath) {
  const kind =
    relPath.endsWith('.tsx') || relPath.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, kind);
  const ownerSchema = normalizeOwnerSchema(relPath);
  const violations = [];
  const visitedLiterals = new Set();

  function lineOf(node) {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  }

  function visit(node) {
    if (ts.isTaggedTemplateExpression(node) && isSqlTag(node.tag)) {
      const sqlText = templateToSqlText(node.template);
      if (sqlText !== null) {
        visitedLiterals.add(node.template);
        violations.push(
          ...analyzeSqlFragment({
            sqlText,
            relPath,
            line: lineOf(node),
            ownerSchema,
            checkRawClauses: true,
          }),
        );
      }
    } else if (ts.isCallExpression(node) && isSqlCall(node) && node.arguments.length > 0) {
      const firstArg = node.arguments[0];
      let sqlText = null;
      if (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) {
        sqlText = firstArg.text;
      } else if (ts.isTemplateExpression(firstArg)) {
        sqlText = templateToSqlText(firstArg);
      }
      if (sqlText !== null) {
        visitedLiterals.add(firstArg);
        violations.push(
          ...analyzeSqlFragment({
            sqlText,
            relPath,
            line: lineOf(firstArg),
            ownerSchema,
            checkRawClauses: true,
          }),
        );
      }
    } else if (
      !visitedLiterals.has(node) &&
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateExpression(node))
    ) {
      // Skip imports/exports/types/directives and only inspect SQL-like standalone strings.
      const parent = node.parent;
      const isModuleSpecifier =
        ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isLiteralTypeNode(parent);
      if (!isModuleSpecifier) {
        const text = ts.isStringLiteral(node) ? node.text : templateToSqlText(node);
        if (text && SQL_KEYWORD_RE.test(text) && QUALIFIED_TABLE_REF_TEST_RE.test(text)) {
          violations.push(
            ...analyzeSqlFragment({
              sqlText: text,
              relPath,
              line: lineOf(node),
              ownerSchema,
              checkRawClauses: false,
            }),
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

/**
 * Scans the repository source files (excluding legacy `db/src/queries/**` until Phase 2b).
 */
export function scanRepositoryRawSql(root = repoRoot) {
  const files = defaultScanFiles(root);
  const violations = [];
  for (const file of files) {
    const relPath = relative(root, file);
    const sourceText = readFileSync(file, 'utf8');
    violations.push(...scanSourceForRawSql(sourceText, relPath));
  }
  return { fileCount: files.length, violations };
}
