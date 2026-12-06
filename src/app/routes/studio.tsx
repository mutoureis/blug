import { useState } from "react";
import {
  json,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "@remix-run/node";
import { Form, Link, useActionData, useLoaderData, useNavigation } from "@remix-run/react";
import {
  getBlueskyNotifications,
  publishBlueskyPost,
  publishLeafletWriting,
  publishZeensPhoto,
  verifyStudioPin,
  type StudioNotificationItem,
} from "../lib/studio.server";

export const meta: MetaFunction = () => [
  { title: "Mutho Studio — AT Protocol Control Center" },
];

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const replyUri = url.searchParams.get("replyUri") ?? "";
  const replyCid = url.searchParams.get("replyCid") ?? "";
  const replyAuthor = url.searchParams.get("author") ?? "";
  const notifications = await getBlueskyNotifications(15);

  return json({
    notifications,
    deepLinkReply: replyUri ? { replyUri, replyCid, replyAuthor } : null,
  });
}

export async function action({ request }: ActionFunctionArgs) {
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");
  const pin = String(formData.get("pin") ?? "");

  if (!verifyStudioPin(pin)) {
    return json({ ok: false, message: "PIN Studio salah." }, { status: 401 });
  }

  try {
    if (intent === "bluesky") {
      const text = String(formData.get("text") ?? "").trim();
      const replyToUri = String(formData.get("replyToUri") ?? "").trim();
      const replyToCid = String(formData.get("replyToCid") ?? "").trim();

      if (!text) {
        return json({ ok: false, message: "Teks status tidak boleh kosong." });
      }

      await publishBlueskyPost({
        text,
        replyToUri: replyToUri || undefined,
        replyToCid: replyToCid || undefined,
      });

      return json({
        ok: true,
        message: "Berhasil diposting ke Bluesky (otomatis tampil realtime).",
      });
    }

    if (intent === "leaflet") {
      const title = String(formData.get("title") ?? "").trim();
      const description = String(formData.get("description") ?? "").trim();
      const content = String(formData.get("content") ?? "").trim();

      if (!title || !content) {
        return json({
          ok: false,
          message: "Judul dan isi tulisan wajib diisi.",
        });
      }

      await publishLeafletWriting({ title, description, content });
      return json({ ok: true, message: "Tulisan berhasil terbit di Leaflet." });
    }

    if (intent === "zeens") {
      const file = formData.get("photo");
      const alt = String(formData.get("alt") ?? "").trim();

      if (!(file instanceof File) || file.size === 0) {
        return json({ ok: false, message: "Pilih file gambar terlebih dahulu." });
      }

      const buffer = await file.arrayBuffer();
      await publishZeensPhoto({
        fileBuffer: buffer,
        mimeType: file.type,
        alt,
      });

      return json({ ok: true, message: "Foto berhasil diunggah ke Zeens." });
    }

    return json({ ok: false, message: "Aksi tidak dikenali." });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Terjadi kesalahan server.";
    return json({ ok: false, message: msg }, { status: 500 });
  }
}

