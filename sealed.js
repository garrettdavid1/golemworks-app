// Encrypted feed on the phone (README "Encrypted feed"): opens the sealed records a keyed workshop sends and fills in what the hub can no longer read.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./run-order"));
  else root.GolemworksSealed = factory(root.RunOrder);
})(typeof self !== "undefined" ? self : this, ({ BUCKETS, ofWorkshop, byRunOrder }) => {
  const SEEN = "golemworks-sealed-seen";
  // As src/waiting.js sections: Waiting on you, golems' needs and overlords' posts above every task, then priority, kind, due or since.
  const RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
  const KIND_ORDER = ["stopped", "paused", "gate", "permission", "plan", "question", "dialog", "ask", "needs", "pr", "draft", "other", "proposed", "task", "followup"];
  const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

  function sections(items) {
    const order = (kind) => KIND_ORDER.indexOf(kind);
    const inRunOrder = byRunOrder(items);
    const ranked = [...items].sort((a, b) => inRunOrder(a, b) || (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2) || order(a.kind) - order(b.kind) || String(a.due || a.since || "").localeCompare(String(b.due || b.since || "")));
    const people = new Map();
    for (const item of ranked.filter((i) => i.kind === "followup")) {
      if (!people.has(item.person)) people.set(item.person, []);
      people.get(item.person).push(item);
    }
    return {
      now: ranked.filter((i) => i.tier === "now" && i.kind !== "followup"),
      people: [...people].map(([person, list]) => ({ person, items: list })).sort((a, b) => a.person.localeCompare(b.person)),
      later: ranked.filter((i) => i.tier === "later"),
    };
  }

  /** A run order body with every part a list, and golems that are none dropped. */
  function priorityBody(body) {
    const named = (rows) => list(rows).filter((r) => r && typeof r === "object" && typeof r.name === "string" && r.name).map((r) => ({ ...r, slot: list(r.slot).filter((j) => j && typeof j === "object") }));
    const golems = named(body?.golems).filter((g) => BUCKETS.includes(g.bucket) && Number.isSafeInteger(g.place) && g.place >= 1).sort((a, b) => a.place - b.place);
    const steps = list(body?.aging?.steps).filter((s) => Number(s?.minutes) > 0 && Number.isInteger(s?.places));
    return {
      version: typeof body?.version === "string" ? body.version : null,
      golems,
      standing: named(body?.standing),
      watchers: named(body?.watchers),
      workspaces: list(body?.workspaces).filter((w) => typeof w?.name === "string").map((w) => ({ name: w.name, priority: Number.isInteger(w.priority) ? w.priority : null })),
      projects: list(body?.projects).filter((p) => typeof p?.key === "string" && typeof p?.name === "string"),
      rules: list(body?.rules).filter((r) => BUCKETS.includes(r?.bucket)).map((r) => ({ ...r, golems: list(r.golems).filter((n) => typeof n === "string") })),
      queue: list(body?.queue).filter((q) => typeof q?.id === "string" && typeof q?.name === "string" && BUCKETS.includes(q.bucket)),
      aging: { steps, maxWaitMinutes: Number(body?.aging?.maxWaitMinutes) || null, on: body?.aging?.on !== false },
      ...(body?.preview === true ? { preview: true, moved: Number.isSafeInteger(body.moved) ? body.moved : 0 } : {}),
    };
  }

  // As src/waiting.js fromTasks: the operator's tasks that need the operator (today is the phone's own date).
  const SOON_DAYS = 3;
  // A task is under Now only when it fell due in the last 7 days (today included); older overdue ones stay under Later.
  const NOW_DAYS = 7;
  const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  function fromTasks(tasks, today) {
    const items = [];
    const soon = addDays(today, SOON_DAYS);
    const weekAgo = addDays(today, -(NOW_DAYS - 1));
    for (const t of tasks) {
      if (["done", "canceled"].includes(t.status)) continue;
      const base = { taskId: t.id, taskKey: t.key, title: t.title, workspace: t.workspace, priority: t.priority, since: t.createdAt };
      if (t.proposedDone) {
        items.push({ ...base, id: `task:${t.id}:proposed`, kind: "proposed", tier: "now", ask: "confirm it is done", detail: `${t.proposedDone.by}: ${t.proposedDone.evidence}` });
        continue;
      }
      if (t.status === "waiting" && t.waitingOn) {
        if (t.waitingOn.followUp && t.waitingOn.followUp > today) continue;
        items.push({ ...base, id: `task:${t.id}:followup`, kind: "followup", tier: "now", person: t.waitingOn.person, ask: `follow up with ${t.waitingOn.person}`, detail: t.waitingOn.followUp && t.waitingOn.followUp < today ? `follow-up was due ${t.waitingOn.followUp}` : null });
        continue;
      }
      if (t.assignee !== "you") continue;
      if (t.priority === "urgent" || (t.due && t.due <= soon)) {
        const recent = Boolean(t.due) && t.due >= weekAgo && t.due <= today;
        items.push({ ...base, id: `task:${t.id}`, kind: "task", tier: recent ? "now" : "later", ask: taskAsk(t, today), due: t.due });
      } else if (t.priority === "high") items.push({ ...base, id: `task:${t.id}`, kind: "task", tier: "later", ask: t.due ? `do it by ${t.due}` : "do it, high priority", due: t.due });
    }
    return items;
  }

  function taskAsk(t, today) {
    if (!t.due) return "do it, urgent";
    if (t.due < today) return `do it, overdue since ${t.due}`;
    return t.due === today ? "do it, due today" : `do it by ${t.due}`;
  }

  /** Waiting on you for an account with sealed tasks: the hub cannot read them, so any task item it sent is dropped and this device's merged list ranks in. */
  function withTasks(view, tasks, today) {
    if (!view) return view;
    const items = [...list(view.now), ...list(view.people).flatMap((p) => list(p.items)), ...list(view.later)].filter((item) => !String(item.id || "").startsWith("task:"));
    return { ...view, ...sections([...items, ...fromTasks(list(tasks), today)]) };
  }

  // As src/artifacts.js: the only links an opened Artifacts list may carry.
  const ARTIFACT_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{8,80}$/;
  const list = (value) => (Array.isArray(value) ? value : []);
  const flat = (value, max) => {
    if (typeof value !== "string") return null;
    const one = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
    if (!one) return null;
    return one.length > max ? `${one.slice(0, max - 1)}…` : one;
  };

  /** One merged PR from a sealed summary, by src/summary.js cleanMerge's rules: the hub cannot read it, so the phone checks it here. */
  function cleanMerge(merge) {
    const repo = typeof merge?.repo === "string" && /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(merge.repo) ? merge.repo : null;
    const number = Number.isInteger(merge?.number) && merge.number > 0 ? merge.number : null;
    const at = typeof merge?.at === "string" && !Number.isNaN(Date.parse(merge.at)) ? new Date(merge.at).toISOString() : null;
    if (!repo || !number || !at) return null;
    const score = (g) => (Number.isInteger(g?.score) && g.score >= 1 && g.score <= 5 && flat(g.name, 40) ? { name: flat(g.name, 40), score: g.score } : null);
    const grades = list(merge.grades).slice(0, 6).map(score).filter(Boolean);
    const account = typeof merge.account === "string" && !/\S@\S/.test(merge.account) ? flat(merge.account, 30) : null;
    return { pr: `${repo}#${number}`, url: `https://github.com/${repo}/pull/${number}`, repo, number, at, title: flat(merge.title, 200), workspace: flat(merge.workspace, 80), account, grades: grades.length ? grades : null };
  }

  /** Mobile's Merged today from a sealed summary: null when it sends none. */
  function cleanMerged(merged) {
    if (!merged || typeof merged !== "object" || !Array.isArray(merged.merges)) return null;
    return { known: merged.known !== false, merges: merged.merges.slice(0, 60).map(cleanMerge).filter(Boolean) };
  }

  // A packed Stats record opens to at most this many bytes (a live one is about 250 KB): a crafted one must not fill the phone's memory.
  const MAX_STATS_BYTES = 2 * 1024 * 1024;
  // Stats' two forms are sealed together, so one sealed this long (seq is golemd's clock in ms) before the newest of the other is an older copy.
  const STATS_PAIR_MS = 2 * 60 * 1000;
  const OTHER_STATS = { current: "packed", packed: "current" };
  const readsPackedStats = typeof DecompressionStream === "function";

  /** The Stats body inside a packed record ({ v: 1, gzip: base64 of its JSON }); throws when it is not one or opens to more than MAX_STATS_BYTES. */
  async function unpackStats(packed) {
    if (packed?.v !== 1 || typeof packed.gzip !== "string") throw new Error("not a packed Stats record");
    const bytes = Uint8Array.from(atob(packed.gzip), (c) => c.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const decoder = new TextDecoder();
    let json = "";
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      size += value.byteLength;
      if (size > MAX_STATS_BYTES) {
        reader.cancel().catch(() => {});
        throw new Error("a packed Stats record too large to open");
      }
      json += decoder.decode(value, { stream: true });
    }
  }

  /** E: GolemworksE2E; loadKeys: async () => keys or null; storage: localStorage, keeping each record's newest seq so an older copy is caught after a reload. */
  function create({ E, loadKeys, storage = null, now = () => Date.now() }) {
    let seen = {};
    try {
      seen = JSON.parse(storage?.getItem(SEEN) || "{}") || {};
    } catch {}
    const remember = () => {
      try {
        storage?.setItem(SEEN, JSON.stringify(seen));
      } catch {}
    };

    async function keys() {
      await E.init();
      const held = await loadKeys();
      if (!held || !Object.keys(held.accountKeys || {}).length) throw Object.assign(new Error("This device isn't approved yet: approve it from another device"), { code: "no-key" });
      return held;
    }

    /** One record's body. Refuses a changed or moved record (E2EError forged) and one older than this phone has opened (rolled-back); the same seq again is the same record fetched again. */
    function open(held, accountId, workshopId, kind, id, record) {
      const { body, seq } = E.decryptRecord(held.accountKeys, { accountId, workshopId, kind, id }, record);
      const keyOf = (one) => JSON.stringify([accountId, workshopId, kind, one]);
      const key = keyOf(id);
      if (kind === "stats" && seen[keyOf(OTHER_STATS[id])] - seq > STATS_PAIR_MS) throw Object.assign(new Error(`an older copy of stats, in its ${id} form`), { code: "rolled-back" });
      if (seen[key] > seq) throw Object.assign(new Error(`an older copy of this ${kind} (seq ${seq}, newest seen ${seen[key]})`), { code: "rolled-back" });
      // A piece of audio is checked by its from, and a search's results and a preview by their own id, not remembered: one entry each would pile up.
      if (kind !== "speech" && kind !== "chat-found" && kind !== "priority-preview" && seen[key] !== seq) {
        seen[key] = seq;
        remember();
      }
      return body;
    }

    // A workshop this phone has opened sealed stays sealed: the hub cannot swap in plaintext or nothing for it unseen.
    const wasSealed = (workshopId) => seen[`sealed:${workshopId}`] === true;
    const markSealed = (workshopId) => {
      if (wasSealed(workshopId)) return;
      seen[`sealed:${workshopId}`] = true;
      remember();
    };
    // As the hub does for a plaintext ask: a valid time still ahead, else not snoozed.
    const snoozedUntil = (value) => (typeof value === "string" && Date.parse(value) > now() ? new Date(value).toISOString() : null);
    // When Not now put an ask off (G-110): any valid time, else not put off.
    const stamp = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
    const blank = (w, problem) => ({ ...w, stale: problem, overlord: null, paused: null, version: null, update: null, golems: [], usage: null, standby: [], completed: [], workspaces: null, waiting: [], routines: [] });

    /** Why a sealed workshop shows nothing new, in the words Fleet puts after "Not updating:". */
    const why = (error) => (error.code === "no-key" ? "this device isn't approved yet: approve it from another device" : error.code === "rolled-back" ? "the hub served an older copy of its summary" : "its summary did not open here (changed, moved or under another key)");

    /** The feed with each sealed workshop's summary opened: its golems, asks and the rest, as the hub fills them for a plaintext one. */
    async function feed(view) {
      if (!view?.workshops?.some((w) => w.sealed || wasSealed(w.id))) return view;
      let held = null;
      let keyError = null;
      try {
        held = await keys();
      } catch (error) {
        keyError = error;
      }
      const workshops = [];
      const asks = [];
      for (const w of view.workshops) {
        if (!w.sealed && wasSealed(w.id)) {
          workshops.push(blank(w, "the hub sent it in a form Mobile here can't check, so it shows nothing from it"));
          continue;
        }
        if (!w.sealed) {
          workshops.push(w);
          asks.push(...list(view.asks).filter((a) => a.workshopId === w.id));
          continue;
        }
        let summary = null;
        let problem = null;
        if (w.sealed.summary) {
          try {
            if (keyError) throw keyError;
            summary = open(held, view.accountId, w.id, "summary", "current", w.sealed.summary);
            markSealed(w.id);
          } catch (error) {
            problem = why(error);
          }
        } else if (wasSealed(w.id)) problem = "the hub sent no summary Mobile here can check";
        const s = summary || {};
        const filled = {
          ...w,
          stale: problem || w.stale,
          overlord: s.overlord || null,
          paused: s.paused || null,
          version: s.version || null,
          update: s.update || null,
          golems: list(s.golems).map((g) => ({ ...g, steps: list(g?.steps) })),
          usage: s.usage || null,
          standby: list(s.standby),
          routines: list(s.routines),
          completed: list(s.completed),
          merged: cleanMerged(s.merged),
          workspaces: s.workspaces ?? null,
          waiting: list(s.waiting),
          // The Later list (questions set aside); null from a golemd without Later.
          parked: Array.isArray(s.parked) ? s.parked.filter((p) => p && typeof p.id === "string" && typeof p.question === "string") : null,
        };
        workshops.push(filled);
        const own = list(s.asks).map((ask) => ({ ...ask, answeredAt: null, answer: null, snoozedUntil: snoozedUntil(ask?.snoozedUntil), waitedAt: stamp(ask?.waitedAt), online: w.online, away: w.away, stale: filled.stale, receivedAt: w.receivedAt, workshopId: w.id, workshop: w.name, overlord: s.overlord?.name || "Overlord", rank: w.rank }));
        asks.push(...own.sort((a, b) => String(b.at).localeCompare(String(a.at))));
      }
      return { ...view, workshops, asks };
    }

    /** A golem's status history: the hub's rows for a plaintext workshop, the opened record for a sealed one. */
    async function history(accountId, workshopId, golemId, got) {
      if (wasSealed(workshopId) && !got?.sealed) return [];
      if (Array.isArray(got)) return got;
      if (!got?.sealed) return [];
      return list(open(await keys(), accountId, workshopId, "history", golemId, got.sealed));
    }

    /** The Orchestrator's Quiet feed ({ golemId, entries, last }) opened, or null: none sent yet, no key here, or it does not open. */
    async function quiet(accountId, workshopId, got) {
      if (!got?.sealed) return null;
      try {
        const body = open(await keys(), accountId, workshopId, "quiet", "current", got.sealed);
        if (!body || !Array.isArray(body.entries)) return null;
        const entry = (e) => e && typeof e === "object" && typeof e.kind === "string";
        const object = (o) => o && typeof o === "object" && !Array.isArray(o);
        const listed = (rows) => (Array.isArray(rows) ? rows : []).filter((t) => object(t) && Number.isInteger(t.seq) && Number.isInteger(t.count) && entry(t.first)).map((t) => ({ ...t, unread: Number.isInteger(t.unread) ? t.unread : 0, last: entry(t.last) ? t.last : null }));
        // Threads: each one's summary, first messages older than the feed, and where it was last seen; a golemd from before threads sends none.
        const threads = object(body.replies)
          ? {
              replies: Object.fromEntries(Object.entries(body.replies).filter(([, r]) => object(r) && Number.isInteger(r.count))),
              // golemd sends a list of first messages; keyed here by seq.
              roots: Object.fromEntries((Array.isArray(body.roots) ? body.roots : object(body.roots) ? Object.values(body.roots) : []).filter((e) => entry(e) && Number.isInteger(e.seq)).map((e) => [e.seq, e])),
              replySeen: object(body.replySeen) ? Object.fromEntries(Object.entries(body.replySeen).filter(([, n]) => Number.isInteger(n))) : {},
              // The Threads list, newest reply first: each thread's summary and a line of its first message and newest reply.
              ...(Array.isArray(body.threads) ? { threads: listed(body.threads) } : {}),
              ...(Number.isInteger(body.threadsUnread) ? { threadsUnread: body.threadsUnread } : {}),
              // A golemd that takes quiet-unread says so; Mobile shows Mark unread only then.
              ...(body.marksUnread === true ? { marksUnread: true } : {}),
              // The same for quiet-archive; the newest archived threads come apart, with how many there are.
              ...(body.archives === true ? { archives: true, archivedThreads: listed(body.archivedThreads), archivedCount: Number.isInteger(body.archivedCount) ? body.archivedCount : 0, archiveRev: Number.isInteger(body.archiveRev) ? body.archiveRev : 0 } : {}),
              // Which listed threads Archive all read would take; absent from an older golemd, and Mobile then asks with "up to".
              ...(Array.isArray(body.archivable) ? { archivable: body.archivable.filter(Number.isInteger) } : {}),
            }
          : {};
        return { ...(body.voice === true ? { voice: true } : {}), golemId: typeof body.golemId === "string" ? body.golemId : null, entries: body.entries.filter(entry), last: body.last ?? null, ...threads };
      } catch {
        return null;
      }
    }

    /** One golem's slash commands ([{ name, description, kind }]) from its workshop's sealed commands record; [] when none came or it does not open. */
    async function commands(accountId, workshopId, golemId, got) {
      if (!got?.sealed) return [];
      try {
        const body = open(await keys(), accountId, workshopId, "commands", "current", got.sealed);
        const list = body?.lists?.[body?.golems?.[golemId]];
        return Array.isArray(list) ? list.filter((c) => c && typeof c.name === "string" && /^[\w.:-]{1,120}$/.test(c.name)).map((c) => ({ name: c.name, description: typeof c.description === "string" ? c.description : "", kind: c.kind === "builtin" ? "builtin" : "skill" })) : [];
      } catch {
        return [];
      }
    }

    /** A workshop's open projects ({ open, projects }, first priority first) from its sealed projects record; null when none came, { problem } when it does not open here. Rows that are not projects are dropped. */
    async function projects(accountId, workshopId, got) {
      if (!got?.sealed) return null;
      let body = null;
      try {
        body = open(await keys(), accountId, workshopId, "projects", "current", got.sealed);
      } catch (error) {
        return { problem: error.code === "no-key" ? "this device isn't approved yet: approve it from another device" : error.code === "rolled-back" ? "the hub served an older copy of the list" : "the list did not open here (changed, moved or under another key)" };
      }
      const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);
      const text = (s) => (typeof s === "string" ? s : null);
      const rows = (Array.isArray(body?.projects) ? body.projects : [])
        .filter((p) => p && typeof p === "object" && typeof p.key === "string" && typeof p.name === "string" && Number.isSafeInteger(p.priority) && p.priority >= 1)
        .map((p) => ({ key: p.key, name: p.name, workspace: text(p.workspace) || "General", state: text(p.state), priority: p.priority, met: count(p.met), of: count(p.of), due: typeof p.due === "string" && /^\d{4}-\d{2}-\d{2}/.test(p.due) ? p.due.slice(0, 10) : null, late: count(p.late), needsYou: count(p.needsYou), running: count(p.running), ...(p.namesOnly === true ? { namesOnly: true } : { next: text(p.next) }) }))
        .sort((a, b) => a.priority - b.priority);
      return { open: rows.length, projects: rows };
    }

    /** A workshop's run order (public/priority-list.js reads it) from its sealed priority record; null when none came, { problem } when it does not open here. */
    async function priority(accountId, workshopId, got) {
      if (!got?.sealed) return null;
      try {
        return priorityBody(open(await keys(), accountId, workshopId, "priority", "current", got.sealed));
      } catch (error) {
        return { problem: error.code === "no-key" ? "this device isn't approved yet: approve it from another device" : error.code === "rolled-back" ? "the hub served an older copy of the run order" : "the run order did not open here (changed, moved or under a key this device does not hold)" };
      }
    }

    /** golemd's answer to the preview sealed under id: the run order after the change, with each golem's place before it (was); throws golemd's own reason when it refuses the change. */
    async function priorityPreview(accountId, workshopId, id, got) {
      if (!got?.sealed) throw new Error("the hub sent this preview in a form Mobile here can't check");
      const body = open(await keys(), accountId, workshopId, "priority-preview", id, got.sealed);
      if (typeof body?.problem === "string") throw new Error(body.problem);
      return priorityBody(body);
    }

    /** A workshop's Stats (Admin > Stats, the operator's) from its sealed stats record, as the body golemd sealed ({ v, since, measures, ... }: public/stats-view.js expand reads it), unpacked when the hub served the packed form; null when none came, { problem } when it does not open here. */
    async function stats(accountId, workshopId, got) {
      if (!got?.sealed) return null;
      try {
        const isPacked = got.form === "packed";
        const body = open(await keys(), accountId, workshopId, "stats", isPacked ? "packed" : "current", got.sealed);
        return { body: isPacked ? await unpackStats(body) : body, at: typeof got.at === "string" ? got.at : null };
      } catch (error) {
        return { problem: error.code === "no-key" ? "this device isn't approved yet: approve it from another device" : error.code === "rolled-back" ? "the hub served an older copy of Stats" : "Stats did not open here (changed, moved or under another key)" };
      }
    }

    /** The Artifacts page with each sealed workshop's list opened; one that does not open shows none. */
    async function artifacts(view) {
      if (!view?.workshops?.some((w) => w.sealed || wasSealed(w.id))) return view;
      let held = null;
      try {
        held = await keys();
      } catch {}
      return {
        ...view,
        workshops: view.workshops.map((w) => {
          if (!w.sealed?.artifacts || !held) return wasSealed(w.id) || w.sealed ? { ...w, items: [] } : w;
          try {
            const items = list(open(held, view.accountId, w.id, "artifacts", "current", w.sealed.artifacts));
            return { ...w, items: items.map((item) => ({ ...item, url: typeof item?.url === "string" && ARTIFACT_URL.test(item.url) ? item.url : null, pinnedAt: typeof item?.pinnedAt === "string" && !Number.isNaN(Date.parse(item.pinnedAt)) ? item.pinnedAt : null })) };
          } catch {
            return { ...w, items: [] };
          }
        }),
      };
    }

    /** A Markdown file's text: as sent for a plaintext workshop, opened for a sealed one. */
    async function artifactText(accountId, workshopId, id, got) {
      if (wasSealed(workshopId) && !got?.sealed) throw new Error("the hub sent this file's text in a form Mobile here can't check; open it on the desktop");
      if (!got?.sealed) return got;
      const body = open(await keys(), accountId, workshopId, "artifact-text", id, got.sealed);
      return { title: body?.title || null, text: typeof body?.text === "string" ? body.text : "", truncated: body?.truncated === true };
    }

    /** A piece of a reply's audio: only a sealed one is taken, and only the piece that was asked for. */
    async function speech(accountId, workshopId, id, got, from) {
      if (!got?.sealed) throw new Error("the hub sent this audio in a form Mobile here can't check");
      const body = open(await keys(), accountId, workshopId, "speech", id, got.sealed);
      if (body?.from !== from || !Number.isSafeInteger(body.next) || typeof body.data !== "string") throw new Error("the audio did not arrive in order; try again");
      return { next: body.next, done: body.done === true, data: body.data };
    }

    /** golemd's Chat search results for the search sealed under id: { query, words, results, more }, a result it cannot use dropped. */
    async function chatFound(accountId, workshopId, id, got) {
      if (!got?.sealed) throw new Error("the hub sent these results in a form Mobile here can't check");
      const body = open(await keys(), accountId, workshopId, "chat-found", id, got.sealed);
      const words = (value) => (typeof value === "string" ? value : "");
      const results = list(body?.results)
        .filter((r) => r && typeof r === "object" && Number.isSafeInteger(r.seq) && r.seq > 0 && typeof r.kind === "string")
        .map((r) => ({
          seq: r.seq,
          kind: r.kind,
          at: typeof r.at === "string" && Number.isFinite(Date.parse(r.at)) ? r.at : null,
          snippet: words(r.snippet),
          ...(Number.isSafeInteger(r.parent) && r.parent > 0 ? { parent: r.parent } : {}),
          ...(typeof r.via === "string" ? { via: r.via } : {}),
          ...(r.note === true ? { note: true } : {}),
          // Only for a message this phone's chat does not hold: read here in its place.
          ...(typeof r.text === "string" ? { text: r.text } : {}),
        }));
      return { query: words(body?.query), words: list(body?.words).filter((w) => typeof w === "string" && w), results, more: body?.more === true };
    }

    /** Waiting on you with the sealed workshops' items (from the opened feed) ranked in among the hub's. */
    function waiting(view, opened) {
      const sealedOnes = list(opened?.workshops).filter((w) => w.sealed && w.waiting?.length);
      if (!view || !sealedOnes.length) return view;
      const items = [...list(view.now), ...list(view.people).flatMap((p) => list(p.items)), ...list(view.later)];
      for (const w of sealedOnes) {
        for (const item of ofWorkshop(w.waiting, list(w.golems))) items.push({ ...item, tier: item.tier === "later" ? "later" : "now", priority: RANK[item.priority] === undefined ? "normal" : item.priority, url: typeof item.url === "string" && PR_URL.test(item.url) ? item.url : null, workshopId: w.id, workshop: w.name, online: w.online });
      }
      return { ...view, ...sections(items) };
    }

    return { feed, history, quiet, commands, projects, priority, priorityPreview, stats, readsPackedStats, artifacts, artifactText, speech, chatFound, waiting, wasSealed };
  }

  return { create, sections, fromTasks, withTasks, cleanMerged };
});
