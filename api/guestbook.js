// The old guestbook's table, which now holds only private copies of Message Augustus messages
// (message.js) and any entries left from the retired public Guestbook. Nothing here is public:
// without the private page's key every request is answered 404. The private visitors page
// (stats.js) posts back here with its key to delete a row, or hide or show an old entry.
//
// The table, made once in the database (the site's role may read, add and delete rows, and change only "hidden"):
//   create table guestbook (id bigint generated always as identity primary key, at timestamptz not null default now(),
//     name text not null check (char_length(name) between 1 and 40), message text not null check (char_length(message) between 1 and 500),
//     who text, visit text, source text, hidden boolean not null default false,
//     email text check (email is null or char_length(email) between 3 and 120));
//   create index guestbook_at on guestbook (at desc);
//   grant select, insert, delete on guestbook to hire_site; grant update (hidden) on guestbook to hire_site;
'use strict';
const crypto = require('node:crypto');
const {sql, rightKey} = require('./_visits.js');

// Invisible and direction-changing characters go, and a pile of accents on one letter is trimmed.
const tidy = value => String(value).normalize('NFC')
  .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, '')
  .replace(/(\p{M}{2})\p{M}+/gu, '$1');
const cleanEmail = value => typeof value === 'string' ? tidy(value).replace(/\s+/g, '') : '';

async function readBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 12000) break; }
  return body;
}
function parse(body) {
  try { const data = JSON.parse(body); if (data && typeof data === 'object') return data; } catch (_) { /* A form post, then. */ }
  return Object.fromEntries(new URLSearchParams(body));
}

// The signer, for the limits only: the address is mixed with the date and a secret and the
// result cannot be turned back into it. The address itself is never stored.
function signer(req) {
  const address = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const secret = process.env.HIRE_STATS_KEY || process.env.HIRE_VISITS_DB || '';
  return crypto.createHash('sha256').update(address + '|' + new Date().toISOString().slice(0, 10) + '|' + secret).digest('hex').slice(0, 20);
}

// From the private visitors page: hide an entry from the window, show it again, or delete it and
// its email address for good when its signer asks.
async function moderate(req, res, key) {
  if (req.method !== 'POST' || !rightKey(key)) { res.statusCode = 404; return res.end('Not found.'); }
  const data = parse(await readBody(req));
  const id = Number(data.hide || data.show || data.remove);
  if (Number.isInteger(id) && id > 0 && data.remove) await sql('delete from guestbook where id = $1::bigint', [id]);
  // A private message (Message Augustus) stays hidden: it is never shown in the book.
  else if (Number.isInteger(id) && id > 0) await sql(`update guestbook set hidden = $2::boolean where id = $1::bigint and (coalesce(source, '') not like 'message%' or $2::boolean)`, [id, data.hide ? 'true' : 'false']);
  res.statusCode = 303;
  res.setHeader('Location', '/api/stats?key=' + encodeURIComponent(key) + (data.from === 'messages' ? '#messages' : '#guestbook'));
  res.end();
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    return await moderate(req, res, new URL(req.url, 'https://hireexe.me').searchParams.get('key'));
  } catch (error) {
    console.error('guestbook:', error.message);
    res.statusCode = 500;
    res.end('Try again in a moment.');
  }
};
Object.assign(module.exports, {tidy, readBody, parse, signer, cleanEmail});
