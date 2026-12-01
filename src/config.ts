import { parse, type Expression, type CallStatement, type Chunk, type Node } from 'luaparse';
import { fromOptions, options, record, utf8Bytes, utf8Length } from './appearance';
import { parseHardwareCommand, readHardwareKey, type HardwareBindings } from './hardware';

export const maxConfigBytes = 192 * 1024;
const maxSourceFiles = 128;
const maxFilenameLength = 128;
const sourceFilename = /^[A-Za-z0-9_][A-Za-z0-9._@-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._@-]*)*\.(lua|conf)$/i;
const moduleName = /^[\w@-]+(?:[./][\w@-]+)*$/;
export type ConfigFormat = 'lua' | 'conf';
interface SourceFile { name: string; text: string }
export interface ConfigSource {
  format: ConfigFormat;
  text: string;
  name?: string;
  modules?: SourceFile[];
  companions?: SourceFile[];
  aliases?: Record<string, string>;
}

export function configBytes(source: ConfigSource) {
  const size = (name: string, text: string) => utf8Length(name) + utf8Length(text);
  return size(source.name ?? '', source.text)
    + [...(source.modules ?? []), ...(source.companions ?? [])].reduce((total, file) => total + size(file.name, file.text), 0)
    + Object.entries(source.aliases ?? {}).reduce((total, [name, filename]) => total + size(name, filename), 0);
}

export function isConfigFilename(name: unknown, format: ConfigFormat): name is string {
  if (typeof name !== 'string' || name.length > maxFilenameLength) return false;
  if (name.split('/').some(seg => seg === '.' || seg === '..')) return false;
  const match = sourceFilename.exec(name);
  return match?.[0] === name && match[1]?.toLowerCase() === format;
}

function isModuleName(name: string) {
  return name.length <= maxFilenameLength && moduleName.exec(name)?.[0] === name;
}

export function readPreviewSource(raw: unknown): ConfigSource | undefined {
  const data = record(raw);
  if ((data?.format !== 'lua' && data?.format !== 'conf') || typeof data.text !== 'string'
    || data.text.length > maxConfigBytes) return;

  const source: ConfigSource = { format: data.format, text: data.text };
  if (data.name !== undefined) {
    if (!isConfigFilename(data.name, source.format)) return;
    source.name = data.name;
  }

  const moduleNames = new Set([source.name ?? (source.format === 'lua' ? 'hyprland.lua' : 'hyprland.conf')]);
  for (const [field, format] of [['modules', source.format], ['companions', 'conf']] as const) {
    const files = data[field];
    if (files === undefined) continue;
    if (!Array.isArray(files) || files.length >= maxSourceFiles) return;
    const names = field === 'modules' ? moduleNames : new Set(source.name ? [source.name] : []);
    const validated: SourceFile[] = [];
    for (const value of files) {
      const file = record(value);
      if (!isConfigFilename(file?.name, format) || typeof file?.text !== 'string'
        || file.text.length > maxConfigBytes || names.has(file.name)) return;
      names.add(file.name);
      validated.push({ name: file.name, text: file.text });
    }
    source[field] = validated;
  }
  if (moduleNames.size + (source.companions?.length ?? 0) > maxSourceFiles) return;

  if (data.aliases !== undefined) {
    const aliases = record(data.aliases);
    if (source.format !== 'lua' || !aliases) return;
    const entries = Object.entries(aliases);
    if (entries.length > maxSourceFiles) return;
    const validated: Array<[string, string]> = [];
    for (const [name, filename] of entries) {
      if (!isModuleName(name) || typeof filename !== 'string' || !moduleNames.has(filename)) return;
      validated.push([name, filename]);
    }
    source.aliases = Object.fromEntries(validated);
  }
  return configBytes(source) <= maxConfigBytes ? source : undefined;
}

