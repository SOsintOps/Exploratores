// Dependency-free test suite for assets/js/redactor.js.
// Run with: node tests/redactor.test.js   (Node >= 18, no npm install needed)
// redactor.js registers its button handlers on load, so the browser is stubbed:
// every getElementById returns an inert element, localStorage is an in-memory map.
// The page functions (censorText, restoreText, …) are top-level declarations and
// are reached through the same vm context.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'assets/js/redactor.js'), 'utf8');

function fakeElement() {
  return {
    value: '', textContent: '', innerHTML: '', className: '', style: {}, dataset: {},
    files: [], checked: false,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, appendChild() {}
  };
}
const elements = {};
const store = {};
const sandbox = {
  document: {
    addEventListener() {},
    getElementById: id => (elements[id] || (elements[id] = fakeElement())),
    createElement: () => fakeElement(),
    body: fakeElement()
  },
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  },
  performance,
  console
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const run = code => vm.runInContext(code, sandbox);

function reset() { run('clearRedactionMap()'); }
function censor(text) { return run('censorText(' + JSON.stringify(text) + ')'); }
function restore(text) { return run('restoreText(' + JSON.stringify(text) + ')'); }
function setMap(obj) { reset(); run('importSessionMap(' + JSON.stringify(JSON.stringify(obj)) + ')'); }
// The text left in clear: placeholders removed.
function clear(text) { return text.replace(/\[[A-Z0-9_]+_\d+\]/g, ''); }
function mapped(placeholder) { return run('session.reverse.get(' + JSON.stringify(placeholder) + ')'); }

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    reset();
    fn();
    passed++;
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
  }
}
function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label || 'value'} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// --- checksum validators ---

test('cfOk: valid canonical code', () => eq(run('cfOk("RSSMRA85M01H501Q")'), true));
test('cfOk: wrong check letter', () => eq(run('cfOk("RSSMRA85M01H501Z")'), false));
test('cfOk: valid omocodic code', () => eq(run('cfOk("RSSMRA85M01H50MI")'), true));
test('cfOk: lowercase accepted', () => eq(run('cfOk("rssmra85m01h501q")'), true));
test('pivaOk: valid', () => eq(run('pivaOk("12345678903")'), true));
test('pivaOk: valid with IT prefix', () => eq(run('pivaOk("IT12345678903")'), true));
test('pivaOk: wrong check digit', () => eq(run('pivaOk("12345678901")'), false));
test('ibanOk: valid compact', () => eq(run('ibanOk("IT60X0542811101000000123456")'), true));
test('ibanOk: valid spaced', () => eq(run('ibanOk("IT60 X054 2811 1010 0000 0123 456")'), true));
test('ibanOk: wrong check digits', () => eq(run('ibanOk("IT61X0542811101000000123456")'), false));
test('luhnOk: valid Visa', () => eq(run('luhnOk("4111 1111 1111 1111")'), true));
test('luhnOk: invalid', () => eq(run('luhnOk("4111111111111112")'), false));

// --- Codice Fiscale ---

test('CF: canonical code redacted', () => eq(censor('CF: RSSMRA85M01H501Q'), 'CF: [CF_1]'));
test('CF: canonical code with a wrong check letter still redacted', () => eq(censor('CF: RSSMRA85M01H501Z'), 'CF: [CF_1]'));
test('CF: omocodic code redacted', () => {
  eq(censor('CF: RSSMRA85M01H50MI'), 'CF: [CF_1]');
  eq(mapped('[CF_1]'), 'RSSMRA85M01H50MI', 'mapped value');
});
test('CF: omocodic shape with a wrong check letter is left alone', () => eq(censor('code RSSMRA85M01H50MA'), 'code RSSMRA85M01H50MA'));

// --- IBAN ---

test('IBAN: compact', () => eq(censor('IBAN IT60X0542811101000000123456'), 'IBAN [IBAN_1]'));
test('IBAN: spaced (TC-TXT-003)', () => eq(censor('IBAN: IT60 X054 2811 1010 0000 0123 456'), 'IBAN: [IBAN_1]'));
test('IBAN: printed with dots', () => eq(censor('IBAN IT60.X054.2811.1010.0000.0123.456 ok'), 'IBAN [IBAN_1] ok'));
test('IBAN: valid IBAN does not swallow the next word', () => eq(censor('BE68 5390 0754 7034 Gent'), '[IBAN_1] Gent'));
test('IBAN: wraps once on a line break', () => eq(censor('IBAN IT60 X054 2811 1010\n0000 0123 456 end'), 'IBAN [IBAN_1] end'));
test('IBAN: mistyped IBAN is still redacted', () => eq(censor('IBAN IT61X0542811101000000123456'), 'IBAN [IBAN_1]'));

// --- payment cards and checksum ranking ---

test('Visa compact (TC-TXT-007)', () => eq(censor('Card: 4111111111111111'), 'Card: [VISA_1]'));
test('Visa spaced (TC-TXT-008)', () => eq(censor('Card: 4111 1111 1111 1111'), 'Card: [VISA_1]'));
test('Visa failing Luhn is still redacted', () => eq(censor('Card: 4111 1111 1111 1112'), 'Card: [VISA_1]'));
test('13 digits: Visa when Luhn passes', () => eq(censor('n 4222222222222'), 'n [VISA_1]'));
test('13 digits: CNP_RO when Luhn fails on the same span', () => eq(censor('n 4111111111111'), 'n [CNP_RO_1]'));
test('P.IVA plain 11 digits (TC-TXT-005)', () => eq(censor('P.IVA: 04598600403'), 'P.IVA: [VAT_IT_1]'));
test('11 digits from 07: UK mobile when the P.IVA check fails', () => eq(censor('tel 07123450123'), 'tel [PHONE_UK_MOBILE_1]'));
test('11 digits from 07: VAT_IT when the P.IVA check passes', () => eq(censor('tel 07123450129'), 'tel [VAT_IT_1]'));

// --- phones ---

