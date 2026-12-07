import { json, type ActionFunctionArgs, type LoaderFunctionArgs } from "@remix-run/node";
import {
  fetchUnifiedNotifications,
  isStudioAuthenticated,
  markInboxAllRead,
  replyToNotification,
} from "../lib/studio.server";

export async function loader({ request }: LoaderFunctionArgs) {
  if (!(await isStudioAuthenticated(request))) {
    return json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  try {
    const data = await fetchUnifiedNotifications();
    return json({ ok: true, ...data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Server error";
    return json({ ok: false, message }, { status: 500 });
  }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return json({ ok: false, message: "Method not allowed" }, { status: 405 });
  }

  if (!(await isStudioAuthenticated(request))) {
    return json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      intent?: "reply" | "markRead";
      platform?: "bluesky" | "threads";
      text?: string;
      targetId?: string;
      targetCid?: string;
      rootUri?: string;
      rootCid?: string;
    };

    if (body.intent === "markRead") {
      await markInboxAllRead();
      return json({ ok: true });
    }

    if (!body.text?.trim()) {
      return json({ ok: false, message: "Teks balasan kosong" }, { status: 400 });
    }

    if (!body.targetId) {
      return json({ ok: false, message: "Target balasan tidak valid" }, { status: 400 });
    }

    const message = await replyToNotification({
      platform: body.platform ?? "bluesky",
      text: body.text.trim(),
      targetId: body.targetId,
      targetCid: body.targetCid,
      rootUri: body.rootUri,
      rootCid: body.rootCid,
    });

    return json({ ok: true, message });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Server error";
    return json({ ok: false, message }, { status: 500 });
  }
}
