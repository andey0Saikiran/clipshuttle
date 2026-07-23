/* ClipShuttle download engine.
 * Runs in two environments:
 *   - inside the CEP panel (Node via cep_node, enabled by --enable-nodejs)
 *   - standalone under plain Node (for automated tests)
 */
(function (global) {
    "use strict";

    var nodeRequire =
        (typeof cep_node !== "undefined" && cep_node.require) ? cep_node.require :
        (typeof require !== "undefined") ? require : null;

    if (!nodeRequire) {
        global.ShuttleEngine = { available: false };
        return;
    }

    var spawn = nodeRequire("child_process").spawn;
    var fs = nodeRequire("fs");
    var path = nodeRequire("path");
    var os = nodeRequire("os");

    var MAX_QUALITY_OPTIONS = 6;

    /* ---------- binary discovery ---------- */

    function isExecutable(p) {
        try {
            fs.accessSync(p, fs.constants.X_OK);
            return fs.statSync(p).isFile();
        } catch (e) {
            return false;
        }
    }

    function findBinary(name, extBinDir) {
        var candidates = [];
        if (extBinDir) candidates.push(path.join(extBinDir, name));
        candidates.push("/opt/homebrew/bin/" + name);
        candidates.push("/usr/local/bin/" + name);
        for (var i = 0; i < candidates.length; i++) {
            if (isExecutable(candidates[i])) return candidates[i];
        }
        return null;
    }

    /* ---------- helpers ---------- */

    function collectLines(buffer, chunk, onLine) {
        buffer.data += chunk.toString();
        var idx;
        while ((idx = buffer.data.search(/[\r\n]/)) !== -1) {
            var line = buffer.data.slice(0, idx);
            buffer.data = buffer.data.slice(idx + 1);
            if (line.trim() !== "") onLine(line);
        }
    }

    /* mkdir -p that also works on CEP 9 (Premiere 2020 embeds Node 8.6,
     * which predates mkdirSync's `recursive` option). EEXIST is success. */
    function makeDirs(dir) {
        var parts = path.resolve(dir).split(path.sep);
        var current = path.sep;
        for (var i = 1; i < parts.length; i++) {
            current = path.join(current, parts[i]);
            try {
                fs.mkdirSync(current);
            } catch (e) {
                if (e.code !== "EEXIST") throw e;
            }
        }
    }

    function tail(str, n) {
        var lines = str.split("\n").filter(function (l) {
            return l.trim() !== "";
        });
        return lines.slice(-n).join("\n");
    }

    function looksLikeYouTubeUrl(url) {
        return /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(String(url).trim());
    }

    /* Returns a friendly error for URLs we knowingly don't support, or null. */
    function unsupportedUrlReason(url) {
        var u = String(url).trim();
        if (!looksLikeYouTubeUrl(u)) {
            return "Please paste a full YouTube link (youtube.com or youtu.be).";
        }
        if (/\/playlist\?|[?&]list=/i.test(u) && !/[?&]v=|youtu\.be\/|\/shorts\//i.test(u)) {
            return "Playlists aren't supported — open the video and paste its own link.";
        }
        if (/\/(channel|c|user)\/|\/@[^\/?]+\/?(\?|$)/i.test(u)) {
            return "That's a channel link — paste a link to a single video instead.";
        }
        return null;
    }

    /* Translate raw yt-dlp errors into something a non-technical user
     * can act on. Falls back to the raw tail. */
    function friendlyError(raw) {
        var s = String(raw || "");
        if (/Sign in to confirm your age|age.restricted|inappropriate for some users/i.test(s))
            return "This video is age-restricted, which isn't supported.";
        if (/Private video|This video is private/i.test(s))
            return "This video is private and can't be downloaded.";
        if (/Video unavailable|has been removed|no longer available/i.test(s))
            return "This video is unavailable (removed or region-blocked).";
        if (/not available in your country|geo.restricted/i.test(s))
            return "This video isn't available in your region.";
        if (/members-only|Join this channel/i.test(s))
            return "This is a members-only video, which isn't supported.";
        if (/is a live stream|live event will begin|Premieres in/i.test(s))
            return "Live streams and premieres aren't supported — try again after it has ended.";
        if (/getaddrinfo|Temporary failure in name resolution|Unable to download webpage.*(timed out|nodename|urlopen)/i.test(s))
            return "Couldn't reach YouTube — check your internet connection and try again.";
        if (/HTTP Error 403/i.test(s))
            return "YouTube refused the download (HTTP 403). Click “Update engine” and try again.";
        if (/Requested format is not available/i.test(s))
            return "That quality isn't available anymore — click Fetch again and pick another.";
        return s;
    }

    function formatDuration(sec) {
        if (!sec && sec !== 0) return "";
        sec = Math.round(sec);
        var h = Math.floor(sec / 3600);
        var m = Math.floor((sec % 3600) / 60);
        var s = sec % 60;
        function pad(x) { return (x < 10 ? "0" : "") + x; }
        return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : m + ":" + pad(s);
    }

    /* ---------- format analysis ----------
     * Premiere Pro cannot decode VP9 or AV1, and YouTube only serves H.264
     * up to ~1080p. Each offered quality records whether it will need an
     * ffmpeg transcode to H.264 so the UI can warn about the slower path. */

    function usableVideoFormats(formats) {
        return (formats || []).filter(function (f) {
            return f &&
                f.vcodec && f.vcodec !== "none" &&
                f.height &&
                (!f.format_id || f.format_id.indexOf("sb") !== 0) &&
                (!f.protocol || /^https?/.test(f.protocol) || f.protocol === "m3u8_native");
        });
    }

    function bestBy(list, score) {
        var best = null, bestScore = -Infinity;
        list.forEach(function (f) {
            var s = score(f);
            if (s > bestScore) { bestScore = s; best = f; }
        });
        return best;
    }

    function pickAudio(formats) {
        var audios = (formats || []).filter(function (f) {
            return f && f.acodec && f.acodec !== "none" &&
                (!f.vcodec || f.vcodec === "none");
        });
        var m4a = audios.filter(function (f) {
            return /^mp4a/.test(f.acodec) || f.ext === "m4a";
        });
        var pool = m4a.length ? m4a : audios;
        var best = bestBy(pool, function (f) { return f.abr || f.tbr || 0; });
        return best ? { id: best.format_id, isM4a: m4a.length > 0 } : null;
    }

    function buildQualityOptions(info) {
        var vids = usableVideoFormats(info.formats);
        var audio = pickAudio(info.formats);
        var options = [];

        // Actual heights offered for THIS video (handles vertical/Shorts,
        // where heights like 1920 never appear in a fixed 2160/1080/720 list).
        var heights = [];
        vids.forEach(function (f) {
            if (heights.indexOf(f.height) === -1) heights.push(f.height);
        });
        heights.sort(function (a, b) { return b - a; });
        heights = heights.slice(0, MAX_QUALITY_OPTIONS);

        heights.forEach(function (h) {
            var atHeight = vids.filter(function (f) { return f.height === h; });
            var sample = bestBy(atHeight, function (f) { return f.tbr || 0; });
            var portrait = !!(sample && sample.width && sample.width < h);
            // Label by the shorter side — "1080p (vertical)" for a 1080×1920
            // Short reads far better than "1920p".
            var pSize = portrait ? sample.width : h;

            var avc = atHeight.filter(function (f) { return /^(avc|h264)/.test(f.vcodec); });
            // Premiere needs H.264 video and AAC audio; anything else gets
            // converted by ffmpeg after the download.
            var needsConvert = avc.length === 0 || !(audio && audio.isM4a);

            var label = pSize + "p";
            if (pSize === 2160) label = "4K (2160p)";
            if (pSize === 1440) label = "2K (1440p)";
            if (portrait) label += " (vertical)";
            if (needsConvert) label += " — converts to H.264 (slower)";

            options.push({
                kind: "video",
                height: h,
                label: label,
                needsConvert: needsConvert
            });
        });

        options.push({
            kind: "audio",
            label: "Audio only (MP3)",
            needsConvert: true
        });

        return options;
    }

    /* Pure pre-flight check on the -J metadata. Returns an error string or null. */
    function unsupportedInfoReason(info) {
        if (info.is_live) {
            return "This is a live stream — try again after it has ended.";
        }
        if (info.live_status === "is_upcoming") {
            return "This video hasn't premiered yet — try again after it goes live.";
        }
        if (info._type === "playlist" || (info.entries && info.entries.length)) {
            return "Playlists aren't supported — open the video and paste its own link.";
        }
        return null;
    }

    /* ---------- public API ---------- */

    function ShuttleDownloader(extBinDir) {
        this.binDir = extBinDir || null;
        this.ytdlp = findBinary("yt-dlp", extBinDir);
        this.ffmpeg = findBinary("ffmpeg", extBinDir);
        // deno lets yt-dlp solve YouTube's JS challenges; without it some
        // formats are missing and downloads can fail with HTTP 403.
        this.deno = findBinary("deno", extBinDir);
        // Metadata fetches and the active download/transcode job get SEPARATE
        // child handles: cancel() must only ever touch the job child, and a
        // fetch racing a download must never clobber the job's handle.
        this.infoChild = null;
        this.jobChild = null;
        this.cancelled = false;
    }

    ShuttleDownloader.prototype.baseArgs = function () {
        var args = ["--no-playlist", "--no-warnings",
            "--socket-timeout", "30", "--retries", "10", "--fragment-retries", "10"];
        // Only pass --js-runtimes to our own bundled yt-dlp (always current).
        // A system yt-dlp found on PATH might predate the flag and would
        // reject the whole command line.
        var bundled = this.binDir && this.ytdlp &&
            this.ytdlp.indexOf(this.binDir) === 0;
        if (this.deno && bundled) args.push("--js-runtimes", "deno:" + this.deno);
        return args;
    };

    ShuttleDownloader.prototype.ready = function () {
        return !!(this.ytdlp && this.ffmpeg);
    };

    ShuttleDownloader.prototype.defaultDestination = function () {
        return path.join(os.homedir(), "Movies", "ClipShuttle Downloads");
    };

    /* Fetch metadata + available qualities. cb(err, info) */
    ShuttleDownloader.prototype.fetchInfo = function (url, cb) {
        if (!this.ytdlp) return cb(new Error("yt-dlp is not installed. Re-run the ClipShuttle installer."));
        var urlProblem = unsupportedUrlReason(url);
        if (urlProblem) return cb(new Error(urlProblem));

        var child = spawn(this.ytdlp, this.baseArgs().concat(["-J", url.trim()]));
        this.infoChild = child;
        var out = "", err = "", finished = false;
        child.stdout.on("data", function (d) { out += d.toString(); });
        child.stderr.on("data", function (d) { err += d.toString(); });
        var self = this;
        child.on("error", function (e) {
            if (finished) return;
            finished = true;
            if (self.infoChild === child) self.infoChild = null;
            cb(new Error("Could not start yt-dlp: " + e.message));
        });
        child.on("close", function (code) {
            if (finished) return;
            finished = true;
            if (self.infoChild === child) self.infoChild = null;
            if (code !== 0) {
                return cb(new Error(friendlyError(tail(err, 3)) || ("yt-dlp exited with code " + code)));
            }
            var info;
            try {
                info = JSON.parse(out);
            } catch (e) {
                return cb(new Error("Could not read video information (bad JSON from yt-dlp)."));
            }
            var infoProblem = unsupportedInfoReason(info);
            if (infoProblem) return cb(new Error(infoProblem));
            var qualities = buildQualityOptions(info);
            if (qualities.length <= 1) {
                return cb(new Error("No downloadable video formats were found for this link."));
            }
            cb(null, {
                id: info.id,
                title: info.title || "Untitled",
                thumbnail: info.thumbnail || null,
                duration: formatDuration(info.duration),
                durationSec: info.duration || 0,
                uploader: info.uploader || info.channel || "",
                webpageUrl: info.webpage_url || url.trim(),
                qualities: qualities
            });
        });
    };

    /* Download one job.
     * job = { url, quality (one entry from qualities), destDir }
     * events = { onProgress(pct, speed, eta), onStage(name), onDone(filePath), onError(message) }
     */
    ShuttleDownloader.prototype.download = function (job, events) {
        if (!this.ready()) {
            return events.onError("yt-dlp / ffmpeg are missing. Re-run the ClipShuttle installer.");
        }

        try {
            makeDirs(job.destDir);
        } catch (e) {
            return events.onError("Cannot create the download folder: " + job.destDir);
        }

        var printFile = path.join(
            os.tmpdir(),
            "clipshuttle-" + Date.now() + "-" + Math.floor(Math.random() * 1e6) + ".txt"
        );

        // Tag the filename with the chosen quality so different qualities of
        // the same video never collide (yt-dlp would silently skip the
        // download and hand back the wrong file).
        var qualityTag = job.quality.kind === "audio"
            ? "audio"
            : job.quality.height + "p";

        var args = this.baseArgs().concat([
            "--newline",
            "--no-mtime",
            "-N", "4",
            "--ffmpeg-location", this.ffmpeg,
            "-o", path.join(job.destDir, "%(title).170B [%(id)s][" + qualityTag + "].%(ext)s"),
            "--print-to-file", "after_move:filepath", printFile,
            "--no-simulate",
            "--progress-template",
            "download:SHPROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s"
        ]);

        var q = job.quality;
        if (q.kind === "audio") {
            args.push("-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0");
        } else {
            var h = q.height;
            // Prefer H.264 + AAC at the exact height, then degrade gracefully.
            // (Format ids are NOT pinned: YouTube URLs are client-specific and
            // pinned ids can 403 — let yt-dlp resolve at download time.)
            var fmt =
                "bv*[vcodec^=avc1][height=" + h + "]+ba[acodec^=mp4a]/" +
                "bv*[vcodec^=avc1][height=" + h + "]+ba/" +
                "bv*[height=" + h + "]+ba/" +
                "bv*[height<=" + h + "]+ba/" +
                "b[height<=" + h + "]/b";
            args.push("-f", fmt);
            // .mkv intermediate when we expect a transcode (yt-dlp's own
            // --recode-video skips mp4→mp4, which would leave AV1 files
            // Premiere can't read). Otherwise merge straight to .mp4.
            args.push("--merge-output-format", q.needsConvert ? "mkv" : "mp4");
        }

        args.push(job.url.trim());

        var child = spawn(this.ytdlp, args);
        this.jobChild = child;
        this.cancelled = false;
        var self = this;
        var stderrAll = "";
        var finished = false;
        var stdoutBuf = { data: "" };
        var stderrBuf = { data: "" };

        function handleLine(line) {
            if (line.indexOf("SHPROG|") !== -1) {
                var parts = line.slice(line.indexOf("SHPROG|") + 7).split("|");
                var pct = parseFloat(parts[0]);
                if (!isNaN(pct)) {
                    events.onProgress(pct, (parts[1] || "").trim(), (parts[2] || "").trim());
                }
            } else if (/\[(Merger|VideoConvertor|ExtractAudio|Fixup)/.test(line)) {
                events.onStage(/VideoConvertor/.test(line) ? "Converting to H.264…" : "Processing…");
            }
        }

        child.stdout.on("data", function (d) { collectLines(stdoutBuf, d, handleLine); });
        child.stderr.on("data", function (d) {
            stderrAll += d.toString();
            collectLines(stderrBuf, d, handleLine);
        });
        child.on("error", function (e) {
            if (finished) return;
            finished = true;
            if (self.jobChild === child) self.jobChild = null;
            events.onError("Could not start yt-dlp: " + e.message);
        });
        child.on("close", function (code) {
            if (finished) return;
            finished = true;
            if (self.jobChild === child) self.jobChild = null;
            if (self.cancelled) {
                self.cancelled = false;
                cleanupPrintFile();
                return events.onError("Cancelled.");
            }
            if (code !== 0) {
                cleanupPrintFile();
                return events.onError(friendlyError(tail(stderrAll, 3)) || ("Download failed (exit code " + code + ")."));
            }
            var filePath = null;
            try {
                var printed = fs.readFileSync(printFile, "utf8").trim().split("\n");
                filePath = printed[printed.length - 1].trim();
            } catch (e) {}
            cleanupPrintFile();
            if (!filePath || !fs.existsSync(filePath)) {
                return events.onError("Download finished but the output file could not be located.");
            }
            if (job.quality.kind === "video") {
                // Trust nothing: probe what we actually got and only hand
                // Premiere a file it can decode (H.264 + AAC in .mp4).
                self.ensurePremiereSafe(filePath, job.durationSec || 0, events);
            } else {
                events.onDone(filePath);
            }
        });

        function cleanupPrintFile() {
            try { fs.unlinkSync(printFile); } catch (e) {}
        }
    };

    /* Inspect the streams of a media file via ffmpeg. cb(info)
     * info = { video: "h264"|..., audio: "aac"|..., tenBit: bool } */
    ShuttleDownloader.prototype.probeStreams = function (filePath, cb) {
        var child = spawn(this.ffmpeg, ["-hide_banner", "-i", filePath]);
        var err = "", finished = false;
        child.stderr.on("data", function (d) { err += d.toString(); });
        child.on("error", function () {
            if (finished) return;
            finished = true;
            cb(null);
        });
        child.on("close", function () {
            if (finished) return;
            finished = true;
            // ffmpeg -i (no output) exits non-zero but prints stream info
            var v = err.match(/Stream #[^\n]*Video: ([a-z0-9_]+)/i);
            var a = err.match(/Stream #[^\n]*Audio: ([a-z0-9_]+)/i);
            cb({
                video: v ? v[1].toLowerCase() : null,
                audio: a ? a[1].toLowerCase() : null,
                tenBit: /yuv[a-z0-9]*10le/i.test(err)
            });
        });
    };

    /* Guarantee an H.264 + AAC .mp4, converting or remuxing when needed. */
    ShuttleDownloader.prototype.ensurePremiereSafe = function (filePath, durationSec, events) {
        var self = this;
        this.probeStreams(filePath, function (info) {
            if (!info) return events.onDone(filePath); // probe failed; ship as-is
            var videoOk = info.video === "h264" && !info.tenBit;
            var audioOk = !info.audio || info.audio === "aac" || info.audio === "mp3";
            var isMp4 = /\.mp4$/i.test(filePath);

            if (videoOk && audioOk && isMp4) return events.onDone(filePath);
            self.transcodeToH264(filePath, durationSec, events, videoOk, info.audio === "aac");
        });
    };

    /* Transcode a VP9/AV1 intermediate into a Premiere-safe H.264 .mp4.
     * If copyVideo is true the video stream is already H.264 and is copied
     * (fast remux); only the audio/container are fixed. */
    ShuttleDownloader.prototype.transcodeToH264 = function (inputPath, durationSec, events, copyVideo, copyAudio) {
        var self = this;
        var outputPath = inputPath.replace(/\.[^.\/]+$/, "") + ".mp4";
        if (outputPath === inputPath) {
            outputPath = inputPath.replace(/\.mp4$/i, "") + ".h264.mp4";
        }

        events.onStage(copyVideo ? "Repackaging for Premiere…" : "Converting to H.264 for Premiere…");
        events.onProgress(0, "", "");

        var args = ["-y", "-i", inputPath];
        if (copyVideo) {
            args = args.concat(["-c:v", "copy"]);
        } else {
            args = args.concat([
                "-c:v", "libx264", "-preset", "fast", "-crf", "18",
                "-pix_fmt", "yuv420p"
            ]);
        }
        args = args.concat(copyAudio ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "256k"]);
        args = args.concat([
            "-movflags", "+faststart",
            "-progress", "pipe:1", "-nostats", "-loglevel", "error",
            outputPath
        ]);

        var child = spawn(this.ffmpeg, args);
        this.jobChild = child;
        var errAll = "";
        var finished = false;
        var outBuf = { data: "" };

        child.stdout.on("data", function (d) {
            collectLines(outBuf, d, function (line) {
                var m = line.match(/^out_time_ms=(\d+)/);
                if (m && durationSec > 0) {
                    var pct = Math.min(99, (parseInt(m[1], 10) / 1e6) / durationSec * 100);
                    events.onProgress(pct, "converting", "");
                }
            });
        });
        child.stderr.on("data", function (d) { errAll += d.toString(); });
        child.on("error", function (e) {
            if (finished) return;
            finished = true;
            if (self.jobChild === child) self.jobChild = null;
            events.onError("Could not start ffmpeg: " + e.message);
        });
        child.on("close", function (code) {
            if (finished) return;
            finished = true;
            if (self.jobChild === child) self.jobChild = null;
            if (self.cancelled) {
                self.cancelled = false;
                try { fs.unlinkSync(outputPath); } catch (e) {}
                return events.onError("Cancelled.");
            }
            if (code !== 0 || !fs.existsSync(outputPath)) {
                return events.onError("H.264 conversion failed: " + (tail(errAll, 2) || "ffmpeg exit " + code));
            }
            try { fs.unlinkSync(inputPath); } catch (e) {}
            events.onDone(outputPath);
        });
    };

    /* Cancels the active download/transcode job only — never a metadata fetch. */
    ShuttleDownloader.prototype.cancel = function () {
        if (this.jobChild) {
            this.cancelled = true;
            try { this.jobChild.kill("SIGTERM"); } catch (e) {}
        }
    };

    /* Self-update the yt-dlp binary. cb(err, message) */
    ShuttleDownloader.prototype.updateEngine = function (cb) {
        if (!this.ytdlp) return cb(new Error("yt-dlp is not installed."));
        var child = spawn(this.ytdlp, ["-U"]);
        var out = "", err = "";
        child.stdout.on("data", function (d) { out += d.toString(); });
        child.stderr.on("data", function (d) { err += d.toString(); });
        child.on("error", function (e) { cb(new Error(e.message)); });
        child.on("close", function (code) {
            if (code !== 0) return cb(new Error(tail(err, 2) || "Update failed."));
            cb(null, tail(out, 1) || "Up to date.");
        });
    };

    ShuttleDownloader.prototype.versions = function (cb) {
        if (!this.ytdlp) return cb(null, null);
        var child = spawn(this.ytdlp, ["--version"]);
        var out = "";
        child.stdout.on("data", function (d) { out += d.toString(); });
        child.on("error", function () { cb(null, null); });
        child.on("close", function () { cb(null, out.trim() || null); });
    };

    var api = {
        available: true,
        ShuttleDownloader: ShuttleDownloader,
        looksLikeYouTubeUrl: looksLikeYouTubeUrl,
        unsupportedUrlReason: unsupportedUrlReason,
        unsupportedInfoReason: unsupportedInfoReason,
        friendlyError: friendlyError,
        buildQualityOptions: buildQualityOptions,
        formatDuration: formatDuration,
        makeDirs: makeDirs
    };

    global.ShuttleEngine = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
