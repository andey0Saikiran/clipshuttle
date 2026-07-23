/* Standalone test for the ClipShuttle engine (no Premiere needed).
 *
 *   node test/test-downloader.js <binDir> [destDir]
 *
 * binDir must contain yt-dlp and ffmpeg. Uses Big Buck Bunny (CC-BY,
 * Blender Foundation) as the test video.
 */
"use strict";

const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const engine = require("../extension/js/downloader.js");

const TEST_URL = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"; // Big Buck Bunny, CC-BY
const binDir = process.argv[2];
const destDir = process.argv[3] || path.join(require("os").tmpdir(), "clipshuttle-test");

if (!binDir) {
    console.error("Usage: node test/test-downloader.js <binDir> [destDir]");
    process.exit(2);
}

let failures = 0;
function check(name, cond, extra) {
    console.log((cond ? "  ✓ " : "  ✗ ") + name + (extra ? "  (" + extra + ")" : ""));
    if (!cond) failures++;
}

const dl = new engine.ShuttleDownloader(binDir);

console.log("== 1. binary discovery ==");
check("yt-dlp found", !!dl.ytdlp, dl.ytdlp);
check("ffmpeg found", !!dl.ffmpeg, dl.ffmpeg);
check("engine ready", dl.ready());
if (!dl.ready()) process.exit(1);

console.log("== 2. URL validation ==");
check("accepts watch URL", engine.unsupportedUrlReason("https://www.youtube.com/watch?v=abc") === null);
check("accepts youtu.be", engine.unsupportedUrlReason("https://youtu.be/abc") === null);
check("accepts shorts", engine.unsupportedUrlReason("https://youtube.com/shorts/abc") === null);
check("accepts watch URL inside playlist", engine.unsupportedUrlReason("https://www.youtube.com/watch?v=abc&list=PLx") === null);
check("rejects vimeo", engine.unsupportedUrlReason("https://vimeo.com/123") !== null);
check("rejects garbage", engine.unsupportedUrlReason("hello world") !== null);
check("rejects pure playlist", /playlist/i.test(engine.unsupportedUrlReason("https://www.youtube.com/playlist?list=PLxyz")));
check("rejects channel @handle", /channel/i.test(engine.unsupportedUrlReason("https://www.youtube.com/@SomeChannel")));

console.log("== 2b. metadata guards & friendly errors ==");
check("blocks live stream", /live/i.test(engine.unsupportedInfoReason({ is_live: true })));
check("blocks upcoming premiere", /premier/i.test(engine.unsupportedInfoReason({ live_status: "is_upcoming" })));
check("blocks playlist JSON", /playlist/i.test(engine.unsupportedInfoReason({ _type: "playlist", entries: [{}] })));
check("allows normal video", engine.unsupportedInfoReason({ id: "x", formats: [] }) === null);
check("maps age-restriction", /age-restricted/.test(engine.friendlyError("ERROR: Sign in to confirm your age")));
check("maps private video", /private/.test(engine.friendlyError("ERROR: Private video")));
check("maps 403", /Update engine/.test(engine.friendlyError("HTTP Error 403: Forbidden")));
check("passes through unknown errors", engine.friendlyError("some weird failure") === "some weird failure");

console.log("== 2c. vertical / Shorts quality analysis ==");
var vertInfo = { formats: [
    { format_id: "1", vcodec: "avc1.64", acodec: "none", height: 1920, width: 1080, tbr: 4000, ext: "mp4", protocol: "https" },
    { format_id: "2", vcodec: "vp9",     acodec: "none", height: 1920, width: 1080, tbr: 3500, ext: "webm", protocol: "https" },
    { format_id: "3", vcodec: "avc1.4d", acodec: "none", height: 1280, width: 720,  tbr: 2000, ext: "mp4", protocol: "https" },
    { format_id: "140", vcodec: "none", acodec: "mp4a.40.2", abr: 128, ext: "m4a", protocol: "https" }
] };
var vertOpts = engine.buildQualityOptions(vertInfo);
var vertVideo = vertOpts.filter(function (q) { return q.kind === "video"; });
check("vertical video gets video options", vertVideo.length === 2, vertVideo.map(function (q) { return q.label; }).join(" | "));
check("labels use shorter side + (vertical)", vertVideo[0].label.indexOf("1080p (vertical)") === 0, vertVideo[0].label);
check("vertical H.264 needs no convert", vertVideo[0].needsConvert === false);
check("height kept as real pixel height", vertVideo[0].height === 1920);

console.log("== 2d. cancel isolation & makeDirs ==");
{
    // cancel() must only ever kill the download/transcode child, never a fetch
    let fetchKilled = false, jobKilled = false;
    dl.infoChild = { kill: () => { fetchKilled = true; } };
    dl.jobChild = null;
    dl.cancel();
    check("cancel with only a fetch running is a no-op", !fetchKilled && !dl.cancelled);
    dl.jobChild = { kill: () => { jobKilled = true; } };
    dl.cancel();
    check("cancel kills the job child only", jobKilled && !fetchKilled);
    dl.infoChild = null; dl.jobChild = null; dl.cancelled = false;

    // makeDirs: nested creation + calling again on an existing tree (the
    // Premiere-2020/Node-8 EEXIST regression)
    const nested = path.join(destDir, "make", "dirs", "deep");
    engine.makeDirs(nested);
    check("makeDirs creates nested folders", fs.existsSync(nested));
    let threw = false;
    try { engine.makeDirs(nested); } catch (e) { threw = true; }
    check("makeDirs on existing tree does not throw", !threw);
}