test('IT mobile compact (TC-TXT-011)', () => eq(censor('Tel: 3351234567'), 'Tel: [PHONE_IT_MOBILE_1]'));
test('IT mobile +39 spaced (TC-TXT-012)', () => eq(censor('Tel: +39 335 123 4567'), 'Tel: [PHONE_IT_MOBILE_1]'));
test('IT mobile with dots', () => eq(censor('Tel 333.123.4567.'), 'Tel [PHONE_IT_MOBILE_1].'));
test('IT mobile with hyphens', () => eq(censor('Tel 333-123-4567'), 'Tel [PHONE_IT_MOBILE_1]'));
test('IT landline with hyphen', () => eq(censor('Tel 010-2471234'), 'Tel [PHONE_IT_LANDLINE_1]'));
test('IT landline with slash', () => eq(censor('Tel 02/12345678'), 'Tel [PHONE_IT_LANDLINE_1]'));
test('IT landline 06 + space keeps the existing FR type', () => eq(censor('Tel 06 12345678'), 'Tel [PHONE_FR_MOBILE_1]'));
test('compact 10 digits from 0 stay SE10', () => eq(censor('code 0212345678'), 'code [SE10_1]'));
test('zero-padded ID is not a landline', () => eq(censor('id 00012345'), 'id 00012345'));

// --- new types ---

test('URL with scheme, closing punctuation left out', () => eq(censor('see https://example.com/page.'), 'see [URL_1].'));
test('URL www', () => eq(censor('vai su www.studio-rossi.it oggi'), 'vai su [URL_1] oggi'));
test('URL bare domain with a listed TLD', () => eq(censor('sito rossi.it'), 'sito [URL_1]'));
test('URL: legal abbreviations are not domains', () => eq(censor('p.iva n.ro S.r.l.'), 'p.iva n.ro S.r.l.'));
test('URL: an email stays EMAIL', () => eq(censor('m.rossi@studio.it'), '[EMAIL_1]'));
test('IPADDR', () => eq(censor('host 192.168.1.10 up'), 'host [IPADDR_1] up'));
test('IPADDR with CIDR', () => eq(censor('net 10.0.0.0/8'), 'net [IPADDR_1]'));
test('IPADDR: version with an out-of-range part', () => eq(censor('v 2.3.55.987'), 'v 2.3.55.987'));
test('AMOUNT Italian format', () => eq(censor('totale € 12.500,00.'), 'totale [AMOUNT_1].'));
test('AMOUNT English format', () => eq(censor('total EUR 1,000.00'), 'total [AMOUNT_1]'));
test('AMOUNT suffix', () => eq(censor('pagati 1.234 euro'), 'pagati [AMOUNT_1]'));
test('AMOUNT: "euro" inside a word is ignored', () => eq(censor('neuro 12'), 'neuro 12'));
test('DOCID R.G.', () => eq(censor('causa R.G. 1234/2024 del'), 'causa [DOCID_1] del'));
test('DOCID Prot. n.', () => eq(censor('Prot. n. 456/2024'), '[DOCID_1]'));
test('DOCID: a bare fraction is not an act reference', () => eq(censor('art. 1234/2024'), 'art. 1234/2024'));
test('TARGA', () => eq(censor('auto AB 123 CD e EF-456-GH'), 'auto [TARGA_1] e [TARGA_2]'));
test('TARGA: lowercase English text is ignored', () => eq(censor('go to 100 km'), 'go to 100 km'));

// --- Nano (XNO) addresses ---
const XNO = 'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3';
test('CRYPTO_XNO: nano_ address redacted', () => eq(censor('Send to ' + XNO + ' today'), 'Send to [CRYPTO_XNO_1] today'));
test('CRYPTO_XNO: legacy xrb_ address redacted', () => eq(censor('old ' + XNO.replace('nano_', 'xrb_')), 'old [CRYPTO_XNO_1]'));
test('CRYPTO_XNO: address at the end of a sentence', () => eq(censor('Pay ' + XNO + '.'), 'Pay [CRYPTO_XNO_1].'));
test('CRYPTO_XNO: address inside a URL is not left in clear', () => {
  const out = censor('see https://example.org/account/' + XNO);
  eq(clear(out).includes(XNO.slice(5)), false);
});
test('CRYPTO_XNO: wrong length or alphabet left alone', () => {
  const short = 'nano_' + XNO.slice(5, -1);
  eq(censor('id ' + short), 'id ' + short);
  const badAlphabet = 'nano_3' + 'l'.repeat(59);
  eq(censor('id ' + badAlphabet), 'id ' + badAlphabet);
});

// --- overlaps between new and earlier types: nothing redacted before is left in clear ---

test('overlap: amount before a mobile', () => eq(censor('Rossi Mario € 1.200 333 123 4567'), 'Rossi Mario [AMOUNT_1] [PHONE_IT_MOBILE_1]'));
test('overlap: amount followed by a mobile', () => eq(censor('Bonifico € 50 335 123 4567'), 'Bonifico [AMOUNT_1] [PHONE_IT_MOBILE_1]'));
test('overlap: EUR before an international number', () => eq(clear(censor('EUR 0044 20 7946 0958')), ''));
test('overlap: lowercase "rep" is a word, not an act reference', () => eq(censor('chiamare il rep 335 1234567'), 'chiamare il rep [PHONE_IT_MOBILE_1]'));
test('overlap: act reference does not cross a line break', () => eq(censor('RG\n4111 1111 1111 1111'), 'RG\n[VISA_1]'));
test('overlap: union keeps the tail of the later match', () => {
  const out = censor('Prot. 06 12345678');
  eq(/\d/.test(clear(out)), false, 'no digit left in clear in ' + out);
});
test('dates are not redacted', () => eq(censor('nato il 12/06/1985, il 01.02.2024 15:30'), 'nato il 12/06/1985, il 01.02.2024 15:30'));
test('overlap: www URL glued to an IBAN', () => {
  const out = censor('www.rossi.it.IT60X0542811101000000123456');
  eq(/\d/.test(clear(out)), false, 'no digit left in clear in ' + out);
});
test('landline needs a separator', () => eq(censor('id 0123456789012'), 'id 0123456789012'));
test('landline is not taken inside a dotted number', () => eq(censor('v 1.06 123456'), 'v 1.06 123456'));

