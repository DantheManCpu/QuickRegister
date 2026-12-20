// app.js: lecturer portal (Classroom-style class cards, sessions, QR codes, Excel export)
import {auth, db, LECTURER_CODE, idKey, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  EmailAuthProvider, reauthenticateWithCredential, doc, setDoc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, collection, query, where, Timestamp} from "./firebase.js";
import {makeVault, unlockVault, seal, unseal, b64} from "./crypto.js";

const app = document.getElementById("app"), modal = document.getElementById("modal");
const $ = id => document.getElementById(id), val = id => $(id).value.trim();
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = ms => new Date(ms).toLocaleString([], {weekday:"short", month:"short", day:"numeric", hour:"numeric", minute:"2-digit"});
const fmtT = ms => new Date(ms).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"});
const fmtD = d => new Date(d + "T00:00:00").toLocaleDateString([], {dateStyle:"medium"});
const loc = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
const say = m => { const e = $("err"); if (e) e.textContent = m; };
const link = id => new URL("attend.html?s=" + id, location.href).href;
const PALETTE = ["#d81b60", "#7b1fa2", "#00897b", "#1a73e8", "#e8710a", "#546e7a", "#5e35b1", "#388e3c"];
const ICON = {
  qr: `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm8-2h2v2h-2v-2zm4 0h4v2h-4v-2zm-4 4h2v4h-2v-4zm4 2h4v2h-4v-2z"/></svg>`,
  dl: `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z"/></svg>`
};

let me = null, mode = "login", S = {courses:[], sessions:{}}, view = null, editing = null, editKey = "";
const kindPill = k => k === "test" ? `<span class="pill warn">Test day</span>` : k === "cancelled" ? `<span class="pill bad">No class</span>` : "";
const fld = (id, label, type = "text", extra = "") => `<div class="f"><label for="${id}">${label}</label><input id="${id}" type="${type}" ${extra}></div>`;
const showModal = html => { modal.innerHTML = `<div class="dlg">${html}</div>`; modal.style.display = "flex"; };
const hideModal = () => { modal.style.display = "none"; modal.innerHTML = ""; };
modal.addEventListener("click", e => { if (e.target === modal) hideModal(); });
const topbar = (left = "") => `<div class="top"><div class="brand">${left || `<i></i>Quick Register`}</div><div class="me">${me ? `<button class="fab" data-a="newcourse" title="Create a class" aria-label="Create a class">+</button><span class="muted">${esc(me.name)}</span><span class="av">${esc(me.name[0] || "?")}</span><button class="ghost" data-a="out">Log out</button>` : ""}</div></div>`;

/* ---------- Lecturer sign in ---------- */
function authView() {
  const reg = mode === "register";
  app.innerHTML = `${topbar()}<div class="box auth"><h2>${reg ? "Create lecturer account" : "Lecturer log in"}</h2>
    ${reg ? fld("a-name", "Full name") : ""}${fld("a-email", "Email", "email", 'autocomplete="username"')}${fld("a-pw", "Password", "password", `autocomplete="${reg ? "new-password" : "current-password"}"`)}
    ${reg ? fld("a-code", "Lecturer access code") : ""}<p class="err" id="err"></p>
    <button data-a="${reg ? "register" : "login"}">${reg ? "Create account" : "Log in"}</button>
    <p class="muted">${reg ? "Have an account?" : "New lecturer?"} <button class="link" data-a="mode" data-id="${reg ? "login" : "register"}">${reg ? "Log in" : "Create an account"}</button></p>
    <p class="note">Students don't log in. They scan the QR code for a session.</p></div>`;
}
const friendly = e => ({"auth/email-already-in-use":"That email is already registered.", "auth/invalid-credential":"Wrong email or password.", "auth/weak-password":"Password needs at least 6 characters.", "auth/invalid-email":"Check the email address."}[e.code] || e.message);
async function register() {
  if (!val("a-name")) return say("Enter your full name.");
  if ($("a-pw").value.length < 12) return say("Use a password of at least 12 characters.");
  if (val("a-code") !== LECTURER_CODE) return say("Wrong lecturer access code.");
  try {
    const u = await createUserWithEmailAndPassword(auth, val("a-email"), $("a-pw").value);
    await setDoc(doc(db, "users", u.user.uid), {name:val("a-name"), role:"teacher"});
    boot(u.user);
  } catch (e) { say(friendly(e)); }
}
const login = () => signInWithEmailAndPassword(auth, val("a-email"), $("a-pw").value).catch(e => say(friendly(e)));

