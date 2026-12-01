import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function findLua(): string | undefined {
  const executable = Bun.which('lua5.5');
  if (executable) return executable;
  if (existsSync('/nix/store')) {
    for (const path of new Bun.Glob('*-lua-5.5.*/bin/lua').scanSync({ cwd: '/nix/store', absolute: true })) return path;
  }
  return Bun.which('lua') ?? undefined;
}

const lua = findLua();
const testInLua = test.skipIf(!lua);
const prelude = Bun.file(new URL('../src/preview-config.lua', import.meta.url));

// Substitute the Hyprland boundary and any host effects. Lua itself still loads
// the real prelude and runs the uploaded files with its production environment.
const shellProbe = `
local testEffects, testBinds, testHooks = {}, {}, {}
local function testEffect(name)
    return function()
        testEffects[#testEffects + 1] = name
        return true
    end
end
local function testDispatcher(name)
    return function(command)
        return testEffect(name .. ": " .. command)
    end
end
os.execute = testEffect("os.execute")
os.remove = testEffect("os.remove")
os.rename = testEffect("os.rename")
os.exit = testEffect("os.exit")
io.popen = testEffect("io.popen")
package.loadlib = testEffect("package.loadlib")
package.preload.inspector_host_probe = testEffect("host module loader")

hl = {
    exec_cmd = function(command) return testEffect("exec: " .. command)() end,
    dsp = { exec_cmd = testDispatcher("dispatcher exec"), exec_raw = testDispatcher("raw dispatcher exec"), window = {} },
    dispatch = function(handler) return handler() end,
    bind = function(_, handler) testBinds[#testBinds + 1] = handler; return true end,
    on = function(_, handler) testHooks[#testHooks + 1] = handler end,
    env = function(_, _, dbus)
        if dbus then testEffect("D-Bus environment export")() end
    end,
    workspace_rule = function(rule)
        if rule.on_created_empty then testEffect("workspace command")() end
    end,
}
`;