// --- running time ---

test('amount: long run of grouped numbers stays fast', () => {
  const t0 = Date.now();
  censor('123 '.repeat(80000));
  const ms = Date.now() - t0;
  if (ms > 3000) throw new Error('took ' + ms + ' ms');
});
test('restore: 10,000-entry map stays fast', () => {
  const map = {};
  for (let i = 1; i <= 10000; i++) map['[EMAIL_' + i + ']'] = 'u' + i + '@x.it';
  setMap(map);
  const t0 = Date.now();
  const out = restore('lorem ipsum dolor sit amet '.repeat(2500) + '[EMAIL_9999] EMAIL_42');
  const ms = Date.now() - t0;
  eq(out.endsWith('u9999@x.it u42@x.it'), true, 'restored tail');
  if (ms > 2000) throw new Error('took ' + ms + ' ms');
});

// --- earlier behaviour kept ---

test('same value same placeholder (TC-TXT-013)', () => eq(censor('a@test.com and a@test.com'), '[EMAIL_1] and [EMAIL_1]'));
test('mixed types (TC-TXT-015)', () => eq(
  censor('RSSMRA85M01H501Z mario@rossi.it IT60X0542811101000000123456 04598600403 4111111111111111'),
  '[CF_1] [EMAIL_1] [IBAN_1] [VAT_IT_1] [VISA_1]'));
test('custom pattern that can match empty does not hang', () => {
  run('addCustomPattern("EMPTYTEST", "x*", "", "#555555", false)');
  eq(censor('ab xx cd'), 'ab [EMPTYTEST_1] cd');
  run('removeCustomPattern("EMPTYTEST")');
});

// --- tolerant restore ---

test('restore: exact placeholder', () => {
  setMap({ '[EMAIL_1]': 'support@example.com' });
  eq(restore('Thanks [EMAIL_1].'), 'Thanks support@example.com.');
});
test('restore: brackets dropped, spaces kept', () => {
  setMap({ '[FULLNAME_1]': 'Mario Rossi' });
  eq(restore('Il FULLNAME_1 ha firmato.'), 'Il Mario Rossi ha firmato.');
});
test('restore: tab column kept', () => {
  setMap({ '[FULLNAME_1]': 'Mario Rossi' });
  eq(restore('c1\tFULLNAME_1\tc3'), 'c1\tMario Rossi\tc3');
});
test('restore: line break kept', () => {
  setMap({ '[FULLNAME_1]': 'Mario Rossi' });
  eq(restore('r\nFULLNAME_1\nr'), 'r\nMario Rossi\nr');
});
test('restore: spaces inside the brackets', () => {
  setMap({ '[CF_1]': 'RSSMRA85M01H501Q' });
  eq(restore('cf [ CF_1 ] ok'), 'cf RSSMRA85M01H501Q ok');
});
test('restore: markdown bold kept', () => {
  setMap({ '[CF_1]': 'RSSMRA85M01H501Q' });
  eq(restore('**[CF_1]** e **CF_1**'), '**RSSMRA85M01H501Q** e **RSSMRA85M01H501Q**');
});
test('restore: invented index stays unresolved', () => {
  setMap({ '[CF_1]': 'RSSMRA85M01H501Q' });
  eq(restore('vedi [CF_12] e CF_12'), 'vedi [CF_12] e CF_12');
});
test('restore: glued to an ASCII letter stays', () => {
  setMap({ '[CF_1]': 'X' });
  eq(restore('ilCF_1 resta'), 'ilCF_1 resta');
});
test('restore: glued to an accented letter stays', () => {
  setMap({ '[CF_1]': 'X' });
  eq(restore('il codice CF_1è già'), 'il codice CF_1è già');
});
test('restore: CF_1 inside CF_10 untouched', () => {
  setMap({ '[CF_1]': 'A', '[CF_10]': 'B' });
  eq(restore('[CF_1] [CF_10] CF_10 CF_1'), 'A B B A');
});
test('restore: a value containing another placeholder name is not replaced again', () => {
  setMap({ '[ORG_1]': 'Studio CF_2 & Partners', '[CF_2]': 'RSSMRA85M01H501Q' });
  eq(restore('Rivolgersi a ORG_1.'), 'Rivolgersi a Studio CF_2 & Partners.');
});
test('restore: placeholder type with a hyphen (imported map)', () => {
  setMap({ '[MY-TYPE_1]': 'secret' });
  eq(restore('x [MY-TYPE_1] MY-TYPE_1'), 'x secret secret');
});
test('restore: imported name with a space inside the brackets', () => {
  setMap({ '[ CF_1]': 'A', '[CF_1]': 'B' });
  eq(restore('see [ CF_1] and [CF_1]'), 'see A and B');
});
test('restore: unrelated bracketed text and words untouched', () => {
  setMap({ '[CF_1]': 'A' });
  eq(restore('[link](url) and [note] CF'), '[link](url) and [note] CF');
});
test('restore: empty map returns the text (TC-RST-004)', () => eq(restore('Hello [EMAIL_1].'), 'Hello [EMAIL_1].'));
test('restore: round trip', () => {
  const text = 'Mario 3351234567, IBAN IT60 X054 2811 1010 0000 0123 456, mail m@x.it';
  const censored = censor(text);
  eq(restore(censored), text);
});

