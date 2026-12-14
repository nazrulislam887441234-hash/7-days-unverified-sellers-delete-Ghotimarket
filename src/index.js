async function getAccessToken(env) {
  const header = { alg: "RS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: env.FIREBASE_CLIENT_EMAIL,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };
  const enc = (obj) => btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unsigned = `${enc(header)}.${enc(claim)}`;
  const keyData = env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n');
  const keyDer = pemToDer(keyData);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyDer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, str2ab(unsigned));
  const jwt = `${unsigned}.${btoa(String.fromCharCode(...new Uint8Array(signature))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`
  });
  const data = await res.json();
  return data.access_token;
}

function pemToDer(pem) {
  const b64 = pem.replace(/-----.*-----/g, '').replace(/\s/g, '');
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
}

function str2ab(str) {
  const buf = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) buf[i] = str.charCodeAt(i);
  return buf.buffer;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleCleanup(env));
  },
  async fetch(request, env) {
    const result = await handleCleanup(env);
    return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
  }
};

async function handleCleanup(env) {
  try {
    const token = await getAccessToken(env);
    const projectId = env.FIREBASE_PROJECT_ID;
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    let totalDeleted = 0;
    let rounds = 0;
    while (rounds < 5) {
      rounds++;
      const queryBody = {
        structuredQuery: {
          from: [{ collectionId: "users" }],
          where: {
            compositeFilter: {
              op: "AND",
              filters: [
                { fieldFilter: { field: { fieldPath: "verified" }, op: "EQUAL", value: { booleanValue: false } } },
                { fieldFilter: { field: { fieldPath: "createdAt" }, op: "LESS_THAN", value: { timestampValue: sevenDaysAgo } } }
              ]
            }
          },
          select: {
            fields: [{ fieldPath: "__name__" }]
          },
          limit: 500,
        },
      };
      const queryRes = await fetch(`${baseUrl}:runQuery`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(queryBody)
      });
      const docs = await queryRes.json();
      const toDelete = docs.filter(d => d.document).map(d => d.document.name);
      if (toDelete.length === 0) break;
      const writes = toDelete.map(name => ({ delete: name }));
      await fetch(`${baseUrl}:batchWrite`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ writes })
      });
      totalDeleted += toDelete.length;
      if (toDelete.length < 500) break;
    }
    return { success: true, deleted: totalDeleted };
  } catch (e) {
    return { success: false, error: e.message };
  }
}
