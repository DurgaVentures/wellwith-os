#!/usr/bin/env bash
# Run the two actual production exports over emulator transport, without booting
# unrelated event triggers, secrets or external services. Full index import is retained.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
fixture="$(mktemp -d functions/.wa-crm-context-fixture.XXXXXX)"
config="$(mktemp .wa-crm-context-config.XXXXXX.json)"
trap 'rm -rf "$fixture"; rm -f "$config"' EXIT
printf '%s\n' '{"name":"wa-crm-context-fixture","private":true,"main":"index.js","engines":{"node":"22"},"dependencies":{"firebase-admin":"^13.6.0","firebase-functions":"^6.4.0"}}' > "$fixture/package.json"
cat > "$fixture/index.js" <<'JS'
const {getWhatsAppCrmLeadContext,manageWhatsAppSalesDesk}=require('../lib/index.js');
module.exports={getWhatsAppCrmLeadContext,manageWhatsAppSalesDesk};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=synthetic-context-phone' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":9099},"firestore":{"host":"127.0.0.1","port":8080},"functions":{"host":"127.0.0.1","port":5001},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-wa-crm-context --only auth,firestore,functions 'GCLOUD_PROJECT=demo-wa-crm-context node functions/test/whatsappCrmLeadContext.transport.mjs'