console.log("== 3. fetchInfo ==");
dl.fetchInfo(TEST_URL, (err, info) => {
    if (err) {
        check("fetchInfo succeeds", false, String(err.message));
        return done();
    }
    check("fetchInfo succeeds", true);
    check("title present", !!info.title, info.title);
    check("thumbnail present", !!info.thumbnail);
    check("duration formatted", /^\d+:\d\d/.test(info.duration), info.duration);
    check("has quality options", info.qualities.length > 1);

    const heights = info.qualities.filter(q => q.kind === "video").map(q => q.height);
    console.log("     qualities:", info.qualities.map(q => q.label).join(" | "));
    check("includes 1080p or better", heights.some(h => h >= 1080));

    const q1080 = info.qualities.find(q => q.height === 1080);
    const q4k = info.qualities.find(q => q.height === 2160);
    if (q1080) check("1080p is direct H.264 (no convert)", q1080.needsConvert === false);
    if (q4k) check("4K flagged for conversion", q4k.needsConvert === true);

    console.log("== 4. download 360p video ==");
    const q360 = info.qualities.find(q => q.height === 360) ||
                 info.qualities.filter(q => q.kind === "video").pop();
    let lastPct = -1, sawProgress = false;
    dl.download(
        { url: TEST_URL, quality: q360, destDir, durationSec: info.durationSec },
        {
            onProgress: (pct) => {
                sawProgress = true;
                if (Math.floor(pct / 25) > Math.floor(lastPct / 25)) {
                    process.stdout.write("     " + Math.round(pct) + "%\n");
                }
                lastPct = pct;
            },
            onStage: (s) => console.log("     stage:", s),
            onError: (msg) => { check("video download succeeds", false, msg); done(); },
            onDone: (fp) => {
                check("video download succeeds", true, fp);
                check("progress events fired", sawProgress);
                check("output file exists", fs.existsSync(fp));
                check("output is .mp4", /\.mp4$/.test(fp));
                check("filename carries quality tag", fp.indexOf("[" + q360.height + "p]") !== -1);
                try {
                    const probe = execFileSync(dl.ffmpeg, ["-i", fp], { stdio: ["pipe", "pipe", "pipe"] });
                } catch (e) {
                    const out = e.stderr.toString();
                    check("video stream is H.264", /Video: h264/.test(out));
                    check("audio stream is AAC", /Audio: aac/.test(out));
                }

                console.log("== 4b. re-download same video+quality (skip path) ==");
                dl.download(
                    { url: TEST_URL, quality: q360, destDir, durationSec: info.durationSec },
                    {
                        onProgress: () => {},
                        onStage: () => {},
                        onError: (msg) => { check("re-download succeeds", false, msg); done(); },
                        onDone: (fpAgain) => {
                            check("re-download succeeds", true);
                            check("re-download returns same file", fpAgain === fp, fpAgain);
                            step5();
                        }
                    }
                );
            }
        }
    );

    function step5() {
                console.log("== 5. download audio-only MP3 ==");
                const qa = info.qualities.find(q => q.kind === "audio");
                dl.download(
                    { url: TEST_URL, quality: qa, destDir, durationSec: info.durationSec },
                    {
                        onProgress: () => {},
                        onStage: (s) => console.log("     stage:", s),
                        onError: (msg) => { check("audio download succeeds", false, msg); done(); },
                        onDone: (fp2) => {
                            check("audio download succeeds", true, fp2);
                            check("output is .mp3", /\.mp3$/.test(fp2));
                            check("mp3 file non-trivial", fs.statSync(fp2).size > 100000);
                            testTranscodePath();
                        }
                    }
                );
    }
});

/* Simulates the 4K/VP9/AV1 path without a huge download: build a synthetic
 * non-H.264 .mkv, then verify ensurePremiereSafe converts it to H.264 mp4. */
function testTranscodePath() {
    console.log("== 6. convert path (synthetic non-H.264 file) ==");
    const synth = path.join(destDir, "synthetic-test.mkv");
    try {
        execFileSync(dl.ffmpeg, [
            "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=3",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
            "-c:v", "mpeg4", "-c:a", "libvorbis", "-shortest", synth
        ], { stdio: "pipe" });
    } catch (e) {
        check("synthetic clip created", false, e.message);
        return done();
    }
    check("synthetic clip created", fs.existsSync(synth));

    dl.ensurePremiereSafe(synth, 3, {
        onProgress: () => {},
        onStage: (s) => console.log("     stage:", s),
        onError: (msg) => { check("conversion succeeds", false, msg); done(); },
        onDone: (fp) => {
            check("conversion succeeds", true, fp);
            check("converted file is .mp4", /\.mp4$/.test(fp));
            check("intermediate .mkv removed", !fs.existsSync(synth));
            try {
                execFileSync(dl.ffmpeg, ["-i", fp], { stdio: "pipe" });
            } catch (e) {
                const out = e.stderr.toString();
                check("converted video is H.264", /Video: h264/.test(out));
                check("converted audio is AAC", /Audio: aac/.test(out));
            }
            done();
        }
    });
}

function done() {
    console.log(failures === 0 ? "\nALL TESTS PASSED" : "\n" + failures + " TEST(S) FAILED");
    process.exit(failures === 0 ? 0 : 1);
}
