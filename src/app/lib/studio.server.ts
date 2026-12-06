interface AtProtoSession {
  did: string;
  handle: string;
  accessJwt: string;
}

interface BlobUploadResponse {
  blob: {
    $type: string;
    ref: { $link: string };
    mimeType: string;
    size: number;
  };
}

export interface StudioNotificationItem {
  id: string;
  source: "bluesky";
  reason: string;
  authorHandle: string;
  authorName: string;
  text: string;
  uri: string;
  cid: string;
  indexedAt: string;
  isRead: boolean;
}

const PDS_URL = process.env.BSKY_PDS_URL || "https://bsky.social";
const BSKY_HANDLE = process.env.BSKY_HANDLE || "mutho.my.id";
const BSKY_APP_PASSWORD = process.env.BSKY_APP_PASSWORD || "";

export function verifyStudioPin(pin: string | null): boolean {
  const expected = process.env.STUDIO_SECRET || "";
  if (!expected) return true;
  return pin === expected;
}

export async function createAtProtoSession(): Promise<AtProtoSession> {
  if (!BSKY_APP_PASSWORD) {
    throw new Error("BSKY_APP_PASSWORD belum dikonfigurasi di environment.");
  }

  const res = await fetch(`${PDS_URL}/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifier: BSKY_HANDLE,
      password: BSKY_APP_PASSWORD,
    }),
  });

  if (!res.ok) {
    throw new Error("Gagal login ke AT Protocol PDS.");
  }

  return (await res.json()) as AtProtoSession;
}

export async function invalidateRedisCache(keys: string[]): Promise<void> {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken || keys.length === 0) return;

  try {
    await fetch(`${redisUrl}/del/${keys.map(encodeURIComponent).join("/")}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${redisToken}` },
    });
  } catch {
    // Abaikan jika Redis tidak aktif
  }
}

export async function publishBlueskyPost(params: {
  text: string;
  replyToUri?: string;
  replyToCid?: string;
}): Promise<{ uri: string; cid: string }> {
  const session = await createAtProtoSession();

  const record: Record<string, unknown> = {
    $type: "app.bsky.feed.post",
    text: params.text,
    createdAt: new Date().toISOString(),
  };

  if (params.replyToUri && params.replyToCid) {
    record.reply = {
      root: { uri: params.replyToUri, cid: params.replyToCid },
      parent: { uri: params.replyToUri, cid: params.replyToCid },
    };
  }

  const res = await fetch(`${PDS_URL}/xrpc/com.atproto.repo.createRecord`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.accessJwt}`,
    },
    body: JSON.stringify({
      repo: session.did,
      collection: "app.bsky.feed.post",
      record,
    }),
  });

  if (!res.ok) {
    throw new Error("Gagal menerbitkan post ke Bluesky.");
  }

  await invalidateRedisCache(["bsky:feed", "home:bento"]);
  return (await res.json()) as { uri: string; cid: string };
}

export async function publishLeafletWriting(params: {
  title: string;
  description: string;
  content: string;
}): Promise<{ uri: string }> {
  const session = await createAtProtoSession();

  const record = {
    $type: "pub.leaflet.document",
    title: params.title,
    description: params.description,
    content: params.content,
    publishedAt: new Date().toISOString(),
  };

  const res = await fetch(`${PDS_URL}/xrpc/com.atproto.repo.createRecord`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.accessJwt}`,
    },
    body: JSON.stringify({
      repo: session.did,
      collection: "pub.leaflet.document",
      record,
    }),
  });

  if (!res.ok) {
    throw new Error("Gagal menerbitkan tulisan ke Leaflet.");
  }

  await invalidateRedisCache(["leaflet:docs", "home:bento"]);
  return (await res.json()) as { uri: string };
}

export async function publishZeensPhoto(params: {
  fileBuffer: ArrayBuffer;
  mimeType: string;
  alt: string;
}): Promise<{ uri: string }> {
  const session = await createAtProtoSession();

  const uploadRes = await fetch(`${PDS_URL}/xrpc/com.atproto.repo.uploadBlob`, {
    method: "POST",
    headers: {
      "Content-Type": params.mimeType || "image/jpeg",
      Authorization: `Bearer ${session.accessJwt}`,
    },
    body: params.fileBuffer,
  });

  if (!uploadRes.ok) {
    throw new Error("Gagal mengunggah gambar ke PDS.");
  }

  const uploaded = (await uploadRes.json()) as BlobUploadResponse;

  const recordRes = await fetch(`${PDS_URL}/xrpc/com.atproto.repo.createRecord`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.accessJwt}`,
    },
    body: JSON.stringify({
      repo: session.did,
      collection: "social.grain.gallery.item",
      record: {
        $type: "social.grain.gallery.item",
        photo: uploaded.blob,
        alt: params.alt,
        createdAt: new Date().toISOString(),
      },
    }),
  });

  if (!recordRes.ok) {
    throw new Error("Gagal menyimpan foto ke Zeens.");
  }

  await invalidateRedisCache(["zeens:photos", "home:bento"]);
  return (await recordRes.json()) as { uri: string };
}

export async function getBlueskyNotifications(
  limit = 15
): Promise<StudioNotificationItem[]> {
  try {
    const session = await createAtProtoSession();
    const res = await fetch(
      `${PDS_URL}/xrpc/app.bsky.notification.listNotifications?limit=${limit}`,
      {
        headers: { Authorization: `Bearer ${session.accessJwt}` },
      }
    );

    if (!res.ok) return [];

    const data = (await res.json()) as {
      notifications?: {
        uri: string;
        cid: string;
        reason: string;
        isRead: boolean;
        indexedAt: string;
        author: { handle: string; displayName?: string };
        record?: { text?: string };
      }[];
    };

    return (data.notifications ?? []).map((n) => ({
      id: n.cid,
      source: "bluesky",
      reason: n.reason,
      authorHandle: n.author.handle,
      authorName: n.author.displayName || n.author.handle,
      text: n.record?.text ?? "",
      uri: n.uri,
      cid: n.cid,
      indexedAt: n.indexedAt,
      isRead: n.isRead,
    }));
  } catch {
    return [];
  }
}