// --- map export ---
test('map csv: header, table order, quoting', () => {
  setMap({ '[EMAIL_2]': 'b@x.it', '[FULLNAME_1]': 'Rossi, "Mario"', '[EMAIL_1]': 'a@x.it', '[VISA_1]': '4111111111111111' });
  eq(run('exportMapAsCsv()'),
    'Placeholder,Type,Original Value\r\n' +
    '[VISA_1],VISA,4111111111111111\r\n' +
    '[EMAIL_1],EMAIL,a@x.it\r\n' +
    '[EMAIL_2],EMAIL,b@x.it\r\n' +
    '[FULLNAME_1],FULLNAME,"Rossi, ""Mario"""');
});
test('map csv: empty map gives the header only', () => eq(run('exportMapAsCsv()'), 'Placeholder,Type,Original Value'));
test('map values: one type, one per line, by index', () => {
  setMap({ '[EMAIL_10]': 'c@x.it', '[EMAIL_2]': 'b@x.it', '[VISA_1]': '4111111111111111', '[EMAIL_1]': 'a@x.it' });
  eq(run("originalValuesOfType('EMAIL')"), 'a@x.it\nb@x.it\nc@x.it');
  eq(run("originalValuesOfType('VISA')"), '4111111111111111');
  eq(run("originalValuesOfType('IBAN')"), '');
});

// --- formatted text (Word, e-mail) ---
// Node has no DOMParser: the tree builder reads any object with nodeType, nodeName,
// nodeValue, childNodes and getAttribute, so the inputs are built by hand.

run(`
  function T(s) { return { nodeType: 3, nodeValue: s, childNodes: [] }; }
  function C(s) { return { nodeType: 8, nodeValue: s, childNodes: [] }; }
  function E(tag, attrs, ...kids) {
    attrs = attrs || {};
    return { nodeType: 1, nodeName: tag.toUpperCase(), childNodes: kids.map(k => typeof k === 'string' ? T(k) : k),
      getAttribute: n => (n in attrs ? attrs[n] : null) };
  }
  function wrapRoot(root) { return { childNodes: [root] }; }
  function html(root, mode) { return serializeTree(rebuildTree(wrapRoot(root), mode || 'censor')); }
  function redactHtml(root) { const t = rebuildTree(wrapRoot(root), 'censor'); const r = censorTree(t); return { html: serializeTree(r.tree), text: r.text, clean: r.clean }; }
  function restoreHtml(root) { const t = rebuildTree(wrapRoot(root), 'restore'); const r = restoreTree(t); return { html: serializeTree(r.tree, true), text: r.text, page: serializeTree(r.tree) }; }
`);
const segs = (arr, fixed) => JSON.parse(run('JSON.stringify(censorSegments(' + JSON.stringify(arr) + (fixed ? ',' + JSON.stringify(fixed) : '') + '))'));
const rsegs = arr => JSON.parse(run('JSON.stringify(restoreSegments(' + JSON.stringify(arr) + '))'));
const R = code => JSON.parse(run('JSON.stringify(' + code + ')'));

