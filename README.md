# Quick Register

A virtual attendance register for lectures. A lecturer schedules sessions, and students confirm they are present by scanning a QR code that only works while the session is running. Built with plain HTML, CSS and JavaScript on Firebase (Authentication + Firestore). No build step.

> **Status:** the code was written and reviewed but has not yet been run against a live Firebase project. Work through the [test checklist](#test-checklist) before using it with a real class.

---

## 1. The problem

Calling names in a lecture of 100+ students (the original example was 123) wastes class time, and paper registers are slow to collate. Quick Register lets students check themselves in from their phones, limits check-in to the lecture window, and lets the lecturer optionally ask a question that only someone actually in the room can answer. At the end of the semester the lecturer exports an Excel sheet.

## 2. How it works

**Lecturer** (the only person who logs in)
1. Creates an account with email, password and a lecturer access code.
2. Creates a class (name and semester start/end dates). It appears as a card on the dashboard.
3. Adds sessions: a start time, an end time, and a type (Class, Test day, or No class). Optionally adds a check question (open answer or drop-down) with a private correct answer.
4. Opens a session's QR code and shows it to the room.
5. Can end a session early ("End now"), edit or delete sessions, paste an optional class list, and export Excel after re-entering their password. Export is available from the first session until **30 days after the semester end date**. After that the class is permanently deleted (see [Data retention](#data-retention)).

**Student** (no account)
1. Scans the session's QR code, which opens `attend.html?s=<sessionId>`.
2. If the session is open: types name and ID number, answers the check question if there is one, and presses "Confirm attendance".
3. If it is too early, the page says so and unlocks by itself when the session starts. If it has ended, it says that instead.

## 3. Files

| File | Purpose |
|---|---|
| `index.html` | Lecturer portal page shell |
| `attend.html` | Student attendance page shell (what the QR code opens) |
| `styles.css` | Shared styles, modelled on the Google Classroom look |
| `app.js` | Lecturer portal: login, class cards, sessions, QR codes, class list, Excel export |
| `attend.js` | Student page: session check, form, submit |
| `firebase.js` | Firebase initialisation, your config, lecturer access code, shared helpers |
| `crypto.js` | Encryption and hashing (WebCrypto), shared by both pages |
| `firestore.rules` | Security rules to paste into the Firebase console |

External libraries, loaded from CDNs: Firebase JS SDK 10.12.0 (Auth, Firestore), SheetJS 0.18.5 (Excel export), qrcodejs 1.0.0 (QR codes), and the Roboto font.

## 4. Setup

1. **Create a Firebase project** at console.firebase.google.com and add a **Web app**. Copy its config object.
2. **Authentication:** enable the **Email/Password** provider. Only lecturers use it.
3. **Firestore:** create a database, then open the **Rules** tab and paste in `firestore.rules`.
4. **Config:** paste your config into `firebaseConfig` in `firebase.js`. Change `LECTURER_CODE` (default `LECTURER2026`).
5. **Auto-delete (TTL):** in Firestore → **TTL**, create a policy on the field `expireAt` for each of these collection groups: `courses`, `sessions`, `attendance`, `private`. Firestore then deletes expired documents in the background (usually within a day or two). The lecturer portal also deletes expired classes immediately whenever that lecturer logs in.
6. **Run locally:** ES modules do not load from `file://`, so serve the folder, for example `npx serve .`, and open `index.html`.
7. **Host it publicly** for real use, for example Firebase Hosting (`firebase init hosting`, then `firebase deploy`). Students' phones must be able to reach the page, so QR codes made on `localhost` only work on your own machine. Encryption also needs **https** (Firebase Hosting provides it), because browsers only expose WebCrypto on secure pages. The app warns about this in the QR dialog.

## 5. Data model (Firestore)

```
users/{uid}                         { name, role: "teacher" }          (no email stored here)
courses/{courseId}                  { name, semStart, semEnd, teacherId, color, expireAt,
                                      pub, vault{salt,iv,ct}, salt,
                                      roster: {k,iv,ct} | null, rosterCount, created }
sessions/{sessionId}                { courseId, courseName, color, teacherId, kind, start, end, expireAt,
                                      pub, salt, hasAnswer, question: { type, text, options[] } | null }
sessions/{sessionId}/private/key    { k, iv, ct, expireAt }            <- encrypted correct answer
sessions/{sessionId}/attendance/{h} { k, iv, ct, ts, expireAt }        <- h = salted hash of the student ID
```

- `start`, `end` are Unix milliseconds. `kind` is `class`, `test` or `cancelled`. `expireAt` is a Firestore timestamp (semester end + 30 days).
- `pub` is the class's public key, and `vault` is its private key locked with the lecturer's password. `salt` is a random per-class value used for the ID hash.
- `k`, `iv`, `ct` are the parts of an encrypted record: the wrapped one-time key, the IV, and the ciphertext. Inside `ct` an attendance record holds `{name, studentId, answer}`.

## 6. Design decisions and reasoning

**Why the project changed shape.** The first version gave every student an account and an enrolment step. After review the design moved to a lecturer-only portal with a QR-based student flow, for three reasons: students should not need to remember credentials for a 10-second action, lecturers should not have to manage accounts, and removing student login removes most of the security surface.

**Why a QR code per session.** Each session has its own fixed URL. The QR code never changes, but the page behind it refuses to accept check-ins outside the session's start and end time. A code shared at 8 a.m. Tuesday is useless for a 3 p.m. Wednesday class. Because the URL carries the session ID, there is no recurring link to leak.

**Why the time window is enforced twice.** The page checks the clock so students get clear messages, but a client-side check can be bypassed. The Firestore rule compares the server's `request.time` to the session's `start` and `end`, so a tampered page still cannot write a record outside the window.

**Why the correct answer lives in a separate document.** The session document has to be readable by students (the page needs the question). If the answer sat in it, any student could read it with browser dev tools. It is stored in `sessions/{id}/private/key`, readable only by the owning lecturer, and it is encrypted as well. Correctness is worked out at export time, and the sheet marks answers "(correct)" or "(wrong)". Students are never told whether they were right.

**Why a hash of the ID number is the attendance record's key.** It makes duplicates impossible without any query: a second check-in for the same ID produces the same record id and fails. The id is PBKDF2-SHA-256 (100,000 rounds) of the ID with a per-class salt, so the ID itself is not stored in the id. The rules allow `create` but not `update`, so one student cannot overwrite another's record.

**Why encryption, not hashing, for names and IDs.** The brief asked for student IDs, emails and passwords to be "hashed to the highest level". A hash is one-way, which is right for passwords but wrong for anything the lecturer must read again. The Excel export must show real names and IDs, and a hashed ID would export as 64 meaningless characters. So the data is split by what it needs to do:

| Data | Protection | Why |
|---|---|---|
| Lecturer password | Hashed by Firebase Authentication (salted scrypt). The app never stores or sees the stored hash. Minimum length is 12 characters. | Hashing again in the browser adds nothing, because the browser-side value would just become the new password. |
| Lecturer email | Not hashable. Firebase Auth needs the real address to sign in and send password resets. It is not copied into Firestore. | |
| Student ID | Hashed (salted PBKDF2, 100,000 rounds) when used as the record id, and also encrypted inside the record. | The hash blocks duplicates, and the encrypted copy lets the lecturer export it. |
| Student name, answer, class list, correct answer | Encrypted (RSA-OAEP 2048 plus AES-256-GCM) on the student's phone or the lecturer's browser. | Only the lecturer's password can open them, so a database leak or a Firebase admin sees only ciphertext. |

How the encryption works: each class gets an RSA key pair when it is created. The public key rides along in each session so student phones can encrypt. The private key is locked with the lecturer's password (PBKDF2-SHA-256, 600,000 rounds, then AES-256-GCM) and stored in the class document. Each record uses a fresh AES key, wrapped with the public key. At export the lecturer enters their password, the private key is unlocked in the browser, and the records are decrypted locally. Nothing readable is sent to Firebase.

<a id="data-retention"></a>
**Data retention.** Attendance data is personal data, so it is not kept longer than needed. Every class, session, answer key and attendance record carries `expireAt` (semester end date plus 30 days). Export works until then; the dashboard shows "Download until <date>" and a red "N days left" tag in the final week. After that the data is removed two ways: Firestore's TTL policy deletes expired documents in the background, and the lecturer portal purges expired classes straight away whenever that lecturer logs in. Deletion is the real guarantee, and the export check in the page is a convenience. A server-side read block was avoided because the purge itself has to read the records to delete them.

**Why password re-entry before export.** Attendance data is sensitive. Re-authenticating means an unattended, logged-in laptop cannot dump the full register.

**Why an optional class list.** With no student accounts, the app only knows about students who have checked in. A student who never attends would not appear at all. Pasting `ID, Name` lines lets those students show up as Absent. Anyone who confirms but is not on the list is added automatically.

**Why "End now" and "Start now".** Lectures rarely run to the minute. "Start now (1 hour)" fills in the times for an impromptu session, and "End now" closes check-in the moment the lecturer wants it closed.

**Why the Google Classroom look.** Lecturers will already know the pattern: coloured class cards, a "+" to create, and a class page behind each card. The student page is a single narrow card because it is used on a phone.

**Why no framework or build step.** The brief was HTML, CSS, JavaScript and Firebase for simple testing. Plain ES modules mean the project runs by serving a folder, and there is nothing to install or compile.

## 7. Excel export

One row per student, sorted by name. Columns:

- Course, Semester (period), Student name, Student ID
- For each session that has started (excluding "No class"): `date time` showing Present or Absent, plus a `... answer` column when the session had a question
- Total present, Total sessions, Attendance %

Test days are included and labelled `(Test)`. Sessions marked "No class" and sessions in the future are left out of the totals.

## 8. Security model and its limits

What the rules and encryption enforce:
- Lecturers can only read and change their own classes and sessions.
- Students can read one session by its link, but cannot list sessions or read other students' records.
- Attendance can be created only inside the session window, only once per ID, only with the expected encrypted fields and sizes, and never for a "No class" session.
- Names, IDs, answers, the correct answer and the class list are stored as ciphertext. The database owner cannot read them without the lecturer's password.
- All data expires 30 days after the semester ends.

Known limits (acceptable for testing, worth fixing before production):
- **Forgotten or reset password means lost data.** The class private key is locked with the lecturer's password at the time the class was created. Resetting the account password through Firebase does not re-lock existing classes. Export before changing a password, and if you have to reset, use the old password to export. There is no recovery by design.
- **ID hash can be brute-forced.** Student IDs are short and structured, so someone who holds a copy of the database and the per-class salt could try every possible ID against the 64-character record ids. The 100,000-round PBKDF2 slows this down but cannot stop it. The ID is also encrypted inside the record, so the exposure is limited to confirming guesses.
- **Impersonation.** Anyone with the link can type any ID during the window, so a friend could check in for an absent student. The check question and the physical QR code on the projector reduce this.
- **Link sharing.** A student in the room can send the link to someone outside. A question about something said in class mitigates this.
- **Lecturer role is self-assigned.** The lecturer access code is checked only in the browser, so someone technical could write `role: "teacher"` to their own profile. They still could not read other lecturers' data, because the rules tie every class to its owner. For production, assign the role through Firebase custom claims.
- **Client clock.** The page's friendly messages use the device clock. The enforcement that matters uses Firestore's server time.
- **Deadline timing.** TTL deletion can lag by a day or two, and the purge only runs when the owning lecturer logs in. The 30-day download deadline is enforced in the portal; deletion is what actually removes the data.

## 9. Test checklist

1. Register a lecturer. Create a class with semester dates.
2. Create a session starting now ("Start now") with a drop-down question and a private answer.
3. Open the QR dialog and scan it on a phone (use a hosted URL). Confirm with a name and ID. Confirm again with the same ID and check that it is refused.
4. Create a session an hour in the future. Scan its code and check it says "Not open yet".
5. Press "End now" on the live session, rescan, and check it says the session has ended.
6. Mark a session "No class" and check its page shows no form.
7. Paste a small class list, export Excel, re-enter your password, and check the Present/Absent columns, answers and totals.
8. In the Firebase console, confirm students cannot read `sessions/{id}/private/key` (the Rules Playground is useful here).
9. Open an attendance document in the Firestore console and check it holds only `k`, `iv`, `ct`, `ts`, `expireAt`, with no readable name or ID.
10. Try exporting with a wrong password and check it is refused.
11. To test expiry quickly, create a class whose semester ended 31 days ago, log in again, and check it is deleted. Then check the `expireAt` TTL policies show as active in the console.

## 10. Possible next steps

- Custom claims for the lecturer role
- Password reset screen for lecturers
- A live "N students checked in" counter on the QR dialog, to project during class
- Rotating or one-time tokens in the QR link to prevent link sharing
- Bulk session creation (for example "every Tuesday 3 p.m. for 12 weeks")
- Per-student history view and CSV import for the class list
- Delete class, and auto-deleting old attendance data at semester end
