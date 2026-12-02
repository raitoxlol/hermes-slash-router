import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
const source = (await readFile(new URL('../desktop/plugin.js', import.meta.url), 'utf8')).replace(/^import .*\n/gm, '')
const { createHandler, default: desktopPlugin } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const catalog = { pairs: [['/model', 'Select model'], ['/reasoning', 'Thinking effort'], ['/help', 'Help']], canon: { '/model': '/model', '/reasoning': '/reasoning', '/help': '/help' } }
function setup(cat = catalog, response = { target: 'model', confidence: .99, source: 'jev' }) {
  const storage = new Map(), calls = [], notices = [], prompts = []
  let profile = 'max'
  const ctx = { storage: { get: (k, fallback) => storage.get(k) ?? fallback, set: (k, v) => storage.set(k, v) }, rest: async (...args) => { calls.push(args); if (typeof response === 'function') return response(...args); if (response instanceof Error) throw response; return response } }
  const api = { state: { profile: { get: () => profile } }, request: async () => cat, notify: n => notices.push(n) }
  return { handler: createHandler(ctx, api, p => prompts.push(p)), ctx, api, calls, storage, notices, prompts, setProfile: p => { profile = p } }
}
test('Jev resolves a transposed typo and preserves arguments, spacing and attachments', async () => {
  const s = setup(), attachments = [{ id: 'x' }]
  const out = await s.handler({ text: ' /modle  provider/model\n', attachments })
  assert.equal(out.text, ' /model  provider/model\n'); assert.equal(out.attachments, attachments)
  assert.equal(s.calls.length, 1)
  assert.equal(s.calls[0][1].body.token, 'modle')
})
test('desktop plugin remains opt-in until the user enables it', () => {
  assert.equal(desktopPlugin.defaultEnabled, false)
})
test('Jev interprets reasoning and effort in either catalog direction', async () => {
  const forward = setup(catalog, () => ({ target: 'reasoning', confidence: .99 }))
  assert.equal((await forward.handler({ text: '/effort high' })).text, '/reasoning high')
  assert.equal(forward.calls[0][1].body.token, 'effort')
  const reverseCatalog = { pairs: [['/effort', 'Thinking effort']], canon: { '/effort': '/effort' } }
  const reverse = setup(reverseCatalog, () => ({ target: 'effort', confidence: .99 }))
  assert.equal((await reverse.handler({ text: '/reasoning low' })).text, '/effort low')
  assert.equal(reverse.calls[0][1].body.token, 'reasoning')
  const typo = setup(catalog, () => ({ target: 'reasoning', confidence: .99 }))
  assert.equal((await typo.handler({ text: '/effrot high' })).text, '/reasoning high')
  assert.equal(typo.calls[0][1].body.token, 'effrot')
})
test('real commands, native aliases and prose bypass routing', async () => {
  const s = setup({ ...catalog, canon: { ...catalog.canon, '/effort': '/reasoning' } })
  for (const text of ['/model gpt', '/effort high', 'hello /modle', '//comment']) assert.equal((await s.handler({ text })).text, text)
  assert.equal(s.calls.length, 0)
})
test('a saved Jev choice is only a reminder; every lookup gets a fresh decision', async () => {
  let response = { target: 'model', confidence: .99, source: 'jev' }
  const s = setup(catalog, () => response)
  assert.equal((await s.handler({ text: '/brainpicker secret-argument' })).text, '/model secret-argument')
  assert.equal(s.calls[0][1].body.token, 'brainpicker')
  assert.ok(!JSON.stringify(s.calls).includes('secret-argument'))
  const again = createHandler(s.ctx, s.api)
  response = { target: 'reasoning', confidence: .96, source: 'jev' }
  assert.equal((await again({ text: '/brainpicker other' })).text, '/reasoning other')
  assert.equal(s.calls.length, 2)
  assert.deepEqual(s.calls[1][1].body.prior_route, { target: 'model', confidence: .99, origin: 'jev' })
  assert.ok(!JSON.stringify([...s.storage]).includes('secret-argument'))
  assert.equal(s.storage.get('history').at(-1).source, 'jev')
})
test('a saved Jev choice is not used when the fresh check abstains', async () => {
  let response = { target: 'model', confidence: .99, source: 'jev' }
  const s = setup(catalog, () => response)
  assert.equal((await s.handler({ text: '/mdl' })).text, '/model')
  response = { target: null, confidence: .5 }
  assert.equal(await s.handler({ text: '/mdl' }), null)
  assert.equal(s.calls.length, 2)
  assert.deepEqual(s.calls[1][1].body.prior_route, { target: 'model', confidence: .99, origin: 'jev' })
  assert.equal(s.prompts.at(-1).token, 'mdl')
})
test('profile and catalog changes invalidate learned mappings', async () => {
  const cat = structuredClone(catalog), s = setup(cat)
  await s.handler({ text: '/brainpicker' }); s.setProfile('other'); await s.handler({ text: '/brainpicker' })
  cat.pairs.push(['/new', 'New session']); await s.handler({ text: '/brainpicker' })
  assert.equal(s.calls.length, 3)
})
test('low confidence, missing/unknown choices, malformed answers and outages preserve draft', async () => {
  for (const response of [{ target: 'model', confidence: .84 }, { target: 'delete', confidence: 1 }, { target: null, confidence: 1 }, { target: 'model' }, new Error('offline')]) {
    const s = setup(catalog, response)
    assert.equal(await s.handler({ text: '/somethingelse' }), null)
    assert.equal(s.storage.size, 0)
  }
})
test('Jev selection at the 0.85 confidence floor is accepted', async () => {
  const s = setup(catalog, { target: 'model', confidence: .85 })
  assert.equal((await s.handler({ text: '/mdl' })).text, '/model')
})
test('unavailable desktop commands cannot be selected', async () => {
  const s = setup({ pairs: [['/clear', 'Clear screen']], commands: { '/clear': { desktop: 'terminal' } } })
  assert.equal(await s.handler({ text: '/claer' }), null)
  assert.equal(s.calls.length, 0)
})

