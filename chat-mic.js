"use strict";
// Chat's mic on the phone (README "Speech to text"): the hub's Whisper, else the phone's own recognizer, else no mic; the words land in the box, never sent on their own.
const PhoneMic = (() => {
  const MAX_MS = 3 * 60 * 1000;
  const RATE = 16000;
  // Send while recording waits this long for the words before it gives up and sends nothing (a 3-minute recording on a busy hub fits).
  const SETTLE_MS = 120 * 1000;
  const SETTLE_LATE = "Still turning your words into text, so nothing was sent. They will land in the box when ready.";
  // Safari records MP4 (AAC); the others are for browsers that have WebM.
  const TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];

  /** "hub", "device" or null; desktop: the hub page inside the desktop app, which has its own mic in Chat. */
  function sourceOf({ me, win = globalThis, desktop = false } = {}) {
    if (desktop) return null;
    if (me?.stt && win.navigator?.mediaDevices?.getUserMedia && win.MediaRecorder && (win.AudioContext || win.webkitAudioContext)) return "hub";
    if ((win.SpeechRecognition || win.webkitSpeechRecognition) && !win.localStorage?.getItem?.("gw-device-speech-off")) return "device";
    return null;
  }

  // Set once the phone's own recognizer has turned speech into words here: Safari can offer one a Home Screen app may not run.
  const WORKED_KEY = "gw-device-speech-ok";

  /** A mic the welcome may show (README "Mobile welcome"): the hub's Whisper, or the phone's own recognizer once it has worked on this phone. */
  function usable(options = {}) {
    try {
      const source = sourceOf(options);
      return source === "device" ? Boolean((options.win || globalThis).localStorage?.getItem?.(WORKED_KEY)) : Boolean(source);
    } catch {
      // Blocked storage: not known to work.
      return false;
    }
  }

  /** 16-bit mono PCM samples (-1..1 floats) as a WAV file's bytes. */
  function encodeWav(samples, rate = RATE) {
    const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
    text(0, "RIFF");
    out.setUint32(4, 36 + samples.length * 2, true);
    text(8, "WAVE");
    text(12, "fmt ");
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, 1, true);
    out.setUint32(24, rate, true);
    out.setUint32(28, rate * 2, true);
    out.setUint16(32, 2, true);
    out.setUint16(34, 16, true);
    text(36, "data");
    out.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      out.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Uint8Array(out.buffer);
  }

  /** A recording (any type the browser can play) as 16 kHz mono WAV, decoded and resampled here so only plain samples go up. */
  async function toWav(blob, win = globalThis) {
    const Context = win.AudioContext || win.webkitAudioContext;
    const context = new Context();
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      const Offline = win.OfflineAudioContext || win.webkitOfflineAudioContext;
      const offline = new Offline(1, Math.max(1, Math.ceil(decoded.duration * RATE)), RATE);
      const node = offline.createBufferSource();
      node.buffer = decoded;
      node.connect(offline.destination);
      node.start();
      const rendered = await offline.startRendering();
      return encodeWav(rendered.getChannelData(0));
    } finally {
      context.close?.();
    }
  }

  /** Why the microphone could not start, as a line for the person holding the phone. */
  function micError(error) {
    const name = error?.name || "";
    if (name === "NotAllowedError" || name === "SecurityError" || name === "not-allowed" || name === "service-not-allowed") return "Golemworks can't use the microphone. Allow it in Settings > Safari > Microphone (or Settings > Apps > Safari), then try again.";
    if (name === "NotFoundError" || name === "audio-capture") return "No microphone was found.";
    if (name === "no-speech") return "No words were heard. Try again.";
    return "The recording could not start. Try again.";
  }

  /** One mic for the app, its recording outliving a redraw; deps: { source, transcribe(wav) -> { text }, onWords(key, text), say(key, line), win, now, setTimer, clearTimer }. */
  function create({ source, transcribe, onWords, say, win = globalThis, now = () => Date.now(), setTimer = setInterval, clearTimer = clearInterval }) {
    let state = "idle"; // idle | starting | recording | working
    let take = null; // { key, stream, recorder, recognition, parts, words, started, ticker, cancelled }
    const buttons = new Set(); // drawn buttons: { button, key, time }

    const label = () => (state === "recording" ? "Stop recording" : state === "working" ? "Turning your words into text" : state === "starting" ? "Starting the microphone" : "Record a message");
    // Words under the button while it waits, not color alone; and one line read out at each change of state.
    const shown = { starting: "Starting…", working: "Transcribing…" };
    const spoken = { starting: "Starting the microphone", recording: "Recording", working: "Turning your words into text" };
    let live = null;
    function announce() {
      const doc = win.document;
      if (!doc?.createElement) return;
      if (!live?.isConnected) {
        live = doc.querySelector?.(".chat-mic-live") || doc.createElement("span");
        live.className = "chat-mic-live sr-only";
        live.setAttribute("role", "status");
        live.setAttribute("aria-live", "polite");
        doc.body?.append(live);
      }
      const line = spoken[state] || "";
      if (live.textContent !== line) live.textContent = line;
    }
    const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

    function paint() {
      for (const b of [...buttons]) {
        if (!b.button.isConnected && b.drawn) {
          buttons.delete(b);
          continue;
        }
        const mine = take?.key === b.key || (!take && state === "idle");
        b.button.dataset.state = mine ? state : "idle";
        b.button.setAttribute("aria-label", mine ? label() : "Record a message");
        b.button.setAttribute("aria-pressed", String(mine && state === "recording"));
        // Another box's recording: this mic waits for it.
        b.button.disabled = state === "starting" || state === "working" || (state === "recording" && !mine);
        if (mine && (state === "starting" || state === "working")) b.button.setAttribute("aria-busy", "true");
        else b.button.removeAttribute("aria-busy");
        b.time.textContent = mine && state === "recording" ? clock(now() - take.started) : mine && shown[state] ? shown[state] : "";
      }
      announce();
    }

    function release(mine) {
      clearTimer(mine.ticker);
      for (const track of mine.stream?.getTracks?.() || []) track.stop();
    }

    async function begin(key) {
      say(key, "");
      state = "starting";
      const mine = { key, stream: null, recorder: null, recognition: null, parts: [], words: [], started: 0, ticker: null, cancelled: false };
      // Settled when this take is over: true once its words are in the box, false when they could not be made, null when nothing was said.
      mine.done = new Promise((resolve) => (mine.settle = resolve));
      take = mine;
      paint();
      try {
        if (source === "device") startRecognition(mine);
        else {
          mine.stream = await win.navigator.mediaDevices.getUserMedia({ audio: true });
          if (take !== mine) return release(mine);
          const Recorder = win.MediaRecorder;
          const type = TYPES.find((t) => !Recorder.isTypeSupported || Recorder.isTypeSupported(t));
          mine.recorder = new Recorder(mine.stream, type ? { mimeType: type } : undefined);
          mine.recorder.ondataavailable = (event) => event.data?.size && mine.parts.push(event.data);
          mine.recorder.onstop = () => finish(mine);
          mine.recorder.start(1000);
        }
      } catch (error) {
        release(mine);
        if (take !== mine) return;
        take = null;
        state = "idle";
        paint();
        mine.settle(null);
        return say(key, micError(error));
      }
      mine.started = now();
      state = "recording";
      mine.ticker = setTimer(() => (now() - mine.started >= MAX_MS ? end() : paint()), 250);
      paint();
    }

    /** The phone's own recognizer: words gather as it hears them, the box gets them when the recording stops. */
    function startRecognition(mine) {
      const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
      const recognition = new Recognition();
      recognition.lang = "en-US";
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) if (event.results[i].isFinal) mine.words.push(event.results[i][0].transcript);
        if (mine.words.some((words) => words.trim())) {
          try {
            win.localStorage?.setItem?.(WORKED_KEY, "1");
          } catch {}
        }
      };
      recognition.onerror = (event) => {
        mine.error = event.error;
        // A recognizer this browser offers but will not run (a Home Screen app on some iOS versions): no mic from here on.
        if (event.error === "service-not-allowed") win.localStorage?.setItem?.("gw-device-speech-off", "1");
      };
      recognition.onend = () => finish(mine);
      mine.recognition = recognition;
      recognition.start();
    }

    function end({ cancel = false } = {}) {
      const mine = take;
      if (!mine) return;
      if (state === "starting") {
        take = null;
        state = "idle";
        return paint();
      }
      if (state !== "recording") return;
      mine.cancelled = cancel;
      clearTimer(mine.ticker);
      state = cancel ? "idle" : "working";
      if (cancel) take = null;
      paint();
      if (mine.recognition) mine.recognition.stop();
      else mine.recorder.stop();
    }

    async function finish(mine) {
      if (mine.finished) return;
      mine.finished = true;
      release(mine);
      if (mine.cancelled) return mine.settle(null);
      // The recording ended on its own (silence, the phone took the mic): the same as tapping stop.
      clearTimer(mine.ticker);
      state = "working";
      paint();
      try {
        let text;
        if (mine.recognition) {
          if (mine.error && !mine.words.length) throw Object.assign(new Error(micError({ name: mine.error })), { plain: true });
          text = mine.words.join(" ").replace(/\s+/g, " ").trim();
          if (!text) throw new Error("No words were heard. Try again.");
        } else {
          const blob = new win.Blob(mine.parts, { type: mine.recorder.mimeType || mine.parts[0]?.type || "audio/mp4" });
          if (!blob.size) throw new Error("Nothing was recorded. Try again.");
          ({ text } = await transcribe(await toWav(blob, win)));
        }
        onWords(mine.key, text, { atEnd: Boolean(mine.atEnd) });
        mine.settle(true);
        say(mine.key, "");
      } catch (error) {
        say(mine.key, error.message || "The recording could not be turned into text.");
        mine.settle(false);
      }
      if (take === mine) take = null;
      state = "idle";
      paint();
    }

    /** The mic for one composer: a round button beside Send. */
    function button(key, { h }) {
      const time = h("span", { class: "chat-mic-time" });
      const el = h("button", { type: "button", class: "chat-mic", "data-tour": "chat-mic", title: source === "device" ? "Record a message (your phone turns it into text)" : "Record a message" }, [micIcon(h), time]);
      const entry = { button: el, key, time, drawn: false };
      el.addEventListener("click", () => {
        if (state === "idle") return begin(key);
        if (state === "recording" && take?.key === key) return end();
      });
      buttons.add(entry);
      paint();
      entry.drawn = true;
      return el;
    }

    /** Send while this box records: stop and wait for the words (true), a failure (false), or null with nothing to wait on (no take here, or the microphone not on yet). */
    function settle(key) {
      const mine = take;
      if (!mine || mine.key !== key) return Promise.resolve(null);
      if (state === "starting") {
        end({ cancel: true });
        return Promise.resolve(null);
      }
      // Sent words join the end of the box, wherever the cursor has gone meanwhile.
      mine.atEnd = true;
      if (state === "recording") end();
      // A recognizer that never says it ended must not hold Send for good; words that come later still land in the box, unsent.
      const late = win.setTimeout?.(() => {
        say(key, SETTLE_LATE);
        mine.settle(false);
      }, SETTLE_MS);
      return mine.done.finally(() => win.clearTimeout?.(late));
    }

    return { button, settle, busy: (key) => take?.key === key, cancel: () => end({ cancel: true }), state: () => state, source };
  }

  function micIcon(h) {
    const ns = "http://www.w3.org/2000/svg";
    const doc = globalThis.document;
    if (!doc?.createElementNS) return h("span", { class: "chat-mic-icon" });
    const svg = doc.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "chat-mic-icon");
    for (const d of ["M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z", "M19 11a7 7 0 0 1-14 0", "M12 18v3"]) {
      const line = doc.createElementNS(ns, "path");
      line.setAttribute("d", d);
      svg.append(line);
    }
    return svg;
  }

  return { create, sourceOf, usable, encodeWav, toWav, micError, MAX_MS, SETTLE_MS, WORKED_KEY };
})();

if (typeof module !== "undefined") module.exports = PhoneMic;
