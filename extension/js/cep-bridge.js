/* Minimal bridge to the CEP runtime (replaces the full CSInterface.js —
 * we only need evalScript, the extension path, and a folder picker). */
(function (global) {
    "use strict";

    var cep = global.__adobe_cep__ || null;

    function evalScript(script, callback) {
        if (!cep) {
            if (callback) callback("ERR:CEP runtime not available");
            return;
        }
        cep.evalScript(script, callback || function () {});
    }

    /* ExtendScript function call with safely escaped string arguments.
     * U+2028/U+2029 are line terminators inside ES3 string literals and
     * do appear in real YouTube titles — escape them too. */
    function callHost(fnName, args, callback) {
        var parts = [];
        for (var i = 0; i < args.length; i++) {
            parts.push('"' + String(args[i])
                .replace(/\\/g, "\\\\")
                .replace(/"/g, '\\"')
                .replace(/\n/g, "\\n")
                .replace(/\r/g, "")
                .replace(/\u2028/g, "\\u2028")
                .replace(/\u2029/g, "\\u2029") + '"');
        }
        evalScript(fnName + "(" + parts.join(",") + ")", callback);
    }

    function getExtensionPath() {
        if (!cep) return "";
        var p = decodeURI(cep.getSystemPath("extension"));
        return p.replace(/^file:\/\//, "");
    }

    /* Native folder picker. Returns the chosen path or null.
     * showOpenDialogEx returns plain POSIX paths on macOS — only decode when
     * the value is actually a file:// URI, or a folder named "100% Keepers"
     * would break decodeURI (or worse, be silently rewritten). */
    function pickFolder(title, initialPath) {
        try {
            var res = global.cep.fs.showOpenDialogEx(false, true, title, initialPath || "");
            if (res && res.err === 0 && res.data && res.data.length > 0) {
                var raw = String(res.data[0]);
                return /^file:\/\//.test(raw)
                    ? decodeURI(raw).replace(/^file:\/\//, "")
                    : raw;
            }
        } catch (e) {}
        return null;
    }

    global.ShuttleBridge = {
        available: !!cep,
        evalScript: evalScript,
        callHost: callHost,
        getExtensionPath: getExtensionPath,
        pickFolder: pickFolder
    };
})(window);