test('segments: same result as censorText on the joined text, for every split', () => {
  const text = 'Mail mario.rossi@example.com, IBAN IT60 X054 2811 1010 0000 0123 456, tel +39 335 123 4567 ok';
  reset();
  const expected = censor(text);
  for (const cuts of [[5], [9, 14, 20], [30, 31, 40, 41, 52], [3, 17, 33, 60, 75, 88]]) {
    reset();
    const parts = [];
    let prev = 0;
    for (const c of cuts) { parts.push(text.slice(prev, c)); prev = c; }
    parts.push(text.slice(prev));
    eq(segs(parts).join(''), expected, 'cuts ' + cuts.join(','));
  }
});
test('segments: email split across bold and plain', () => {
  const out = segs(['john', '@example.com is here']);
  eq(out[0], '', 'placeholder goes to the piece holding most of the value');
  eq(out[1], '[EMAIL_1] is here');
});
test('segments: IBAN split across four Word runs', () => {
  const out = segs(['IBAN IT60 X0', '54 2811 10', '10 0000 01', '23 456 end']);
  eq(out.join(''), 'IBAN [IBAN_1] end');
  eq(out[1], '[IBAN_1]');
});
test('segments: same value twice gets the same placeholder, numbered in reading order', () => {
  eq(segs(['a@x.it ', 'b@x.it ', 'a@x.it']).join(''), '[EMAIL_1] [EMAIL_2] [EMAIL_1]');
});
test('segments: overlap union across pieces', () => {
  reset();
  const expected = censor('€ 50 335 123 4567 fine');
  reset();
  eq(segs(['€ 50 3', '35 123 45', '67 fine']).join(''), expected);
});
test('segments: fixed separators are never changed', () => {
  const out = segs(['tel', '\t', '+39 335 123 4567'], [false, true, false]);
  eq(out[1], '\t');
  eq(out[2], '[PHONE_IT_MOBILE_1]');
});
test('restore segments: placeholder split by formatting', () => {
  setMap({ '[EMAIL_1]': 'a@x.it' });
  eq(rsegs(['[', 'EMAIL_1', ']']).join(''), 'a@x.it');
  eq(rsegs(['see [EMAIL', '_1] now']).join(''), 'see a@x.it now');
  eq(rsegs(['EMAIL_1']).join(''), 'a@x.it');
  eq(rsegs(['[EMAIL_12]']).join(''), '[EMAIL_12]', 'unknown index kept');
});
test('restore segments: round trip gives the original text back', () => {
  const parts = ['Scrivi a mario', '.rossi@example.com o chiama ', '+39 335 ', '123 4567.'];
  const red = segs(parts);
  eq(rsegs(red).join(''), parts.join(''));
});
test('restoreText unchanged after the refactor', () => {
  setMap({ '[CF_1]': 'RSSMRA85M01H501Q' });
  eq(restore('**[CF_1]** e CF_1 e [ CF_1 ] e CF_12'), '**RSSMRA85M01H501Q** e RSSMRA85M01H501Q e RSSMRA85M01H501Q e CF_12');
});
test('tree: dangerous and hidden content dropped', () => {
  const h = run(`html(E('body', null,
    E('style', null, 'p{color:red}'), E('script', null, 'alert(1)'), C('[if gte mso 9]><xml>x</xml><![endif]'),
    E('p', { class: 'MsoNormal', title: 'secret', 'data-x': '1', onclick: 'x()' }, E('b', null, 'Bold'), ' ',
      E('img', { src: 'data:image/png;base64,AAA', alt: 'mario@x.it' }), E('o:p', null, ' ')),
    E('p', { style: 'display:none' }, 'hidden a@x.it'),
    E('span', { style: 'mso-hide:all' }, 'msohidden'),
    E('p', { hidden: '' }, 'h2')))`);
  eq(h, '<p><strong>Bold</strong> </p>');
});
test('tree: Word comments and deleted text dropped, inserted text kept', () => {
  const h = run(`html(E('div', null, E('p', null, 'Testo ', E('ins', null, 'nuovo'), E('del', null, 'vecchio'),
    E('span', { class: 'MsoCommentReference' }, 'MR')), E('div', { style: 'mso-element:comment-list' }, 'Mario Rossi: nota')))`);
  eq(h, '<div><p>Testo nuovo</p></div>');
});
test('tree: links lose their address when redacting', () => {
  const r = R(`redactHtml(E('p', null, 'Write ', E('a', { href: 'mailto:mario@x.it' }, 'here'), ' or ',
    E('a', { href: 'https://eur01.safelinks.protection.outlook.com/?url=x&data=mario%40x.it' }, 'link')))`);
  eq(r.html, '<p>Write here or link</p>');
  eq(r.html.includes('mario'), false);
});
test('tree: email split across bold redacted, formatting kept', () => {
  const r = R(`redactHtml(E('p', null, 'Mail: ', E('b', null, 'mario'), '.rossi@example.com', E('i', null, ' thanks')))`);
  eq(r.html, '<p>Mail: [EMAIL_1]<em> thanks</em></p>');
  eq(r.clean, true);
  eq(mapped('[EMAIL_1]'), 'mario.rossi@example.com');
});
test('tree: table cells do not merge, plain text has tabs', () => {
  const r = R(`redactHtml(E('table', null, E('tbody', null, '\\n ',
    E('tr', null, E('td', null, 'Nome'), E('td', null, 'Tel')),
    E('tr', null, E('td', { colspan: '2', style: 'background:#ff0' }, '+39 335 123 4567')))))`);
  eq(r.html, '<table><tbody><tr><td>Nome</td><td>Tel</td></tr><tr><td colspan="2" style="background-color:#ff0">[PHONE_IT_MOBILE_1]</td></tr></tbody></table>');
  eq(r.text, 'Nome\tTel\n[PHONE_IT_MOBILE_1]');
});
test('tree: paragraphs inside table cells stay on the row', () => {
  const r = R(`redactHtml(E('table', null, E('tr', null, E('td', null, E('p', null, 'Telefono')), E('td', null, E('p', null, 'uno'), E('p', null, 'due')))))`);
  eq(r.text, 'Telefono\tuno\ndue');
});
test('tree: Word hand-made list bullet (mso-list:Ignore) dropped', () => {
  eq(run(`html(E('p', { class: 'MsoListParagraph', style: 'mso-list:l0 level1 lfo1' }, E('span', { style: 'mso-list:Ignore' }, '·', E('span', null, '\\u00A0\\u00A0 ')), 'Primo punto'))`),
    '<p>Primo punto</p>');
});
test('tree: lists become markers in the plain text', () => {
  const r = R(`redactHtml(E('div', null, E('ul', null, E('li', null, 'uno'), E('li', null, 'due')), E('ol', { start: '3' }, E('li', null, 'tre'))))`);
  eq(r.text, '- uno\n- due\n3. tre');
  eq(r.html, '<div><ul><li>uno</li><li>due</li></ul><ol start="3"><li>tre</li></ol></div>');
});
test('tree: Google Docs normal-weight <b> wrapper is not bold', () => {
  eq(run(`html(E('b', { style: 'font-weight:normal', id: 'docs-internal-guid-1' }, E('span', { style: 'font-weight:700' }, 'Bold'), ' plain'))`),
    '<strong>Bold</strong> plain');
});
test('tree: zero-width characters inside an email removed', () => {
  const r = R(`redactHtml(E('p', null, 'mario\\u200B.rossi@exa\\u00ADmple.com'))`);
  eq(r.html, '<p>[EMAIL_1]</p>');
});
test('tree: non-breaking spaces count as spaces for the patterns', () => {
  const r = R(`redactHtml(E('p', null, 'Tel +39\\u00A0335\\u00A0123\\u00A04567'))`);
  eq(r.html, '<p>Tel [PHONE_IT_MOBILE_1]</p>');
});
test('tree: text escaped in the output', () => {
  eq(run(`html(E('p', null, '<script>alert(1)</script> & "q"'))`), '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;</p>');
});
test('tree: plain Word paragraphs are not formatting', () => {
  eq(run(`treeHasFormatting(rebuildTree(E('body', null, E('p', { class: 'MsoNormal' }, 'uno'), E('p', null, 'due')), 'censor'))`), false);
  eq(run(`treeHasFormatting(rebuildTree(E('body', null, E('p', null, 'uno ', E('b', null, 'due'))), 'censor'))`), true);
});
test('sanitizeStyle: keeps colour and alignment, drops the rest', () => {
  eq(run(`sanitizeStyle('color:#C00000;mso-bidi-font-weight:bold;font-family:Calibri;text-align:center').css`), 'color:#c00000;text-align:center');
  eq(run(`sanitizeStyle('background:url(http://evil/x.png)').css`), '');
  eq(run(`sanitizeStyle('color:expression(alert(1))').css`), '');
  eq(run(`sanitizeStyle('color:windowtext;background:white').css`), '');
  eq(run(`sanitizeStyle('font-weight:bold').bold`), true);
  eq(run(`sanitizeStyle('font-size:0pt').hidden`), true);
});
test('safeHref: only http(s) and mailto', () => {
  eq(run(`safeHref('https://example.com')`), 'https://example.com');
  eq(run(`safeHref('MAILTO:a@x.it')`), 'MAILTO:a@x.it');
  eq(run(`safeHref('javascript:alert(1)')`), '');
  eq(run(`safeHref(' java\\nscript:alert(1)')`), '');
  eq(run(`safeHref('data:text/html,x')`), '');
  eq(run(`safeHref('file:///c:/x')`), '');
});
test('restore tree: placeholder wrapped or split by formatting, link restored', () => {
  setMap({ '[EMAIL_1]': 'mario@x.it', '[URL_1]': 'https://rossi.it/a' });
  const r = R(`restoreHtml(E('div', null, E('p', null, 'Contatto: [', E('strong', null, 'EMAIL_1'), ']'),
    E('p', null, E('a', { href: 'mailto:%5BEMAIL_1%5D' }, 'scrivi'), ' e ', E('a', { href: '[URL_1]' }, 'sito'), ' e ',
      E('a', { href: 'javascript:alert(1)' }, 'no'))))`);
  eq(r.html, '<div><p>Contatto: <strong>mario@x.it</strong></p><p><a href="mailto:mario@x.it">scrivi</a> e <a href="https://rossi.it/a">sito</a> e <a>no</a></p></div>');
});
test('restore tree: placeholder inside a link address is restored', () => {
  setMap({ '[URL_1]': 'https://rossi.it/a' });
  const r = R(`restoreHtml(E('p', null, E('a', { href: 'https://x.it/?q=[URL_1]' }, 'l')))`);
  eq(r.html, '<p><a href="https://x.it/?q=https://rossi.it/a">l</a></p>');
});
test('censorTree: nothing left for the patterns in the output', () => {
  const r = R(`redactHtml(E('div', null, E('h1', null, 'Mario ', E('span', { style: 'color:red' }, 'RSSMRA85M01H501Q')),
    E('p', null, 'IBAN ', E('b', null, 'IT60 X054'), ' 2811 1010 0000 0123 456'),
    E('table', null, E('tr', null, E('td', null, '4111 1111'), E('td', null, ' 1111 1111')))))`);
  eq(r.clean, true);
  eq(run('findAllMatches(' + JSON.stringify(r.text) + ').length'), 0);
  eq(/RSSMRA|IT60|X054/.test(r.html), false, 'html clean');
});