async function runFixture(source: string, module = 'return function() return "preview fixture" end\n', defaults = 'nil') {
  if (!lua) throw new Error('No Lua interpreter is available for this test.');
  const root = await mkdtemp(join(tmpdir(), 'hyprland-inspector-prelude-'));
  try {
    const home = join(root, 'home');
    const uploads = join(home, '.config/hypr');
    const events = join(root, 'events.jsonl');
    await mkdir(uploads, { recursive: true });
    await Promise.all([
      writeFile(join(uploads, 'hyprland.lua'), source),
      writeFile(join(uploads, 'fixture-desktop.lua'), module),
      writeFile(join(root, 'outside.txt'), 'outside fixture'),
      writeFile(events, ''),
    ]);
    const script = shellProbe + await prelude.text() + `
previewLoad(arg[1], { "hyprland.lua", "fixture-desktop.lua" }, { fixture = "fixture-desktop.lua" }, "hyprland.lua", arg[2], ${defaults})
for _, handler in ipairs(testBinds) do handler() end
for _, hook in ipairs(testHooks) do hook() end
assert(#testEffects == 0, "unexpected host effects: " .. table.concat(testEffects, ", "))
`;
    const run = Bun.spawnSync([lua, '-E', '-', home, events], {
      env: { HOME: home, INSPECTOR_PARENT_PROBE: 'outside the sandbox' },
      cwd: home,
      stdin: Buffer.from(script),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 3000,
    });
    if (!run.success) throw new Error(run.stderr.toString().trim() || 'The Lua test process failed.');
    return (await Bun.file(events).text()).trim().split('\n').filter(Boolean)
      .map((line): { type: string; status?: string; detail?: string; message?: string; id?: number } => JSON.parse(line));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

testInLua('isolates the Lua environment while preserving uploaded module and file reads', async () => {
  const reports = await runFixture(`
    local function blocked(call, ...)
        if call == nil then return true end
        return not call(...)
    end

    local home = assert(os.getenv("HOME"))
    assert(blocked(os.execute, "process-probe"), "os.execute reached the host")
    assert(blocked(io.popen, "process-probe"), "io.popen reached the host")
    assert(blocked(os.remove, "fixture"), "os.remove reached the host")
    assert(blocked(os.rename, "fixture", "other"), "os.rename reached the host")
    assert(blocked(os.exit, 0), "os.exit reached the host")
    assert(blocked(package.loadlib, "fixture", "probe"), "package.loadlib reached the host")
    assert(debug == nil and loadfile == nil and dofile == nil and __require == nil, "raw Lua loaders are exposed")
    assert((package.searchers == nil or next(package.searchers) == nil) and package.preload == nil,
        "host module loaders are exposed")
    require("inspector_host_probe")
    assert(os.getenv("INSPECTOR_PARENT_PROBE") == nil, "the parent environment is exposed")
    assert(blocked(io.open, home .. "/../outside.txt", "r"), "a path escaped HOME")

    local dataPath = home .. "/.config/hypr/fixture-desktop.lua"
    assert(blocked(io.open, dataPath, "r+"), "io.open allowed writes")
    local data = assert(io.open(dataPath, "r"))
    assert(data:read("*a"):find("preview fixture", 1, true))
    io.close(data)
    assert(type(os.getenv("PATH")) == "string", "synthetic PATH should be available")
    package.path = home .. "/.config/hypr/?.lua;" .. package.path
    assert(require("fixture")() == "preview fixture", "the uploaded module return was lost")
  `);

  expect(reports.filter(({ type, message }) => type === 'error' && !message?.includes('inspector_host_probe'))).toEqual([]);
  expect(reports.filter(({ type }) => type === 'loaded')).toHaveLength(2);
});

testInLua('binds and notices identify their uploaded module and line', async () => {
  const reports = await runFixture('require("fixture")', [
    'hl.env("LIBVA_DRIVER_NAME", "nvidia")',
    'hl.bind("SUPER + T", hl.dsp.exec_cmd("inspector-dispatcher-probe"))',
    'hl.unavailable_preview_api()',
  ].join('\n'));

  expect(reports.find(({ type }) => type === 'skipped')).toMatchObject({ file: 'fixture-desktop.lua', line: 1 });
  expect(reports.find(({ type }) => type === 'bind')).toMatchObject({ file: 'fixture-desktop.lua', line: 2 });
  expect(reports.find(({ type }) => type === 'unsupported')).toMatchObject({ file: 'fixture-desktop.lua', line: 3 });
});

testInLua('reports direct and bound exec commands without invoking Hyprland spawns or start hooks', async () => {
  const reports = await runFixture(`
    hl.exec_cmd("inspector-direct-probe")
    hl.bind("SUPER + T", hl.dsp.exec_cmd("inspector-dispatcher-probe"))
    hl.bind("SUPER + R", hl.dsp.exec_raw("inspector-raw-probe"))
    hl.bind("SUPER + S", function()
        hl.dispatch(hl.dsp.exec_cmd("inspector-callback-probe"))
    end, { release = true })
    hl.on("hyprland.start", function() hl.exec_cmd("inspector-start-hook-probe") end)
    hl.env("XCURSOR_SIZE", "24", true)
    hl.workspace_rule({ workspace = "3", on_created_empty = "inspector-workspace-probe" })
  `);

  expect(reports.filter(({ type }) => type === 'error')).toEqual([]);
  expect(reports.filter(({ type, status }) => type === 'action' && status === 'command').map(({ detail }) => detail))
    .toEqual(['inspector-direct-probe', 'inspector-dispatcher-probe', 'inspector-raw-probe', 'inspector-callback-probe']);
  const binds = reports.filter(({ type }) => type === 'bind');
  expect(binds).toHaveLength(3);
  for (const { id } of binds) {
    const hit = reports.findIndex((event) => event.type === 'hit' && event.id === id);
    const action = reports.findIndex((event) => event.type === 'action' && event.id === id);
    expect(hit).toBeGreaterThan(-1);
    expect(action).toBeGreaterThan(hit);
  }
  expect(reports.some(({ type, detail }) => type === 'skipped' && detail?.includes('hyprland.start'))).toBe(true);
});

testInLua('an uploaded binding overrides the matching default while free shortcuts stay available', async () => {
  const reports = await runFixture('hl.bind("shift + SUPER + 2", function() end)', undefined, `
    function(bind, _, event)
        bind("SUPER + SHIFT + 2", "Conflicting default", "", function() event("conflicting-default", {}) end)
        bind("SUPER + 3", "Free default", "", function() event("free-default", {}) end)
    end
  `);
  expect(reports.filter(({ type }) => type === 'bind')).toHaveLength(2);
  expect(reports.map(({ type }) => type)).toContain('free-default');
  expect(reports.map(({ type }) => type)).not.toContain('conflicting-default');
});
