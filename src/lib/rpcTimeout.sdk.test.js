// lib/rpcTimeout rests on what @firebase/firestore 4.8.0 and @firebase/webchannel-wrapper 1.0.3 do.
// These checks fail when either is upgraded or the code it rests on moves, so the limit can never
// quietly become a second timer (the SDK's own 15 s starting to work) or a hook on nothing.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (path) => readFileSync(fileURLToPath(new URL(`../../node_modules/${path}`, import.meta.url)), 'utf8')
const RECHECK = 'lib/rpcTimeout rests on this. Before changing this check, read the new code again: '
  + 'does a transaction still send only batchGet and commit, by XhrIo and so XMLHttpRequest (not fetch), '
  + 'still with no timer on them, and does the commit still run inside the SDK\'s async queue? '
  + 'If the SDK now ends those requests itself, take lib/rpcTimeout out; if it sends them another way, the limit no longer reaches them. '
  + 'Then update lib/rpcTimeout\'s header and this test.'

describe('the SDK as lib/rpcTimeout read it', () => {
  const firestore = read('@firebase/firestore/dist/index.esm2017.js')
  const wrapper = read('@firebase/webchannel-wrapper/dist/webchannel-blob/esm/webchannel_blob_es2018.js')

  it('the versions read', () => {
    expect(JSON.parse(read('@firebase/firestore/package.json')).version, `@firebase/firestore changed. ${RECHECK}`).toBe('4.8.0')
    expect(JSON.parse(read('@firebase/webchannel-wrapper/package.json')).version, `@firebase/webchannel-wrapper changed. ${RECHECK}`).toBe('1.0.3')
  })
  it('a transaction sends its reads and commit by one-shot requests, and nothing else one-shot but queries', () => {
    expect(firestore, RECHECK).toContain('n.Jo("BatchGetDocuments", n.serializer.databaseId')
    expect(firestore, RECHECK).toContain('n.Wo("Commit", n.serializer.databaseId')
    expect(firestore.match(/BatchGetDocuments: "batchGet",\s*Commit: "commit",\s*RunQuery: "runQuery",\s*RunAggregationQuery: "runAggregationQuery"\s*}/), RECHECK).not.toBe(null)
    expect(firestore, RECHECK).not.toMatch(/"BeginTransaction"|"Rollback"/)
  })
  it('the commit runs inside the async queue', () => {
    expect(firestore, RECHECK).toContain('this.asyncQueue.enqueueAndForget((() => e.commit().then((() => {')
  })
  it('one-shot requests go by XhrIo, meant to end at 15 s, and XhrIo.send drops that', () => {
    expect(firestore, RECHECK).toContain('const _ = new XhrIo;')
    expect(firestore, RECHECK).toContain('_.send(t, "POST", a, n, 15)')
    expect(wrapper, RECHECK).toContain('X.prototype.send=X.prototype.ea')
    expect(wrapper, RECHECK).toContain('.ea=function(a,b,c,d){')
  })
  it('XhrIo makes a new XMLHttpRequest for each request, and a status 0 ends as an error', () => {
    expect(wrapper, RECHECK).toContain('Db.prototype.g=function(){return new XMLHttpRequest}')
    expect(wrapper, RECHECK).toContain('Cb=new Db')
    // Status 0 counts as success only for a non-http(s) address (Qc).
    expect(wrapper, RECHECK).toContain('var Qc=/^https?$/i')
  })
})
