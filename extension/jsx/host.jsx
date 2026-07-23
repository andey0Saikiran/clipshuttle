/* ClipShuttle — ExtendScript host side.
 * Loaded automatically by Premiere via ScriptPath in the manifest.
 * All functions return plain strings ("OK" / "ERR:...") because evalScript
 * only transports strings. */

function SH_ping() {
    try {
        return "PONG:" + app.version;
    } catch (e) {
        return "ERR:" + e.toString();
    }
}

/* Import a downloaded file into the open project.
 * Tries the currently selected bin first, falls back to the project root. */
function SH_importFile(filePath) {
    try {
        if (!app.project) {
            return "ERR:No project is open in Premiere Pro.";
        }

        // File() treats its argument as URI notation and decodes %xx, so a
        // title like "100%21 done" would false-negative. Escape % for the
        // existence check only; importFiles below takes the raw path.
        var f = new File(String(filePath).replace(/%/g, "%25"));
        if (!f.exists) {
            return "ERR:File not found: " + filePath;
        }

        var targetBin = null;
        try {
            targetBin = app.project.getInsertionBin();
        } catch (ignored) {}
        if (!targetBin) {
            targetBin = app.project.rootItem;
        }

        var ok = app.project.importFiles(
            [filePath],
            true,        // suppressUI
            targetBin,
            false        // importAsNumberedStills
        );

        return ok ? "OK" : "ERR:Premiere reported the import failed.";
    } catch (e) {
        return "ERR:" + e.toString();
    }
}
