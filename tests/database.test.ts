// The database rules in supabase/schema.sql, run against a real Postgres (PGlite).
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'

const ME = '11111111-1111-1111-1111-111111111111'
const YOU = '22222222-2222-2222-2222-222222222222'
const ADMIN = '33333333-3333-3333-3333-333333333333'
const SQL = readFileSync('supabase/schema.sql', 'utf8')
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  // Just enough of Supabase for the schema: auth, the two roles, and a stand-in
  // for pg_net that records the Discord posts instead of sending them.
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text, created_at timestamptz not null default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create role authenticated; create role anon;
    grant usage on schema public, auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    -- Supabase's defaults: new tables and functions are open to both roles until the schema narrows them.
    alter default privileges in schema public grant all on tables to authenticated, anon;
    alter default privileges in schema public grant execute on functions to authenticated, anon;
    create publication supabase_realtime;
    -- Supabase Realtime's private-channel messages (Spindle Connect's policies sit on it).
    create schema realtime;
    create table realtime.messages (topic text, extension text, payload jsonb);
    alter table realtime.messages enable row level security;
    grant usage on schema realtime to authenticated, anon;
    grant select, insert on realtime.messages to authenticated, anon;
    create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
    create schema net;
    create table net.sent (url text, body jsonb);
    create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$ insert into net.sent values (url, body) returning 1 $$;
    insert into auth.users values ('${ME}', 'me@example.com'), ('${YOU}', 'you@example.com'), ('${ADMIN}', 'boss@example.com');
  `)
  await db.exec(SQL)
  await db.exec(SQL) // Safe to run again on an existing project.
  await db.exec(`insert into public.admins values ('${ADMIN}')`)
})

/** Run a query as a signed-in listener, or as a visitor when uid is null. */
async function as<T>(uid: string | null, q: string, params: unknown[] = []) {
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}; set test.uid = '${uid ?? ''}'`)
  try {
    return (await db.query<T>(q, params)).rows
  } finally {
    await db.exec('reset role; reset test.uid')
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sync = async (uid: string | null, patch: object, device: string): Promise<any> =>
  (await as<{ d: unknown }>(uid, 'select public.sync_library($1::jsonb, $2) as d', [JSON.stringify(patch), device]))[0].d
const count = async (q: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${q}`)).rows[0].n

describe('library sync', () => {
  it('merges entry by entry: newest wins, deletions carry over', async () => {
    await sync(ME, { liked: { s1: { at: 10, v: 'one' }, s2: { at: 11, v: 'two' } } }, 'phone')
    // An older, offline device deletes s1 (too old to win) and adds s3.
    await sync(ME, { liked: { s1: { at: 9, del: true }, s3: { at: 12, v: 'three' } } }, 'laptop')
    // A newer delete of s2 wins.
    const doc = await sync(ME, { liked: { s2: { at: 20, del: true } } }, 'laptop')
    expect(doc.liked.s1).toMatchObject({ at: 10, v: 'one' })
    expect(doc.liked.s2).toMatchObject({ at: 20, del: true })
    expect(doc.liked.s3).toMatchObject({ v: 'three' })
  })

  it('keeps each library to its owner', async () => {
    const doc = await sync(YOU, { liked: { mine: { at: 1, v: 'x' } } }, 'web')
    expect(doc.liked.s1).toBeUndefined()
    expect(await as(YOU, 'select * from public.libraries')).toHaveLength(1)
  })

  it('refuses people who aren’t signed in', async () => {
    await expect(sync(null, {}, 'x')).rejects.toThrow()
  })
})

describe('listening history', () => {
  const add = (uid: string, plays: object[], tracks: object = {}) =>
    as(uid, 'select public.add_plays($1::jsonb, $2::jsonb)', [JSON.stringify(plays), JSON.stringify(tracks)])
  const mine = (uid: string) => as<{ at: number; track_id: string; secs: number }>(uid, 'select at, track_id, secs from public.plays order by at')

  it('adds plays once, keeping the longest listen', async () => {
    await add(ME, [{ id: 'a', at: 1000, secs: 30 }, { id: 'b', at: 2000, secs: 40 }], { a: { title: 'A' } })
    await add(ME, [{ id: 'a', at: 1000, secs: 95 }, { id: 'a', at: 1000, secs: 60 }, { id: 'b', at: 2000, secs: 10 }])
    expect(await mine(ME)).toEqual([
      { at: 1000, track_id: 'a', secs: 95 },
      { at: 2000, track_id: 'b', secs: 40 },
    ])
    expect(await as(ME, 'select track from public.play_tracks')).toEqual([{ track: { title: 'A' } }])
  })

  it('keeps plays private and only writable through add_plays', async () => {
    expect(await mine(YOU)).toEqual([])
    await expect(as(ME, `insert into public.plays (at, track_id) values (1, 'x')`)).rejects.toThrow(/permission/)
    await expect(add(null as unknown as string, [])).rejects.toThrow()
  })

  it('skips malformed plays instead of failing the batch', async () => {
    await add(YOU, [{ id: 'ok', at: 5, secs: 1 }, { id: 'x'.repeat(300), at: 6 }, { at: 7 }, { id: 'bad', at: 'soon' }, { id: 'neg', at: 8, secs: -50 }])
    expect((await mine(YOU)).map((p) => [p.track_id, p.secs])).toEqual([['ok', 1], ['neg', 0]])
  })

  it('redirects plays from older app versions out of the library', async () => {
    const doc = await sync(ME, { plays: { '3000.c': { at: 1, v: { id: 'c', at: 3000, secs: 33 } } }, ptracks: { c: { at: 1, v: { title: 'C' } } }, liked: {} }, 'old')
    expect(doc.plays).toBeUndefined()
    expect((await mine(ME)).map((p) => p.track_id)).toContain('c')
  })

  it('moves plays already in library documents when the schema runs', async () => {
    await db.exec(`update public.libraries set doc = doc || '{"plays": {"9.z": {"at": 1, "v": {"id": "z", "at": 9, "secs": 12}}}, "ptracks": {"z": {"at": 1, "v": {"title": "Z"}}}}' where user_id = '${YOU}'`)
    await db.exec(SQL)
    expect((await mine(YOU)).map((p) => p.track_id)).toContain('z')
    expect(await count(`public.libraries where doc ? 'plays' or doc ? 'ptracks'`)).toBe(0)
  })
})

describe('crash reports', () => {
  const report = (uid: string | null, message = 'boom') => as(uid, 'insert into public.client_errors (message) values ($1)', [message])

  it('lets members add their own; only admins read them', async () => {
    await report(ME)
    await expect(as(ME, `insert into public.client_errors (message, user_id) values ('x', '${YOU}')`)).rejects.toThrow(/permission/)
    expect(await as(ME, 'select * from public.client_errors')).toEqual([])
    expect((await as(ADMIN, 'select message from public.client_errors')).length).toBeGreaterThan(0)
    await expect(report(null)).rejects.toThrow(/permission/)
  })

  it('caps the size and the number per day', async () => {
    await expect(report(ME, 'x'.repeat(501))).rejects.toThrow(/check constraint/)
    for (let i = 0; i < 60; i++) await report(YOU)
    expect(await count(`public.client_errors where user_id = '${YOU}'`)).toBe(50)
  })
})

describe('feedback', () => {
  const send = (uid: string | null, message = 'The lyrics are out of sync', kind = 'bug') =>
    as(uid, 'insert into public.feedback (kind, message, page, name) values ($1, $2, $3, $4)', [kind, message, '/#/search', 'Me'])

  it('records who sent it, and they can see their own', async () => {
    await send(ME)
    const rows = await as<{ email: string; status: string }>(ME, 'select email, status from public.feedback')
    expect(rows).toEqual([{ email: 'me@example.com', status: 'new' }])
    // Someone else can't see it, or send as somebody else.
    expect(await as(YOU, 'select * from public.feedback')).toEqual([])
    await expect(as(ME, `insert into public.feedback (kind, message, user_id) values ('bug', 'hello', '${YOU}')`)).rejects.toThrow(/permission/)
    await expect(as(ME, `insert into public.feedback (kind, message, email) values ('bug', 'hello', 'fake@x.com')`)).rejects.toThrow(/permission/)
    await expect(send(null)).rejects.toThrow(/permission/)
  })

  it('only admins can answer, and only the status and reply', async () => {
    const [{ id }] = await as<{ id: number }>(ME, 'select id from public.feedback limit 1')
    expect(await as(ME, `update public.feedback set status = 'fixed' where id = ${id} returning id`)).toEqual([])
    await as(ADMIN, `update public.feedback set status = 'fixed', reply = 'Thanks, fixed!' where id = ${id}`)
    expect(await as(ME, 'select status, reply from public.feedback')).toEqual([{ status: 'fixed', reply: 'Thanks, fixed!' }])
    await expect(as(ADMIN, `update public.feedback set message = 'edited' where id = ${id}`)).rejects.toThrow(/permission/)
    expect(await as(ADMIN, 'select public.is_admin() as a')).toEqual([{ a: true }])
    expect(await as(ME, 'select public.is_admin() as a')).toEqual([{ a: false }])
  })

  it('checks the kind and length, and keeps it to 20 a day', async () => {
    await expect(send(YOU, 'hi', 'bug')).rejects.toThrow(/check constraint/)
    await expect(send(YOU, 'A real message', 'rant')).rejects.toThrow(/check constraint/)
    for (let i = 0; i < 20; i++) await send(YOU, `Idea number ${i}`, 'idea')
    await expect(send(YOU, 'One more idea', 'idea')).rejects.toThrow(/a lot today/)
  })

  it('posts to Discord only once a webhook is saved', async () => {
    await db.exec('delete from net.sent')
    await send(ME, 'Before the webhook')
    expect(await count('net.sent')).toBe(0)
    await db.exec(`insert into private.settings values ('discord_webhook', 'https://discord.test/hook') on conflict (key) do update set value = excluded.value`)
    await send(ME, 'After the webhook')
    const [post] = (await db.query<{ url: string; body: any }>('select url, body from net.sent')).rows // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(post.url).toBe('https://discord.test/hook')
    expect(post.body.embeds[0]).toMatchObject({ title: '🐞 Bug report', description: 'After the webhook' })
    expect(post.body.embeds[0].fields[0].value).toContain('me@example.com')
    // A crash posts the first time it's seen in a day, not every time.
    await db.exec('delete from net.sent')
    await as(ME, `insert into public.client_errors (message) values ('page: brand new crash')`)
    await as(ME, `insert into public.client_errors (message) values ('page: brand new crash')`)
    expect(await count('net.sent')).toBe(1)
    // Visitors can't read the webhook.
    await expect(as(ME, 'select * from private.settings')).rejects.toThrow(/permission/)
  })
})

describe('insights', () => {
  /** A visit as it arrives through the API: Supabase passes the request headers along. */
  const visit = async (uid: string | null, ip: string, agent: string, source: string | null = null, country = 'IN') => {
    await db.exec(`set request.headers = '${JSON.stringify({ 'cf-connecting-ip': ip, 'user-agent': agent, 'cf-ipcountry': country })}'`)
    try {
      return await as(uid, 'select public.track_visit($1, false)', [source])
    } finally {
      await db.exec('reset request.headers')
    }
  }

  it('counts each browser once a day without storing who it is', async () => {
    await visit(null, '203.0.113.7', 'Chrome', 'Google.com')
    await visit(null, '203.0.113.7', 'Chrome', 'google.com') // same browser again
    await visit(null, '198.51.100.2', 'Firefox', null, 'US') // someone else
    await visit(ME, '198.51.100.2', 'Firefox')
    expect(await count(`public.visits where day = (now() at time zone 'utc')::date`)).toBe(2)
    expect(await count(`public.visits where signed_in`)).toBe(1)
    expect(await count(`public.active_days where user_id = '${ME}'`)).toBe(1)
    // Neither the address nor the browser is kept anywhere.
    const stored = JSON.stringify((await db.query('select * from public.visits')).rows)
    expect(stored).not.toContain('203.0.113.7')
    expect(stored).not.toContain('Chrome')
  })

  it('changes the visit code every day, so days can’t be linked', async () => {
    const [{ v: today }] = (await db.query<{ v: string }>(`select visitor::text v from public.visits where country = 'IN' limit 1`)).rows
    await db.exec(`update private.settings set key = 'visit_salt:2000-01-01' where key like 'visit_salt:%'`) // pretend it's tomorrow
    await visit(null, '203.0.113.7', 'Chrome')
    expect(await count(`public.visits where visitor::text = '${today}'`)).toBe(1)
    expect(await count(`private.settings where key like 'visit_salt:%'`)).toBe(1)
  })

  it('keeps the raw data private, and the summary to admins', async () => {
    await expect(as(null, 'select * from public.visits')).rejects.toThrow(/permission/)
    await expect(as(ME, 'select * from public.active_days')).rejects.toThrow(/permission/)
    await expect(as(ME, 'select public.admin_insights(30)')).rejects.toThrow(/admins only/)
    await expect(as(null, 'select public.admin_insights(30)')).rejects.toThrow(/permission/)
  })

  it('summarises visitors, accounts, activity, countries and sources for admins', async () => {
    const [{ i }] = await as<{ i: any }>(ADMIN, 'select public.admin_insights(30) as i') // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(i.totals).toMatchObject({ accounts: 3, active_today: 1 })
    expect(i.totals.visitors_today).toBeGreaterThanOrEqual(2)
    expect(i.days).toHaveLength(30)
    expect(i.countries).toEqual(expect.arrayContaining([{ country: 'US', visitors: 1 }]))
    expect(i.sources).toEqual(expect.arrayContaining([{ source: 'google.com', visitors: 1 }]))
  })
})

describe('Spindle Connect', () => {
  /** Send on a channel as a listener; realtime sets the topic for each message. */
  const sendOn = async (uid: string | null, topic: string) => {
    await db.query(`select set_config('realtime.topic', $1, false)`, [topic])
    return as(uid, `insert into realtime.messages values ($1, 'broadcast', '{}')`, [topic])
  }

  it('lets your devices use your own channel only', async () => {
    await expect(sendOn(ME, `connect:${ME}`)).resolves.toBeDefined()
    await expect(sendOn(ME, `connect:${YOU}`)).rejects.toThrow(/row-level security/)
    await expect(sendOn(null, `connect:${ME}`)).rejects.toThrow()
  })
})

describe('Jams', () => {
  const sendOn = async (uid: string | null, topic: string) => {
    await db.query(`select set_config('realtime.topic', $1, false)`, [topic])
    return as(uid, `insert into realtime.messages values ($1, 'broadcast', '{}')`, [topic])
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (uid: string | null, q: string, params: unknown[] = []): Promise<any> => (await as<{ r: unknown }>(uid, `select ${q} as r`, params))[0].r

  it('lets members, and only members, use the Jam channel', async () => {
    const jam = await call(ME, 'public.jam_start()')
    const topic = `jam:${jam.id}`
    await expect(sendOn(ME, topic)).resolves.toBeDefined()
    await expect(sendOn(YOU, topic)).rejects.toThrow(/row-level security/)
    expect((await call(YOU, 'public.jam_peek($1)', [jam.code])).status).toBe('ok')
    expect((await call(YOU, 'public.jam_join($1)', [jam.code])).id).toBe(jam.id)
    await expect(sendOn(YOU, topic)).resolves.toBeDefined()
    await expect(sendOn(ADMIN, topic)).rejects.toThrow(/row-level security/)
    await expect(sendOn(null, topic)).rejects.toThrow()
    // Connect is untouched, and odd topics are a plain no.
    await expect(sendOn(ME, `connect:${ME}`)).resolves.toBeDefined()
    await expect(sendOn(YOU, 'jam:not-a-uuid')).rejects.toThrow(/row-level security/)
    const people = await as<{ name: string; host: boolean }>(YOU, 'select * from public.jam_people($1)', [jam.id])
    expect(people).toHaveLength(2)
    expect(people[0].host).toBe(true)
    expect(JSON.stringify(people)).not.toContain('example.com')
    expect(await as(ADMIN, 'select * from public.jam_people($1)', [jam.id])).toHaveLength(0)
    expect((await call(YOU, 'public.jam_current()')).id).toBe(jam.id)
    await expect(as(YOU, 'select * from public.jams')).rejects.toThrow()
  })

  it('ends for everyone when the host leaves, and ended Jams can’t be joined', async () => {
    const jam = await call(ME, 'public.jam_start()')
    await call(YOU, 'public.jam_join($1)', [jam.code])
    await as(ME, 'select public.jam_leave($1)', [jam.id])
    await expect(sendOn(YOU, `jam:${jam.id}`)).rejects.toThrow(/row-level security/)
    expect((await call(ADMIN, 'public.jam_peek($1)', [jam.code])).status).toBe('ended')
    await expect(as(ADMIN, 'select public.jam_join($1)', [jam.code])).rejects.toThrow(/ended/)
    expect(await call(YOU, 'public.jam_current()')).toBeNull()
  })

  it('one Jam at a time, and blocked people can’t join', async () => {
    const first = await call(ME, 'public.jam_start()')
    const second = await call(ME, 'public.jam_start()')
    expect((await call(null, 'public.jam_peek($1)', [first.code])).status).toBe('ended')
    await as(ME, 'select public.block_user($1)', [ADMIN])
    expect((await call(ADMIN, 'public.jam_peek($1)', [second.code])).status).toBe('blocked')
    await expect(as(ADMIN, 'select public.jam_join($1)', [second.code])).rejects.toThrow(/can’t join/)
    await as(ME, 'select public.unblock_user($1)', [ADMIN])
    await expect(as(null, 'select public.jam_join($1)', [second.code])).rejects.toThrow()
  })
})

describe('testers', () => {
  it('keeps tester emails private and shows only counts', async () => {
    await db.exec(`insert into public.testers (user_id, login, name, email) values ('${YOU}', 'you-123', 'You', 'you@example.com')`)
    await expect(as(null, 'select * from public.testers')).rejects.toThrow()
    await expect(as(ME, 'select * from public.testers')).rejects.toThrow()
    const [{ s }] = await as<{ s: { testers: number } }>(null, 'select public.spindle_stats() as s')
    expect(s.testers).toBe(1)
    expect(JSON.stringify(s)).not.toContain('example.com')
  })

  it('touch() marks only the caller active', async () => {
    await db.exec(`update public.testers set last_active = now() - interval '10 days' where user_id = '${YOU}'`)
    await as(ME, 'select public.touch()')
    expect((await db.query<{ d: number }>(`select extract(day from now() - last_active)::int d from public.testers where user_id = '${YOU}'`)).rows[0].d).toBe(10)
    await as(YOU, 'select public.touch()')
    expect((await db.query<{ d: number }>(`select extract(day from now() - last_active)::int d from public.testers where user_id = '${YOU}'`)).rows[0].d).toBe(0)
    expect(await as(YOU, 'select login from public.my_tester()')).toEqual([{ login: 'you-123' }])
    expect(await as(ME, 'select login from public.my_tester()')).toEqual([])
  })
})

describe('QR sign-in', () => {
  const secret = 'x'.repeat(40)
  it('hands the token over once, and only to the screen that asked', async () => {
    const [{ id }] = await as<{ id: string }>(null, 'select public.qr_start($1, $2) as id', [secret, 'Windows PC'])
    const poll = async (s: string) => (await as<{ r: { status: string; token_hash?: string } }>(null, 'select public.qr_poll($1, $2) as r', [id, s]))[0].r
    expect((await poll(secret)).status).toBe('waiting')
    expect(await as(ME, 'select public.qr_peek($1) as p', [id])).toEqual([{ p: { device: 'Windows PC', expired: false } }])
    await expect(as(null, 'select * from public.qr_logins')).rejects.toThrow()
    // What the qr-login function does once a signed-in phone approves:
    await db.query(`update public.qr_logins set approved_by = $1, token_hash = 'tok' where id = $2`, [ME, id])
    expect((await poll('y'.repeat(40))).status).toBe('missing')
    expect(await poll(secret)).toEqual({ status: 'approved', token_hash: 'tok' })
    expect((await poll(secret)).status).toBe('used')
  })

  it('rejects short secrets', async () => {
    await expect(as(null, 'select public.qr_start($1, $2)', ['short', 'x'])).rejects.toThrow()
  })
})

describe('AI playlist limit', () => {
  const use = async (uid: string, limit = 3) => (await db.query<{ ok: boolean }>('select public.ai_use($1, $2) as ok', [uid, limit])).rows[0].ok
  it('allows a set number of requests a day, then refuses', async () => {
    expect([await use(ME), await use(ME), await use(ME), await use(ME)]).toEqual([true, true, true, false])
    expect(await use(YOU)).toBe(true)
    await db.exec(`update public.ai_uses set at = now() - interval '25 hours' where user_id = '${ME}'`)
    expect(await use(ME)).toBe(true)
  })
  it('has no limit for admins, and is closed to the site', async () => {
    for (let i = 0; i < 5; i++) expect(await use(ADMIN)).toBe(true)
    await expect(as(ME, 'select public.ai_use($1, 100)', [ME])).rejects.toThrow()
    await expect(as(ME, 'select * from public.ai_uses')).rejects.toThrow()
  })
})

describe('friends', () => {
  const THEM = '44444444-4444-4444-4444-444444444444'
  const one = async <T>(uid: string | null, q: string, params: unknown[] = []) => (await as<T>(uid, q, params))[0]
  const invite = async (uid: string) => (await one<{ c: string }>(uid, 'select public.friend_invite() c')).c
  const accept = (uid: string, code: string) => as(uid, 'select public.friend_accept($1)', [code])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const peek = async (uid: string | null, code: string): Promise<any> => (await one<{ p: unknown }>(uid, 'select public.friend_peek($1) p', [code])).p
  const friends = (uid: string) => as<{ user_id: string; name: string; track: unknown; playing: boolean }>(uid, 'select * from public.my_friends()')

  beforeAll(async () => {
    await db.exec(`insert into auth.users values ('${THEM}', 'them@example.com')`)
    await as(ME, `select public.set_profile('Me')`)
    await as(YOU, `select public.set_profile('  You  ')`)
  })

  it('adds a friend with an invite that works once', async () => {
    const code = await invite(ME)
    expect(await invite(ME)).toBe(code) // the same open invite until it's used
    expect(await peek(null, code)).toEqual({ name: 'Me', status: 'ok' })
    expect((await peek(ME, code)).status).toBe('self')
    await accept(YOU, code)
    expect((await friends(ME)).map((f) => f.name)).toEqual(['You'])
    expect((await friends(YOU)).map((f) => f.name)).toEqual(['Me'])
    expect((await peek(YOU, code)).status).toBe('friends')
    await expect(accept(THEM, code)).rejects.toThrow(/used/)
    expect(await invite(ME)).not.toBe(code)
  })

  it('refuses your own invite and run-out invites', async () => {
    const code = await invite(THEM)
    await expect(accept(THEM, code)).rejects.toThrow(/own invite/)
    await db.exec(`update public.friend_invites set expires_at = now() - interval '1 minute' where code = '${code}'`)
    await expect(accept(ME, code)).rejects.toThrow(/run out/)
  })

  it('shares what you play only with friends, and only when turned on', async () => {
    const song = JSON.stringify({ id: 't1', title: 'Song' })
    await as(YOU, `insert into public.now_playing (track, playing) values ($1, true)`, [song])
    expect((await friends(ME))[0]).toMatchObject({ track: null, playing: false })
    await as(YOU, `update public.now_playing set sharing = true`)
    expect((await friends(ME))[0]).toMatchObject({ track: { title: 'Song' }, playing: true })
    // Nobody reads the table directly, friends or not.
    expect(await as(ME, 'select * from public.now_playing')).toHaveLength(0)
    expect(await as(THEM, 'select * from public.my_friends()')).toHaveLength(0)
    await expect(as(ME, `update public.now_playing set track = null where user_id = '${YOU}'`)).resolves.toBeDefined()
    expect((await friends(ME))[0].track).not.toBeNull()
  })

  it('keeps names private from strangers and emails from everyone', async () => {
    await expect(as(THEM, 'select * from public.profiles')).rejects.toThrow()
    await expect(as(THEM, 'select * from public.friendships')).rejects.toThrow()
    expect(JSON.stringify(await friends(ME))).not.toContain('@')
  })

  it('blocking ends the friendship and stops new invites', async () => {
    await as(YOU, `select public.block_user('${ME}')`)
    expect(await friends(ME)).toHaveLength(0)
    const code = await invite(ME)
    expect((await peek(YOU, code)).status).toBe('blocked')
    await expect(accept(YOU, code)).rejects.toThrow(/can’t add/)
    expect(await as(YOU, 'select * from public.my_blocks()')).toEqual([{ user_id: ME, name: 'Me' }])
    await as(YOU, `select public.unblock_user('${ME}')`)
    await accept(YOU, code)
    expect(await friends(ME)).toHaveLength(1)
  })

  it('is closed to visitors', async () => {
    await expect(as(null, 'select public.friend_invite()')).rejects.toThrow()
    await expect(as(null, 'select * from public.my_friends()')).rejects.toThrow()
  })
})

describe('shared playlists', () => {
  const THEM = '44444444-4444-4444-4444-444444444444' // added in the friends tests, not a friend of ME
  const song = (id: string) => ({ id, title: `Song ${id}`, artist: 'X', art: '' })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const get = async (uid: string, id: string): Promise<any> => (await as<{ p: unknown }>(uid, 'select public.collab_get($1) p', [id]))[0].p
  let id = ''

  it('makes a playlist with songs and a friend in it', async () => {
    // ME and YOU are friends by the end of the friends tests.
    id = (await as<{ id: string }>(ME, `select public.collab_create('Road trip', $1::jsonb, array['${YOU}']::uuid[]) id`, [JSON.stringify([song('a'), song('b'), song('a')])]))[0].id
    const p = await get(YOU, id)
    expect(p.name).toBe('Road trip')
    expect(p.items.map((i: { track: { id: string } }) => i.track.id)).toEqual(['a', 'b'])
    expect(p.members.map((m: { name: string }) => m.name)).toEqual(['Me', 'You'])
  })

  it('lets every member add, and keeps both when two add at once', async () => {
    await Promise.all([
      as(ME, 'select public.collab_add($1, $2::jsonb)', [id, JSON.stringify([song('c')])]),
      as(YOU, 'select public.collab_add($1, $2::jsonb)', [id, JSON.stringify([song('d'), song('a')])]),
    ])
    const p = await get(ME, id)
    expect(p.items.map((i: { track: { id: string } }) => i.track.id).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(p.items.find((i: { track: { id: string } }) => i.track.id === 'd').added_by).toBe(YOU)
  })

  it('moves songs, takes notes, and renames', async () => {
    await as(YOU, 'select public.collab_move($1, $2, 0.5)', [id, 'd'])
    await as(YOU, 'select public.collab_note($1, $2, $3)', [id, 'd', 'the chorus!'])
    await as(ME, `select public.collab_rename($1, 'Goa')`, [id])
    const p = await get(ME, id)
    expect(p.name).toBe('Goa')
    expect(p.items[0]).toMatchObject({ track: { id: 'd' }, note: 'the chorus!', note_by: YOU })
    await as(ME, 'select public.collab_remove($1, $2)', [id, 'b'])
    expect((await get(YOU, id)).items).toHaveLength(3)
  })

  it('is closed to people who aren’t in it', async () => {
    expect(await get(THEM, id)).toBeNull()
    expect(await as(THEM, 'select * from public.shared_playlist_items')).toHaveLength(0)
    expect(await as(THEM, 'select * from public.my_collabs()')).toHaveLength(0)
    await expect(as(THEM, 'select public.collab_add($1, $2::jsonb)', [id, '[]'])).rejects.toThrow(/not in this playlist/)
    await expect(as(YOU, 'insert into public.shared_playlist_items (playlist_id, track_id, track, position) values ($1, $2, $3, 1)', [id, 'z', '{}'])).rejects.toThrow()
    // Only friends can be brought in.
    await expect(as(ME, `select public.collab_invite($1, '${THEM}')`, [id])).rejects.toThrow(/only add friends/)
    expect((await as(YOU, 'select * from public.shared_playlist_items')).length).toBe(3)
    expect((await as(YOU, 'select * from public.my_collabs()'))[0]).toMatchObject({ name: 'Goa', count: 3 })
  })

  it('hands the playlist over when the owner leaves, and blocking takes people out', async () => {
    await as(ME, 'select public.collab_leave($1)', [id])
    expect(await get(ME, id)).toBeNull()
    expect((await get(YOU, id)).owner).toBe(YOU)
    await as(YOU, `select public.collab_invite($1, '${ME}')`, [id])
    await as(YOU, `select public.block_user('${ME}')`)
    expect(await get(ME, id)).toBeNull()
    await as(YOU, `select public.unblock_user('${ME}')`)
    await as(YOU, 'select public.collab_delete($1)', [id])
    expect(await count('public.shared_playlists')).toBe(0)
  })
})