test('typos, consonant shortcuts, semantic tokens and absent names all go to Jev', async () => {
  const cat = { ...catalog, pairs: [...catalog.pairs, ['/worktree', 'Create or switch worktree'], ['/new', 'Start a new session']] }
  const targets = { mdl: 'model', modle: 'model', thnkin: 'reasoning', wktr: 'worktree', effort: 'reasoning', newsession: 'new' }
  const s = setup(cat, (_path, opts) => ({ target: targets[opts.body.token], confidence: .98 }))
  const cases = [
    ['/mdl gpt', '/model gpt'], ['/modle gpt', '/model gpt'], ['/thnkin high', '/reasoning high'],
    ['/wktr. new', '/worktree new'], ['/effort medium', '/reasoning medium'], ['/newsession', '/new']
  ]
  for (const [input, expected] of cases) assert.equal((await s.handler({ text: input })).text, expected)
  assert.deepEqual(s.calls.map(([, options]) => options.body.token), Object.keys(targets))
  assert.ok(s.calls.every(([, options]) => options.body.commands.some(command => command.name === 'worktree')))
})
test('old local guesses are not treated as Jev memory', async () => {
  const s = setup()
  assert.equal((await s.handler({ text: '/mdl' })).text, '/model')
  const routes = s.storage.get('routes')
  const key = Object.keys(routes)[0]
  routes[key] = { ...routes[key], target: 'reasoning', source: 'abbreviation', origin: undefined }
  s.storage.set('routes', routes)
  const again = createHandler(s.ctx, s.api)
  assert.equal((await again({ text: '/mdl' })).text, '/model')
  assert.equal(s.calls.length, 2)
  assert.equal(s.calls[1][1].body.prior_route, null)
})
test('plain-text explanation goes to Jev, learns, and preserves original arguments on resend', async () => {
  let lookups = 0
  const s = setup(catalog, (_path, opts) => opts.body.explanation
    ? { target: 'model', confidence: .97, source: 'jev' }
    : ++lookups === 1 ? { target: null, confidence: .5 } : { target: 'model', confidence: .97, source: 'jev' })
  assert.equal(await s.handler({ text: '/brn secret-argument' }), null)
  const prompt = s.prompts.at(-1)
  assert.equal(prompt.token, 'brn')
  assert.deepEqual(await prompt.teach('I meant change which AI model is used'), { ok: true })
  assert.equal(s.calls[1][0], '/resolve')
  assert.equal(s.calls[1][1].body.token, 'i_meant_change_which_ai_model_is_used')
  assert.equal(s.calls[1][1].body.explanation, 'I meant change which AI model is used')
  assert.equal((await s.handler({ text: '/brn secret-argument' })).text, '/model secret-argument')
  assert.equal(s.calls.length, 3)
  assert.deepEqual(s.calls[2][1].body.prior_route, {
    target: 'model', confidence: .97, origin: 'correction', token: 'brn',
    meaning: 'I meant change which AI model is used'
  })
  assert.deepEqual(s.calls[2][1].body.correction_examples, [])
  const persisted = JSON.stringify([...s.storage])
  assert.ok(!persisted.includes('secret-argument'))
  assert.ok(persisted.includes('I meant change which AI model is used'))
  assert.ok(!JSON.stringify(s.storage.get('history')).includes('I meant change'))
})
test('a taught meaning helps Jev interpret related spellings without reusing its answer', async () => {
  const cat = { ...catalog, pairs: [...catalog.pairs, ['/new', 'Start a new session']],
    canon: { ...catalog.canon, '/new': '/new' } }
  let firstSm = true, jevChoice = 'new'
  const s = setup(cat, (_path, { body }) => body.explanation
    ? { target: 'new', confidence: .98 }
    : body.token === 'sm' && firstSm
      ? (firstSm = false, { target: null, confidence: .5 })
      : { target: jevChoice, confidence: .97 })

  assert.equal(await s.handler({ text: '/sm' }), null)
  assert.deepEqual(await s.prompts.at(-1).teach('start a new session'), { ok: true })
  const route = Object.values(s.storage.get('routes')).find(item => item.origin === 'correction')
  assert.deepEqual({ input: route.input, target: route.target, meaning: route.meaning },
    { input: 'sm', target: 'new', meaning: 'start a new session' })
  assert.ok(!JSON.stringify(s.storage.get('history')).includes('start a new session'))

  jevChoice = 'model'
  assert.equal((await s.handler({ text: '/sm' })).text, '/model')
  assert.equal(s.calls.at(-1)[1].body.prior_route.target, 'new')
  assert.equal(Object.values(s.storage.get('routes')).find(item => item.origin === 'correction').target, 'new')

  jevChoice = 'new'
  assert.equal((await s.handler({ text: '/now' })).text, '/new')
  const nowRequest = s.calls.at(-1)[1].body
  assert.equal(nowRequest.token, 'now')
  assert.equal(nowRequest.prior_route, null)
  assert.deepEqual(nowRequest.correction_examples, [{ token: 'sm', target: 'new',
    meaning: 'start a new session', confidence: .98, origin: 'correction' }])

  assert.equal((await s.handler({ text: '/nwe' })).text, '/new')
  const nweRequest = s.calls.at(-1)[1].body
  assert.equal(nweRequest.token, 'nwe')
  assert.equal(nweRequest.prior_route, null)
  assert.deepEqual(nweRequest.correction_examples, nowRequest.correction_examples)
  assert.equal(s.calls.length, 5)
})
test('correction examples stay within their profile and catalog', async () => {
  const cat = { ...catalog, pairs: [...catalog.pairs, ['/new', 'Start a new session']] }
  const s = setup(cat, (_path, { body }) => body.explanation
    ? { target: 'new', confidence: .98 }
    : body.token === 'sm' ? { target: null, confidence: .5 }
      : { target: 'new', confidence: .97 })
  await s.handler({ text: '/sm' })
  assert.deepEqual(await s.prompts.at(-1).teach('start a new session'), { ok: true })

  s.setProfile('other')
  assert.equal((await s.handler({ text: '/nwe' })).text, '/new')
  assert.deepEqual(s.calls.at(-1)[1].body.correction_examples, [])
  s.setProfile('max')
  cat.pairs.push(['/extra', 'Another command'])
  assert.equal((await s.handler({ text: '/nwe' })).text, '/new')
  assert.deepEqual(s.calls.at(-1)[1].body.correction_examples, [])
})
test('unsure or invalid explanations never poison memory', async () => {
  for (const answer of [{target:null, confidence:.99}, {target:'model', confidence:.4}, {target:'not-a-command',confidence:1}]) {
    const s = setup(catalog, answer)
    await s.handler({text:'/xyzzy'})
    assert.equal((await s.prompts.at(-1).teach('something')).ok, false)
    assert.equal(s.storage.size, 0)
  }
})
test('unavailable learning backend reports a retry and preserves correction', async () => {
  // Jev errors, but the backend itself is up and has a key: the explanation stays and retry is offered.
  const s = setup(catalog, path => { if (path === '/status') return { configured: true }; throw new Error('502') })
  await s.handler({ text: '/xyzzy' })
  const result = await s.prompts.at(-1).teach('change the model')
  assert.equal(result.ok, false)
  assert.match(result.message, /try again/)
  assert.equal(s.storage.size, 0)
})
test('stale explanation cannot save across profile changes or catalog removal', async () => {
  const cat = structuredClone(catalog)
  const s = setup(cat, (_path, opts) => opts.body.explanation ? {target:'model',confidence:1} : {target:null,confidence:1})
  await s.handler({ text: '/xyzzy' })
  const old = s.prompts.at(-1); s.setProfile('other')
  assert.equal((await old.teach('change model')).ok, false)
  await s.handler({ text: '/xyzzy' }); const next = s.prompts.at(-1)
  cat.pairs = cat.pairs.filter(([name]) => name !== '/model')
  assert.equal((await next.teach('change model')).ok, false)
  assert.equal(s.storage.size, 0)
})
test('blank explanations make no request', async () => {
  const s = setup(catalog, { target:null,confidence:1 })
  await s.handler({text:'/xyzzy'})
  assert.equal((await s.prompts.at(-1).teach('   ')).ok,false)
  assert.equal(s.calls.length,1)
})
test('bottom prompt has a free-text answer without a command approval list', async () => {
  const sdk = `
    const atom = value => ({get: () => value, set: next => { value = next }});
    const useValue = a => a.get();
    const jsx = (type, props, key) => ({type, props, key}), jsxs = jsx;
    const Button = 'button', Input = 'input';
    const host = {state: {profile: atom('max'), focusedSessionProfile: atom(''), focusedSessionId: atom(null), activeSessionId: atom('session-a')}};
  `
  const ui = await import(`data:text/javascript;base64,${Buffer.from(sdk + source).toString('base64')}`)
  let state = { token: 'xyz', profile: 'max', session: 'session-a', explanation: '', reason: 'Explain what you meant', teach: async () => ({ok:true}) }
  const pending = { get: () => state, set: next => { state = next } }
  let tree = ui.Clarification({ pending })
  assert.equal(tree.type, 'fieldset')
  assert.match(tree.props.children[0].props.children, /What did you mean/)
  const search = tree.props.children.find(c => c?.type === 'input')
  search.props.onChange({ target: { value: 'reason' } })
  tree = ui.Clarification({ pending })
  assert.deepEqual(tree.props.children.filter(c => c?.type === 'button').map(c => c.props.children), ['Remember what I meant', 'Dismiss'])
  assert.equal(state.explanation, 'reason')
  const input = tree.props.children.find(c => c?.type === 'input')
  const noop = () => {}
  input.props.onKeyDown({ key: 'Escape', preventDefault: noop, stopPropagation: noop })
  assert.equal(state, null)
  state = { token: 'xyz', profile: 'max', session: 'session-a', explanation: '', reason: 'r', teach: async () => ({ok:true}) }
  state = { ...state, session: 'session-b' }
  assert.equal(ui.Clarification({ pending }), null)
})
test('key status indicator maps backend states and never needs the key value', async () => {
  const { keyState } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
  assert.equal(keyState({ key: 'loaded' }).tone, 'good')
  assert.equal(keyState({ key: 'saved' }).tone, 'warn')
  assert.equal(keyState({ key: 'missing' }).tone, 'bad')
  assert.equal(keyState({ configured: true }).tone, 'good')
  assert.equal(keyState({ configured: false }).tone, 'bad')
  assert.equal(keyState(null, new Error('down')).tone, 'muted')
})

