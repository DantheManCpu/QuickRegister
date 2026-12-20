// attend.js: what a student sees after scanning the QR code. No login needed.
import {db, doc, getDoc, setDoc, idKey} from "./firebase.js";
import {seal, idHash} from "./crypto.js";

const root = document.getElementById("app"), sid = new URLSearchParams(location.search).get("s");
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = ms => new Date(ms).toLocaleString([], {weekday:"long", month:"short", day:"numeric", hour:"numeric", minute:"2-digit"});
const fmtT = ms => new Date(ms).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"});
let s = null, shown = "", confirmed = null;

const page = (color, title, sub, body) => `<div class="wrap"><div class="banner" style="background:${color || "#1a73e8"}"><h2>${esc(title)}</h2><div>${sub}</div></div><div class="box">${body}</div></div>`;
const message = (title, text) => root.innerHTML = page(null, "Quick Register", "", `<h3>${title}</h3><p class="muted">${text}</p>`);

function state() {
  const now = Date.now();
  return s.kind === "cancelled" ? "cancelled" : now < s.start ? "early" : now > s.end ? "closed" : "open";
}
function draw() {
  if (confirmed) return;
  const st = state(); if (st === shown) return; shown = st;
  const when = `${fmt(s.start)} to ${fmtT(s.end)}`, head = (body) => page(s.color, s.courseName, when + (s.kind === "test" ? " (test day)" : ""), body);
  if (st === "cancelled") root.innerHTML = head(`<h3>No class</h3><p class="muted">This session was marked as no class, so there is nothing to confirm.</p>`);
  else if (st === "early") root.innerHTML = head(`<h3>Not open yet</h3><p class="muted">Attendance opens on ${fmt(s.start)}. Keep this page open and it will unlock by itself.</p>`);
  else if (st === "closed") root.innerHTML = head(`<h3>This session has ended</h3><p class="muted">Attendance closed at ${fmtT(s.end)}. Speak to your lecturer if you were in class.</p>`);
  else {
    const q = s.question;
    root.innerHTML = head(`<h3>Confirm you are here</h3>
      <div class="f"><label for="n">Full name</label><input id="n" autocomplete="name" maxlength="100"></div>
      <div class="f"><label for="i">ID number</label><input id="i" autocomplete="off" maxlength="40"></div>
      ${q ? `<div class="f"><label for="a">${esc(q.text)}</label>${q.type === "choice" ? `<select id="a"><option value="">Choose an answer</option>${q.options.map(o => `<option>${esc(o)}</option>`).join("")}</select>` : `<input id="a" autocomplete="off" maxlength="300">`}</div>` : ""}
      <p class="err" id="err" role="alert"></p><button id="go" style="width:100%">Confirm attendance</button>`);
    $("go").onclick = submit;
  }
}
async function submit() {
  const name = $("n").value.trim(), id = $("i").value.trim(), ans = q => q ? $("a").value.trim() : "", q = s.question, err = m => $("err").textContent = m;
  if (!name || !idKey(id)) return err("Enter your full name and ID number.");
  if (q && !ans(q)) return err("Answer the question to confirm you are in class.");
  if (!window.crypto?.subtle) return err("Open this page over https to confirm attendance.");
  $("go").disabled = true; $("go").textContent = "Confirming...";
  try {
    // Name, ID and answer are encrypted on this phone. The record id is a slow salted hash of the ID.
    const key = await idHash(idKey(id), s.salt), rec = await seal(s.pub, {name, studentId:id, answer:ans(q)});
    await setDoc(doc(db, "sessions", sid, "attendance", key), {...rec, ts:Date.now(), expireAt:s.expireAt});
    confirmed = name;
    root.innerHTML = page(s.color, s.courseName, "", `<div class="big" aria-hidden="true">&#10003;</div><h3 style="text-align:center">Attendance confirmed</h3><p class="muted" style="text-align:center">${esc(name)} (${esc(id)}) at ${fmtT(Date.now())}. You can close this page.</p>`);
  } catch {
    $("go").disabled = false; $("go").textContent = "Confirm attendance";
    err("Couldn't record it. That ID may already be confirmed for this session, or the session has just closed.");
  }
}
async function init() {
  if (!sid) return message("Missing session code", "Scan the QR code for your class again.");
  try {
    const d = await getDoc(doc(db, "sessions", sid));
    if (!d.exists()) return message("Session not found", "This QR code is no longer valid. Ask your lecturer for the current one.");
    s = d.data();
  } catch { return message("Can't connect", "Check your internet connection and scan the code again."); }
  draw(); setInterval(draw, 10000);
}
init();
