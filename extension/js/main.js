/* ClipShuttle — panel controller */
(function () {
    "use strict";

    var $ = function (id) { return document.getElementById(id); };

    var els = {
        setupWarning: $("setup-warning"),
        urlInput: $("url-input"),
        btnFetch: $("btn-fetch"),
        fetchError: $("fetch-error"),
        preview: $("preview"),
        thumb: $("thumb"),
        videoTitle: $("video-title"),
        videoSub: $("video-sub"),
        qualitySelect: $("quality-select"),
        destDisplay: $("dest-display"),
        btnBrowse: $("btn-browse"),
        autoImport: $("auto-import"),
        btnDownload: $("btn-download"),
        queueSection: $("queue-section"),
        queue: $("queue"),
        btnUpdate: $("btn-update"),
        engineVersion: $("engine-version")
    };

    /* ---------- engine setup ---------- */

    var engineOk = window.ShuttleEngine && window.ShuttleEngine.available;
    var dl = null;
    var currentInfo = null;
    var jobs = [];
    var activeJob = null;
    var jobSeq = 0;

    if (engineOk) {
        var binDir = null;
        if (window.ShuttleBridge && ShuttleBridge.available) {
            var extPath = ShuttleBridge.getExtensionPath();
            if (extPath) binDir = extPath.replace(/\/$/, "") + "/bin";
        }
        dl = new ShuttleEngine.ShuttleDownloader(binDir);
    }

    var prefs = loadPrefs();

    function loadPrefs() {
        try {
            return JSON.parse(localStorage.getItem("clipshuttle.prefs") || "{}");
        } catch (e) { return {}; }
    }
    function savePrefs() {
        try { localStorage.setItem("clipshuttle.prefs", JSON.stringify(prefs)); } catch (e) {}
    }

    function destDir() {
        return prefs.destDir || (dl ? dl.defaultDestination() : "~/Movies/ClipShuttle Downloads");
    }

    /* ---------- init ---------- */

    function init() {
        els.destDisplay.value = destDir();
        els.autoImport.checked = prefs.autoImport !== false;

        if (!engineOk || !dl || !dl.ready()) {
            els.setupWarning.classList.remove("hidden");
            els.btnFetch.disabled = true;
            els.btnUpdate.disabled = true;
            return;
        }

        dl.versions(function (err, v) {
            if (v) els.engineVersion.textContent = "yt-dlp " + v;
        });

        if (window.ShuttleBridge && ShuttleBridge.available) {
            ShuttleBridge.callHost("SH_ping", [], function () {});
        }
    }

    /* ---------- fetch info ---------- */

    function setFetchBusy(busy) {
        els.btnFetch.disabled = busy;
        els.btnFetch.innerHTML = busy ? '<span class="spin">◌</span>' : "Fetch";
        els.urlInput.disabled = busy;
    }

    function showFetchError(msg) {
        els.fetchError.textContent = msg;
        els.fetchError.classList.remove("hidden");
    }

    function doFetch() {
        if (!dl) return; // engine missing — banner already explains
        var url = els.urlInput.value.trim();
        els.fetchError.classList.add("hidden");
        els.preview.classList.add("hidden");
        currentInfo = null;

        if (!url) return;
        var urlProblem = ShuttleEngine.unsupportedUrlReason(url);
        if (urlProblem) return showFetchError(urlProblem);

        setFetchBusy(true);
        dl.fetchInfo(url, function (err, info) {
            setFetchBusy(false);
            if (err) return showFetchError(String(err.message || err));

            currentInfo = info;
            els.thumb.src = info.thumbnail || "";
            els.thumb.style.display = info.thumbnail ? "" : "none";
            els.videoTitle.textContent = info.title;
            els.videoSub.textContent = [info.uploader, info.duration]
                .filter(Boolean).join("  ·  ");

            els.qualitySelect.innerHTML = "";
            info.qualities.forEach(function (q, i) {
                var opt = document.createElement("option");
                opt.value = String(i);
                opt.textContent = q.label;
                els.qualitySelect.appendChild(opt);
            });
            // restore last-used quality if it exists for this video
            var wanted = prefs.lastQuality;
            if (wanted) {
                for (var i = 0; i < info.qualities.length; i++) {
                    var q = info.qualities[i];
                    if ((wanted === "audio" && q.kind === "audio") ||
                        (q.kind === "video" && q.height === wanted)) {
                        els.qualitySelect.value = String(i);
                        break;
                    }
                }
            }

            els.preview.classList.remove("hidden");
        });
    }

    /* ---------- queue ---------- */

    function addJob() {
        if (!currentInfo) return;
        var q = currentInfo.qualities[parseInt(els.qualitySelect.value, 10) || 0];

        prefs.lastQuality = q.kind === "audio" ? "audio" : q.height;
        prefs.autoImport = els.autoImport.checked;
        savePrefs();

        var job = {
            id: ++jobSeq,
            url: currentInfo.webpageUrl,
            title: currentInfo.title,
            durationSec: currentInfo.durationSec,
            quality: q,
            destDir: destDir(),
            autoImport: els.autoImport.checked,
            status: "queued",
            pct: 0,
            msg: "Waiting…",
            filePath: null
        };
        jobs.unshift(job);
        renderQueue();
        processQueue();

        els.urlInput.value = "";
        els.preview.classList.add("hidden");
        currentInfo = null;
    }

    function processQueue() {
        if (activeJob) return;
        var next = null;
        for (var i = jobs.length - 1; i >= 0; i--) {
            if (jobs[i].status === "queued") { next = jobs[i]; break; }
        }
        if (!next) return;

        activeJob = next;
        next.status = "running";
        next.msg = "Starting…";
        renderQueue();

        dl.download(next, {
            onProgress: function (pct, speed, eta) {
                next.pct = pct;
                next.msg = Math.round(pct) + "%" +
                    (speed && speed !== "converting" ? "  ·  " + speed : "") +
                    (eta ? "  ·  " + eta + " left" : "") +
                    (speed === "converting" ? "  ·  converting to H.264" : "");
                updateJobDom(next);
            },
            onStage: function (name) {
                next.msg = name;
                next.pct = -1; // indeterminate
                updateJobDom(next);
            },
            onDone: function (filePath) {
                next.filePath = filePath;
                next.pct = 100;
                if (next.autoImport && window.ShuttleBridge && ShuttleBridge.available) {
                    next.msg = "Importing into Premiere…";
                    updateJobDom(next);
                    ShuttleBridge.callHost("SH_importFile", [filePath], function (res) {
                        if (res === "OK") {
                            finishJob(next, "done", "Done — imported into your project");
                        } else {
                            finishJob(next, "done-warn",
                                "Downloaded, but import failed: " +
                                String(res || "").replace(/^ERR:/, "") +
                                " (file is in your download folder)");
                        }
                    });
                } else {
                    finishJob(next, "done", "Done — saved to " + shortPath(filePath));
                }
            },
            onError: function (msg) {
                finishJob(next, "error", msg);
            }
        });
    }

    function finishJob(job, status, msg) {
        if (job._finished) return; // belt-and-braces against double callbacks
        job._finished = true;
        job.status = status;
        job.msg = msg;
        job.pct = status === "error" ? 0 : 100;
        activeJob = null;
        renderQueue();
        processQueue();
    }

    function cancelJob(job) {
        if (job === activeJob) {
            dl.cancel();
        } else if (job.status === "queued") {
            job.status = "error";
            job.msg = "Cancelled.";
            renderQueue();
        }
    }

    function shortPath(p) {
        var parts = String(p).split("/");
        return parts.length > 2 ? "…/" + parts.slice(-2).join("/") : p;
    }

    /* ---------- queue rendering ---------- */

    function renderQueue() {
        els.queueSection.classList.toggle("hidden", jobs.length === 0);
        els.queue.innerHTML = "";
        jobs.forEach(function (job) {
            var div = document.createElement("div");
            div.className = "job";
            div.dataset.jobId = String(job.id);

            var head = document.createElement("div");
            head.className = "job-head";
            var title = document.createElement("div");
            title.className = "job-title";
            title.textContent = (job.quality.kind === "audio" ? "♪ " : "") + job.title;
            title.title = job.title;
            head.appendChild(title);

            if (job.status === "running" || job.status === "queued") {
                var cancel = document.createElement("button");
                cancel.className = "job-cancel";
                cancel.textContent = "✕";
                cancel.title = "Cancel";
                cancel.addEventListener("click", function () { cancelJob(job); });
                head.appendChild(cancel);
            }
            div.appendChild(head);

            var track = document.createElement("div");
            track.className = "progress-track";
            var fill = document.createElement("div");
            fill.className = "progress-fill";
            track.appendChild(fill);
            div.appendChild(track);

            var status = document.createElement("div");
            status.className = "job-status";
            div.appendChild(status);

            els.queue.appendChild(div);
            applyJobDom(job, fill, status, track);
        });
    }

    function updateJobDom(job) {
        var div = els.queue.querySelector('[data-job-id="' + job.id + '"]');
        if (!div) return;
        applyJobDom(job,
            div.querySelector(".progress-fill"),
            div.querySelector(".job-status"),
            div.querySelector(".progress-track"));
    }

    function applyJobDom(job, fill, status, track) {
        if (job.pct === -1) {
            fill.classList.add("indeterminate");
        } else {
            fill.classList.remove("indeterminate");
            fill.style.width = Math.max(0, Math.min(100, job.pct)) + "%";
        }
        fill.style.background =
            job.status === "error" ? "#c0392b" :
            job.status === "done" || job.status === "done-warn" ? "#2e8b57" : "#1473e6";
        track.style.display = (job.status === "done" || job.status === "error") ? "none" : "";
        status.textContent = job.msg;
        status.className = "job-status" +
            (job.status === "done" ? " ok" : "") +
            (job.status === "error" || job.status === "done-warn" ? " err" : "");
    }

    /* ---------- misc actions ---------- */

    function browseFolder() {
        if (!(window.ShuttleBridge && ShuttleBridge.available)) return;
        var chosen = ShuttleBridge.pickFolder("Choose download folder", destDir());
        if (chosen) {
            prefs.destDir = chosen;
            savePrefs();
            els.destDisplay.value = chosen;
        }
    }

    function updateEngine() {
        if (activeJob) {
            els.engineVersion.textContent = "Finish downloads first, then update.";
            return;
        }
        els.btnUpdate.disabled = true;
        els.btnUpdate.textContent = "Updating…";
        dl.updateEngine(function (err, msg) {
            els.btnUpdate.disabled = false;
            els.btnUpdate.textContent = "Update engine";
            els.engineVersion.textContent = err ? String(err.message || err) : msg;
            if (!err) {
                dl.versions(function (e2, v) {
                    if (v) els.engineVersion.textContent = "yt-dlp " + v;
                });
            }
        });
    }

    /* ---------- wiring ---------- */

    els.btnFetch.addEventListener("click", doFetch);
    els.urlInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") doFetch();
    });
    els.urlInput.addEventListener("paste", function () {
        setTimeout(doFetch, 60);
    });
    els.btnBrowse.addEventListener("click", browseFolder);
    els.btnDownload.addEventListener("click", addJob);
    els.btnUpdate.addEventListener("click", updateEngine);
    els.autoImport.addEventListener("change", function () {
        prefs.autoImport = els.autoImport.checked;
        savePrefs();
    });

    init();
})();