export default function StudioPage() {
  const { notifications, deepLinkReply } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const [activeTab, setActiveTab] = useState<
    "bluesky" | "leaflet" | "zeens" | "inbox"
  >(deepLinkReply ? "bluesky" : "bluesky");
  const [pin, setPin] = useState("");
  const [postText, setPostText] = useState(
    deepLinkReply?.replyAuthor ? `@${deepLinkReply.replyAuthor} ` : ""
  );
  const [replyTarget, setReplyTarget] = useState<{
    uri: string;
    cid: string;
    author: string;
  } | null>(
    deepLinkReply
      ? {
          uri: deepLinkReply.replyUri,
          cid: deepLinkReply.replyCid,
          author: deepLinkReply.replyAuthor,
        }
      : null
  );

  const handleQuickReply = (item: StudioNotificationItem) => {
    setReplyTarget({
      uri: item.uri,
      cid: item.cid,
      author: item.authorHandle,
    });
    setPostText(`@${item.authorHandle} `);
    setActiveTab("bluesky");
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <div className="max-w-2xl mx-auto px-4 py-8">
        <header className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Mutho Studio</h1>
            <p className="text-xs text-neutral-500">
              AT Protocol Control Center • mutho.my.id
            </p>
          </div>
          <Link
            to="/"
            className="text-xs px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-sky-500/50 transition-colors"
          >
            ← Beranda
          </Link>
        </header>

        {/* PIN Keamanan */}
        <div className="mb-5">
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN Studio (opsional jika STUDIO_SECRET diset)"
            className="w-full px-3.5 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Status Feedback */}
        {actionData && (
          <div
            className={`mb-5 p-3.5 rounded-xl text-sm border ${
              actionData.ok
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
            }`}
          >
            {actionData.message}
          </div>
        )}

        {/* Navigasi Tab */}
        <div className="grid grid-cols-4 gap-2 p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-900 mb-6 text-xs font-medium">
          {(["bluesky", "leaflet", "zeens", "inbox"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`py-2 rounded-lg capitalize transition-all ${
                activeTab === tab
                  ? "bg-white dark:bg-neutral-800 shadow-sm text-sky-600 dark:text-sky-400"
                  : "text-neutral-600 dark:text-neutral-400"
              }`}
            >
              {tab === "inbox" ? `Inbox (${notifications.length})` : tab}
            </button>
          ))}
        </div>

        {/* Tab 1: Bluesky Post */}
        {activeTab === "bluesky" && (
          <Form
            method="post"
            className="space-y-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/60 p-5"
          >
            <input type="hidden" name="intent" value="bluesky" />
            <input type="hidden" name="pin" value={pin} />
            <input
              type="hidden"
              name="replyToUri"
              value={replyTarget?.uri ?? ""}
            />
            <input
              type="hidden"
              name="replyToCid"
              value={replyTarget?.cid ?? ""}
            />

            {replyTarget && (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-sky-500/10 text-xs text-sky-600 dark:text-sky-400">
                <span>Membalas @{replyTarget.author}</span>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="underline"
                >
                  Batal
                </button>
              </div>
            )}

            <textarea
              name="text"
              rows={4}
              maxLength={300}
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              placeholder="Apa yang sedang dipikirkan? Langsung tampil realtime di beranda..."
              className="w-full p-3.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:border-sky-500"
            />

            <div className="flex items-center justify-between">
              <span className="text-xs text-neutral-400">
                {postText.length}/300
              </span>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 text-sm font-medium rounded-xl bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-50 transition-colors"
              >
                {isSubmitting ? "Mengirim..." : "Post ke Bluesky"}
              </button>
            </div>
          </Form>
        )}

        {/* Tab 2: Leaflet Writing */}
        {activeTab === "leaflet" && (
          <Form
            method="post"
            className="space-y-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/60 p-5"
          >
            <input type="hidden" name="intent" value="leaflet" />
            <input type="hidden" name="pin" value={pin} />

            <input
              type="text"
              name="title"
              placeholder="Judul tulisan"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:border-sky-500"
            />
            <input
              type="text"
              name="description"
              placeholder="Ringkasan singkat"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:border-sky-500"
            />
            <textarea
              name="content"
              rows={8}
              placeholder="Isi tulisan (Markdown)..."
              className="w-full p-3.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:border-sky-500"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 text-sm font-medium rounded-xl bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-50 transition-colors"
              >
                {isSubmitting ? "Menerbitkan..." : "Terbitkan ke Leaflet"}
              </button>
            </div>
          </Form>
        )}

        {/* Tab 3: Zeens Photo */}
        {activeTab === "zeens" && (
          <Form
            method="post"
            encType="multipart/form-data"
            className="space-y-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/60 p-5"
          >
            <input type="hidden" name="intent" value="zeens" />
            <input type="hidden" name="pin" value={pin} />

            <input
              type="file"
              name="photo"
              accept="image/*"
              className="w-full text-sm file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-medium file:bg-sky-500/10 file:text-sky-600"
            />
            <input
              type="text"
              name="alt"
              placeholder="Deskripsi foto (alt text)"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:border-sky-500"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 text-sm font-medium rounded-xl bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-50 transition-colors"
              >
                {isSubmitting ? "Mengunggah..." : "Unggah ke Zeens"}
              </button>
            </div>
          </Form>
        )}

        {/* Tab 4: Bluesky Inbox */}
        {activeTab === "inbox" && (
          <div className="space-y-3">
            {notifications.length === 0 ? (
              <p className="text-sm text-neutral-500 p-4 rounded-xl border border-neutral-200 dark:border-neutral-800">
                Belum ada notifikasi Bluesky terbaru.
              </p>
            ) : (
              notifications.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/60"
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium">
                      {item.authorName}{" "}
                      <span className="text-neutral-400">
                        (@{item.authorHandle}) • {item.reason}
                      </span>
                    </span>
                    {(item.reason === "reply" || item.reason === "mention") && (
                      <button
                        type="button"
                        onClick={() => handleQuickReply(item)}
                        className="text-sky-500 hover:underline font-medium"
                      >
                        Balas
                      </button>
                    )}
                  </div>
                  {item.text && (
                    <p className="text-sm text-neutral-700 dark:text-neutral-300 mt-1">
                      {item.text}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
