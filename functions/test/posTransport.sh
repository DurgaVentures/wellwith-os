#!/usr/bin/env bash
# Run from repo root after npm ci and the Functions build. Only demo emulators.
set -euo pipefail
root=$(pwd)
work=$(mktemp -d "$root/functions/lib/pos-local.XXXXXXXX")
trap 'mv "$work" "$(mktemp -d)"' EXIT
mkdir "$work/harness"
cat > "$work/firebase.json" <<'JSON'
{
  "functions":{"source":"harness","runtime":"nodejs22"},
  "firestore":{"rules":"firestore.rules"},
  "emulators":{
    "auth":{"host":"127.0.0.1","port":19199},
    "firestore":{"host":"127.0.0.1","port":18180},
    "functions":{"host":"127.0.0.1","port":15101},
    "hub":{"host":"127.0.0.1","port":14402},
    "logging":{"host":"127.0.0.1","port":14502},
    "ui":{"enabled":false}
  }
}
JSON
cp firestore.rules "$work/firestore.rules"
cp functions/package.json "$work/harness/package.json"
mkdir "$work/harness/lib"
cat > "$work/harness/lib/index.js" <<'JS'
if (process.env.GCLOUD_PROJECT !== 'demo-pos-test') throw Error('Only demo-pos-test is supported');
require('firebase-admin/app').initializeApp({projectId:'demo-pos-test'});
exports.walkInCheckout=require('../../../pos/walkInCheckout.js').walkInCheckout;
exports.storeCashCheckout=require('../../../pos/storeCashCheckout.js').storeCashCheckout;
JS
services=auth,firestore,functions
if [[ "${POS_HTTP:-}" == 1 ]]; then services=auth,firestore; fi
cd "$work"
"$root/node_modules/.bin/firebase" emulators:exec --config firebase.json --project demo-pos-test --only "$services" "cd '$root' && node functions/test/posTransport.mjs"
