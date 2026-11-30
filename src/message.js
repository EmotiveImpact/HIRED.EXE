// Message Augustus: a Windows 3.1 mail window, laid out like Microsoft Mail's Send Note.
// A visitor writes to the applicant privately. The site's own /api/message emails it to the
// applicant and keeps a hidden copy; nothing anyone sends is ever shown on the site. A copy of
// the site that cannot reach the server (an offline edition, a local file, a test server)
// opens the window and says so.
(function (H) {
  'use strict';
  const wm = H.wm;
  const ID = 'message', NAME_MAX = 40, EMAIL_MAX = 120, SUBJECT_MAX = 80, MESSAGE_MAX = 2000;
  const live = /^(www\.)?hireexe\.me$/.test(location.hostname) || location.hostname.endsWith('.vercel.app');
  const address = () => globalThis.HIRED_MESSAGE_URL || (live ? '/api/message' : '');
  const applicant = () => globalThis.HIRED_EDITION?.applicant || 'the applicant';
  const firstName = () => applicant().split(' ')[0];
  H.messageIcon = H.linkIcon('Message');
  H.messageTitle = () => 'Message ' + firstName();

  // Why a message did not go, in plain words.
  const WHY = {
    name: 'Please put your name in the From box.',
    message: 'The message is empty. Write a few words first.',
    long: 'That is a little long for this window. Please shorten it.',
    email: 'That does not look like an email address. Correct it, or leave the box empty.',
    often: 'You have sent a few already. Try again later.',
    full: 'The post has gone for today. Try again tomorrow.',
    down: 'The message could not be sent. It is not you. Try again in a moment.'
  };

  H.message = function ({iconId = 'message-icon', defaultGeo, onGeometry} = {}) {
    const running = wm.get(ID);
    if (running?.el.isConnected) {
      if (running.state === 'min') wm.restore(ID); else wm.activate(ID);
      return running.el;
    }
    const m = label => wm.mnemonic(label);
    const field = (label, id, html) => '<label class="ml-label" for="' + id + '" data-key="' + m(label).key + '">' + m(label).html + '</label>' + html;
    const win = wm.openApp({
      id: ID, title: H.messageTitle(), icon: H.messageIcon, iconId, className: 'message-window', closeId: 'message-close',
      resizable: true, maximisable: true, minSize: [280, 260], defaultGeo, onGeometry,
      focus: () => document.getElementById('message-name')?.focus({preventScroll: true}),
      body: '<form class="ml" novalidate autocomplete="on">' +
        '<div class="ml-tools"><button type="button" class="ml-button" id="message-send">' + m('&Send').html + '</button>' +
        '<button type="button" class="ml-button" id="message-cancel">Cancel</button></div>' +
        '<div class="ml-head">' +
          '<span class="ml-label">To:</span><span class="ml-to">' + wm.esc(applicant()) + '</span>' +
          field('&From:', 'message-name', '<input id="message-name" name="name" maxlength="' + NAME_MAX + '" autocomplete="name" autocapitalize="words" spellcheck="false">') +
          field('&Reply to:', 'message-email', '<input id="message-email" name="email" type="email" inputmode="email" maxlength="' + EMAIL_MAX + '" autocomplete="email" autocapitalize="off" spellcheck="false">') +
          field('Su&bject:', 'message-subject', '<input id="message-subject" name="subject" maxlength="' + SUBJECT_MAX + '" spellcheck="true">') +
        '</div>' +
        '<textarea id="message-text" name="message" maxlength="' + MESSAGE_MAX + '" aria-label="Message" spellcheck="true"></textarea>' +
        // Left empty by people, who cannot see it.
        '<input class="ml-website" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
        '<div class="ml-status" role="status"></div>' +
      '</form>'
    });
    const form = win.querySelector('.ml'), status = win.querySelector('.ml-status'), send = win.querySelector('#message-send');
    const say = text => { status.textContent = text; };
    const idle = () => address() ? 'Only ' + firstName() + ' reads this. Leave a reply address for an answer.' : 'Mail is sent from hireexe.me. This copy cannot reach it.';
    say(idle());
    send.disabled = !address();

    let busy = false;
    async function deliver() {
      if (busy || !address() || wm.dialogOpen()) return;
      const v = Object.fromEntries(new FormData(form));
      const name = String(v.name || '').replace(/\s+/g, ' ').trim(), message = String(v.message || '').trim();
      const email = String(v.email || '').replace(/\s+/g, ''), subject = String(v.subject || '').replace(/\s+/g, ' ').trim();
      const refuse = async (why, focus) => {
        await wm.message({title: H.messageTitle(), icon: 'exclaim', text: Object.hasOwn(WHY, why) ? WHY[why] : WHY.down, owner: win});
        if (focus) win.querySelector(focus)?.focus({preventScroll: true});
      };
      if (!name) return refuse('name', '#message-name');
      if (email && !/^[^@\s]+@[^@\s]+\.[^@.\s]+$/.test(email)) return refuse('email', '#message-email');
      if (!message) return refuse('message', '#message-text');
      busy = true; send.disabled = true; say('Sending...');
      let why = 'down';
      try {
        const arrived = H.track?.live ? H.track.log[0] : null;
        const response = await fetch(address(), {method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'},
          body: JSON.stringify({name, email, subject, message, website: v.website, visit: arrived?.v, source: arrived?.f})});
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.sent) {
          busy = false; send.disabled = false;
          for (const el of form.querySelectorAll('#message-subject,#message-text')) el.value = '';
          say('Message sent.');
          H.track?.('Message sent');
          await wm.message({title: H.messageTitle(), icon: 'info', text: 'Your message has been sent to ' + wm.esc(applicant()) + '.', owner: win});
          return;
        }
        why = data.error || 'down';
      } catch (_) { /* The server could not be reached. */ }
      busy = false; send.disabled = false; say(idle());
      return refuse(why);
    }

    send.addEventListener('click', deliver);
    win.querySelector('#message-cancel').addEventListener('click', () => wm.close(ID));
    form.addEventListener('submit', e => e.preventDefault());
    win.addEventListener('keydown', e => {
      if (wm.dialogOpen() || !e.altKey || e.ctrlKey || e.metaKey) return;
      const key = e.code.replace(/^Key/, '').toLowerCase();
      if (key === 's') { e.preventDefault(); deliver(); return; }
      const label = [...win.querySelectorAll('label[data-key]')].find(l => l.dataset.key === key);
      if (label) { e.preventDefault(); win.querySelector('#' + label.htmlFor)?.focus(); }
    });
    return win;
  };
})(globalThis.Hired);