/* ---------- Data ---------- */
async function loadAll() {
  let cs = (await getDocs(query(collection(db, "courses"), where("teacherId", "==", me.uid)))).docs.map(d => ({id:d.id, ...d.data()}));
  const gone = await purgeExpired(cs); cs = cs.filter(c => c.expireAt.toMillis() > Date.now());
  if (gone) alert(`${gone} class${gone === 1 ? " was" : "es were"} permanently deleted, because 30 days have passed since the semester ended.`);
  S = {courses:cs.sort((a, b) => a.created - b.created), sessions:{}};
  for (const c of cs) {
    const ss = (await getDocs(query(collection(db, "sessions"), where("courseId", "==", c.id)))).docs.map(d => ({id:d.id, ...d.data()}));
    S.sessions[c.id] = ss.sort((a, b) => b.start - a.start);
  }
  draw();
}
const draw = () => view && S.courses.some(c => c.id === view) ? courseView() : (view = null, dashboard());
const isLive = (s, now = Date.now()) => s.kind !== "cancelled" && now >= s.start && now <= s.end;
const dlInfo = c => { const left = Math.ceil((c.expireAt.toMillis() - Date.now()) / 864e5); return `Download until ${new Date(c.expireAt.toMillis()).toLocaleDateString([], {dateStyle:"medium"})}${left <= 7 ? ` <span class="pill bad">${left} day${left === 1 ? "" : "s"} left</span>` : ""}`; };

/* ---------- Class cards ---------- */
function dashboard() {
  const now = Date.now();
  const cards = S.courses.map(c => {
    const ss = S.sessions[c.id] || [], live = ss.find(s => isLive(s, now)), next = ss.filter(s => s.kind !== "cancelled" && s.start > now).sort((a, b) => a.start - b.start)[0], target = live || next;
    const info = live ? `<span class="pill ok" style="margin:0">Open now</span><div>${fmt(live.start)} to ${fmtT(live.end)}</div>` : next ? `<div class="small">Next session</div><div>${fmt(next.start)}</div>` : `<div class="small">No upcoming sessions</div>`;
    return `<div class="cr" role="button" tabindex="0" data-a="open" data-id="${c.id}">
      <div class="cr-top" style="background:${c.color}"><div class="cr-name">${esc(c.name)}</div><div class="cr-sub">${fmtD(c.semStart)} to ${fmtD(c.semEnd)}</div><div class="cr-av" style="color:${c.color}">${esc(c.name[0].toUpperCase())}</div></div>
      <div class="cr-body">${info}<div class="small" style="margin-top:10px">${ss.filter(s => s.kind !== "cancelled").length} sessions scheduled</div><div class="small">${dlInfo(c)}</div></div>
      <div class="cr-foot">${target ? `<button class="icon" data-a="qr" data-id="${target.id}" title="Show QR code" aria-label="Show QR code">${ICON.qr}</button>` : ""}<button class="icon" data-a="export" data-id="${c.id}" title="Export Excel" aria-label="Export Excel">${ICON.dl}</button></div></div>`;
  }).join("");
  app.innerHTML = `${topbar()}<main>${cards ? `<div class="grid">${cards}</div>` : `<div class="box" style="max-width:480px;margin:40px auto"><h2>No classes yet</h2><p class="muted">Create a class to schedule sessions and get a QR code for each one.</p><button data-a="newcourse">Create a class</button></div>`}</main>`;
}
function newCourseDialog() {
  showModal(`<h2>Create class</h2>${fld("c-name", "Class name")}<div class="row">${fld("c-from", "Semester starts", "date")}${fld("c-to", "Semester ends", "date")}</div>
    ${fld("c-pw", "Your password", "password", 'autocomplete="current-password"')}
    <p class="note">Your password locks this class's student data. Names and IDs are encrypted on the student's phone, so only your password can open them. Everything is deleted 30 days after the semester ends.</p>
    <p class="err" id="err"></p><div class="row end"><button class="ghost" data-a="close">Cancel</button><button data-a="addcourse">Create</button></div>`);
}
async function addCourse() {
  const name = val("c-name"), from = val("c-from"), to = val("c-to"), pw = $("c-pw").value;
  if (!name || !from || !to || to < from) return say("Enter a class name, and a semester start date before its end date.");
  if (!pw) return say("Enter your password to protect this class.");
  say("Creating encrypted class...");
  try { await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, pw)); } catch { return say("Incorrect password."); }
  const {pub, vault} = await makeVault(pw), salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const expireAt = Timestamp.fromMillis(new Date(to + "T23:59:59").getTime() + 30 * 864e5); // semester end + 30 days
  await addDoc(collection(db, "courses"), {name, semStart:from, semEnd:to, teacherId:me.uid, color:PALETTE[S.courses.length % PALETTE.length], pub, vault, salt, roster:null, rosterCount:0, expireAt, created:Date.now()});
  hideModal(); loadAll();
}

