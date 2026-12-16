// Where accounts are kept. With MONGODB_URI set (a free MongoDB Atlas cluster) they survive restarts and
// redeploys. Without it they go to a local file — fine for testing, but on Render's free plan that file is
// wiped whenever the server restarts or goes to sleep.
'use strict';
const fs = require('fs');
const path = require('path');

async function open() {
  const uri = process.env.MONGODB_URI;
  if (uri) {
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(uri, { maxPoolSize: 5 });
    await client.connect();
    const col = client.db(process.env.MONGODB_DB || 'nightwatch').collection('accounts');
    await col.createIndex({ xp: -1 }).catch(() => {});
    console.log('accounts: MongoDB');
    return {
      kind: 'mongo',
      get: id => col.findOne({ _id: id }),
      put: doc => col.replaceOne({ _id: doc._id }, doc, { upsert: true }),
      del: id => col.deleteOne({ _id: id }),
      top: (field, n) => col.find({}, { projection: { pub: 1 } }).sort({ ['pub.' + field]: -1 }).limit(n).toArray(),
      byToken: th => col.findOne({ 'tok.h': th }),
    };
  }
  const file = process.env.DATA_FILE || path.join(__dirname, 'data.json');
  let all = {};
  try { all = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) {}
  let t = null;
  const flush = () => { clearTimeout(t); t = setTimeout(() => { try { fs.writeFileSync(file + '.tmp', JSON.stringify(all)); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('save failed', e.message); } }, 400); };
  console.log('accounts: local file ' + file + ' (set MONGODB_URI to keep accounts across restarts)');
  return {
    kind: 'file',
    get: async id => all[id] ? JSON.parse(JSON.stringify(all[id])) : null,
    put: async doc => { all[doc._id] = JSON.parse(JSON.stringify(doc)); flush(); },
    del: async id => { delete all[id]; flush(); },
    top: async (field, n) => Object.values(all).filter(a => a.pub).sort((a, b) => (b.pub[field] || 0) - (a.pub[field] || 0)).slice(0, n).map(a => ({ _id: a._id, pub: a.pub })),
    byToken: async th => Object.values(all).find(a => (a.tok || []).some(k => k.h === th)) || null,
  };
}
module.exports = { open };
