local function previewLoad(home, files, aliases, entry, logPath, defaults)
    local native = hl
    assert(type(native) == "table" and type(native.bind) == "function" and type(native.dsp) == "table",
        "This Hyprland Lua API cannot load guarded preview configs.")
    local configDir = home .. "/.config/hypr/"
    local logBytes = 0
    local reported = {}
    local deadline = os.clock() + 1.4

    local function checkTime()
        if os.clock() > deadline then error("Preview Lua execution timed out.", 2) end
    end

    local function quote(value)
        return '"' .. value:gsub('[%z\1-\31\\"]', function(char)
            if char == '\\' or char == '"' then return '\\' .. char end
            return string.format("\\u%04x", char:byte())
        end) .. '"'
    end

    local logFile = io.open(logPath, "ab")
    if logFile then logFile:setvbuf("line") end
    local function writeLine(line)
        if logBytes + #line > 2097152 then return end
        if not logFile then
            logFile = io.open(logPath, "ab")
            if not logFile then return end
            logFile:setvbuf("line")
        end
        logFile:write(line)
        logFile:flush()
        logBytes = logBytes + #line
    end

    local function event(kind, fields)
        local parts = { '"type":' .. quote(kind) }
        for key, value in pairs(fields) do
            if type(value) == "table" then
                local items = {}
                for _, item in ipairs(value) do items[#items + 1] = quote(item) end
                value = "[" .. table.concat(items, ",") .. "]"
            elseif type(value) == "number" then
                value = tostring(value)
            else
                value = quote(value:sub(1, 4096))
            end
            parts[#parts + 1] = quote(key) .. ":" .. value
        end
        writeLine("{" .. table.concat(parts, ",") .. "}\n")
    end

    local function atUpload(data)
        local level = 2
        while true do
            local caller = debug.getinfo(level, "Sl")
            if not caller then break end
            if caller.currentline > 0 and caller.source:sub(1, #configDir + 1) == "@" .. configDir then
                data.file = caller.source:sub(#configDir + 2)
                data.line = caller.currentline
                break
            end
            level = level + 1
        end
        return data
    end

    local function report(kind, detail)
        if kind == "unsupported" then
            if reported[detail] then return end
            reported[detail] = true
        end
        local data = {detail = detail}
        if kind ~= "loaded" then atUpload(data) end
        event(kind, data)
    end

    local function textError(value)
        if type(value) == "string" then return value end
        return "Lua raised a non-string error"
    end

    local function uploadError(message)
        local data = atUpload({message = message})
        if data.file then data.message = data.file .. ":" .. data.line .. ": " .. message end
        event("error", data)
    end

    local function plain(value, depth, budget)
        local kind = type(value)
        if kind == "string" then
            if #value <= 8192 and not value:find("%z") then return value end
        elseif kind == "number" then
            if value == value and math.abs(value) ~= math.huge then return value end
        elseif kind == "boolean" then
            return value
        elseif kind == "table" and not getmetatable(value) and (depth or 0) < 12 then
            budget = budget or {items = 4096}
            local copy = {}
            for key, item in next, value do
                budget.items = budget.items - 1
                if budget.items < 0 then break end
                if (type(key) == "string" and key:match("^[%w_.-]+$")) or
                    (math.type(key) == "integer" and key >= 1 and key <= 1024) then
                    copy[key] = plain(item, (depth or 0) + 1, budget)
                end
            end
            return copy
        end
    end

    local function fields(...)
        local set = {}
        for _, field in ipairs({...}) do set[field] = true end
        return set
    end

    local function argument(value, depth)
        if type(value) ~= "table" then return tostring(value) end
        if (depth or 0) >= 3 then return "{…}" end
        local parts, keys = {}, {}
        for key in pairs(value) do keys[#keys + 1] = key end
        table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
        for _, key in ipairs(keys) do
            if #parts >= 12 then
                parts[#parts + 1] = "…"
                break
            end
            local item = argument(value[key], (depth or 0) + 1)
            parts[#parts + 1] = type(key) == "number" and item or key .. " = " .. item
        end
        return "{ " .. table.concat(parts, ", ") .. " }"
    end

    local bindId, activeBind = 0, nil
    local descriptors = setmetatable({}, {__mode = "k"})

    local function action(dispatcher, args, status, detail)
        if activeBind then activeBind.actions = activeBind.actions + 1 end
        local data = {
            id = activeBind and activeBind.id or 0, dispatcher = dispatcher, args = args,
            status = status, detail = detail,
        }
        if not activeBind then atUpload(data) end
        event("action", data)
    end

    local function descriptor(dispatcher, args, run, skipReason)
        descriptors[run] = {dispatcher = dispatcher, args = args, skipReason = skipReason}
        return run
    end

    local function skipDispatch(dispatcher, reason)
        return function(first)
            local args = first == nil and "" or argument(plain(first))
            return descriptor(dispatcher, args, function()
                action(dispatcher, args, "skipped", reason)
                return {ok = true}
            end, reason)
        end
    end

    local function commandRejection(value)
        if type(value) ~= "string" or #value > 1536 or value:find("[%z\r\n]") then
            return "Only single-line preview commands can be simulated."
        end
    end

    local function command(dispatcher, value)
        local reason = commandRejection(value)
        if reason then
            action(dispatcher, "", "skipped", reason)
        else
            action(dispatcher, value, "command", value)
        end
        return {ok = true}
    end

    local function commandFactory(dispatcher)
        return function(value)
            local args = type(value) == "string" and value:sub(1, 1536) or ""
            return descriptor(dispatcher, args, function() return command(dispatcher, value) end, commandRejection(value))
        end
    end

    local function factory(dispatcher, nativeFactory)
        if type(nativeFactory) ~= "function" then return nil end
        return function(...)
            checkTime()
            local inputs, display = table.pack(...), {}
            for index = 1, inputs.n do
                inputs[index] = plain(inputs[index])
                display[index] = argument(inputs[index])
            end
            local args = table.concat(display, ", ")
            local ok, handler = pcall(nativeFactory, table.unpack(inputs, 1, inputs.n))
            if not ok or handler == nil then
                local detail = ok and "Hyprland rejected the dispatcher arguments." or textError(handler)
                event("error", {message = detail})
                return skipDispatch(dispatcher, detail)(args)
            end
            return descriptor(dispatcher, args, function()
                -- The nested native dispatch has its own watchdog. Keep the outer budget too.
                checkTime()
                local ok, result = pcall(native.dispatch, handler)
                if not ok or (type(result) == "table" and result.ok == false) then
                    local detail = ok and textError(result.error) or textError(result)
                    action(dispatcher, args, "error", detail)
                    return {ok = false, error = detail}
                end
                action(dispatcher, args, "dispatched", "")
                if dispatcher == "hl.dsp.submap" then
                    local target = type(inputs[1]) == "string" and inputs[1] or ""
                    event("submap", {name = (target == "reset" or target == "") and "" or target})
                end
                return plain(result)
            end)
        end
    end

    local function sealed(values, label, missing)
        return setmetatable({}, {
            __index = function(_, key)
                if values[key] ~= nil then return values[key] end
                local path = label .. "." .. (type(key) == "string" and key or "?")
                return missing(path)
            end,
            __newindex = function() report("skipped", label .. " is read-only.") end,
            __metatable = false,
        })
    end

    local function unavailable(path, dispatcher)
        local stub = {}
        return setmetatable(stub, {
            __index = function(_, key)
                return unavailable(path .. "." .. (type(key) == "string" and key or "?"), dispatcher)
            end,
            __call = function(_, ...)
                local reason = path .. " is unavailable in the preview."
                report("unsupported", reason)
                if dispatcher then return skipDispatch(path, reason)(...) end
                if activeBind then action(path, "", "skipped", reason) end
                return stub
            end,
            __newindex = function() end,
            __metatable = false,
        })
    end

    local function missingDispatcher(path) return unavailable(path, true) end
    local dsp, window, workspace, group = {}, {}, {}, {}
    local nativeWindow = type(native.dsp.window) == "table" and native.dsp.window or {}
    local nativeWorkspace = type(native.dsp.workspace) == "table" and native.dsp.workspace or {}
    local nativeGroup = type(native.dsp.group) == "table" and native.dsp.group or {}
    for _, key in ipairs({"focus", "layout", "no_op", "submap"}) do
        dsp[key] = factory("hl.dsp." .. key, native.dsp[key])
    end
    for _, key in ipairs({"close", "float", "fullscreen", "fullscreen_state", "pseudo", "move", "swap",
        "center", "cycle_next", "pin", "bring_to_top", "alter_zorder", "set_prop", "drag", "resize",
        "toggle_group", "move_into_group", "move_out_of_group", "change_group_active", "lock_active_group"}) do
        window[key] = factory("hl.dsp.window." .. key, nativeWindow[key])
    end
    for _, key in ipairs({"toggle_special", "move_to", "move_to_silent", "rename", "swap_active"}) do
        workspace[key] = factory("hl.dsp.workspace." .. key, nativeWorkspace[key])
    end
    for _, key in ipairs({"toggle", "move_into", "move_out", "change_active", "lock_active", "deny", "ignore_lock"}) do
        group[key] = factory("hl.dsp.group." .. key, nativeGroup[key])
    end
    window.kill = skipDispatch("hl.dsp.window.kill", "The preview does not send process signals.")
    dsp.window = sealed(window, "hl.dsp.window", missingDispatcher)
    dsp.workspace = sealed(workspace, "hl.dsp.workspace", missingDispatcher)
    dsp.group = sealed(group, "hl.dsp.group", missingDispatcher)
    dsp.exec_cmd = commandFactory("hl.dsp.exec_cmd")
    dsp.exec_raw = commandFactory("hl.dsp.exec_raw")
    dsp.exit = skipDispatch("hl.dsp.exit", "Use Stop Session to close the preview.")
    dsp.reload_config = skipDispatch("hl.dsp.reload_config", "Use Apply to preview to load edits.")

    local api = {
        dsp = sealed(dsp, "hl.dsp", missingDispatcher),
        exec_cmd = function(value) return command("hl.exec_cmd", value) end,
        exec_raw = function(value) return command("hl.exec_raw", value) end,
    }

    function api.dispatch(handler)
        checkTime()
        if type(handler) == "function" then return handler() end
        action("hl.dispatch", "", "skipped", "Expected a preview dispatcher or a Lua function.")
        return {ok = false}
    end

    local bindFlags = {"locked", "repeating", "mouse", "release", "non_consuming", "auto_consuming", "transparent",
        "ignore_mods", "dont_inhibit", "long_press", "submap_universal", "click", "drag", "allow_input_capture"}
    local claimed, anyModifiers = {}, {}
    local currentSubmap = nil
    local modAliases = {MOD4 = "SUPER", WIN = "SUPER", META = "SUPER", CONTROL = "CTRL", MOD1 = "ALT"}
    local function bindSlot(keys)
        local parts = {}
        for part in keys:gmatch("[^+]+") do parts[#parts + 1] = part:match("^%s*(.-)%s*$"):upper() end
        local key = table.remove(parts) or ""
        for i, mod in ipairs(parts) do parts[i] = modAliases[mod] or mod end
        table.sort(parts)
        return table.concat(parts, "+") .. ":" .. key, key
    end

    function api.bind(keys, handler, options)
        if type(keys) ~= "string" or #keys > 256 or keys:find("%c") or type(handler) ~= "function" then
            report("skipped", "A keybind needs a key string and a preview dispatcher or Lua function.")
            return
        end
        local flags, opts = {}, {}
        if type(options) == "table" then
            for _, flag in ipairs(bindFlags) do
                if options[flag] == true then
                    opts[flag] = true
                    flags[#flags + 1] = flag
                end
            end
            opts.description = plain(options.description or options.desc)
            if options.device then report("skipped", keys .. ": device-specific binding filter") end
        end
        bindId = bindId + 1
        local id = bindId
        local info = descriptors[handler]
        if not info then
            info = {dispatcher = "Lua function", args = "", callbackId = id}
            descriptors[handler] = info
        end
        local function wrapped()
            event("hit", {id = id})
            local previous, previousDeadline = activeBind, deadline
            activeBind = {id = id, actions = 0}
            deadline = os.clock() + 0.09
            local ok, result = pcall(handler)
            if not ok then
                local message = textError(result)
                event("error", {message = message})
                action(info.dispatcher, info.args, "error", message)
            elseif activeBind.actions == 0 then
                local failed = type(result) == "table" and result.ok == false
                action(info.dispatcher, info.args, failed and "error" or "dispatched", failed and textError(result.error) or "")
            end
            activeBind = previous
            deadline = previousDeadline
            return ok and plain(result) or {ok = false, error = textError(result)}
        end
        local ok, result = pcall(native.bind, keys, wrapped, opts)
        if not ok or not result then
            local detail = ok and "Hyprland rejected the keybind " .. keys or textError(result)
            uploadError(detail)
            return
        end
        if defaults and not currentSubmap then
            local slot, key = bindSlot(keys)
            claimed[slot] = true
            if opts.ignore_mods then anyModifiers[key] = true end
        end
        event("bind", atUpload({id = id, keys = keys, flags = flags, dispatcher = info.dispatcher,
            args = info.args, skipReason = info.skipReason, callbackId = info.callbackId,
            defaultBinding = info.defaultBinding, submap = currentSubmap}))
    end

    function api.on(name)
        report("skipped", "Hook " .. (type(name) == "string" and name or "?") .. " is inactive in the preview.")
    end

    local allowedEnv = fields("XCURSOR_SIZE", "HYPRCURSOR_SIZE", "QT_QPA_PLATFORMTHEME", "HYPRSHOT_DIR")
    local function homePath(path)
        if type(path) ~= "string" or path == "" or #path > 1024 then return nil end
        local relative = path
        if path:sub(1, 1) == "/" then
            if path:sub(1, #home + 1) ~= home .. "/" then return nil end
            relative = path:sub(#home + 2)
        end
        if not relative:match("^[%w_./-]+$") or relative:find("//", 1, true) or relative:sub(-1) == "/" then return nil end
        for segment in relative:gmatch("[^/]+") do
            if segment == "." or segment == ".." then return nil end
        end
        return home .. "/" .. relative
    end

    function api.env(key, value, publish)
        if not allowedEnv[key] or type(value) ~= "string" or #value > 1024 or
            (key == "HYPRSHOT_DIR" and not homePath(value)) or
            (key ~= "HYPRSHOT_DIR" and not value:match("^[%w_.-]+$")) then
            report("skipped", "Setting environment variable " .. (type(key) == "string" and key or "?") .. " is restricted in the preview.")
            return
        end
        if publish then report("skipped", "Session-wide export of " .. key .. " is restricted in the preview.") end
        native.env(key, value, false)
        report("loaded", "Environment " .. key)
    end

    function api.monitor(rule)
        local parsed = plain(rule)
        local name = type(parsed) == "table" and parsed.output
        if type(name) == "string" and name ~= "" then
            local mode = type(parsed.mode) == "string" and parsed.mode or ""
            local scale = type(parsed.scale) == "number" and parsed.scale or 1
            event("monitor", {name = name, mode = mode, scale = scale})
            report("skipped", "Monitor " .. name .. " is outside the nested session.")
        else
            report("skipped", "The nested output uses the inspector's Display settings.")
        end
    end

    local configRoots = fields("animations", "general", "decoration", "misc", "cursor", "input",
        "master", "dwindle", "scrolling", "group", "binds", "layers")
    local blockedConfig = fields("decoration.screen_shader", "misc.bell_sound", "misc.enable_anr_dialog",
        "misc.anr_missed_pings", "misc.vrr", "input.kb_file", "cursor.default_monitor", "cursor.sync_gsettings_theme")
    local xkbFields = fields("input.kb_layout", "input.kb_variant", "input.kb_rules", "input.kb_options", "input.kb_model")

    local function configValues(value, prefix)
        local result = {}
        for key, child in pairs(value) do
            local path = prefix == "" and tostring(key) or prefix .. "." .. tostring(key)
            local root = path:match("^[^.]+")
            if not configRoots[root] or blockedConfig[path] or
                (xkbFields[path] and (type(child) ~= "string" or not child:match("^[%w_,.:+-]*$"))) then
                report("skipped", "Config option " .. path .. " is restricted in the preview.")
            else
                result[key] = type(child) == "table" and configValues(child, path) or child
            end
        end
        return result
    end

    function api.config(value)
        local data = plain(value)
        if type(data) ~= "table" then return end
        local filtered = configValues(data, "")
        if next(filtered) then
            native.config(filtered)
            report("loaded", "Configuration settings")
        end
    end

    local windowFields = fields("name", "enabled", "match", "float", "tile", "size", "min_size", "max_size",
        "stay_focused", "opacity", "move", "center", "border_size", "no_blur", "no_dim", "no_focus",
        "no_initial_focus", "no_shadow", "rounding", "workspace", "fullscreen", "maximize", "pin",
        "no_anim", "animation", "dim_around", "tag", "persistent_size")
    local workspaceFields = fields("workspace", "enabled", "default", "persistent", "gaps_in", "gaps_out",
        "float_gaps", "border_size", "no_border", "no_rounding", "decorate", "no_shadow", "default_name",
        "layout", "layout_opts", "animation")

    local function ruleHandle(handle)
        return setmetatable({
            set_enabled = function(_, enabled)
                if type(handle) == "table" or type(handle) == "userdata" then
                    if type(handle.set_enabled) == "function" then
                        pcall(handle.set_enabled, handle, enabled == true)
                    end
                end
            end,
        }, {__metatable = false})
    end

    local function applyRule(name, allowed, parts)
        local rule = plain(parts)
        if type(rule) ~= "table" then return ruleHandle(nil) end
        for key in pairs(rule) do
            if not allowed[key] then
                report("skipped", name .. "." .. key .. " is restricted in the preview.")
                rule[key] = nil
            end
        end
        if next(rule) then
            local ok, handle = pcall(native[name], rule)
            if ok then
                report("loaded", name .. " " .. argument(rule.name or rule.workspace or ""))
                return ruleHandle(handle)
            end
            report("skipped", name .. ": " .. textError(handle))
        end
        return ruleHandle(nil)
    end

    function api.window_rule(rule) return applyRule("window_rule", windowFields, rule) end
    function api.workspace_rule(rule) return applyRule("workspace_rule", workspaceFields, rule) end
    if type(native.layer_rule) == "function" then
        function api.layer_rule(rule)
            local parsed = plain(rule)
            if type(parsed) ~= "table" then return ruleHandle(nil) end
            local ok, handle = pcall(native.layer_rule, parsed)
            if ok then
                report("loaded", "layer_rule " .. argument(parsed.name or ""))
                return ruleHandle(handle)
            end
            report("skipped", "layer_rule: " .. textError(handle))
            return ruleHandle(nil)
        end
    end
    if type(native.define_submap) == "function" then
        function api.define_submap(name, fn)
            if type(name) ~= "string" or type(fn) ~= "function" then return end
            local previous = currentSubmap
            currentSubmap = name
            local ok, err = pcall(native.define_submap, name, fn)
            currentSubmap = previous
            if ok then report("loaded", "submap " .. name)
            else report("skipped", "submap " .. name .. ": " .. textError(err)) end
        end
    end

    for _, name in ipairs({"curve", "animation"}) do
        if type(native[name]) == "function" then
            api[name] = function(...)
                local inputs = table.pack(...)
                for index = 1, inputs.n do inputs[index] = plain(inputs[index]) end
                native[name](table.unpack(inputs, 1, inputs.n))
                report("loaded", name)
            end
        end
    end

    function api.device(config)
        local detail = plain(config)
        local name = type(detail) == "table" and detail.name
        report("skipped", "Device " .. (type(name) == "string" and name or "?") .. " is outside the nested session.")
    end

    function api.gesture()
        report("skipped", "Touchpad gestures are outside the nested session.")
    end

    -- Keep Hyprland's emergency config from introducing terminal or launcher commands.
    native.bind("F35", function() return {pass_event = true} end, {non_consuming = true})
    local function noExec() return {ok = false} end
    native.exec_cmd = noExec
    native.dsp.exec_cmd = function() return noExec end
    native.dsp.exec_raw = function() return noExec end
    os.execute = function() return nil, "exit", 126 end

    local function isSafeModulePath(name)
        if type(name) ~= "string" or #name > 128 or not name:match("^[%w_][%w_./@-]*%.[Ll][Uu][Aa]$") then return false end
        if name:find("//", 1, true) then return false end
        for seg in name:gmatch("[^/]+") do
            if seg == "." or seg == ".." or not seg:match("^[%w_]") then return false end
        end
        return true
    end

    local safeFiles = {}
    for _, name in ipairs(files) do
        if isSafeModulePath(name) then
            safeFiles[name] = true
        end
    end

    local function readOnlyFile(path, mode)
        local safe = homePath(path)
        if not safe or (mode ~= nil and mode ~= "r" and mode ~= "rb") then return nil, "Read-only preview files are limited to HOME." end
        local file, err = io.open(safe, "rb")
        if not file then return nil, err end
        return setmetatable({
            read = function(_, ...) return file:read(...) end,
            lines = function(_, ...) return file:lines(...) end,
            seek = function(_, ...) return file:seek(...) end,
            close = function() return file:close() end,
        }, {__close = function() file:close() end, __metatable = false})
    end

    local cache, loading = {}, {}
    local env = {
        assert = assert, error = error, ipairs = ipairs, next = next, pairs = pairs,
        pcall = pcall, xpcall = xpcall, rawequal = rawequal, rawget = rawget, rawset = rawset, rawlen = rawlen,
        getmetatable = getmetatable, setmetatable = setmetatable, print = function() end,
        select = select, tonumber = tonumber, tostring = tostring, type = type,
        math = {}, string = {}, table = {}, utf8 = {},
        package = {path = configDir .. "?.lua;" .. configDir .. "?/init.lua", cpath = "", searchers = {}, loaded = {}},
        os = {
            getenv = function(key)
                if key == "HOME" then return home end
                if key == "XDG_CONFIG_HOME" then return home .. "/.config" end
                if key == "PATH" then return "/usr/local/bin:/usr/bin:/bin" end
            end,
            clock = os.clock,
            time = os.time,
            date = os.date,
        },
        io = {
            open = readOnlyFile,
            close = function(file)
                if type(file) == "table" and type(file.close) == "function" then return file:close() end
            end,
            type = function(file)
                return type(file) == "table" and type(file.close) == "function" and "file" or nil
            end,
        },
        hl = sealed(api, "hl", unavailable),
    }

    for _, kind in ipairs({"math", "string", "table", "utf8"}) do
        for name, value in pairs(_G[kind]) do
            if name ~= "dump" then env[kind][name] = value end
        end
    end
    env._G = env

    local function readModule(name)
        if cache[name] ~= nil then return cache[name] end
        if loading[name] then
            event("error", {message = name .. ": cyclic Lua require"})
            return unavailable("require(" .. name .. ")")
        end
        loading[name] = true
        local chunk, err = loadfile(configDir .. name, "t", env)
        local ok, value = false, err
        if chunk then ok, value = pcall(chunk) end
        loading[name] = nil
        if not ok then
            event("error", {message = textError(value)})
            cache[name] = unavailable("require(" .. name .. ")")
        else
            cache[name] = value
            if value == nil then cache[name] = true end
            report("loaded", name)
        end
        return cache[name]
    end

    function env.require(name)
        if type(name) ~= "string" or #name > 128 or not name:match("^[%w_][%w_./@-]*$") then
            report("skipped", "Lua require can only load uploaded modules.")
            return unavailable("require")
        end
        local stripped = name:gsub("%.[Ll][Uu][Aa]$", "")
        local slashed = stripped:gsub("%.", "/")
        local exact = stripped .. ".lua"
        local byPath = slashed .. ".lua"
        local byInit = slashed .. "/init.lua"
        local base = byPath:match("([^/]+)$")
        local target = safeFiles[exact] and exact
            or safeFiles[byPath] and byPath
            or safeFiles[byInit] and byInit
            or safeFiles[base] and base
            or aliases[name]
        if target and safeFiles[target] then return readModule(target) end
        uploadError("Missing uploaded Lua module: " .. name)
        return unavailable("require(" .. name .. ")")
    end

    if safeFiles[entry] then
        readModule(entry)
    elseif entry then
        event("error", {message = "The uploaded Lua entry file is missing."})
    end
    if defaults then
        defaults(function(keys, dispatcher, args, handler, options)
            local slot, key = bindSlot(keys)
            if claimed[slot] or anyModifiers[key] then return end
            descriptors[handler] = {dispatcher = dispatcher, args = args, defaultBinding = 1}
            api.bind(keys, handler, options)
        end, native, event)
    end
    if type(native.get_workspaces) == "function" and type(native.on) == "function" and type(native.timer) == "function" then
        local previousWs, pendingWs = nil, nil
        local function snapshotWorkspaces()
            pendingWs = nil
            local active = native.get_active_special_workspace() or native.get_active_workspace()
            local rows = {}
            for _, ws in ipairs(native.get_workspaces()) do
                local address = ws.addressable_name
                if not ws.special and not ws.id and not address:match("^name:") then address = "name:" .. address end
                rows[#rows + 1] = ('{"selector":%s,"name":%s,"layout":%s,"active":%s}'):format(
                    quote(address), quote(ws.name), quote(ws.tiled_layout), tostring(ws == active))
            end
            local line = '{"type":"workspaces","workspaces":[' .. table.concat(rows, ",") .. ']}\n'
            if line == previousWs then return end
            previousWs = line
            writeLine(line)
        end
        local function refreshWorkspaces()
            if not pendingWs then pendingWs = native.timer(snapshotWorkspaces, { timeout = 10, type = "oneshot" }) end
        end
        for _, hook in ipairs({"workspace.active", "workspace.created", "workspace.removed",
            "workspace.special_active", "config.props_refreshed", "hyprland.start"}) do
            native.on(hook, refreshWorkspaces)
        end
        refreshWorkspaces()
    end
    event("ready", {})
end
