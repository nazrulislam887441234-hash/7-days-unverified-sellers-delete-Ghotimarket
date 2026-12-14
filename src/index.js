async function handleCleanup(env) {
  const token = await getAccessToken(env);
  const projectId = env.FIREBASE_PROJECT_ID;
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  let totalDeleted = 0;
  let pageToken = null;
  let rounds = 0;

  // সর্বোচ্চ ৫ রাউন্ড চলবো, যাতে টাইমআউট না হয়। ৫ x 500 = 2500 টা একদিনে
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
    // 👇 এই ২টা লাইন যোগ করো - খালি নাম আনবো, ডাটা আনতো না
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

    if (toDelete.length === 0) break; // আর ডিলিট করার মতো কিছু নাই

    // Batch Delete - একবারে ৫০০টা ডিলিট
    const writes = toDelete.map(name => ({ delete: name }));
    await fetch(`${baseUrl}:batchWrite`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ writes })
    });

    totalDeleted += toDelete.length;

    // যদি ৫০০টার কম পাই, মানে আর নাই, থামিয়া যাও
    if (toDelete.length < 500) break;
  }

  return { success: true, deleted: totalDeleted, message: `${totalDeleted} জন ডিলিট হইছে` };
}