/* ---------- One class ---------- */
function courseView() {
  const c = S.courses.find(x => x.id === view), ss = S.sessions[c.id] || [], e = editing && ss.find(s => s.id === editing), q = e?.question || {};
  const opt = (v, t) => `<option value="${v}" ${e?.kind === v ? "selected" : ""}>${t}</option>`;
  const rows = ss.map(s => `<div class="sess ${""}"><div>${fmt(s.start)} to ${fmtT(s.end)} ${kindPill(s.kind)}${s.question ? `<span class="pill">Question</span>` : ""}${isLive(s) ? `<span class="pill ok">Open now</span>` : ""}</div>
    <div class="row">${s.kind !== "cancelled" ? `<button class="ghost" data-a="qr" data-id="${s.id}">QR code</button>` : ""}${isLive(s) ? `<button data-a="endnow" data-id="${s.id}">End now</button>` : ""}<button class="ghost" data-a="edit" data-id="${s.id}">Edit</button><button class="danger" data-a="delsess" data-id="${s.id}">Delete</button></div></div>`).join("") || `<p class="muted">No sessions yet. Create the first one above.</p>`;
  app.innerHTML = `${topbar(`<button class="icon" data-a="back" title="All classes" aria-label="All classes">&larr;</button>${esc(c.name)}`)}<main>
    <div class="banner" style="background:${c.color}"><h2>${esc(c.name)}</h2><div>Semester ${fmtD(c.semStart)} to ${fmtD(c.semEnd)} &nbsp;|&nbsp; ${c.rosterCount || 0} students on class list &nbsp;|&nbsp; ${dlInfo(c)}</div>
      <div class="row" style="margin-top:12px"><button class="ghost" data-a="roster" data-id="${c.id}">Class list</button><button class="ghost" data-a="export" data-id="${c.id}">Export Excel</button></div></div>
    <div class="box"><h3>${e ? "Edit session" : "New session"}</h3><p class="muted">The QR code for a session only works between its start and end time.</p>
      <div class="row"><div class="f"><label for="s-kind">Type</label><select id="s-kind">${opt("class", "Class")}${opt("test", "Test day")}${opt("cancelled", "No class (excluded from totals)")}</select></div>
      ${fld("s-start", "Starts", "datetime-local", `value="${e ? loc(e.start) : ""}"`)}${fld("s-end", "Ends", "datetime-local", `value="${e ? loc(e.end) : ""}"`)}
      <div class="f" style="flex:0"><button class="ghost" data-a="startnow">Start now (1 hour)</button></div></div>
      <div class="row"><div class="f"><label for="s-qtype">Check question</label><select id="s-qtype"><option value="">None</option><option value="text" ${q.type === "text" ? "selected" : ""}>Open answer</option><option value="choice" ${q.type === "choice" ? "selected" : ""}>Drop-down</option></select></div>${fld("s-q", "Question", "text", `value="${esc(q.text || "")}"`)}</div>
      <div class="row">${fld("s-opts", "Drop-down options (comma separated)", "text", `value="${esc((q.options || []).join(", "))}"`)}${fld("s-ans", "Correct answer (kept private)", "text", `placeholder="${e?.hasAnswer ? "Leave blank to keep the current answer" : ""}"`)}</div>
      <p class="err" id="err"></p><button data-a="savesess">${e ? "Save changes" : "Create session"}</button> ${e ? `<button class="ghost" data-a="canceledit">Cancel</button>` : ""}</div>
    <div class="box"><h3>Sessions</h3>${rows}</div></main>`;
}
async function saveSession() {
  const c = S.courses.find(x => x.id === view), start = new Date($("s-start").value).getTime(), end = new Date($("s-end").value).getTime(), t = $("s-qtype").value, ans = val("s-ans");
  const e = editing && (S.sessions[c.id] || []).find(s => s.id === editing);
  if (!start || !end || end <= start) return say("Set a start time, and an end time after it.");
  if (start < new Date(c.semStart + "T00:00:00") || end > new Date(c.semEnd + "T23:59:59")) return say(`Sessions must fall inside the semester (${fmtD(c.semStart)} to ${fmtD(c.semEnd)}).`);
  const data = {courseId:c.id, courseName:c.name, color:c.color, teacherId:me.uid, pub:c.pub, salt:c.salt, expireAt:c.expireAt, kind:$("s-kind").value, start, end, question:null, hasAnswer:false};
  if (t) {
    data.question = {type:t, text:val("s-q"), options:val("s-opts").split(",").map(x => x.trim()).filter(Boolean)};
    if (!data.question.text) return say("Write the question.");
    if (t === "choice" && data.question.options.length < 2) return say("Add at least two drop-down options.");
    data.hasAnswer = !!ans || !!e?.hasAnswer;
  }
  let id = editing;
  if (id) await updateDoc(doc(db, "sessions", id), data); else id = (await addDoc(collection(db, "sessions"), data)).id;
  const keyRef = doc(db, "sessions", id, "private", "key");
  if (!t) await deleteDoc(keyRef); // the correct answer is encrypted too, and students can't read it anyway
  else if (ans) await setDoc(keyRef, {...await seal(c.pub, {answer:ans}), expireAt:c.expireAt});
  editing = null; editKey = ""; loadAll();
}
async function delSession(id) {
  if (!confirm("Delete this session and its attendance records?")) return;
  for (const d of (await getDocs(collection(db, "sessions", id, "attendance"))).docs) await deleteDoc(d.ref);
  await deleteDoc(doc(db, "sessions", id, "private", "key")); await deleteDoc(doc(db, "sessions", id)); loadAll();
}