// --- reliability, fallback and speed ---
const rejected = (status, message) => Object.assign(new Error(message), { statusCode: status })
const withSkills = { pairs: [...catalog.pairs, ['/my-skill', 'Does a thing'], ['/Odd.Name', 'Dotted name'], ['/nodesc', null], ['/long', 'x'.repeat(5000)]],
  canon: catalog.canon, skills: { '/my-skill': { usage: 3 } } }
test('an installed skill typed exactly is a real command and never costs a Jev lookup', async () => {
  const s = setup(withSkills)
  for (const text of ['/my-skill do x', '/MY-SKILL', '/my-skill']) assert.equal((await s.handler({ text })).text, text)
  assert.equal(s.calls.length, 0)
})
test('malformed catalog rows are cleaned so one bad row cannot fail the whole lookup', async () => {
  const s = setup(withSkills, { target: 'model', confidence: .99 })
  assert.equal((await s.handler({ text: '/mdl' })).text, '/model')
  const sent = s.calls[0][1].body.commands
  assert.deepEqual(sent.find(c => c.name === 'nodesc'), { name: 'nodesc', description: '' })
  assert.equal(sent.find(c => c.name === 'long').description.length, 1000)
  assert.ok(!sent.some(c => c.name.includes('.')))
  assert.ok(sent.every(c => typeof c.description === 'string'))
  const { catalogEntries } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
  assert.equal(catalogEntries({ pairs: Array.from({ length: 1200 }, (_, i) => [`/c${i}`, 'd']) }).length, 1000)
})
test('local suggestions rank typos, abbreviations and separators without any request', async () => {
  const { suggestCommands } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
  const entries = [['model', 'Select model'], ['reasoning', 'Thinking effort'], ['worktree', 'Create or switch worktree'], ['new-session', 'Start a new session'], ['help', 'Help']]
    .map(([name, description]) => ({ name, description }))
  const top = token => suggestCommands(token, entries).map(e => e.name)[0]
  assert.equal(top('modle'), 'model'); assert.equal(top('mdl'), 'model'); assert.equal(top('wktr'), 'worktree')
  assert.equal(top('new_session'), 'new-session'); assert.equal(top('reason'), 'reasoning'); assert.equal(top('thinking'), 'reasoning')
  assert.deepEqual(suggestCommands('qqqq', entries), [])
  assert.ok(suggestCommands('e', entries).length <= 3)
})
test('no key: no paid call is retried, the draft stays, and close commands are offered', async () => {
  const s = setup(catalog, path => { if (path === '/status') return { configured: false, key: 'missing' }; throw rejected(503, '503: Set TYPESAFE_API_KEY for Jev routing.') })
  assert.equal(await s.handler({ text: '/modle high' }), null)
  const prompt = s.prompts.at(-1)
  assert.match(prompt.reason, /TYPESAFE_API_KEY/)
  assert.equal(prompt.suggestions[0].name, 'model')
  assert.equal(s.calls.filter(c => c[0] === '/resolve').length, 1)
  assert.equal(s.storage.size, 0)
})
test('each failure explains itself: busy, Jev down, backend not running', async () => {
  const cases = [
    [path => { throw rejected(429, '429: wait') }, /another lookup/],
    [path => { if (path === '/status') return { configured: true }; throw rejected(502, '502: x') }, /slow or unavailable/],
    [path => { throw new Error('404: Not Found') }, /backend is not running/]
  ]
  for (const [response, pattern] of cases) {
    const s = setup(catalog, response)
    assert.equal(await s.handler({ text: '/mdl' }), null)
    assert.match(s.prompts.at(-1).reason, pattern)
    assert.equal(s.prompts.at(-1).suggestions[0].name, 'model')
  }
})
test('a Jev abstention still offers one-click close commands', async () => {
  const s = setup(catalog, { target: null, confidence: .4 })
  assert.equal(await s.handler({ text: '/modle' }), null)
  assert.deepEqual(s.prompts.at(-1).suggestions.map(e => e.name), ['model'])
})
test('picking a close command rewrites only the command and keeps arguments', async () => {
  const s = setup(catalog, new Error('x')), drafts = []
  s.api.composer = { getDraft: async () => '  /modle  provider/model\n', setDraft: async (session, text) => { drafts.push([session, text]); return true } }
  const handler = createHandler(s.ctx, s.api, p => s.prompts.push(p))
  await handler({ text: '  /modle  provider/model\n' })
  const prompt = s.prompts.at(-1)
  assert.deepEqual(await prompt.pick('model'), { ok: true })
  assert.deepEqual(drafts, [[null, '  /model  provider/model\n']])
  assert.equal(s.prompts.at(-1), null)
  assert.equal(s.storage.size, 0)
  assert.deepEqual(await prompt.pick('delete-everything'), { ok: false, message: 'Send the shortcut again to start over.' })
})
test('picking never overwrites a message the person changed after the prompt appeared', async () => {
  const s = setup(catalog, new Error('x')), drafts = []
  let live = '/modle high'
  s.api.composer = { getDraft: async () => live, setDraft: async (session, text) => { drafts.push(text); return true } }
  const handler = createHandler(s.ctx, s.api, p => s.prompts.push(p))
  await handler({ text: '/modle high' })
  live = 'something else entirely'
  const result = await s.prompts.at(-1).pick('model')
  assert.equal(result.ok, false); assert.match(result.message, /nothing was replaced/)
  assert.deepEqual(drafts, [])
})
test('the progress line is cleared when the lookup is abandoned or answered with a prompt', async () => {
  let release, profile
  const gate = new Promise(resolve => { release = resolve })
  const s = setup(catalog, async () => { await gate; return { target: null, confidence: 0 } })
  const run = s.handler({ text: '/mdl' })
  await new Promise(r => setTimeout(r, 500))
  assert.equal(s.prompts.at(-1)?.routing, true)
  release(); await run
  assert.equal(s.prompts.at(-1).routing, undefined); assert.ok(s.prompts.at(-1).suggestions)
  const away = setup(catalog, async () => { await new Promise(r => setTimeout(r, 480)); throw new Error('502') })
  const second = away.handler({ text: '/mdl' })
  await new Promise(r => setTimeout(r, 430)); away.setProfile('other')
  assert.equal(await second, null)
  assert.ok(!away.prompts.at(-1)?.routing)
})
test('picking leaves the draft alone when it cannot be read', async () => {
  for (const composer of [{ getDraft: async () => { throw new Error('bus') }, setDraft: async () => { throw new Error('must not write') } },
    { getDraft: async () => null, setDraft: async () => { throw new Error('must not write') } },
    { setDraft: async () => { throw new Error('must not write') } }]) {
    const s = setup(catalog, new Error('x')); s.api.composer = composer
    const handler = createHandler(s.ctx, s.api, p => s.prompts.push(p))
    await handler({ text: '/modle high' })
    const result = await s.prompts.at(-1).pick('model')
    assert.equal(result.ok, false); assert.match(result.message, /Type \/model/)
  }
})
test('picking degrades to a typed instruction on hosts without composer drafts', async () => {
  const s = setup(catalog, new Error('x'))
  await s.handler({ text: '/mdl' })
  const result = await s.prompts.at(-1).pick('model')
  assert.equal(result.ok, false); assert.match(result.message, /Type \/model/)
})
test('a second Enter joins the lookup in flight instead of paying twice', async () => {
  let release, count = 0
  const gate = new Promise(resolve => { release = resolve })
  const s = setup(catalog, async path => { count++; await gate; return { target: 'model', confidence: .99 } })
  const first = s.handler({ text: '/mdl' })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(count, 1)
  const second = s.handler({ text: '/mdl' })
  await new Promise(r => setTimeout(r, 20)); release()
  assert.equal(await first, null)
  assert.equal((await second).text, '/model')
  assert.equal(count, 1)
})
test('a slow lookup shows progress and clears it when done', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const s = setup(catalog, async () => { await gate; return { target: 'model', confidence: .99 } })
  const run = s.handler({ text: '/mdl' })
  await new Promise(r => setTimeout(r, 500))
  assert.equal(s.prompts.at(-1)?.routing, true)
  release(); assert.equal((await run).text, '/model')
  assert.equal(s.prompts.at(-1), null)
  const fast = setup(catalog)
  await fast.handler({ text: '/mdl' })
  assert.ok(!fast.prompts.some(p => p?.routing))
})
test('the prompt shows close commands as one-click choices and reports a failed pick', async () => {
  const sdk = `
    const atom = value => ({get: () => value, set: next => { value = next }});
    const useValue = a => a.get();
    const jsx = (type, props, key) => ({type, props, key}), jsxs = jsx;
    const Button = 'button', Input = 'input';
    const host = {state: {profile: atom('max'), focusedSessionProfile: atom(''), focusedSessionId: atom(null), activeSessionId: atom('session-a')}};
  `
  const ui = await import(`data:text/javascript;base64,${Buffer.from(sdk + source).toString('base64')}`)
  let state = { token: 'mdl', profile: 'max', session: 'session-a', explanation: '', reason: 'r', busy: false,
    suggestions: [{ name: 'model', description: 'Select model' }], pick: async () => ({ ok: false, message: 'Type /model, then Send.' }), teach: async () => ({ ok: true }) }
  const pending = { get: () => state, set: next => { state = next } }
  const tree = ui.Clarification({ pending })
  const group = tree.props.children.find(c => c?.props?.role === 'group')
  assert.deepEqual(group.props.children.map(b => b.props.children), ['/model'])
  await group.props.children[0].props.onClick()
  await new Promise(r => setTimeout(r, 0))
  assert.equal(state.reason, 'Type /model, then Send.')
  state = { token: 'mdl', profile: 'max', session: 'session-a', routing: true }
  assert.match(ui.Clarification({ pending }).props.children, /Asking Jev about \/mdl/)
})