function normalizeRelative(baseFile: string, target: string) {
  const clean = target.trim().replace(/^['"]|['"]$/g, '')
    .replace(/^(?:~|\$HOME)\/\.config\/hypr\//i, '')
    .replace(/^\.\//, '');
  if (clean.startsWith('/') || clean.startsWith('~')) {
    const afterHypr = /\/hypr\/(.+)$/i.exec(clean)?.[1];
    return afterHypr ?? clean.split('/').at(-1) ?? '';
  }
  const baseDir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : '';
  const parts = [...(baseDir ? baseDir.split('/') : []), ...clean.split('/')];
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') { stack.pop(); continue; }
    stack.push(part);
  }
  return stack.join('/');
}

function hyprlang(source: ConfigSource) {
  const values = new Map<string, unknown>();
  const variables = new Map<string, string>();
  const hardware: HardwareBindings = {};
  const scopes: string[] = [];
  const expand = (value: string) => value.replace(/\$\{?([\w-]+)\}?/g, (whole, key: string) => variables.get('$' + key) ?? whole);
  const files = new Map<string, string>([[source.name ?? 'hyprland.conf', source.text]]);
  for (const mod of source.modules ?? []) files.set(mod.name, mod.text);
  const visited = new Set<string>();

  function resolveConf(currentFile: string, rawPath: string): string | undefined {
    const expanded = expand(rawPath);
    const norm = normalizeRelative(currentFile, expanded);
    if (files.has(norm)) return norm;
    const base = norm.split('/').at(-1) ?? '';
    const byBase = [...files.keys()].filter(name => (name.split('/').at(-1) ?? '') === base);
    return byBase.length === 1 ? byBase[0] : undefined;
  }

  function parseFile(filename: string, text: string) {
    if (visited.has(filename)) return;
    visited.add(filename);
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/(?:^|\s)#.*$/, '').trim();
      if (!line) continue;
      if (/^}[\s,]*$/.test(line)) {
        scopes.pop();
        continue;
      }
      const section = /^([\w.:-]+)\s*\{$/.exec(line)?.[1];
      if (section) {
        scopes.push(section);
        continue;
      }
      const assignment = /^([\w$.:-]+)\s*=\s*(.*)$/.exec(line);
      const [, name, value] = assignment ?? [];
      if (!name || value === undefined) continue;
      if (name.startsWith('$')) variables.set(name, expand(value));
      else if (!scopes.length && name === 'source') {
        const included = resolveConf(filename, value);
        if (included) parseFile(included, files.get(included)!);
      } else if (!scopes.length && /^bind[elmr]*$/.test(name)) {
        const [modifiers, key, dispatcher, ...command] = expand(value).split(',');
        const hardwareKey = readHardwareKey(key);
        if (!modifiers?.trim() && hardwareKey) {
          hardware[hardwareKey] = dispatcher?.trim() === 'exec' ? parseHardwareCommand(command.join(',')) : null;
        }
      } else values.set([...scopes, name.replaceAll(':', '.')].join('.'), expand(value));
    }
  }

  parseFile(source.name ?? 'hyprland.conf', source.text);
  return { values, hardware };
}

function parseLua(text: string, onCreateNode?: (node: Node) => void) {
  // luaparse expects byte-valued strings. Keep Unicode outside option names readable.
  const bytes = utf8Bytes(text);
  let encoded = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    encoded += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return parse(encoded, { luaVersion: '5.3', encodingMode: 'pseudo-latin1', onCreateNode });
}

function luaFiles(source: ConfigSource) {
  return [{ name: source.name ?? 'hyprland.lua', text: source.text }, ...(source.modules ?? [])];
}

function moduleStem(name: string) {
  const filename = /\.lua$/i.test(name) || name.includes('/')
    ? name.split('/').at(-1) : name.split('.').at(-1);
  return filename?.replace(/\.lua$/i, '') ?? '';
}

function exactModule(name: string, files: SourceFile[]) {
  const stripped = name.replace(/\.lua$/i, '');
  const slashed = stripped.replaceAll('.', '/');
  const candidates = [
    stripped + '.lua',
    slashed + '.lua',
    slashed + '/init.lua',
    moduleStem(name) + '.lua',
  ];
  for (const filename of candidates) {
    const exact = files.find(file => file.name === filename)
      ?? files.find(file => file.name.replace(/\.lua$/i, '.lua') === filename);
    if (exact) return exact.name;
  }
}

export interface ModuleAlias { name: string; candidates: string[]; selected?: string }

function collectRequireNames(node: Node, requested: Set<string>) {
  if (node.type !== 'CallExpression' && node.type !== 'StringCallExpression') return;
  const argument = node.type === 'CallExpression' ? node.arguments[0] : node.argument;
  if (node.base.type !== 'Identifier' || node.base.name !== 'require' || argument?.type !== 'StringLiteral') return;
  const name = argument.value;
  if (typeof name === 'string' && isModuleName(name)) requested.add(name);
}

function aliasFor(source: ConfigSource, name: string, files: SourceFile[]): ModuleAlias {
  const prefix = moduleStem(name) + '-';
  const candidates = files.map(file => file.name)
    .filter(filename => filename.startsWith(prefix) && /\.lua$/i.test(filename)).sort();
  const configured = source.aliases && Object.hasOwn(source.aliases, name) ? source.aliases[name] : undefined;
  const selected = configured && candidates.includes(configured) ? configured : candidates.length === 1 ? candidates[0] : undefined;
  return { name, candidates, ...(selected ? { selected } : {}) };
}

export function moduleAliases(source: ConfigSource): ModuleAlias[] {
  if (source.format !== 'lua') return [];
  const files = luaFiles(source);
  const requested = new Set<string>();
  for (const file of files) {
    try {
      parseLua(file.text, node => collectRequireNames(node, requested));
    } catch {
      // The source parser reports syntax diagnostics separately.
    }
  }
  return [...requested].filter(name => !exactModule(name, files)).map(name => aliasFor(source, name, files));
}

type LuaValue = string | number | boolean | LuaTable | undefined;
type LuaTable = Map<string | number, LuaValue>;
const optionPaths: readonly string[] = Object.values(options).map(({ path }) => path);

function lua(source: ConfigSource) {
  const diagnostics = new Set<string>();
  const values = new Map<string, unknown>();
  const hardware: HardwareBindings = {};
  const files = luaFiles(source);
  const chunks = new Map<string, Chunk>();
  const loaded = new Map<string, LuaValue>();
  const requested = new Set<string>();

  for (const file of files) {
    if (chunks.has(file.name)) {
      diagnostics.add(`More than one uploaded file is named ${file.name}.`);
      continue;
    }
    try {
      chunks.set(file.name, parseLua(file.text, node => collectRequireNames(node, requested)));
    } catch (error) {
      diagnostics.add(`${file.name}: ${error instanceof Error ? error.message : 'Invalid Lua syntax.'}`);
    }
  }

  function apply(table: LuaTable, prefix = '') {
    for (const [key, value] of table) {
      if (typeof key !== 'string') continue;
      const path = prefix + key;
      if (path === options.activeBorder.path || path === options.inactiveBorder.path || path === options.shadowColor.path) {
        const colors = value instanceof Map ? value.get('colors') : undefined;
        values.set(path, colors instanceof Map ? colors.get(1) : value);
      } else if ((path === options.innerGap.path || path === options.outerGap.path) && value instanceof Map) {
        values.set(path, value.get('top'));
      } else if (optionPaths.includes(path)) {
        values.set(path, value);
      } else if (value instanceof Map && optionPaths.some((option) => option.startsWith(path + '.'))) {
        apply(value, path + '.');
      }
    }
  }

  // Read data expressions and known calls. Uploaded Lua is never executed.
  function read(name: string): LuaValue {
    if (loaded.has(name)) return loaded.get(name);
    loaded.set(name, undefined);
    const locals = new Map<string, LuaValue>();

    function call(expression: CallStatement['expression']): LuaValue {
      const { base } = expression;
      const argument = expression.type === 'CallExpression' ? expression.arguments[0]
        : expression.type === 'StringCallExpression' ? expression.argument : expression.arguments;
      if (base.type === 'Identifier' && base.name === 'require') {
        const requested = evaluate(argument);
        if (typeof requested !== 'string') return;
        const filename = isModuleName(requested)
          ? exactModule(requested, files) ?? aliasFor(source, requested, files).selected : undefined;
        if (filename) return read(filename);
        diagnostics.add(`${name}: upload the module required as ${JSON.stringify(requested)}.`);
      } else if (base.type === 'CallExpression' || base.type === 'StringCallExpression' || base.type === 'TableCallExpression') {
        // Read the module in calls like require("rules")(monitor).
        evaluate(base);
      } else if (base.type === 'MemberExpression' && base.indexer === '.' && base.base.type === 'Identifier' && base.base.name === 'hl') {
        if (base.identifier.name === 'config') {
          const table = evaluate(argument);
          if (table instanceof Map) apply(table);
        } else if (base.identifier.name === 'bind' && expression.type === 'CallExpression') {
          const key = readHardwareKey(evaluate(argument));
          if (key) hardware[key] = parseHardwareCommand(bindingCommand(expression.arguments[1]));
        } else if (base.identifier.name === 'unbind') {
          const key = readHardwareKey(evaluate(argument));
          if (key) hardware[key] = null;
        }
      }
    }

    function bindingCommand(expression: Expression | undefined): LuaValue {
      if (expression?.type !== 'CallExpression') return;
      const { base } = expression;
      if (base.type === 'MemberExpression' && base.indexer === '.'
        && (base.identifier.name === 'exec_cmd' || base.identifier.name === 'exec_raw')
        && base.base.type === 'MemberExpression' && base.base.indexer === '.' && base.base.identifier.name === 'dsp'
        && base.base.base.type === 'Identifier' && base.base.base.name === 'hl') {
        return evaluate(expression.arguments[0]);
      }
    }

    function evaluate(expression: Expression | undefined): LuaValue {
      switch (expression?.type) {
        case 'BooleanLiteral':
        case 'NumericLiteral':
        case 'StringLiteral':
          return expression.value;
        case 'Identifier':
          return locals.get(expression.name);
        case 'MemberExpression':
        case 'IndexExpression': {
          const table = evaluate(expression.base);
          const key = expression.type === 'MemberExpression' ? expression.identifier.name : evaluate(expression.index);
          if (table instanceof Map && (typeof key === 'string' || typeof key === 'number')) return table.get(key);
          return;
        }
        case 'TableConstructorExpression': {
          const table: LuaTable = new Map();
          let index = 1;
          for (const field of expression.fields) {
            const key = field.type === 'TableValue' ? index++
              : field.type === 'TableKeyString' ? field.key.name : evaluate(field.key);
            if (typeof key === 'string' || typeof key === 'number') table.set(key, evaluate(field.value));
          }
          return table;
        }
        case 'CallExpression':
        case 'TableCallExpression':
        case 'StringCallExpression':
          return call(expression);
      }
    }

    for (const statement of chunks.get(name)?.body ?? []) {
      switch (statement.type) {
        case 'LocalStatement':
        case 'AssignmentStatement': {
          const data = statement.init.map(evaluate);
          statement.variables.forEach((variable, index) => {
            if (variable.type === 'Identifier') locals.set(variable.name, data[index]);
          });
          break;
        }
        case 'CallStatement':
          call(statement.expression);
          break;
        case 'ReturnStatement': {
          const result = evaluate(statement.arguments[0]);
          loaded.set(name, result);
          return result;
        }
      }
    }
  }

  const entry = files.find(({ name }) => name === 'hyprland.lua');
  if (entry) read(entry.name);
  else for (const file of files) read(file.name);
  const aliases = [...requested].filter(name => !exactModule(name, files)).map(name => aliasFor(source, name, files));
  return { ...fromOptions(values), hardware, aliases, error: [...diagnostics].join(' ') };
}

export function inspectSource(source: ConfigSource) {
  if (source.format === 'lua') return lua(source);
  const { values, hardware } = hyprlang(source);
  return { ...fromOptions(values), hardware, aliases: [] as ModuleAlias[], error: '' };
}