/* ---------- QR code, class list, export ---------- */
function showQR(id) {
  const s = Object.values(S.sessions).flat().find(x => x.id === id), url = link(id), local = ["file:", "http:"].includes(location.protocol) && /^(localhost|127\.|$)/.test(location.hostname);
  showModal(`<h2>${esc(s.courseName)}</h2><p class="muted">Active ${fmt(s.start)} to ${fmtT(s.end)}${s.kind === "test" ? " (test day)" : ""}</p><div class="qr" id="qr"></div>
    <p class="small break">${esc(url)}</p><p class="note">Scanning before the start or after the end shows "not open", so the same code can be shown at the start of class.${local ? " Phones can't reach this address yet. Host the app (for example on Firebase Hosting) before students scan it." : ""}</p>
    <div class="row end"><button class="ghost" data-a="copy" data-id="${id}">Copy link</button><button data-a="close">Done</button></div>`);
  new QRCode($("qr"), {text:url, width:260, height:260});
}
async function askPassword(msg) {
  const pw = prompt(msg); if (!pw) return null;
  try { await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, pw)); return pw; }
  catch { alert("Incorrect password."); return null; }
}
async function rosterDialog(cid) {
  const c = S.courses.find(x => x.id === cid); let text = "";
  if (c.roster) {
    const pw = await askPassword("Enter your password to open the class list:"); if (!pw) return;
    try { text = (await unseal(await unlockVault(pw, c.vault), c.roster)).map(r => `${r.id}, ${r.name}`).join("\n"); } catch { return alert("Couldn't open the class list."); }
  }
  showModal(`<h2>Class list</h2><p class="muted">Optional. Paste one student per line as <b>ID, Name</b>. Students on the list who don't confirm attendance show as Absent in the export. Anyone who confirms but isn't listed is added automatically. The list is stored encrypted.</p>
    <textarea id="r-text">${esc(text)}</textarea><div class="row end" style="margin-top:12px"><button class="ghost" data-a="close">Cancel</button><button data-a="saveroster" data-id="${cid}">Save list</button></div>`);
}
async function saveRoster(cid) {
  const c = S.courses.find(x => x.id === cid), list = $("r-text").value.split("\n").map(l => l.split(/[,\t]/).map(x => x.trim())).filter(p => p[0] && p[1]).map(p => ({id:p[0], name:p.slice(1).join(", ")}));
  await updateDoc(doc(db, "courses", cid), {roster:list.length ? await seal(c.pub, list) : null, rosterCount:list.length}); hideModal(); loadAll();
}
// Permanently removes classes whose 30-day download window has ended (the database's TTL policy does the same in the background).
async function purgeExpired(cs) {
  const gone = cs.filter(c => c.expireAt.toMillis() <= Date.now());
  for (const c of gone) {
    for (const sd of (await getDocs(query(collection(db, "sessions"), where("courseId", "==", c.id)))).docs) {
      for (const sub of ["attendance", "private"]) for (const d of (await getDocs(collection(db, "sessions", sd.id, sub))).docs) await deleteDoc(d.ref);
      await deleteDoc(sd.ref);
    }
    await deleteDoc(doc(db, "courses", c.id));
  }
  return gone.length;
}
async function exportCourse(cid) {
  const c = S.courses.find(x => x.id === cid);
  if (Date.now() > c.expireAt.toMillis()) return alert("The download window for this class has closed.");
  const pw = await askPassword("Enter your password to unlock and export this class:"); if (!pw) return;
  let priv; try { priv = await unlockVault(pw, c.vault); } catch { return alert("Couldn't unlock this class's data. If you changed your password after creating the class, use the old one."); }
  const now = Date.now(), ss = (S.sessions[cid] || []).filter(s => s.kind !== "cancelled" && s.start <= now).sort((a, b) => a.start - b.start);
  const people = new Map(), att = {}, keys = {};
  if (c.roster) for (const r of await unseal(priv, c.roster)) people.set(idKey(r.id), {id:r.id, name:r.name});
  for (const s of ss) {
    att[s.id] = {};
    for (const d of (await getDocs(collection(db, "sessions", s.id, "attendance"))).docs) {
      try { const p = await unseal(priv, d.data()), k = idKey(p.studentId); att[s.id][k] = p; if (!people.has(k)) people.set(k, {id:p.studentId, name:p.name}); } catch { /* skip unreadable record */ }
    }
    if (s.question && s.hasAnswer) { const kd = await getDoc(doc(db, "sessions", s.id, "private", "key")); if (kd.exists()) keys[s.id] = (await unseal(priv, kd.data())).answer; }
  }
  const period = `${fmtD(c.semStart)} to ${fmtD(c.semEnd)}`;
  const rows = [...people].sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([k, p]) => {
    const r = {"Course":c.name, "Semester":period, "Student name":p.name, "Student ID":p.id}; let present = 0;
    for (const s of ss) {
      const a = att[s.id][k], label = `${new Date(s.start).toLocaleDateString()} ${fmtT(s.start)}${s.kind === "test" ? " (Test)" : ""}`;
      r[label] = a ? "Present" : "Absent"; if (a) present++;
      if (s.question) r[label + " answer"] = a ? a.answer + (keys[s.id] ? (a.answer.trim().toLowerCase() === keys[s.id].trim().toLowerCase() ? " (correct)" : " (wrong)") : "") : "";
    }
    r["Total present"] = present; r["Total sessions"] = ss.length; r["Attendance %"] = ss.length ? Math.round(present / ss.length * 100) + "%" : "";
    return r;
  });
  if (!rows.length) return alert("No attendance recorded yet.");
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Attendance");
  XLSX.writeFile(wb, `${c.name.replace(/\W+/g, "_")}_attendance.xlsx`);
}

