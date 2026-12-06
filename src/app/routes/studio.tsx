import { useEffect, useState } from "react";
import {
  json,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "@remix-run/node";
import {
  Form,
  Link,
  useActionData,
  useFetcher,
  useLoaderData,
  useSearchParams,
} from "@remix-run/react";
import {
  createStudioSession,
  destroyStudioSession,
  isStudioAuthenticated,
} from "~/lib/session.server";
import { getUnifiedInbox } from "~/routes/api.studio.inbox";

export const meta: MetaFunction = () => [
  { title: "Mutho Studio. — Control Center" },
  { name: "robots", content: "noindex,nofollow" },
];

export async function loader({ request }: LoaderFunctionArgs) {
  const authed = await isStudioAuthenticated(request);
  const url = new URL(request.url);
  const initialTab = url.searchParams.get("tab") || "status";
  const initialPlatform = url.searchParams.get("platform") || "all";
  const replyTo = url.searchParams.get("replyTo") || "";

  if (!authed) {
    return json({
      authed: false as const,
      initialTab,
      initialPlatform,
      replyTo,
      inbox: { items: [], unreadCount: 0 },
    });
  }

  const inbox = await getUnifiedInbox();
  return json({
    authed: true as const,
    initialTab,
    initialPlatform,
    replyTo,
    inbox,
  });
}

export async function action({ request }: ActionFunctionArgs) {
  const formData = await request.formData();
  const intent = String(formData.get("intent") || "");

  if (intent === "logout") {
    return destroyStudioSession(request);
  }

  const password = String(formData.get("password") || "");
  const redirectTo = String(formData.get("redirectTo") || "/studio");
  const expected = process.env.STUDIO_PASSWORD || process.env.STUDIO_SECRET;

  if (!expected) {
    return json(
      { error: "STUDIO_PASSWORD belum diset di Environment Variables Vercel." },
      { status: 500 }
    );
  }

  if (password !== expected) {
    return json({ error: "Password salah." }, { status: 401 });
  }

  return createStudioSession(request, redirectTo);
}

export default function StudioRoute() {
  const data = useLoaderData<typeof loader>();
  const loginAction = useActionData<typeof action>();
  const [searchParams] = useSearchParams();
  const publishFetcher = useFetcher<{ ok: boolean; message?: string; error?: string }>();
  const inboxFetcher = useFetcher<{ ok: boolean; message?: string; error?: string }>();

  const [activeTab, setActiveTab] = useState<"status" | "photo" | "writing" | "inbox">(
    (["status", "photo", "writing", "inbox"].includes(data.initialTab)
      ? data.initialTab
      : "status") as "status" | "photo" | "writing" | "inbox"
  );
  const [platformFilter, setPlatformFilter] = useState<"all" | "bluesky" | "threads">(
    (["all", "bluesky", "threads"].includes(data.initialPlatform)
      ? data.initialPlatform
      : "all") as "all" | "bluesky" | "threads"
  );
  const [openReplyId, setOpenReplyId] = useState<string | null>(data.replyTo || null);
  const [statusLength, setStatusLength] = useState(0);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    const platformParam = searchParams.get("platform");
    const replyParam = searchParams.get("replyTo");

    if (tabParam && ["status", "photo", "writing", "inbox"].includes(tabParam)) {
      setActiveTab(tabParam as "status" | "photo" | "writing" | "inbox");
    }
    if (platformParam && ["all", "bluesky", "threads"].includes(platformParam)) {
      setPlatformFilter(platformParam as "all" | "bluesky" | "threads");
    }
    if (replyParam) {
      setOpenReplyId(replyParam);
      setTimeout(() => {
        const el = document.getElementById(`notif-${replyParam}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 150);
    }
  }, [searchParams]);

  // 1. Layar Login Wajib Sebelum Masuk Studio (Dark Mode Inline-Guarded)
  if (!data.authed) {
    const redirectTo = searchParams.get("redirectTo") || "/studio";
    return (
      <main
        style={{ backgroundColor: "#0b0c0e", color: "#f4f4f5" }}
        className="min-h-screen flex items-center justify-center px-5 pb-24"
      >
        <div
          style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
          className="w-full max-w-[380px] rounded-2xl border p-6 space-y-5 shadow-2xl"
        >
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#4a9eff]">
              Private Control Center
            </p>
            <h1 className="font-serif text-2xl font-bold text-white mt-1">
              Mutho Studio<span className="text-[#4a9eff]">.</span>
            </h1>
            <p className="font-mono text-xs text-zinc-400 mt-1">
              Masukkan password untuk mengelola mutho.my.id
            </p>
          </div>

          {loginAction?.error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300">
              {loginAction.error}
            </div>
          )}

          <Form method="post" className="space-y-3.5">
            <input type="hidden" name="redirectTo" value={redirectTo} />
            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Password
              </label>
              <input
                type="password"
                name="password"
                required
                autoFocus
                placeholder="••••••••••••"
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none focus:border-[#4a9eff]"
              />
            </div>
            <button
              type="submit"
              style={{ backgroundColor: "#4a9eff", color: "#0a0a0a" }}
              className="w-full rounded-xl px-4 py-2.5 font-mono text-xs font-semibold hover:opacity-90 transition"
            >
              Masuk ke Studio →
            </button>
          </Form>

          <div className="pt-2 border-t border-white/[0.06] text-center">
            <Link to="/" className="font-mono text-xs text-zinc-500 hover:text-zinc-300">
              ← Kembali ke beranda
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const filteredInbox = data.inbox.items.filter((item) =>
    platformFilter === "all" ? true : item.platform === platformFilter
  );

  const unreadIds = data.inbox.items.filter((i) => !i.isRead).map((i) => i.id);
  const feedback = publishFetcher.data || inboxFetcher.data;

  // 2. Dashboard Control Center (Setelah Login Berhasil)
  return (
    <main
      style={{ backgroundColor: "#0b0c0e", color: "#f4f4f5" }}
      className="min-h-screen pb-28"
    >
      <div className="max-w-[520px] mx-auto px-5 pt-6 space-y-5">
        {/* Top Bar */}
        <header className="flex items-center justify-between">
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#4a9eff]">
              Control Center • /studio
            </p>
            <h1 className="font-serif text-2xl font-bold text-white">
              Mutho Studio<span className="text-[#4a9eff]">.</span>
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/"
              style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
              className="rounded-xl border px-3 py-1.5 font-mono text-xs text-zinc-300 hover:border-white/20"
            >
              Site ↗
            </Link>
            <Form method="post">
              <input type="hidden" name="intent" value="logout" />
              <button
                type="submit"
                style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
                className="rounded-xl border px-3 py-1.5 font-mono text-xs text-zinc-400 hover:text-rose-300"
              >
                Keluar
              </button>
            </Form>
          </div>
        </header>

        {/* Status Pills */}
        <div className="flex flex-wrap gap-1.5">
          <span
            style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] text-zinc-400"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#4ade80]" /> @mutho.my.id
          </span>
          <span
            style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] text-zinc-400"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#4ade80]" /> Threads @riburnoe
          </span>
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 font-mono text-xs ${
              feedback.ok
                ? "border-[#1e3a5f] bg-[#0f1722] text-zinc-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-300"
            }`}
          >
            {feedback.message || feedback.error}
          </div>
        )}

        {/* 4-Tab Switcher */}
        <div
          style={{ backgroundColor: "#111216", borderColor: "#1f1f1f" }}
          className="grid grid-cols-4 gap-1 rounded-2xl border p-1"
        >
          {[
            { id: "status", label: "Status" },
            { id: "photo", label: "Foto" },
            { id: "writing", label: "Writing" },
            { id: "inbox", label: "Inbox", badge: data.inbox.unreadCount },
          ].map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                style={
                  isSelected
                    ? { backgroundColor: "#1c1d22", color: "#ffffff", borderColor: "rgba(255,255,255,0.1)" }
                    : { backgroundColor: "transparent", color: "#71717a", borderColor: "transparent" }
                }
                className="flex items-center justify-center gap-1.5 rounded-xl border py-2 font-mono text-xs transition"
              >
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span
                    style={{ backgroundColor: "#4a9eff", color: "#0a0a0a" }}
                    className="rounded-full px-1.5 text-[10px] font-bold"
                  >
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* TAB 1: STATUS (Bluesky + Cross-post Threads) */}
        {activeTab === "status" && (
          <publishFetcher.Form
            method="post"
            action="/api/studio/publish"
            style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
            className="rounded-2xl border p-4 space-y-4"
          >
            <input type="hidden" name="intent" value="status" />
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                  Catatan Harian
                </label>
                <span className="font-mono text-[11px] text-zinc-500">{statusLength}/300</span>
              </div>
              <textarea
                name="text"
                rows={4}
                maxLength={300}
                required
                onChange={(e) => setStatusLength(e.target.value.length)}
                placeholder="Apa yang sedang kamu pikirkan atau kerjakan hari ini?"
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border p-3 text-sm placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
              />
            </div>

            <label
              style={{ backgroundColor: "#101114", borderColor: "rgba(255,255,255,0.07)" }}
              className="flex items-center justify-between rounded-xl border px-3.5 py-2.5 cursor-pointer"
            >
              <span className="text-xs text-zinc-300">
                Cross-post otomatis ke Threads{" "}
                <span className="font-mono text-zinc-500">(@riburnoe)</span>
              </span>
              <input
                type="checkbox"
                name="crossThreads"
                defaultChecked
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>

            <button
              type="submit"
              disabled={publishFetcher.state !== "idle"}
              style={{ backgroundColor: "#4a9eff", color: "#0a0a0a" }}
              className="w-full rounded-xl px-4 py-2.5 font-mono text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {publishFetcher.state !== "idle"
                ? "Menerbitkan..."
                : "Publish ke Bluesky & Threads"}
            </button>
          </publishFetcher.Form>
        )}

        {/* TAB 2: FOTO (Zeens / app.photosky.feed.post) */}
        {activeTab === "photo" && (
          <publishFetcher.Form
            method="post"
            action="/api/studio/publish"
            encType="multipart/form-data"
            style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
            className="rounded-2xl border p-4 space-y-4"
          >
            <input type="hidden" name="intent" value="photo" />
            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Pilih Foto
              </label>
              <input
                type="file"
                name="photo"
                accept="image/*"
                required
                style={{ backgroundColor: "#0a0a0a", color: "#d4d4d8", borderColor: "#242424" }}
                className="w-full rounded-xl border p-2.5 font-mono text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-[#4a9eff] file:px-3 file:py-1 file:font-mono file:text-xs file:font-medium file:text-[#0a0a0a]"
              />
            </div>

            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Caption
              </label>
              <input
                type="text"
                name="caption"
                required
                placeholder="Mis. Kopi malam di Depok..."
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border px-3 py-2 text-sm placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
              />
            </div>

            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Alt Text (Aksesibilitas)
              </label>
              <input
                type="text"
                name="altText"
                placeholder="Deskripsi singkat gambar..."
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border px-3 py-2 text-sm placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
              />
            </div>

            <label
              style={{ backgroundColor: "#101114", borderColor: "rgba(255,255,255,0.07)" }}
              className="flex items-center justify-between rounded-xl border px-3.5 py-2.5 cursor-pointer"
            >
              <span className="text-xs text-zinc-300">Ikut tampilkan di feed Bluesky</span>
              <input
                type="checkbox"
                name="crossPostBsky"
                defaultChecked
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>

            <button
              type="submit"
              disabled={publishFetcher.state !== "idle"}
              style={{ backgroundColor: "#4a9eff", color: "#0a0a0a" }}
              className="w-full rounded-xl px-4 py-2.5 font-mono text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {publishFetcher.state !== "idle" ? "Mengunggah..." : "Upload ke Zeens & Gallery"}
            </button>
          </publishFetcher.Form>
        )}

        {/* TAB 3: WRITING (Leaflet / site.standard.document) */}
        {activeTab === "writing" && (
          <publishFetcher.Form
            method="post"
            action="/api/studio/publish"
            style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
            className="rounded-2xl border p-4 space-y-3.5"
          >
            <input type="hidden" name="intent" value="writing" />
            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Judul Tulisan
              </label>
              <input
                type="text"
                name="title"
                required
                placeholder="Judul artikel Leaflet..."
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border px-3 py-2 font-serif text-base placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
              />
            </div>

            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Ringkasan SEO
              </label>
              <input
                type="text"
                name="description"
                placeholder="Satu kalimat pengantar..."
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border px-3 py-2 text-sm placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
              />
            </div>

            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-zinc-400 mb-1.5">
                Isi Markdown
              </label>
              <textarea
                name="markdown"
                rows={7}
                required
                placeholder={"## Subjudul\n\nTulis ceritamu di sini..."}
                style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#242424" }}
                className="w-full rounded-xl border p-3 text-sm placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
              />
            </div>

            <button
              type="submit"
              disabled={publishFetcher.state !== "idle"}
              style={{ backgroundColor: "#4a9eff", color: "#0a0a0a" }}
              className="w-full rounded-xl px-4 py-2.5 font-mono text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition"
            >
              {publishFetcher.state !== "idle"
                ? "Menerbitkan..."
                : "Publish ke Leaflet & Writing"}
            </button>
          </publishFetcher.Form>
        )}

        {/* TAB 4: UNIFIED INBOX (Bluesky + Threads + KIKEN Deep-Link) */}
        {activeTab === "inbox" && (
          <div className="space-y-3">
            <div
              style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.08)" }}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-2.5"
            >
              <div className="flex items-center gap-1">
                {(["all", "bluesky", "threads"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setPlatformFilter(f)}
                    style={
                      platformFilter === f
                        ? { backgroundColor: "rgba(255,255,255,0.1)", color: "#ffffff" }
                        : { backgroundColor: "transparent", color: "#71717a" }
                    }
                    className="rounded-lg px-2.5 py-1 font-mono text-xs capitalize transition"
                  >
                    {f === "all" ? "Semua" : f}
                  </button>
                ))}
              </div>

              {unreadIds.length > 0 && (
                <inboxFetcher.Form method="post" action="/api/studio/inbox">
                  <input type="hidden" name="intent" value="markRead" />
                  <input type="hidden" name="ids" value={unreadIds.join(",")} />
                  <button
                    type="submit"
                    style={{ backgroundColor: "#1e3a5f", color: "#60a5fa" }}
                    className="rounded-lg px-2.5 py-1 font-mono text-[11px] hover:opacity-90"
                  >
                    Tandai Dibaca
                  </button>
                </inboxFetcher.Form>
              )}
            </div>

            {filteredInbox.length === 0 ? (
              <div
                style={{ backgroundColor: "#141518", borderColor: "rgba(255,255,255,0.07)" }}
                className="rounded-2xl border p-6 text-center font-mono text-xs text-zinc-500"
              >
                Belum ada interaksi baru untuk filter ini.
              </div>
            ) : (
              filteredInbox.map((item) => {
                const isHighlighted = data.replyTo === item.id;
                const isReplyOpen = openReplyId === item.id;

                return (
                  <div
                    key={item.id}
                    id={`notif-${item.id}`}
                    style={{
                      backgroundColor: item.isRead ? "#141518" : "#121722",
                      borderColor: item.isRead ? "rgba(255,255,255,0.07)" : "#1e3a5f",
                    }}
                    className={`rounded-2xl border p-4 space-y-2.5 transition ${
                      isHighlighted ? "ring-1 ring-[#4a9eff]" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                            item.platform === "threads"
                              ? "bg-white/10 text-zinc-200"
                              : "bg-[#4a9eff]/15 text-[#4a9eff]"
                          }`}
                        >
                          {item.platform}
                        </span>
                        <span className="text-sm font-medium text-white truncate">
                          {item.authorHandle}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                        {new Date(item.createdAt).toLocaleDateString("id-ID", {
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                    </div>

                    <p className="text-sm text-zinc-300 leading-relaxed">{item.text}</p>

                    <div className="flex items-center justify-between pt-1.5 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setOpenReplyId(isReplyOpen ? null : item.id)}
                        className="font-mono text-xs text-zinc-400 hover:text-[#4a9eff]"
                      >
                        {isReplyOpen ? "Tutup balasan" : "Balas cepat"}
                      </button>

                      <a
                        href={item.webUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs text-[#4a9eff] hover:underline"
                      >
                        Buka di web {item.platform === "threads" ? "Threads" : "Bluesky"} →
                      </a>
                    </div>

                    {isReplyOpen && (
                      <inboxFetcher.Form
                        method="post"
                        action="/api/studio/inbox"
                        className="pt-2 space-y-2"
                      >
                        <input type="hidden" name="intent" value="reply" />
                        <input type="hidden" name="notifId" value={item.id} />
                        <input type="hidden" name="platform" value={item.platform} />
                        {item.replyContext && (
                          <>
                            <input type="hidden" name="uri" value={item.replyContext.uri} />
                            <input type="hidden" name="cid" value={item.replyContext.cid} />
                            <input
                              type="hidden"
                              name="rootUri"
                              value={item.replyContext.rootUri || ""}
                            />
                            <input
                              type="hidden"
                              name="rootCid"
                              value={item.replyContext.rootCid || ""}
                            />
                          </>
                        )}
                        <textarea
                          name="replyText"
                          rows={2}
                          required
                          placeholder={`Tulis balasan untuk ${item.authorHandle}...`}
                          style={{ backgroundColor: "#0a0a0a", color: "#ffffff", borderColor: "#262626" }}
                          className="w-full rounded-xl border p-2.5 text-sm placeholder-zinc-600 outline-none focus:border-[#4a9eff]"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={inboxFetcher.state !== "idle"}
                            style={{ backgroundColor: "#4a9eff", color: "#0a0a0a" }}
                            className="rounded-lg px-3.5 py-1.5 font-mono text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                          >
                            {inboxFetcher.state !== "idle" ? "Mengirim..." : "Kirim Balasan"}
                          </button>
                        </div>
                      </inboxFetcher.Form>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </main>
  );
}
