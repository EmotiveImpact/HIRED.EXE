// Message Augustus: the mail window on the desktop (src/message.js) posts here. Each message is
// private. It is emailed to the applicant through Resend, with Reply-To set to the sender's
// address when they give one, and a copy is kept in the database as a hidden row of the
// guestbook table, so a message survives a mail failure and shows on the private visitors page
// (stats.js). Hidden rows whose source begins "message" never appear anywhere public.
//
// Settings on the Vercel project, never in the repository:
//   RESEND_API_KEY   a Resend key with sending access
//   HIRE_MAIL_TO     the applicant's inbox
//   HIRE_MAIL_FROM   the sender Resend allows, for example "HIRE.EXE <messages@hireexe.me>"
//   HIRE_VISITS_DB   the visitor database (see _visits.js), for the copy and the limits
'use strict';
const {sql, isBot} = require('./_visits.js');
const book = require('./guestbook.js');

const NAME_MAX = 40, EMAIL_MAX = 120, SUBJECT_MAX = 80, MESSAGE_MAX = 2000, KEPT_MAX = 500;
// One sender may write a few times; the whole site takes only so many a day.
const LIMITS = {senderHour: 3, senderDay: 8, siteDay: 100};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@.\s]+$/;

const cleanLine = value => typeof value === 'string' ? book.tidy(value).replace(/\s+/g, ' ').trim() : '';
function cleanBody(value) {
  if (typeof value !== 'string') return '';
  return book.tidy(value).replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[^\S\n]+/g, ' ').trimEnd())
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const length = text => [...text].length;

// What is wrong with a message, or '' when it can be sent.
function refusal({name, email, subject, message}) {
  if (!name) return 'name';
  if (!message) return 'message';
  if (length(name) > NAME_MAX || length(subject) > SUBJECT_MAX || length(message) > MESSAGE_MAX) return 'long';
  if (email && (length(email) > EMAIL_MAX || !EMAIL.test(email))) return 'email';
  return '';
}

// The copy kept in the guestbook table: its message column holds 500 characters at most.
function kept(subject, message) {
  const text = (subject ? subject + '\n\n' : '') + message;
  return length(text) <= KEPT_MAX ? text : [...text].slice(0, KEPT_MAX - 3).join('') + '...';
}

async function mail({name, email, subject, message, source}) {
  const key = process.env.RESEND_API_KEY, to = process.env.HIRE_MAIL_TO, from = process.env.HIRE_MAIL_FROM;
  if (!key || !to || !from) return false;
  const text = [message, '', '---', 'From: ' + name, 'Reply to: ' + (email || 'none given'), ...(source ? ['Came from: ' + source] : []),
    'Sent from Message Augustus on hireexe.me'].join('\n');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'},
    body: JSON.stringify({from, to: [to], subject: 'HIRE.EXE: ' + (subject || 'A message from ' + name), text, ...(email ? {reply_to: email} : {})})
  });
  if (!response.ok) console.error('message: Resend answered', response.status, (await response.text()).slice(0, 300));
  return response.ok;
}

function answer(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'POST') return answer(res, 405, {error: 'closed'});
  try {
    const ua = String(req.headers['user-agent'] || '');
    let sameSite = false;
    try { sameSite = new URL(req.headers.origin).host === req.headers.host; } catch (_) { /* No origin: not this site's window. */ }
    if (!sameSite || isBot(ua)) return answer(res, 403, {error: 'closed'});
    const body = await book.readBody(req);
    if (body.length > 12000) return answer(res, 413, {error: 'long'});
    const data = book.parse(body);
    // The window has a box no person can see. Whatever fills it in is thanked and nothing is sent.
    if (data.website) return answer(res, 200, {sent: true});
    const note = {name: cleanLine(data.name), email: book.cleanEmail(data.email), subject: cleanLine(data.subject), message: cleanBody(data.message)};
    const wrong = refusal(note);
    if (wrong) return answer(res, 422, {error: wrong});
    const from = typeof data.source === 'string' ? data.source.replace(/[^\w .-]/g, '').slice(0, 28) : '';
    note.source = from;
    const visit = /^[a-z0-9]{12}$/.test(data.visit) ? data.visit : null;
    const who = book.signer(req);

    // The limits and the copy need the database. If it is down the message is still emailed.
    let stored = false;
    try {
      const [[same, hour, day, siteDay]] = await sql(
        `select (select count(*) from guestbook where source like 'message%' and name = $1::text and message = $2::text and at > now() - interval '1 day'),
                (select count(*) from guestbook where source like 'message%' and who = $3::text and at > now() - interval '1 hour'),
                (select count(*) from guestbook where source like 'message%' and who = $3::text and at > now() - interval '1 day'),
                (select count(*) from guestbook where source like 'message%' and at > now() - interval '1 day')`,
        [note.name, kept(note.subject, note.message), who]);
      // Pressed twice: the first one went.
      if (Number(same)) return answer(res, 200, {sent: true});
      if (Number(hour) >= LIMITS.senderHour || Number(day) >= LIMITS.senderDay) return answer(res, 429, {error: 'often'});
      if (Number(siteDay) >= LIMITS.siteDay) return answer(res, 429, {error: 'full'});
      await sql(`insert into guestbook (name, message, who, visit, source, email, hidden) values ($1::text, $2::text, $3::text, $4::text, $5::text, $6::text, true)`,
        [note.name, kept(note.subject, note.message), who, visit, 'message' + (from ? ' via ' + from : ''), note.email || null]);
      stored = true;
    } catch (error) { console.error('message: database', error.message); }

    let mailed = false;
    try { mailed = await mail(note); } catch (error) { console.error('message: mail', error.message); }
    if (!mailed && !stored) return answer(res, 500, {error: 'down'});
    answer(res, 200, {sent: true});
  } catch (error) {
    console.error('message:', error.message);
    answer(res, 500, {error: 'down'});
  }
};
Object.assign(module.exports, {cleanLine, cleanBody, refusal, kept, NAME_MAX, EMAIL_MAX, SUBJECT_MAX, MESSAGE_MAX});