/* ---------- Actions and startup ---------- */
const actions = {
  mode: id => { mode = id; authView(); }, login, register,
  out: () => signOut(auth),
  open: id => { view = id; editing = null; editKey = ""; draw(); },
  back: () => { view = null; editing = null; draw(); },
  newcourse: newCourseDialog, addcourse: addCourse, close: hideModal,
  savesess: saveSession, qr: showQR, roster: rosterDialog, saveroster: saveRoster, export: exportCourse,
  startnow: () => { $("s-start").value = loc(Date.now()); $("s-end").value = loc(Date.now() + 36e5); },
  async endnow(id) { await updateDoc(doc(db, "sessions", id), {end:Date.now()}); loadAll(); },
  edit(id) { editing = id; draw(); scrollTo(0, 0); },
  canceledit: () => { editing = null; editKey = ""; draw(); },
  delsess: delSession,
  copy: id => navigator.clipboard?.writeText(link(id))
};
document.addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (b) actions[b.dataset.a]?.(b.dataset.id, b); });
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.classList?.contains("cr")) e.target.click(); });

async function boot(u) {
  const s = await getDoc(doc(db, "users", u.uid)); if (!s.exists()) return;
  me = {uid:u.uid, ...s.data()};
  app.innerHTML = `${topbar()}<main><p class="muted">Loading...</p></main>`; loadAll();
}
onAuthStateChanged(auth, u => { if (u) boot(u); else { me = null; view = null; authView(); } });
setInterval(() => { if (me && view === null && !modal.innerHTML) draw(); }, 60000); // keeps "Open now" fresh