test('review P1: spaces across nodes collapse, so a split card or phone is still found', () => {
  let r = R(`redactHtml(E('p', null, 'Carta: ', E('b', null, '4111 '), '\\n', E('b', null, '1111 1111 1111')))`);
  eq(/4111|1111/.test(r.html + r.text), false, 'card in clear: ' + r.html);
  r = R(`redactHtml(E('p', null, 'Tel: ', E('span', { style: 'color:red' }, '335 '), C(' x '), E('span', { style: 'color:red' }, ' 123 4567')))`);
  eq(/335|4567/.test(r.html + r.text), false, 'phone in clear: ' + r.html);
});
test('review P2: a block followed by text in the same cell keeps a separator', () => {
  let r = R(`redactHtml(E('table', null, E('tr', null, E('td', null, E('p', null, 'CF'), 'RSSMRA85M01H501Q'))))`);
  eq(r.text, 'CF\n[CF_1]');
  r = R(`redactHtml(E('table', null, E('tr', null, E('td', null, E('div', null, 'Carta'), '4111111111111111'))))`);
  eq(/4111/.test(r.html), false, 'card in clear');
  r = R(`redactHtml(E('table', null, E('tr', null, E('td', null, E('ul', null, E('li', null, 'uno'))), E('td', null, 'due'))))`);
  eq(r.text, '- uno\tdue');
});
test('review P3: amount with non-breaking thousands separators stays whole', () => {
  const r = R(`redactHtml(E('p', null, 'Totale: ', E('b', null, '€\\u00A01\\u00A0250\\u00A0000,00')))`);
  eq(r.html, '<p>Totale: <strong>[AMOUNT_1]</strong></p>');
});
test('review 2 N1: a space next to a non-breaking space across nodes does not hide a card', () => {
  const r = R(`redactHtml(E('p', null, E('b', null, '4111\\u00A0'), ' ', E('b', null, '1111 1111 1111')))`);
  eq(/4111|1111/.test(r.html + r.text), false, 'card in clear: ' + r.html);
});
test('review 2 P3: amounts grouped with narrow or thin spaces stay whole', () => {
  for (const a of ['€\\u202F1\\u202F250\\u202F000,00', '1\\u202F250\\u202F000,00\\u202F€', '€ 1\\u2009250\\u2009000,00']) {
    reset();
    const r = R("redactHtml(E('p', null, 'Totale ', E('b', null, '" + a + "')))");
    eq(r.html, '<p>Totale <strong>[AMOUNT_1]</strong></p>', a);
  }
  eq(censor('Totale € 1\u2009250\u2009000,00'), 'Totale [AMOUNT_1]', 'plain text too');
});
test('review 2 N7: a table nested in a cell stays on the row', () => {
  const r = R(`redactHtml(E('table', null, E('tr', null, E('td', null, 'A', E('table', null, E('tr', null, E('td', null, 'X'), E('td', null, 'Y')))), E('td', null, 'B'))))`);
  eq(r.text, 'A\nX\tY\tB');
});
test('review 2 N1: a URL around a known placeholder does not hide the values after it', () => {
  setMap({ '[EMAIL_1]': 'mario@x.it' });
  let r = R(`redactHtml(E('p', null, 'Vedi https://privato.it/u/[EMAIL_1]?cf=RSSMRA85M01H501Q'))`);
  eq(/RSSMRA|privato/.test(r.html), false, 'in clear: ' + r.html);
  eq(r.html.includes('[EMAIL_1]'), true, 'placeholder kept');
  run(`addCustomPattern('REF', 'ref:[^.]+', 'i', '#555555', false)`);
  try {
    r = R(`redactHtml(E('p', null, 'ref: [EMAIL_1] cf RSSMRA85M01H501Q.'))`);
    eq(/RSSMRA/.test(r.html), false, 'in clear: ' + r.html);
  } finally {
    run(`removeCustomPattern('REF')`);
  }
});
test('review 2 N2: values with narrow or no-break spaces are redacted whole', () => {
  for (const v of ['IT60 X054 2811 1010\\u202F0000\\u202F0123\\u202F456', 'DE89 3704 0044\\u202F0532\\u202F0130\\u202F00',
    '+39 335 123 45\\u00A067', '0039 335 123\\u00A04567']) {
    reset();
    const r = R("redactHtml(E('p', null, 'X: " + v + " fine'))");
    eq(/\d{2}/.test(r.html.replace(/\[[A-Z_]+_\d+\]/g, '')), false, v + ' -> ' + r.html);
  }
});
test('review 2 N7a: numbering follows reading order across both readings', () => {
  let r = R(`redactHtml(E('p', null, 'Tel 1: +39\\u00A0335\\u00A0123\\u00A04567 — Tel 2: +39 338 987 6543'))`);
  eq(r.html, '<p>Tel 1: [PHONE_IT_MOBILE_1] — Tel 2: [PHONE_IT_MOBILE_2]</p>');
  reset();
  r = R(`redactHtml(E('p', null, 'C1: 4111\\u20091111\\u20091111\\u20091111 — C2: 4222 2222 2222 2222'))`);
  eq(r.html, '<p>C1: [VISA_1] — C2: [VISA_2]</p>');
});
test('review 2 N4: links and inline elements shown as blocks keep their lines', () => {
  let r = R(`redactHtml(E('div', null, E('a', { href: 'https://x.it', style: 'display:block' }, 'CF'), E('a', { href: 'https://x.it', style: 'display:block' }, 'RSSMRA85M01H501Q')))`);
  eq(r.text, 'CF\n[CF_1]');
  setMap({ '[CF_1]': 'RSSMRA85M01H501Q', '[CF_2]': 'VRDLGI80A01F205X' });
  const rr = R(`restoreHtml(E('div', null, E('a', { href: 'https://x.it', style: 'display:block' }, 'CF_1'), E('a', { href: 'https://x.it', style: 'display:block' }, 'CF_2')))`);
  eq(rr.text, 'RSSMRA85M01H501Q\nVRDLGI80A01F205X');
  eq(run(`html(E('div', null, E('b', { style: 'display:block' }, 'Titolo'), E('em', { style: 'display:block' }, 'Nota')))`),
    '<div><div><strong>Titolo</strong></div><div><em>Nota</em></div></div>');
});
test('review 2 N5: plain redaction reads typographic spaces and strips invisible characters', () => {
  eq(run(`censorSegments(['Tel +39\\u202F335\\u202F123\\u202F4567'])[0]`), 'Tel [PHONE_IT_MOBILE_1]');
});
test('review 2 N6: more invisible colours, preheaders and U+061C', () => {
  eq(run(`html(E('p', null, 'Ok ', E('span', { style: 'color: rgb(0, 0, 0, 0)' }, 'a'), E('span', { style: 'color: rgb(0 0 0 / 0)' }, 'b'),
    E('span', { style: 'color: hsla(0,0%,0%,0)' }, 'c'), E('div', { style: 'width:0;overflow:hidden' }, 'W0'),
    E('div', { style: 'height:1px;overflow:hidden' }, 'H1'), E('div', { style: 'max-height:0;overflow-y:hidden' }, 'OY')))`), '<p>Ok </p>');
  eq(run(`treeHasFormatting(rebuildTree(wrapRoot(E('span', { style: 'background-color: rgb(255, 255, 255, 0)' }, 'testo')), 'censor'))`), false);
  const r = R(`redactHtml(E('p', null, 'mario\\u061C@firma.de'))`);
  eq(r.html, '<p>[EMAIL_1]</p>');
  eq(run(`sanitizeStyle('color: rgb(200, 0, 0)').css`), 'color:rgb(200,0,0)');
});
test('review 2 N7b: placeholder link addresses with spaces restored; other encoded brackets untouched', () => {
  setMap({ '[EMAIL_1]': 'mario@x.it', '[URL_1]': 'https://rossi.it' });
  const r = R(`restoreHtml(E('p', null, E('a', { href: 'mailto:[ EMAIL_1 ]' }, 'a'), E('a', { href: '[ URL_1 ]' }, 'b'),
    E('a', { href: '%5B%20URL_1%20%5D' }, 'c'), E('a', { href: 'https://example.com/search?filter%5B0%5D=ok' }, 'd')))`);
  eq(r.html, '<p><a href="mailto:mario@x.it">a</a><a href="https://rossi.it">b</a><a href="https://rossi.it">c</a><a href="https://example.com/search?filter%5B0%5D=ok">d</a></p>');
});
test('review 3 T2: IBAN with narrow no-break spaces redacted whole, also in plain text and CSV', () => {
  eq(censor('IBAN IT60 X054 2811 1010\u202F0000\u202F0123\u202F456 fine'), 'IBAN [IBAN_1] fine');
  reset();
  eq(censor('IBAN IT60 X054 2811 1010\n0000 0123 456 end'), 'IBAN [IBAN_1] end', 'one line break still allowed');
});
test('review 3 T3: a placeholder link address is kept before the map is imported', () => {
  eq(run(`html(E('p', null, E('a', { href: '[URL_1]' }, 'sito'), E('a', { href: '%5B%20MY-TYPE_2%20%5D' }, 'x'), E('a', { href: '[foo]' }, 'y')), 'restore')`),
    '<p><a href="[URL_1]" target="_blank" rel="noopener noreferrer">sito</a><a href="[ MY-TYPE_2 ]" target="_blank" rel="noopener noreferrer">x</a><a>y</a></p>');
  setMap({ '[URL_1]': 'https://rossi.it' });
  const r = R(`restoreHtml(E('p', null, E('a', { href: '[URL_1]' }, 'sito'), E('a', { href: '[URL_9]' }, 'z')))`);
  eq(r.html, '<p><a href="https://rossi.it">sito</a><a>z</a></p>');
});
test('review 3 T4: runs of ordinary spaces in plain text are left as they are', () => {
  eq(run(`censorSegments(['Cod 06        1234567'])[0]`), 'Cod 06        1234567');
  eq(run(`censorSegments(['AB      123      CD'])[0]`), 'AB      123      CD');
  eq(run(`censorSegments(['Carta 4111\u00A0 1111 1111 1111'])[0]`), 'Carta [VISA_1]');
});
test('review 3 T1: transparent font, deleted text and Word comments count as dropped hidden text', () => {
  for (const code of [`E('font', { color: 'transparent' }, 'Segreto')`, `E('del', null, 'Cancellato')`, `E('div', { class: 'msocomtxt' }, 'Commento')`]) {
    run('richDropped = 0');
    run(`rebuildTree(wrapRoot(E('div', null, E('p', null, 'Ok'), ${code})), 'censor')`);
    eq(run('richDropped') > 0, true, code);
  }
});
test('review P4: bidirectional marks and typographic spaces do not hide a value', () => {
  let r = R(`redactHtml(E('p', null, 'Contatto: ', E('b', null, 'mario\\u200E@firma.de')))`);
  eq(r.html, '<p>Contatto: <strong>[EMAIL_1]</strong></p>');
  r = R(`redactHtml(E('p', null, 'Tel ', E('b', null, '+39\\u202F335\\u202F123\\u202F4567')))`);
  eq(/335|4567/.test(r.html), false, 'phone in clear: ' + r.html);
  r = R(`redactHtml(E('p', null, E('b', null, '4111\\u20091111\\u20091111\\u20091111')))`);
  eq(/4111/.test(r.html), false, 'card in clear: ' + r.html);
});
test('review P5: transparent, zero-opacity and preheader text dropped; display:block keeps lines apart', () => {
  eq(run(`html(E('p', null, 'Ok ', E('span', { style: 'color:transparent' }, 'Mario Rossi'), E('span', { style: 'color:rgba(0, 0, 0, 0)' }, 'x'), E('span', { style: 'opacity:0' }, 'y'), E('span', { style: 'font-size:0cm' }, 'z'), E('span', { style: 'font-size:1px' }, 'w'), E('div', { style: 'max-height:0;overflow:hidden' }, 'preheader'), E('font', { color: 'transparent' }, 'f')))`), '<p>Ok </p>');
  const r = R(`redactHtml(E('div', null, E('span', { style: 'display:block' }, 'CF'), E('span', { style: 'display:block' }, 'RSSMRA85M01H501Q')))`);
  eq(r.text, 'CF\n[CF_1]');
  eq(run(`html(E('fieldset', null, E('legend', null, 'Carta'), 'x'))`), '<div><div>Carta</div>x</div>');
  eq(run(`html(E('p', null, 'a', E('noembed', null, 'secret'), E('noframes', null, 'secret')))`), '<p>a</p>');
});
test('review C1: a custom pattern never rewrites its own placeholder; a failed redaction leaves the map as it was', () => {
  run(`addCustomPattern('CODE', 'code', 'i', '#555555', false)`);
  try {
    const r = R(`redactHtml(E('p', null, 'Vedi ', E('b', null, 'code'), ' qui'))`);
    eq(r.html, '<p>Vedi <strong>[CODE_1]</strong> qui</p>');
    eq(r.clean, true);
    eq(run('session.reverse.size'), 1, 'map size');
  } finally {
    run(`removeCustomPattern('CODE')`);
  }
});
test('review C2: link addresses keep their encoding and spaces; placeholders with a hyphen restored', () => {
  setMap({ '[EMAIL_1]': 'mario@x.it', '[MY-TYPE_1]': 'https://rossi.it' });
  const r = R(`restoreHtml(E('p', null, E('a', { href: 'https://example.com/q?a=1%262&s=Hello%20World' }, 'l'), ' ',
    E('a', { href: 'mailto:[EMAIL_1]?subject=Ciao%20Mario' }, 'm'), ' ', E('a', { href: '[MY-TYPE_1]' }, 's')))`);
  eq(r.html, '<p><a href="https://example.com/q?a=1%262&amp;s=Hello%20World">l</a> <a href="mailto:mario@x.it?subject=Ciao%20Mario">m</a> <a href="https://rossi.it">s</a></p>');
  eq(run(`safeHref('https://x.it/a b')`), 'https://x.it/a%20b');
});
test('review C3: bold on a table goes nowhere invalid', () => {
  eq(run(`html(E('table', { style: 'font-weight:bold' }, E('tr', null, E('td', null, 'Mario'))))`), '<table><tr><td>Mario</td></tr></table>');
});
test('review S1: links in the page open in a new tab, not in the copy', () => {
  setMap({ '[URL_1]': 'https://rossi.it' });
  const r = R(`restoreHtml(E('p', null, E('a', { href: '[URL_1]' }, 's')))`);
  eq(r.page, '<p><a href="https://rossi.it" target="_blank" rel="noopener noreferrer">s</a></p>');
  eq(r.html, '<p><a href="https://rossi.it">s</a></p>');
});
test('review D1: black text on white and left alignment are not formatting', () => {
  eq(run(`treeHasFormatting(rebuildTree(wrapRoot(E('span', { style: 'color: rgb(0, 0, 0); background-color: rgb(255, 255, 255); text-align: left' }, 'testo')), 'censor'))`), false);
  eq(run(`treeHasFormatting(rebuildTree(wrapRoot(E('span', { style: 'color: rgb(32, 33, 36)' }, 'testo')), 'censor'))`), false);
  eq(run(`treeHasFormatting(rebuildTree(wrapRoot(E('span', { style: 'background-color:#ff0' }, 'testo')), 'censor'))`), true);
});

if (failures.length) {
  console.error(failures.join('\n'));
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${passed} passed`);
