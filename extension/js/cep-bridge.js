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

    /* ExtendScript function call with safely escaped string arguments. */
    function callHost(fnName, args, callback) {
        var parts = [];
        for (var i = 0; i < args.length; i++) {
            parts.push('"' + String(args[i])
                .replace(/\\/g, "\\\\")
                .replace(/"/g, '\\"')
                .replace(/\n/g, "\\n")
                .replace(/\r/g, "") + '"');
        }
        evalScript(fnName + "(" + parts.join(",") + ")", callback);
    }

    function getExtensionPath() {
        if (!cep) return "";
        var p = decodeURI(cep.getSystemPath("extension"));
        return p.replace(/^file:\/\//, "");
    }

    /* Native folder picker. Returns the chosen path or null. */
    function pickFolder(title, initialPath) {
        try {
            var res = global.cep.fs.showOpenDialogEx(false, true, title, initialPath || "");
            if (res && res.err === 0 && res.data && res.data.length > 0) {
                return decodeURI(String(res.data[0])).replace(/^file:\/\//, "");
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
